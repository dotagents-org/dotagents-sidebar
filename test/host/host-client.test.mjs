import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

const require = createRequire(import.meta.url);
const host = require("../../src/host/host.js");
const { HostClient, hostCommands } = require("../../src/host/host-client.js");

// The real host on a temporary socket, with a pty that does nothing; everything is closed at the end
const hosts = [];
const servers = [];
const clients = [];
const folders = [];
after(async () => {
  clients.forEach((c) => c.close());
  await Promise.all(hosts.map((h) => h.close()));
  servers.forEach((s) => s.close());
  folders.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true }));
});

const tmp = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agents-host-client-"));
  folders.push(dir);
  return dir;
};
const socketIn = (dir, name) => (process.platform === "win32" ? host.socketPath(`${path.basename(dir)}-${name}`) : path.join(dir, name));
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function startHost(socketPath) {
  const procs = [];
  const pty = {
    spawn: () => {
      const proc = { write() {}, resize() {}, kill() {}, onData: (f) => (proc.emit = f), onExit: (f) => proc.exits.push(f), exits: [] };
      procs.push(proc);
      return proc;
    },
  };
  const h = await host.createHost({ pty, socketPath, grace: 60_000 });
  hosts.push(h);
  return Object.assign(h, { procs });
}

// A client pointed at the given sockets; its `where` never lets reach() get to spawn
function make(sockets) {
  const got = [];
  const lost = [];
  const client = new HostClient({ where: () => ({ appRoot: "/unused", ...sockets }), onMessage: (msg) => got.push(msg), onLost: () => lost.push(true) });
  clients.push(client);
  return { client, got, lost };
}

test("two sends at once share one connection to the host", async () => {
  const socket = socketIn(tmp(), "count");
  const lines = [];
  let connections = 0;
  const server = net.createServer((conn) => {
    connections++;
    conn.on("data", (d) => lines.push(...String(d).split("\n").filter(Boolean).map((l) => JSON.parse(l))));
  });
  servers.push(server);
  await new Promise((resolve) => server.listen(socket, resolve));
  const { client } = make({ socket, legacySocket: socket });
  await Promise.all([client.send({ type: "input", id: "a", data: "1" }), client.send({ type: "input", id: "b", data: "2" })]);
  await wait(50);
  assert.equal(connections, 1);
  assert.deepEqual(lines.map((l) => l.id), ["a", "b"]);
});

test("snapshot returns the host's sessions, and a snapshot reply is not passed to onMessage", async () => {
  const socket = socketIn(tmp(), "s");
  await startHost(socket);
  const { client, got } = make({ socket, legacySocket: socket });
  assert.deepEqual(await client.snapshot(), {});
  await client.send({ type: "create", id: "s1", file: "bash", args: [], cwd: "/", env: {}, cols: 80, rows: 24, scrollback: 0 });
  const running = await client.snapshot();
  assert.deepEqual(Object.keys(running), ["s1"]);
  assert.equal(got.some((m) => m.type === "snapshot"), false);
});

test("kill acknowledges only the selected process exit, even after its screen is gone", async () => {
  const socket = socketIn(tmp(), "kill");
  const server = await startHost(socket);
  const { client } = make({ socket, legacySocket: socket });
  await client.send({ type: "create", id: "s1", file: "bash", args: [], cwd: "/", env: {}, cols: 80, rows: 24, scrollback: 0 });
  let stopped = false;
  const pending = client.waitForStop("s1").then(() => { stopped = true; });
  await client.send({ type: "kill", id: "s1" });
  await client.send({ type: "kill", id: "other" });
  assert.deepEqual(await client.snapshot(), {});
  assert.equal(stopped, false);
  server.procs[0].exits.forEach((exit) => exit({ exitCode: 0 }));
  await client.snapshot();
  assert.equal(stopped, true);
  await pending;
});

test("a missing stop acknowledgement delays deletion for at most five seconds", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { client } = make({});
  let stopped = false;
  const pending = client.waitForStop("s1").then(() => { stopped = true; });
  t.mock.timers.tick(4999);
  await Promise.resolve();
  assert.equal(stopped, false);
  t.mock.timers.tick(1);
  await pending;
});

