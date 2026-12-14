import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import vm from "node:vm";
import agentRecent from "../../src/shared/recent.js";

function element() {
  return {
    children: [], style: {}, dataset: {}, classList: { toggle() {}, add() {}, remove() {} },
    append(...nodes) { this.children.push(...nodes); },
    replaceChildren(...nodes) { this.children = nodes; },
    setAttribute(key, value) { this[key] = value; },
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
    element: list, state: () => state, theme: {}, accountsShown: () => false,
    kind: () => ({ name: "Codex" }), label: (s) => s.title, post: (msg) => messages.push({ ...msg }),
  });
  const row = { id: "conversation", provider: "codex", title: "Review", accounts: [], running: false };
  view.history(undefined, false);
  assert.equal(list.children.length, 0);
  view.history([row], false);
  assert.equal(list.children[0].children.length, 1);
  list.children[0].children[0].click();
  const recent = list.children[0].children[1];
  assert.match(recent.title, /Review · Codex · Ended/);
  const menu = JSON.parse(recent.dataset.vscodeContext);
  assert.equal(menu.webviewSection, "recent");
  assert.equal(menu.conversation, row.id);
  recent.click();
  view.working([row.id]);
  assert.equal(list.children[0].children[1]["aria-busy"], "true");
  assert.equal(list.children[0].children[1].disabled, true);
  view.working([]);
  assert.equal(list.children[0].children[1].disabled, false);
  assert.deepEqual(messages, [{ type: "recentOpen", open: true }, { type: "resumeRecent", conversation: row.id }]);

  state.active = "s1";
  state.sessions.push({ id: "s1", group: "s1", conversation: row.id });
  view.restore(["s1"]);
  view.render();
  const [open, section] = list.children;
  assert.equal(section.children.length, 1);
  assert.match(open.title, /Review · Codex · Running/);
  assert.equal(JSON.parse(open.dataset.vscodeContext).sessionId, "s1");
  assert.equal(open.children[0].children.at(-1).className, "dot running");
  list.pointerdown({ button: 0, pointerId: 1, target: { closest: () => open } });
  view.running("s1", false);
  let changes = 0;
  const changed = () => changes++;
  view.usage({ profiles: [] }, changed);
  view.usage({ profiles: [] }, changed);
  assert.equal(changes, 1);
  assert.equal(list.children[0], open);
  window.pointerup({ pointerId: 1 });
  assert.equal(list.children[0], open);
  assert.equal(timers.length, 1);
  timers.shift()();
  assert.equal(list.children[0].children[0].children.at(-1).className, "dot");
});
