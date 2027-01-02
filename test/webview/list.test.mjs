import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import vm from "node:vm";
import agentRecent from "../../src/shared/recent.js";

function element() {
  return {
    children: [], style: { setProperty() {} }, dataset: {}, classList: { toggle() {}, add() {}, remove() {} },
    get lastElementChild() { return this.children.at(-1); },
    get childElementCount() { return this.children.length; },
    prepend(...nodes) { this.children.unshift(...nodes); },
    append(...nodes) { this.children.push(...nodes); },
    replaceChildren(...nodes) { this.children = nodes; },
    setAttribute(key, value) { this[key] = value; },
    getAttribute(key) { return this[key]; },
    addEventListener(type, fn) { this[type] = fn; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
  };
}

test("the list resumes a recent conversation and keeps the process dot and session menu on its new row", () => {
  const list = element();
  const messages = [];
  const window = { ...element(), removeEventListener() {} };
  const timers = [];
  const context = vm.createContext({
    document: { createElement: element, body: element() }, window, agentRecent,
    setInterval() {}, clearInterval() {}, setTimeout(fn) { timers.push(fn); },
  });
  vm.runInContext(fs.readFileSync(new URL("../../webview/terminals/list.js", import.meta.url), "utf8"), context);
  const state = { sessions: [], active: null };
  const view = vm.runInContext("agentList", context).create({
    element: list, state: () => state, colors: {},
    kind: () => ({ name: "Codex" }), label: (s) => s.title, post: (msg) => messages.push({ ...msg }),
  });
  const row = { id: "conversation", provider: "codex", title: "Review", accounts: [], running: false };
  view.history(undefined, false);
  const [heading, sessions, section] = list.children;
  const [recentHead, rows] = section.children;
  assert.equal(section.hidden, true);
  assert.equal(heading.children[0]["aria-label"], "Sessions");
  view.history([row], false);
  assert.equal(section.hidden, false);
  assert.equal(rows.children.length, 0);
  assert.equal(recentHead.children[0]["aria-label"], "Recent");
  recentHead.children[0].click();
  const recent = rows.children[0];
  assert.match(recent["aria-label"], /Review, Codex, Ended/);
  const menu = JSON.parse(recent.dataset.vscodeContext);
  assert.equal(menu.webviewSection, "recent");
  assert.equal(menu.agentSession, true);
  assert.equal(menu.conversation, row.id);
  recent.click();
  view.working([row.id]);
  assert.equal(rows.children[0]["aria-busy"], "true");
  assert.equal(rows.children[0].disabled, true);
  view.working([]);
  assert.equal(rows.children[0].disabled, false);
  assert.deepEqual(messages, [{ type: "recentOpen", open: true }, { type: "resumeRecent", conversation: row.id }]);

  state.active = "s1";
  state.sessions.push({ id: "s1", group: "s1", conversation: row.id });
  view.restore(["s1"]);
  view.render();
  const [open] = sessions.children;
  assert.equal(heading.children[0]["aria-expanded"], "true");
  assert.equal(recentHead.children[0]["aria-expanded"], "true");
  assert.equal(rows.children.length, 0);
  assert.match(open["aria-label"], /Review, Codex, Running/);
  assert.equal(JSON.parse(open.dataset.vscodeContext).sessionId, "s1");
  assert.equal(open.children[0].children.at(-1).className, "dot running");
  list.pointerdown({ button: 0, pointerId: 1, target: { closest: () => open } });
  view.running("s1", false);
  assert.equal(sessions.children[0], open);
  window.pointerup({ pointerId: 1 });
  assert.equal(sessions.children[0], open);
  assert.equal(timers.length, 1);
  timers.shift()();
  assert.equal(sessions.children[0].children[0].children.at(-1).className, "dot");
  assert.equal(heading.children[1].className, "chevron");
  heading.children[0].click();
  assert.deepEqual(messages.at(-1), { type: "sessionsOpen", open: false });
  assert.equal(heading.children[0]["aria-expanded"], "false");
  assert.equal(sessions.children.length, 0);
  view.restore(["s1"], false);
  view.render();
  assert.equal(sessions.children.length, 0);
});

test("an open session's row takes the keyboard: Enter and Space open it, other keys pass", () => {
  const list = element();
  const context = vm.createContext({
    document: { createElement: element, body: element() }, window: { ...element(), removeEventListener() {} }, agentRecent,
    setInterval() {}, clearInterval() {}, setTimeout() {},
  });
  vm.runInContext(fs.readFileSync(new URL("../../webview/terminals/list.js", import.meta.url), "utf8"), context);
  const state = { sessions: [{ id: "s1", name: "Claude Code", group: "s1" }], active: "s1" };
  const opened = [];
  const view = vm.runInContext("agentList", context).create({
    element: list, state: () => state, colors: {},
    kind: () => ({ name: "Claude Code" }), label: (s) => s.name, activate: (s) => opened.push(s.id), post() {},
  });
  view.render();
  const row = list.children[1].children[0];
  assert.equal(row.tabIndex, 0);
  for (const key of ["Enter", " ", "a"]) row.keydown({ key, preventDefault() {} });
  assert.deepEqual(opened, ["s1", "s1"]);
});

test("a child's row says how its task is going while it runs", () => {
  const list = element();
  const context = vm.createContext({ document: { createElement: element, body: element() }, window: element(), agentRecent, setInterval() {}, clearInterval() {}, setTimeout() {} });
  vm.runInContext(fs.readFileSync(new URL("../../webview/terminals/list.js", import.meta.url), "utf8"), context);
  const session = { id: "agent-a", group: "s1", title: "Review", parent: "s1", task: "working" };
  const view = vm.runInContext("agentList", context).create({ element: list, state: () => ({ sessions: [session], active: null }), colors: {}, kind: () => ({ name: "Codex" }), label: (s) => s.title, post() {} });
  const label = () => list.children[1].children[0]["aria-label"];
  view.running("agent-a", true);
  assert.match(label(), /Working…$/);
  session.task = "done";
  view.running("agent-a", true);
  assert.match(label(), /Done$/);
  view.waiting("agent-a", "permission");
  assert.match(label(), /Waiting for you$/, "before what its task says");
  view.waiting("agent-a", null);
  assert.match(label(), /Done$/);
  view.waiting("agent-a", "question");
  view.running("agent-a", false);
  assert.match(label(), /Ended$/);
  view.running("agent-a", true);
  assert.match(label(), /Done$/, "started again, it waits for nobody");
  delete session.parent, delete session.task;
  view.restore(["agent-a"], true, { "agent-a": "auth" });
  view.render();
  assert.match(label(), /Waiting for you$/, "any session, also after a reload");
});

test("the sessions another one opened go under it, whatever the order, and are not dragged", () => {
  const list = element();
  const body = element();
  const classes = (el, added = new Set()) => Object.assign(el, { added, classList: { toggle: (c, on) => on && added.add(c), add: (...c) => c.forEach((x) => added.add(x)), remove() {} } });
  const context = vm.createContext({ document: { createElement: () => classes(element()), body }, window: element(), agentRecent, setInterval() {}, clearInterval() {}, setTimeout() {} });
  vm.runInContext(fs.readFileSync(new URL("../../webview/terminals/list.js", import.meta.url), "utf8"), context);
  const sessions = [
    { id: "s1", group: "s1", name: "Mother" },
    { id: "a", group: "s1", name: "First", parent: "s1" }, // open beside it
    { id: "s2", group: "s2", name: "Other" },
    { id: "b", group: "b", name: "Second", parent: "s1" }, // minimized
    { id: "c", group: "c", name: "Left", parent: "gone" },
  ];
  const view = vm.runInContext("agentList", context).create({ element: list, state: () => ({ sessions, active: "s1" }), colors: {}, kind: () => ({ name: "Codex" }), label: (s) => s.name, post() {} });
  view.render();
  const rows = list.children[1].children;
  assert.deepEqual(rows.map((r) => r.dataset.session), ["s1", "a", "b", "s2", "c"]);
  assert.deepEqual(rows.map((r) => [...r.added].filter((c) => /child|group|mother/.test(c))), [["mother"], ["child"], ["child", "child-last"], [], []]);
  assert.match(rows[1]["aria-label"], /opened by Mother$/);
  let drags = 0;
  context.window.addEventListener = () => drags++;
  list.pointerdown({ button: 0, pointerId: 1, target: { closest: () => rows[1] } });
  assert.equal(drags, 0);
  list.pointerdown({ button: 0, pointerId: 1, target: { closest: () => rows[0] } });
  assert.ok(drags > 0);
});
