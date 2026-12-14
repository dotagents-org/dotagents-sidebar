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
  let changes = 0;
  const changed = () => changes++;
  view.usage({ profiles: [] }, changed);
  view.usage({ profiles: [] }, changed);
  assert.equal(changes, 1);
  assert.equal(sessions.children[0], open);
  window.pointerup({ pointerId: 1 });
  assert.equal(sessions.children[0], open);
  assert.equal(timers.length, 1);
  timers.shift()();
  assert.equal(sessions.children[0].children[0].children.at(-1).className, "dot");
  heading.children[1].click();
  assert.deepEqual(messages.at(-1), { type: "command", command: "dotagentsSidebar.new" });
  heading.children[0].click();
  assert.deepEqual(messages.at(-1), { type: "sessionsOpen", open: false });
  assert.equal(heading.children[0]["aria-expanded"], "false");
  assert.equal(sessions.children.length, 0);
  view.restore(["s1"], false);
  view.render();
  assert.equal(sessions.children.length, 0);
});

test("Accounts paints running rows immediately and remembers each folder's Recent disclosure", () => {
  const root = element();
  const messages = [];
  const faces = [];
  const context = vm.createContext({
    document: { createElement: element }, agentRecent, setInterval() {},
    window: { dotagentsAvatar: { still: (_, who, color) => faces.push([who, color]) } },
  });
  for (const file of ["terminals/list", "accounts/workspaces"]) {
    vm.runInContext(fs.readFileSync(new URL(`../../webview/${file}.js`, import.meta.url), "utf8"), context);
  }
  const list = vm.runInContext("agentList", context).create({
    element: element(), state: () => ({ sessions: [] }), theme: {}, kind: () => ({ name: "Codex" }),
  });
  list.usage({ profiles: [{ name: "work", provider: "chatgpt", color: "#123456" }] });
  const draw = vm.runInContext("agentWorkspaces", context).create(root, list.conversationButton, (msg) => messages.push({ ...msg }));
  const row = { id: "a", side: "WSL", provider: "codex", accounts: ["work"], running: true };
  const recent = [{ ...row, id: "b", running: false }];
  draw([{ folder: "/one", name: "one", running: [row], recent }, { folder: "/two", name: "two", running: [], recent }]);
  const [heading, live, details] = root.children[0].children;
  assert.deepEqual([heading.textContent, heading.title], ["one", "/one"]);
  assert.deepEqual(faces, [["work", "#123456"]]);
  assert.match(live["aria-label"], /Running/);
  assert.equal(details.open, false);
  details.open = true;
  details.toggle();
  draw();
  assert.equal(root.children[1].children[1].open, false);
  const button = root.children[0].children[2].children[1];
  assert.match(button["aria-label"], /Ended/);
  for (const row of [live, button]) {
    assert.equal(JSON.parse(row.dataset.vscodeContext).preventDefaultContextMenuItems, true);
    let prevented = false;
    row.contextmenu({ preventDefault() { prevented = true; } });
    assert.equal(prevented, true);
  }
  button.click();
  assert.deepEqual(messages, [{ type: "openWorkspaceSession", folder: "/one", conversation: "b", provider: "codex", side: "WSL" }]);
  draw([]);
  assert.equal(root.children.length, 0);
});

test("the account summary updates live usage without changing the session profile or opening the panel", () => {
  const list = element();
  const faces = [];
  const messages = [];
  let opened = 0;
  const context = vm.createContext({
    document: { createElement: element }, agentRecent, setInterval() {},
    ResizeObserver: class { observe() {} },
    window: { dotagentsAvatar: { mount: (_, options) => faces.push(options) } },
  });
  for (const file of ["accounts/usage", "accounts/summary", "terminals/list"]) {
    vm.runInContext(fs.readFileSync(new URL(`../../webview/${file}.js`, import.meta.url), "utf8"), context);
  }
  const view = vm.runInContext("agentList", context).create({
    element: list, state: () => ({ sessions: [] }), accounts: { icon: "accounts.svg" },
    accountsShown: () => false, openAccounts: () => opened++, post: (msg) => messages.push(msg),
  });
  const profile = { name: "work", color: "#123456", avatar: "ok", windows: [{ kind: "session", pct: 12 }] };
  view.usage({ profiles: [profile] });
  const [head, rows] = list.children.at(-1).children;
  assert.match(rows.children[0].title, /5h 12%/);
  profile.avatar = "warn";
  profile.working = true;
  profile.windows[0].pct = 80;
  view.usage({ profiles: [profile] });
  assert.match(rows.children[0].title, /5h 80%/);
  assert.equal(faces.at(-1).state, "warn");
  assert.equal(faces.at(-1).working, true);
  assert.equal(opened, 0);
  const [toggle, refresh] = head.children;
  refresh.click();
  assert.equal(messages.at(-1).message.action, "refresh");
  assert.equal(toggle["aria-expanded"], "true");
  toggle.click();
  assert.equal(messages.at(-1).type, "accountsOpen");
  assert.equal(toggle["aria-expanded"], "false");
  assert.equal(rows.hidden, true);
  assert.equal(opened, 0);
  toggle.click();
  assert.equal(rows.hidden, false);
  rows.children[0].click();
  assert.equal(opened, 1);
});
