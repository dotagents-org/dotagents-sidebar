import assert from "node:assert/strict";
import test from "node:test";
import { sessionAction } from "../../src/sessions/actions.js";
import { historyOf } from "../../src/sessions/history.js";

const open = { webviewSection: "session", sessionId: "s1", conversation: "local" };
const recent = { webviewSection: "recent", conversation: "other", provider: "codex", side: "Windows" };

function fixture() {
  const calls = [];
  const session = { id: "s1", conversation: "local" };
  const vscode = {
    workspace: { workspaceFolders: [{ uri: { scheme: "file", fsPath: "/work" } }] },
    Uri: { file: (path) => path },
    window: {
      async showWarningMessage(...args) { calls.push(args); return args[2]; },
      async showInformationMessage(...args) { calls.push(args); return args[1]; },
      showTextDocument(uri) { calls.push(uri); },
    },
  };
  const client = {
    async call(...args) {
      calls.push(args);
      return { ok: true, json: { apiVersion: 3, ok: true, path: "/work/.artifacts/sessions/other.md" } };
    },
  };
  const view = {
    hostClient: { waitForStop: () => Promise.resolve() },
    working: new Set(),
    accounts: { api: { client, message: () => ({ data: { sides: ["WSL", "Windows"] } }) } },
    state: { sessions: [session] },
    session: (id) => view.state.sessions.find((s) => s.id === id),
    history: historyOf([{ id: "other", side: "Windows", agent: "codex", accounts: [] }], "Windows"),
    told: () => undefined,
    post: ({ ids }) => calls.push(ids),
    close: (id) => calls.push(id),
    refreshHistory: () => calls.push("refresh"),
  };
  return { run: (action, menu) => sessionAction(vscode, view, action, menu), calls, client, session, view, vscode };
}

test("archiving a recent peer copy keeps the conversation and offers its file without confirmation", async () => {
  const { run, calls, view } = fixture();
  await run("archive", recent);
  assert.deepEqual(calls[0], ["other"]);
  assert.deepEqual(calls[1], ["POST", "/api/sessions/archive", { id: "other", agent: "codex", side: "Windows", under: "/work" }, { timeout: 150_000 }]);
  assert.match(calls[2][0], /other.md/);
  assert.deepEqual(calls.slice(3), [[], "refresh", "/work/.artifacts/sessions/other.md"]);
  assert.equal(view.history.length, 1);
});

test("deleting confirms, closes the selected session first and reports the core refusal", async () => {
  const { run, calls, client, view } = fixture();
  const stopped = Promise.withResolvers();
  view.hostClient.waitForStop = (id) => {
    assert.equal(id, "s1");
    return stopped.promise;
  };
  client.call = async (...args) => {
    calls.push(args);
    return { ok: false, status: 409, json: { apiVersion: 3, ok: false, detail: "still running" } };
  };
  const deleting = run("delete", open);
  await new Promise(setImmediate);
  assert.deepEqual(calls.slice(1), [["local"], "s1"]);
  stopped.resolve();
  await deleting;
  assert.equal(calls[0][1].modal, true);
  assert.match(calls[0][0], /forever/);
  assert.deepEqual(calls.slice(1), [
    ["local"], "s1", ["POST", "/api/sessions/delete", { id: "local", agent: "claude", side: "WSL" }, { timeout: 150_000 }],
    ["The session was closed, but the conversation is still running. Try Delete Session again from Recent after it stops."], [], "refresh",
  ]);
});

test("cancellation, stale menu selections and unknown conversations cannot close or delete a session", async () => {
  const { run, calls, session, vscode, view } = fixture();
  vscode.window.showWarningMessage = async () => undefined;
  await run("delete", open);
  session.conversation = undefined;
  await run("delete", open);
  view.history[0].side = "WSL";
  await run("delete", recent);
  session.conversation = "local";
  vscode.window.showWarningMessage = async () => {
    session.conversation = "changed";
    return "Delete Session";
  };
  await run("delete", open);
  assert.deepEqual(calls, []);
});

test("a hook reporting /resume during confirmation replaces the remembered id and cancels the delete", async () => {
  const { run, calls, view } = fixture();
  view.told = () => calls.length ? { conversation: "new" } : undefined;
  view.update = (state) => { view.state = state; };
  await run("delete", open);
  assert.equal(view.session("s1").conversation, "new");
  assert.match(calls[1][0], /changed/);
  assert.equal(calls.length, 2);
});

test("a failed request releases the row and a recent menu cannot close an unrelated open session", async () => {
  const { run, calls, client, view } = fixture();
  client.call = async () => { throw new Error("offline"); };
  await run("delete", { ...recent, sessionId: "s1" });
  assert.deepEqual(calls.slice(1), [["other"], ["offline"], [], "refresh"]);
  assert.equal(view.working.size, 0);
});

test("without a peer, open sessions use the transcript's side or omit it until listed", async () => {
  const { run, calls, view } = fixture();
  view.accounts.api.message = () => ({ data: { sides: ["this machine"] } });
  await run("archive", open);
  assert.deepEqual(calls[1][2], { id: "local", agent: "claude", under: "/work" });
  view.history = historyOf([{ id: "local", side: "Linux", agent: "claude", accounts: [] }]);
  calls.length = 0;
  await run("archive", open);
  assert.equal(calls[1][2].side, "Linux");
});

test("a successful delete invalidates the selected copy before releasing the row", async () => {
  const { run, calls, view } = fixture();
  view.forgetConversation = (target) => calls.push(target);
  await run("delete", recent);
  assert.deepEqual(calls.slice(-3), [{ id: "other", agent: "codex", side: "Windows" }, [], "refresh"]);
});