test("a message that is not a snapshot reaches onMessage", async () => {
  const socket = socketIn(tmp(), "m");
  const server = await startHost(socket);
  const { client, got } = make({ socket, legacySocket: socket });
  await client.send({ type: "create", id: "s1", file: "bash", args: [], cwd: "/", env: {}, cols: 80, rows: 24, scrollback: 0 });
  for (let i = 0; i < 100 && !server.procs.length; i++) await wait(10);
  server.procs[0].emit("hello");
  for (let i = 0; i < 100 && !got.length; i++) await wait(10);
  assert.deepEqual(got, [{ type: "output", id: "s1", data: "hello" }]);
});

test("losing the host calls onLost once and resolves a pending snapshot with nothing", async () => {
  const socket = socketIn(tmp(), "l");
  const server = await startHost(socket);
  const { client, lost } = make({ socket, legacySocket: socket });
  await client.connect();
  // A reply that never comes: the pending snapshot is resolved by the loss, not by the host
  const channel = await client.connect();
  channel.send = () => {};
  const pending = client.snapshot();
  await wait(20);
  await server.close();
  assert.deepEqual(await pending, {});
  await wait(20);
  assert.equal(lost.length, 1);
  assert.equal(client.ready, undefined); // the next send reaches for a host again
});

test("after close, losing the host does not call onLost", async () => {
  const socket = socketIn(tmp(), "c");
  const server = await startHost(socket);
  const { client, lost } = make({ socket, legacySocket: socket });
  await client.connect();
  client.close();
  await server.close();
  await wait(50);
  assert.deepEqual(lost, []);
});

test("with no host on the socket, the client falls back to the one on the legacy socket", async () => {
  const dir = tmp();
  const legacySocket = socketIn(dir, "legacy");
  await startHost(legacySocket);
  const { client } = make({ socket: socketIn(dir, "missing"), legacySocket });
  await client.send({ type: "create", id: "s1", file: "bash", args: [], cwd: "/", env: {}, cols: 80, rows: 24, scrollback: 0 });
  assert.deepEqual(Object.keys(await client.snapshot()), ["s1"]);
});

// A stand-in host: answers on the socket and exits when its client leaves, so nothing outlives the test
const standIn = (socket) => [process.execPath, ["-e", "require('net').createServer((c) => c.on('close', () => process.exit(0))).listen(process.argv[1])", socket], { detached: true, stdio: "ignore" }];

test("with no host running, the first command that answers starts it; one that ends gives way at once", async () => {
  const socket = socketIn(tmp(), "start");
  const tried = [];
  const logged = [];
  const commands = () => [
    { name: "old dotagents", command: [process.execPath, ["-e", "process.exit(2)"], { stdio: "ignore" }] },
    { name: "missing", command: ["no-such-dotagents-command", [], { stdio: "ignore" }] },
    { name: "stand-in", command: standIn(socket) },
  ].map((c) => (tried.push(c.name), c));
  const client = new HostClient({ where: () => ({ socket, legacySocket: socketIn(tmp(), "none"), appRoot: "/unused" }), onMessage() {}, onLost() {}, log: (t) => logged.push(t), commands });
  clients.push(client);
  const t0 = Date.now();
  await client.connect();
  assert.ok(Date.now() - t0 < 4000, `took ${Date.now() - t0} ms`);
  assert.deepEqual(tried, ["old dotagents", "missing", "stand-in"]);
  assert.deepEqual(logged, [`old dotagents did not start on ${socket}`, `missing did not start on ${socket}`, `started stand-in on ${socket}`]);
});

test("dotagents host comes first, and the extension's own host after it", () => {
  const unix = hostCommands({ socket: "/run/s.sock", appRoot: "/app" }, "linux");
  assert.deepEqual(unix.map((c) => c.name), ["dotagents host", "the extension's host"]);
  assert.deepEqual(unix[0].command.slice(0, 2), ["dotagents", ["host", "/run/s.sock"]]);
  assert.equal(unix[1].command[1][2], "/app");
  const win = hostCommands({ socket: "\\\\.\\pipe\\dotagents-sidebar-a b-p1-x", appRoot: "C:\\app" }, "win32");
  assert.equal(win[0].command[0], "powershell.exe");
  assert.ok(win[0].command[1].at(-1).endsWith(`-FilePath dotagents.cmd -ArgumentList 'host','"\\\\.\\pipe\\dotagents-sidebar-a b-p1-x"'`));
});
