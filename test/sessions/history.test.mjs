import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { historyOf, readHistory, excludePending, resume } from "../../src/sessions/history.js";
import recent from "../../src/shared/recent.js";
import { EMPTY, restore } from "../../src/sessions/sessions.js";
import { agentOf, conversationArgs } from "../../src/sessions/agent.js";

const { available, age } = recent;
const record = { id: "a", agent: "claude", title: "First", accounts: [{ uuid: "private", label: "work (a@example.org)" }], started: "2026-01-01", ended: null, running: false };

test("the newest activity wins, including across sides, with unknown dates last", () => {
  const history = historyOf([record, { ...record, id: "b", started: null }, { ...record, ended: "2026-01-03" }, { ...record, id: "c", started: "2026-01-02" }]);
  assert.deepEqual(available(history, []).map((s) => s.id), ["a", "c", "b"]);
  assert.deepEqual(available(history, [{ id: "c", conversation: "a" }]).map((s) => s.id), ["c", "b"]);
  assert.deepEqual(history[0].accounts, ["work"]);
});

test("the workspace path is encoded and an old or incompatible server gives no section", async () => {
  const client = (ok, apiVersion) => ({
    async call(method, route, body, options) {
      assert.equal(options.timeout, 90_000);
      assert.equal(method, "GET");
      assert.equal(route, "/api/sessions?under=%2Fa%20%23%26");
      return { ok, status: ok ? 200 : 404, json: { apiVersion, sessions: [record] } };
    },
  });
  assert.equal(await readHistory(client(false, 3), "/a #&"), null);
  assert.equal(await readHistory(client(true, 4), "/a #&"), null);
  assert.deepEqual(await readHistory(client(true, 3), "/a #&"), historyOf([record]));
});

test("only a listed conversation opens, once, with a confirmed id even after restore", () => {
  for (const agent of ["claude", "codex"]) {
    const history = historyOf([{ ...record, agent }, { ...record, id: "--help" }]);
    assert.equal(resume(EMPTY, history, "--help"), EMPTY);
    const state = restore(resume(EMPTY, history, "a", "/project"));
    const [session] = state.sessions;
    assert.equal(session.id, state.active);
    assert.equal(session.guessed, false);
    assert.equal(session.resumeCwd, undefined);
    assert.deepEqual(conversationArgs(agentOf(session), session.conversation, true), [agent === "claude" ? "--resume" : "resume", "a"]);
    assert.equal(resume(state, history, "a"), state);
  }
});

test("an open local conversation does not suppress the warning for its peer copy", () => {
  const state = { ...EMPTY, sessions: [{ conversation: "a" }] };
  const peer = { ...record, side: "Windows" };
  assert.throws(() => resume(state, historyOf([peer], "Windows"), "a"), /Resume this conversation on Windows/);
  assert.throws(() => resume(state, historyOf([{ ...peer, running: true }], "Windows"), "a"), /running on Windows/);
});

test("a running conversation stays visible but cannot be resumed", () => {
  for (const side of ["WSL", "Windows"]) {
    const history = historyOf([{ ...record, side, running: true }], "Windows");
    assert.equal(available(history, [])[0].running, true);
    assert.throws(() => resume(EMPTY, history, "a"), side === "Windows" ? /running on Windows/ : /another window or terminal/);
  }
});

test("pending Codex sessions hide only local rollouts started in their folder since launch", () => {
  const rollout = { ...record, agent: "codex", cwd: "/project" };
  const rows = historyOf([rollout, { ...rollout, id: "other", cwd: "/other" }, { ...rollout, id: "peer", side: "Windows" },
    { ...rollout, id: "older", started: "2025-12-31", ended: "2026-01-02" }, { ...rollout, id: "claude", agent: "claude" }], "Windows");
  const pending = [{ cwd: "/project", startedAt: Date.parse(record.started) }];
  assert.deepEqual(excludePending(rows, pending).map((row) => row.id), ["older", "other", "peer", "claude"]);
});

test("age rounds down and tolerates missing dates and clock skew", () => {
  assert.equal(age(0, 1000), "");
  for (const [minutes, label] of [[-1, "now"], [0.9, "now"], [1, "1 min"], [59, "59 min"], [60, "1 h"], [1440, "1 d"]]) {
    assert.equal(age(1000, 1000 + minutes * 60000), label);
  }
});

test("resume prefers a local copy and checks its directory inside the workspace", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "sidebar-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const cwd = path.join(root, "sub");
  fs.mkdirSync(cwd);
  const peer = { ...record, side: "Windows", ended: "2026-03-01" };
  const history = historyOf([peer, { ...record, cwd, side: "WSL" }], "Windows");
  assert.equal(resume(EMPTY, history, "a", root).sessions[0].resumeCwd, cwd);
  assert.throws(() => resume(EMPTY, historyOf([peer], "Windows"), "a", root), /Windows/);
  assert.throws(() => resume(EMPTY, historyOf([{ ...record, cwd: os.tmpdir() }]), "a", root), /folder/);
});

test("a transient error can be retried instead of hiding the section", async () => {
  await assert.rejects(readHistory({ call: async () => ({ ok: false, status: 500 }) }, "/project"));
});

test("the transcript takes precedence over the local slot and shared accounts stay visible", () => {
  const usage = {
    sides: ["WSL", "Windows"],
    slots: { claude: { WSL: "work" }, chatgpt: { WSL: "home", Windows: "work" } },
    profiles: [
      { name: "work", provider: "claude", color: "#123456" },
      { name: "work", provider: "chatgpt", color: "#abcdef" },
      { name: "home", provider: "chatgpt", color: "#555555" },
    ],
  };
  const codex = { provider: "codex" };
  assert.equal(recent.account({}, undefined, usage, true).color, "#123456");
  assert.equal(recent.account(codex, undefined, usage, true).name, "home");
  assert.deepEqual(recent.account(codex, { accounts: ["work", "home"] }, usage, true), { name: "work, home", color: "#abcdef", who: "work" });
  assert.equal(recent.account(codex, { accounts: [] }, usage, false).name, "");
  assert.equal(recent.account({ kind: "terminal" }, undefined, usage, true).name, "");
  assert.equal(recent.account(codex, { accounts: ["former"] }, undefined, false).name, "former");
});
