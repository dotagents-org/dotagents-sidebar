import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import { EMPTY } from "../../src/sessions/sessions.js";
import { readRecords } from "../../src/sessions/history.js";
import { openWorkspaceSession } from "../../src/sessions/actions.js";
import { workspaces } from "../../src/sessions/workspaces.js";

function record(id, cwd, day, running = false) {
  return { id, cwd, started: "2026-01-01", ended: "2026-01-0" + day, agent: "claude", accounts: [], running, side: "WSL" };
}

test("current roots come first, other folders and both lists follow the latest activity", () => {
  const groups = workspaces([
    record("a", "/project/sub", 1), record("b", "/project-old", 2), record("c", "/other/./", 3, true),
    record("d", "/other/x/..", 5), record("e", "/other", 4, true), record("f", "/other", 2),
    record("g", "/project/nested/src", 2), record("h", "/project-old", 6),
    record("a", "/project/sub", 1), record("missing", null, 8), record("relative", "relative", 9),
  ], ["/project/", "/project/nested"], undefined, [], path.posix);
  assert.deepEqual(groups.map((g) => [g.folder, g.name, g.current]), [
    ["/project/nested", "nested", true], ["/project", "project", true],
    ["/project-old", "project-old", false], ["/other", "other", false],
  ]);
  assert.deepEqual(groups[1].recent.map((r) => r.id), ["a"]);
  assert.deepEqual(groups[3].running.map((r) => r.id), ["e", "c"]);
  assert.deepEqual(groups[3].recent.map((r) => r.id), ["d", "f"]);
});

test("peer folders resolve on this side and local pending rollouts stay hidden", () => {
  const peer = { ...record("peer", "C:\\Work\\app", 3, true), side: "Windows", agent: "codex" };
  const local = { ...record("local", "/mnt/c/Work/app", 1), agent: "codex" };
  const [group] = workspaces([local, peer], ["/mnt/c/Work"], "Windows", [{ cwd: local.cwd, startedAt: 1 }], path.posix);
  assert.equal(group.current, true);
  assert.equal(group.running[0].remote, "Windows");
  assert.deepEqual(group.recent, []);
  const windows = workspaces([peer, record("other", "/mnt/c/work/app/", 1)], [], "WSL", [], path.win32);
  assert.equal(windows.length, 1);
  assert.equal(windows[0].folder, "C:\\Work\\app");
  assert.equal(windows[0].recent[0].remote, "WSL");
});

test("both copies remain visible and a WSL folder resolves through its transcript share", () => {
  const remote = { ...record("a", "/home/dev/app", 3, true), file: "\\\\wsl.localhost\\Ubuntu\\home\\dev\\file" };
  const [here, there] = workspaces([remote, { ...record("a", "C:\\app", 2), side: "Windows" }], ["c:\\APP"], "WSL", [], path.win32);
  assert.equal(here.current, true);
  assert.equal(here.recent.length, 1);
  assert.equal(there.folder, "\\\\wsl.localhost\\Ubuntu\\home\\dev\\app");
  assert.equal(there.running.length, 1);
  assert.equal(JSON.stringify(there).includes("file"), false);
});

test("the overview requests all workspaces and disappears against an older core", async () => {
  const client = { async call(...args) {
    assert.deepEqual(args, ["GET", "/api/sessions?all=1", undefined, { timeout: 90_000 }]);
    return { status: 404, ok: false };
  } };
  assert.equal(await readRecords(client, "all=1"), null);
});

test("a click opens only a listed folder in another window, or resumes and selects the local session once", async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "sidebar-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const other = path.dirname(folder);
  const calls = [];
  const vscode = {
    commands: { executeCommand: (...args) => calls.push(args) }, Uri: { file: (dir) => dir },
    window: { showWarningMessage: (why) => calls.push(why) },
  };
  const view = {
    state: EMPTY, working: new Set(), told() {},
    groups: workspaces([record("a", folder, 2), record("b", other, 1, true)], [folder], undefined, []),
    open(next) { this.state = next(); },
    update(next, show) { calls.push([next.active, show]); this.state = next; },
  };
  const click = (dir, conversation) => openWorkspaceSession(vscode, view, { folder: dir, conversation, provider: "claude", side: "WSL" });
  await click(other, "a");
  await click(other, "b");
  assert.deepEqual(calls, [["vscode.openFolder", other, { forceNewWindow: true }]]);
  view.working.add("a");
  await click(folder, "a");
  assert.equal(view.state, EMPTY);
  view.working.clear();
  await click(folder, "a");
  await click(folder, "a");
  assert.equal(view.state.sessions.length, 1);
  assert.equal(view.state.sessions[0].conversation, "a");
  assert.deepEqual(calls[1], [view.state.active, true]);
});

test("a hook moving from a to b frees a to resume and keeps b active on its own row", async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "sidebar-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const view = {
    state: { ...EMPTY, next: 2, sessions: [{ id: "s1", conversation: "a" }] },
    working: new Set(), told: (id) => id === "s1" ? { conversation: "b" } : undefined,
    groups: workspaces([record("a", folder, 1), record("b", folder, 2, true)], [folder], undefined, []),
    open(next) { this.state = next(); },
    update(next) { this.state = next; },
  };
  const click = (conversation) => openWorkspaceSession({}, view, { folder, conversation, provider: "claude", side: "WSL" });
  await click("a");
  assert.deepEqual(view.state.sessions.map((s) => s.conversation), ["b", "a"]);
  await click("b");
  assert.equal(view.state.active, "s1");
});

test("a peer copy warns even if the same conversation is open locally", async () => {
  const folder = "/mnt/c/app";
  const peer = { ...record("a", "C:\\app", 2), side: "Windows" };
  const view = {
    state: { ...EMPTY, sessions: [{ id: "s1", conversation: "a" }] }, working: new Set(),
    groups: workspaces([record("a", folder, 1), peer], [folder], "Windows", [], path.posix),
    told() {},
  };
  const warnings = [];
  const vscode = { window: { showWarningMessage: (message) => warnings.push(message) } };
  await openWorkspaceSession(vscode, view, { folder, conversation: "a", provider: "claude", side: "Windows" });
  assert.match(warnings[0], /Windows/);
});
