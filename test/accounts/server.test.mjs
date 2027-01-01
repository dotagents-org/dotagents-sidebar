import assert from "node:assert/strict";
import childProcess from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

// What startAccounts does with the server of `dotagents start`, seen from outside: a temporary state
// folder with a start.json, a real http server on 127.0.0.1 and a stubbed spawn.
const require = createRequire(import.meta.url);
const accounts = require("../../src/accounts/accounts.js");

const bar = []; // the status bar items, in the order they were added
const fakeVscode = {
  ThemeColor: class { constructor(id) { this.id = id; } },
  StatusBarAlignment: { Right: 2 },
  ProgressLocation: { Notification: 15 },
  MarkdownString: class { constructor(value) { this.value = value; } },
  Uri: { joinPath: (...parts) => parts.join("/") },
  window: {
    createStatusBarItem: (...args) => {
      const item = { args, show() { this.shown = true; }, hide() { this.shown = false; }, dispose() {} };
      bar.push(item);
      return item;
    },
  },
  commands: { registerCommand: () => ({ dispose() {} }) },
};

const usage = { apiVersion: 3, profiles: [], slots: {}, current: {} };

// Runs `fn` with a state folder (a start.json when `server` is given), the spawn calls recorded and
// startAccounts started; the timers it leaves are cleared at the end.
async function withAccounts(server, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dotagents-sidebar-server-"));
  fs.writeFileSync(path.join(dir, "profiles.json"), "{}");
  if (server) fs.writeFileSync(path.join(dir, "start.json"), JSON.stringify(server));
  const saved = { env: process.env.DOTAGENTS_STATE_DIR, spawn: childProcess.spawn };
  const spawned = [];
  process.env.DOTAGENTS_STATE_DIR = dir;
  childProcess.spawn = (file, args, options) => {
    spawned.push({ file, args, options });
    return { on() {}, unref() {} };
  };
  const subscriptions = [];
  bar.length = 0;
  try {
    const api = accounts.startAccounts(fakeVscode, { subscriptions, extensionUri: "ext" });
    await new Promise((r) => setTimeout(r, 100)); // the first refresh
    await fn(api, spawned);
  } finally {
    subscriptions.forEach((s) => s.dispose());
    childProcess.spawn = saved.spawn;
    if (saved.env === undefined) delete process.env.DOTAGENTS_STATE_DIR;
    else process.env.DOTAGENTS_STATE_DIR = saved.env;
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function listen(handler) {
  const requests = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      requests.push({ method: req.method, url: req.url, headers: req.headers, body });
      const [status, json] = handler(req);
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(json));
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { requests, port: server.address().port, close: () => new Promise((r) => server.close(r)) };
}

test("the server is called at the port of start.json, with its token, and nothing is started", async () => {
  const srv = await listen((req) => [200, req.url === "/api/switch" ? { apiVersion: 3, detail: "done", next: "reload" } : usage]);
  try {
    await withAccounts({ port: srv.port, token: "secret", pid: 1 }, async (api, spawned) => {
      const result = await api.act("switch", { profile: "work" });
      assert.deepEqual(result, { ok: true, detail: "done", next: "reload" });
      const get = srv.requests.find((r) => r.url === "/api/usage");
      assert.equal(get.method, "GET");
      assert.equal(get.headers["x-dotagents-token"], "secret");
      assert.equal(get.headers["content-type"], undefined);
      const post = srv.requests.find((r) => r.url === "/api/switch");
      assert.equal(post.method, "POST");
      assert.equal(post.headers["x-dotagents-token"], "secret");
      assert.equal(post.headers["content-type"], "application/json");
      assert.equal(post.body, JSON.stringify({ profile: "work" }));
      assert.deepEqual(spawned, []);
    });
  } finally {
    await srv.close();
  }
});

test("an answer of another apiVersion is refused with the reason, and an error of the core is passed on", async () => {
  let answer = { apiVersion: 2 };
  const srv = await listen((req) => [req.url === "/api/usage" ? 200 : 500, req.url === "/api/usage" ? usage : answer]);
  try {
    await withAccounts({ port: srv.port, token: "t", pid: 1 }, async (api) => {
      assert.match((await api.act("switch", {})).detail, /older than this extension/);
      answer = { apiVersion: 4 };
      assert.match((await api.act("switch", {})).detail, /newer than this extension/);
      answer = { apiVersion: 3, error: "no such profile" };
      assert.deepEqual(await api.act("switch", {}), { ok: false, detail: "no such profile" });
      assert.deepEqual(api.message().type, "usage");
    });
  } finally {
    await srv.close();
  }
});

test("with no server answering, the start is tried once, detached, and the user is told it is starting", async () => {
  await withAccounts(null, async (api, spawned) => {
    assert.deepEqual(await api.act("switch", {}), { ok: false, detail: "Starting the dotagents server..." });
    assert.deepEqual(api.message(), { type: "down", detail: "Starting the dotagents server..." });
    assert.equal(spawned.length, 1); // the refresh and the act are within a minute of each other
    assert.deepEqual(spawned[0], { file: accounts.startCommand(process.platform)[0], args: accounts.startCommand(process.platform)[1], options: accounts.startCommand(process.platform)[2] });
  });
});

test("a server that answers 401 or 403 is not this one: it counts as none answering", async () => {
  const srv = await listen(() => [403, {}]);
  try {
    await withAccounts({ port: srv.port, token: "wrong", pid: 1 }, async (api, spawned) => {
      assert.deepEqual(await api.act("switch", {}), { ok: false, detail: "Starting the dotagents server..." });
      assert.equal(spawned.length, 1);
    });
  } finally {
    await srv.close();
  }
});

test("only the marks of the status bar answer the mouse, each in a color of its own; every part has one priority", async () => {
  const windows = [{ kind: "session", pct: 95 }, { kind: "week", pct: 3 }];
  const srv = await listen(() => [200, { ...usage, profiles: [{ name: "a", provider: "claude", plan: "pro", avatar: "ok", state: "ok", windows }, { name: "b", provider: "chatgpt", plan: "plus", avatar: "ok", state: "ok", windows: [] }] }]);
  try {
    await withAccounts({ port: srv.port, token: "t", pid: 1 }, async () => {
      const shown = bar.filter((i) => i.shown);
      assert.deepEqual(shown.map((i) => [i.text, i.color.id || i.color]), [["$(dotagents-claude)", "#D97757"], ["5h", "descriptionForeground"], ["━━━━━━━━", "charts.red"], ["95%", "charts.red"], ["7d", "descriptionForeground"], ["────────", "disabledForeground"], ["3%", "charts.green"], ["$(dotagents-openai)", "foreground"], ["no data", "descriptionForeground"]]);
      const marks = shown.filter((i) => i.text.startsWith("$("));
      assert.deepEqual(marks.map((i) => [i.command, i.tooltip.value.split(" ")[0], i.accessibilityInformation.label]), [["dotagentsSidebar.showAccounts", "**Claude**", "Claude"], ["dotagentsSidebar.showAccounts", "**ChatGPT**", "ChatGPT"]]);
      assert.ok(shown.filter((i) => !marks.includes(i)).every((i) => i.command === undefined && i.tooltip === undefined));
      assert.ok(shown.every((i) => i.args.at(-1) === 100));
      assert.equal(new Set(shown.map((i) => i.args[0])).size, shown.length, "an id each: VS Code numbers the ones without from zero in each extension host");
      assert.ok(shown.every((i) => typeof i.args[0] === "string" && i.name.startsWith("dotagents: ")));
    });
  } finally {
    await srv.close();
  }
});
