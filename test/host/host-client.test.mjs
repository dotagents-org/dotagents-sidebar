import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

const require = createRequire(import.meta.url);
const { HostClient, PROTOCOL, startCommand } = require("../../src/host/host-client.js");

// A stand-in for dotagents' host, on a temporary socket, that speaks enough of the protocol: it
// greets, answers snapshots and kills, and records what it gets. Everything is closed at the end.
const servers = [];
const clients = [];
const folders = [];
after(async () => {
  clients.forEach((c) => c.close());
  for (const s of servers) await s.close();
  folders.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true }));
});

const tmp = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agents-host-client-"));
  folders.push(dir);
  return dir;
};
let pipes = 0;
const socketIn = (dir) => (process.platform === "win32" ? `\\\\.\\pipe\\dotagents-client-test-${process.pid}-${pipes++}` : path.join(dir, "host.sock"));
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const endpoint = (state, socket) => fs.writeFileSync(path.join(state, "host.json"), JSON.stringify({ socket, pid: 1, protocol: PROTOCOL, version: "test" }));

// `answers` stands in for a host that greets in another protocol; `behind`, for output sent in the same
// write as a snapshot; `hangUp`, for a host that closes on a greeting.
async function standIn(state, { protocol = PROTOCOL, answers = protocol, sessions = {}, behind, hangUp } = {}) {
  const socket = socketIn(state);
  const got = [];
  const conns = new Set();
  let connections = 0;
  let silent = false;
  const server = net.createServer((conn) => {
    connections++;
    conns.add(conn);
    conn.on("close", () => conns.delete(conn));
    let buffer = "";
    conn.on("data", (d) => {
      buffer += d;
      let end;
      while ((end = buffer.indexOf("\n")) >= 0) {
        const msg = JSON.parse(buffer.slice(0, end));
        buffer = buffer.slice(end + 1);
        got.push(msg);
        const reply = (m) => conn.write(JSON.stringify(m) + "\n");
        if (msg.type === "hello" && hangUp) conn.destroy();
        else if (msg.type === "hello") reply(msg.protocol === protocol ? { type: "hello", protocol: answers, version: "test", capabilities: [] } : { type: "refused", protocol, version: "test", reason: "no" });
        if (msg.type === "snapshot" && !silent) conn.write([{ type: "snapshot", sessions }, ...(behind ? [behind] : [])].map((m) => JSON.stringify(m) + "\n").join(""));
        if (msg.type === "kill") reply({ type: "stopped", id: msg.id });
      }
    });
  });
  await new Promise((resolve) => server.listen(socket, resolve));
  endpoint(state, socket);
  const handle = {
    got,
    socket,
    connections: () => connections,
    silence: () => (silent = true),
    say: (m) => conns.forEach((c) => c.write(JSON.stringify(m) + "\n")),
    close: () => new Promise((resolve) => (conns.forEach((c) => c.destroy()), server.close(resolve))),
  };
  servers.push(handle);
  return handle;
}

// A client for the window "w1" whose dotagents state is `state`; it never starts a host unless told how
function make(state, { start = () => [process.execPath, ["-e", "process.exit(1)"], { stdio: "ignore" }] } = {}) {
  const got = [];
  const lost = [];
  const logged = [];
  const client = new HostClient({ where: () => ({ owner: "w1", state }), onMessage: (msg) => got.push(msg), onLost: () => lost.push(true), log: (t) => logged.push(t), start });
  clients.push(client);
  return { client, got, lost, logged };
}

test("the client finds the host in host.json and greets it as its window, in its protocol", async () => {
  const state = tmp();
  const host = await standIn(state);
  const { client } = make(state);
  await client.send({ type: "input", id: "s1", data: "x" });
  await wait(30);
  assert.deepEqual(host.got[0], { type: "hello", protocol: PROTOCOL, owner: "w1" });
  assert.deepEqual(host.got[1], { type: "input", id: "s1", data: "x" });
});

test("two sends at once share one connection to the host", async () => {
  const state = tmp();
  const host = await standIn(state);
  const { client } = make(state);
  await Promise.all([client.send({ type: "input", id: "a", data: "1" }), client.send({ type: "input", id: "b", data: "2" })]);
  await wait(50);
  assert.equal(host.connections(), 1);
  assert.deepEqual(host.got.filter((m) => m.type === "input").map((m) => m.id), ["a", "b"]);
});

test("snapshot asks for the end of the history, returns the host's sessions, and its reply is not passed to onMessage", async () => {
  const state = tmp();
  const host = await standIn(state, { sessions: { s1: { screen: "x", running: true } } });
  const { client, got } = make(state);
  assert.deepEqual(Object.keys(await client.snapshot(100)), ["s1"]);
  assert.deepEqual(host.got.at(-1), { type: "snapshot", scrollback: 100 });
  assert.equal(got.some((m) => m.type === "snapshot"), false);
});

test("output that comes right behind a snapshot reaches onMessage after whoever asked has drawn it", async () => {
  const state = tmp();
  await standIn(state, { sessions: { s1: { screen: "x", running: true } }, behind: { type: "output", id: "s1", data: "after" } });
  const { client, got } = make(state);
  await client.snapshot();
  got.push("drawn"); // what the extension does right after the snapshot: the page draws the screens
  for (let i = 0; i < 100 && got.length < 2; i++) await wait(10);
  assert.deepEqual(got, ["drawn", { type: "output", id: "s1", data: "after" }]);
});

