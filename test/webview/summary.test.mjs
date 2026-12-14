import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import vm from "node:vm";

function element() {
  return {
    children: [], style: { setProperty(key, value) { this[key] = value; } }, dataset: {},
    classList: { toggle() {}, add() {}, remove() {} },
    prepend(...nodes) { this.children.unshift(...nodes); },
    append(...nodes) { this.children.push(...nodes); },
    replaceChildren(...nodes) { this.children = nodes; },
    setAttribute(key, value) { this[key] = value; },
    addEventListener(type, fn) { this[type] = fn; },
    focus() { document.activeElement = this; },
  };
}
const document = { createElement: element, activeElement: null };

function summary() {
  const faces = [];
  let opened = 0;
  const context = vm.createContext({ document, window: { dotagentsAvatar: { mount: (_, options) => faces.push(options) } } });
  for (const file of ["usage", "summary"]) {
    vm.runInContext(fs.readFileSync(new URL(`../../webview/accounts/${file}.js`, import.meta.url), "utf8"), context);
  }
  const head = element();
  const toggle = element();
  const view = vm.runInContext("agentSummary", context).create({ head, toggle, age: element(), icon: "accounts.svg", openAccounts: () => opened++ });
  return { view, faces, toggle, opened: () => opened, rows: () => view.element.children[1].children };
}

const profile = (pct) => ({ name: "work", color: "#123456", windows: [{ kind: "session", pct }, { kind: "week", pct: 40 }] });

test("the summary marks the higher window and opens the panel even before any usage", () => {
  const { view, rows, opened } = summary();
  view.update({ generatedAt: new Date().toISOString(), profiles: [profile(91)] });
  const pcts = rows()[0].children[2].children.filter((node) => node.className.startsWith("pct"));
  assert.deepEqual(pcts.map((node) => node.className), ["pct high worst", "pct ok"]);
  rows()[0].click();
  assert.equal(opened(), 1);
  const empty = summary();
  empty.view.update({ profiles: [] });
  assert.equal(empty.rows().length, 0);
});

test("a poll with the same numbers keeps the rows, and a redraw keeps the focused row", () => {
  const { view, rows, faces, toggle } = summary();
  view.update({ profiles: [profile(10), { ...profile(20), name: "home" }] });
  const first = rows()[1];
  view.update({ profiles: [profile(10), { ...profile(20), name: "home" }] });
  assert.equal(rows()[1], first);
  const projected = profile(10);
  projected.windows[0].projection = "16:40";
  view.update({ profiles: [projected, { ...profile(20), name: "home" }] });
  assert.equal(rows()[1], first);
  assert.equal(faces.length, 2);
  first.focus();
  view.update({ profiles: [profile(11), { ...profile(20), name: "home" }] });
  assert.notEqual(rows()[1], first);
  assert.equal(document.activeElement, rows()[1]);
  rows()[1].focus();
  view.update({ profiles: [profile(12)] });
  assert.equal(document.activeElement, toggle);
});

test("the summary collapses its rows with the heading", () => {
  const { view, toggle } = summary();
  view.open(false);
  assert.equal(toggle["aria-expanded"], "false");
  assert.equal(view.element.children[1].hidden, true);
});