test("a host that greets back in another protocol is refused too", async () => {
  const state = tmp();
  await standIn(state, { answers: PROTOCOL + 1 });
  const { client } = make(state);
  await assert.rejects(client.connect(), /dotagents is newer than this extension/);
});

test("a host that closes the connection while greeting is given up at once, not after the greeting's wait", async () => {
  const state = tmp();
  await standIn(state, { hangUp: true });
  const { client } = make(state);
  const t0 = Date.now();
  await assert.rejects(client.connect(), /did not start/);
  assert.ok(Date.now() - t0 < 2500, `took ${Date.now() - t0} ms`);
});

test("kill acknowledges the stop the host reports", async () => {
  const state = tmp();
  await standIn(state);
  const { client } = make(state);
  const pending = client.waitForStop("s1");
  await client.send({ type: "kill", id: "s1" });
  await pending;
});

test("a missing stop acknowledgement delays deletion for at most five seconds", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { client } = make(tmp());
  let stopped = false;
  const pending = client.waitForStop("s1").then(() => { stopped = true; });
  t.mock.timers.tick(4999);
  await Promise.resolve();
  assert.equal(stopped, false);
  t.mock.timers.tick(1);
  await pending;
});

test("a message that is not a snapshot reaches onMessage", async () => {
  const state = tmp();
  const host = await standIn(state);
  const { client, got } = make(state);
  await client.connect();
  host.say({ type: "output", id: "s1", data: "hello" });
  for (let i = 0; i < 100 && !got.length; i++) await wait(10);
  assert.deepEqual(got, [{ type: "output", id: "s1", data: "hello" }]);
});

test("losing the host calls onLost once and resolves a pending snapshot with null", async () => {
  const state = tmp();
  const host = await standIn(state);
  host.silence(); // a reply that never comes: the pending snapshot is resolved by the loss
  const { client, lost } = make(state);
  await client.connect();
  const pending = client.snapshot();
  await wait(20);
  await host.close();
  assert.equal(await pending, null);
  await wait(20);
  assert.equal(lost.length, 1);
  assert.equal(client.ready, undefined); // the next send reaches for a host again
});

test("after close, losing the host does not call onLost", async () => {
  const state = tmp();
  const host = await standIn(state);
  const { client, lost } = make(state);
  await client.connect();
  client.close();
  await host.close();
  await wait(50);
  assert.deepEqual(lost, []);
});

test("a host of another protocol is refused with what to do, and none is started", async () => {
  const state = tmp();
  await standIn(state, { protocol: PROTOCOL - 1 });
  let started = 0;
  const { client, lost } = make(state, { start: () => (started++, [process.execPath, ["-e", ""], { stdio: "ignore" }]) });
  await assert.rejects(client.send({ type: "input", id: "s1", data: "x" }), /dotagents is older than this extension: run dotagents update/);
  assert.equal(started, 0);
  await wait(30);
  assert.deepEqual(lost, [], "a connection refused at the greeting is not a lost host");
});

test("with no host answering, the client starts dotagents host and greets it once it is up", async () => {
  const state = tmp();
  const socket = socketIn(state);
  endpoint(state, socket); // left behind by a host that is gone
  // The stand-in for `dotagents host`: listens, writes host.json, greets, and exits when its client leaves
  const script = `
    const net = require("net"), fs = require("fs"), path = require("path");
    const [socket, state, protocol] = process.argv.slice(1);
    net.createServer((c) => {
      c.on("data", (d) => { for (const line of String(d).split("\\n").filter(Boolean)) if (JSON.parse(line).type === "hello") c.write(JSON.stringify({ type: "hello", protocol: Number(protocol), version: "t", capabilities: [] }) + "\\n"); });
      c.on("close", () => process.exit(0));
    }).listen(socket, () => fs.writeFileSync(path.join(state, "host.json"), JSON.stringify({ socket, pid: process.pid, protocol: Number(protocol), version: "t" })));`;
  const { client, logged } = make(state, { start: () => [process.execPath, ["-e", script, socket, state, String(PROTOCOL)], { detached: true, stdio: "ignore" }] });
  await client.connect();
  assert.deepEqual(logged, ["started dotagents host for w1"]);
});

test("without dotagents on the PATH, the client says to install it, at once", async () => {
  const { client } = make(tmp(), { start: () => ["no-such-dotagents-command", ["host"], { stdio: "ignore" }] });
  const t0 = Date.now();
  await assert.rejects(client.connect(), /isn't installed on this side of the machine/);
  assert.ok(Date.now() - t0 < 2000, `took ${Date.now() - t0} ms`);
});

test("a dotagents that ends without a host (one too old to have it) is told apart at once", async () => {
  const { client } = make(tmp(), { start: () => [process.execPath, ["-e", "process.exit(2)"], { stdio: "ignore" }] });
  const t0 = Date.now();
  await assert.rejects(client.connect(), /dotagents host did not start: run dotagents update/);
  assert.ok(Date.now() - t0 < 2000, `took ${Date.now() - t0} ms`);
});

test("dotagents host is started on its own: detached here, through a hidden Start-Process on Windows", () => {
  assert.deepEqual(startCommand("linux").slice(0, 2), ["dotagents", ["host"]]);
  assert.equal(startCommand("linux")[2].detached, true);
  const [file, args] = startCommand("win32");
  assert.equal(file, "powershell.exe");
  assert.match(args.at(-1), /^Start-Process -WindowStyle Hidden -FilePath dotagents\.cmd -ArgumentList host$/);
});
