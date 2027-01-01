import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { test } from "node:test";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const { PROVIDERS: providers } = require("../../src/accounts/providers.js");
const accounts = require("../../src/accounts/accounts.js");
const root = path.join(import.meta.dirname, "..", "..");
const source = (name) => fs.readFileSync(path.join(root, name), "utf8");

// The panel's DOM operations.
function panel() {
  const node = () => ({
    children: [], attributes: {}, style: { setProperty() {} },
    append(child) { this.children.push(child); },
    replaceChildren(...children) { this.children = children; },
    setAttribute(key, value) { this.attributes[key] = value; },
    addEventListener(name, listener) { this.listeners = { ...this.listeners, [name]: listener }; },
  });
  const host = node();
  host.parentElement = node();
  const posted = [];
  let message;
  const context = vm.createContext({
    document: {
      body: { classList: { contains: (name) => name === "vscode-light" } },
      getElementById: (id) => id === "panel" ? host : null,
      createElement: node,
      createElementNS: node,
    },
    acquireVsCodeApi: () => ({ postMessage: (msg) => posted.push(msg) }),
    addEventListener: (name, listener) => { if (name === "message") message = listener; },
  });
  vm.runInContext(source("webview/accounts/usage.js"), context);
  vm.runInContext(source("webview/accounts/panel.js"), context);
  return { host, context, posted, send: (data) => message({ data }), render: (data) => message({ data: { type: "usage", data, providers: accounts.panelProviders } }) };
}

const flatten = (node) => typeof node === "object" ? [node, ...node.children.flatMap(flatten)] : [node];

const profile = (name, more = {}) => ({ name, provider: "claude", plan: "team", color: "#123456", avatar: "asleep", state: "no-data", windows: [], ...more });
const texts = (view) => flatten(view.host).filter((n) => typeof n === "string");
// The accounts to choose from: the buttons that are an account, by the identity they show.
const rows = (view) => flatten(view.host).filter((n) => n.className?.split(" ")[0] === "account" && "aria-pressed" in n.attributes);
const identity = (row) => flatten(row).find((n) => n.className === "identity").children[0];

test("the only account of a provider shows its plan, first name and email, with nothing to choose", () => {
  const view = panel();
  const windows = [{ kind: "session", pct: 18, resetsAt: new Date(Date.now() + 34.5 * 60_000).toISOString() }, { kind: "week", pct: 91 }];
  view.render({
    profiles: [profile("work", { plan: "pro", account: { name: "Ana Example", email: "ana@example.com" }, windows }), profile("home", { provider: "chatgpt" })],
    slots: { claude: { WSL: "work" }, chatgpt: { WSL: "home" } }, current: {}, sides: ["WSL"],
  });
  const shown = texts(view);
  for (const text of ["Claude", "Pro", "Ana, ana@example.com", "18%", "resets 34m", "91%", "ChatGPT", "Business"]) assert.ok(shown.includes(text), text);
  assert.ok(shown.includes("home"), "a core that doesn't say whose account it is: the profile's name");
  assert.equal(rows(view).length, 0);
  assert.equal(shown.some((text) => /Use in|Desktop|at reset|working/.test(text)), false);
});

test("of several accounts a check marks the one in use, and choosing another switches every side", () => {
  const view = panel();
  const mail = (name) => ({ account: { name: "Ana", email: `${name}@example.com` } });
  // The core sends the one in use first; the rows keep their places, by name
  const data = { profiles: [profile("work", mail("work")), profile("home", mail("home"))], slots: { claude: { WSL: "work", Windows: "work" } }, current: {}, sides: ["WSL", "Windows"] };
  view.render(data);
  const [home, work] = rows(view);
  assert.deepEqual([identity(home), identity(work)], ["home@example.com", "work@example.com"]);
  assert.deepEqual([home, work].map((r) => r.attributes["aria-pressed"]), ["false", "true"]);
  assert.equal(work.disabled, true);
  assert.equal(work.listeners?.click, undefined);
  assert.ok(flatten(home).includes("Use in new sessions"));
  assert.equal(flatten(work).includes("Use in new sessions"), false);
  home.listeners.click();
  const { action, body } = view.posted.at(-1);
  assert.deepEqual([action, body.profile, body.provider], ["switch", "home", "claude"]);
  // While it runs, the account clicked pulses and a second click does nothing
  assert.match(rows(view)[0].className, / busy$/);
  const sent = view.posted.length;
  rows(view)[0].listeners.click();
  assert.equal(view.posted.length, sent);
});

test("each side in an account of its own: both are marked with their side, and either can take both", () => {
  const view = panel();
  const data = { profiles: [profile("home"), profile("work")], slots: { claude: { WSL: "work", Windows: "home" } }, current: {}, sides: ["WSL", "Windows"] };
  view.render(data);
  assert.deepEqual(rows(view).map((r) => r.attributes["aria-pressed"]), ["true", "true"]);
  assert.ok(texts(view).includes("Team  on Windows"));
  assert.ok(texts(view).includes("Team  on WSL"));
  assert.ok(rows(view).every((r) => r.listeners.click));
  // With Windows off only this side counts, and the panel says so
  view.render({ ...data, slots: { claude: { WSL: "work" } }, peer: { name: "Windows", up: false } });
  assert.deepEqual(rows(view).map((r) => [r.attributes["aria-pressed"], Boolean(r.disabled)]), [["false", false], ["true", true]]);
  assert.ok(texts(view).includes("Windows off"));
});

test("an account that can't be read says why", () => {
  const view = panel();
  view.render({ profiles: [profile("work", { avatar: "error" }), profile("home", { provider: "chatgpt", avatar: "error", error: "sign in again" })], slots: {}, current: {}, sides: ["WSL"] });
  assert.ok(texts(view).includes("no login here, run: dotagents login work"));
  assert.ok(texts(view).includes("sign in again"));
});

test("an account's organization shows under it, alone or among several, and only when there is one", () => {
  const view = panel();
  const orgs = () => flatten(view.host).filter((n) => n.className === "org muted").map((n) => n.children[0]);
  const team = profile("work", { account: { name: "Ana", email: "ana@example.com", org: "Example Org" } });
  const base = { slots: {}, current: {}, sides: ["WSL"] };
  view.render({ ...base, profiles: [team] });
  assert.deepEqual(orgs(), ["Example Org"]);
  view.render({ ...base, profiles: [team, profile("home", { plan: "pro", account: { name: "Ana", email: "ana@example.com" } })] });
  assert.deepEqual([rows(view).length, orgs()], [2, ["Example Org"]]);
});

test("the extension and panel share account labels and marks, while sessions keep their agent names", () => {
  const view = panel();
  assert.deepEqual(Object.keys(accounts.panelProviders), Object.keys(providers));
  assert.deepEqual(Object.values(providers).map((p) => p.title), ["Claude", "ChatGPT"]);
  const { AGENTS } = require("../../src/sessions/agent.js");
  assert.deepEqual(Object.values(AGENTS).map((a) => a.name), ["Claude Code", "Codex"]);

  const saved = providers.chatgpt.title;
  const savedPanel = accounts.panelProviders.chatgpt.title;
  try {
    // Changing the single table must reach both consumers, without changing their code.
    providers.chatgpt.title = "ChatGPT test";
    accounts.panelProviders.chatgpt.title = providers.chatgpt.title;
    const data = {
      profiles: Object.keys(providers).map((provider) => ({ provider, name: provider, color: "#123456", avatar: "asleep", state: "no-data", windows: [] })),
      slots: {}, current: {}, sides: [],
    };
    assert.equal(accounts.pickItems(data)[1].description, "ChatGPT test");
    assert.equal(accounts.groupsFor(data)[1].parts[0].text, `$(${providers.chatgpt.icon})`);
    assert.match(accounts.groupsFor(data)[1].tooltip, /^\*\*ChatGPT test\*\*/);
    view.render(data);
    const nodes = flatten(view.host);
    assert.ok(nodes.includes("ChatGPT test"));
    for (const p of Object.values(providers)) assert.ok(nodes.some((n) => n.attributes?.d === p.mark), p.title);
  } finally {
    providers.chatgpt.title = saved;
    accounts.panelProviders.chatgpt.title = savedPanel;
  }
});

test("the webview receives the shared provider table with usage", () => {
  assert.match(source("src/accounts/accounts.js"), /providers: panelProviders/);
});

test("after a switch the panel shows what to do next, in the core's words, until the next action", async () => {
  const view = panel();
  const chatgpt = { provider: "chatgpt" };
  view.render({ profiles: [profile("hopper", chatgpt), profile("dijkstra", chatgpt)], slots: { chatgpt: { WSL: "hopper" } }, current: {}, sides: ["WSL"] });
  const button = rows(view).find((n) => identity(n) === "dijkstra");
  button.listeners.click();
  const { id } = view.posted.at(-1);
  const next = "Codex sessions already open stay on the old account until you restart them.";
  view.send({ type: "result", id, result: { ok: true, detail: "now dijkstra", next } });
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(flatten(view.host).includes(next));
  button.listeners.click();
  assert.equal(flatten(view.host).includes(next), false);
  // This side's slot changed, the other side failed: the error and what to do here, both
  const again = view.posted.at(-1).id;
  view.send({ type: "result", id: again, result: { ok: false, detail: "Windows: unreachable", next } });
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(flatten(view.host).includes("Windows: unreachable"));
  assert.ok(flatten(view.host).includes(next));
});

test("each of several accounts says its plan and seat, so two seats of one plan are told apart", () => {
  const view = panel();
  view.render({ profiles: [profile("work", { seat: "team_standard" }), profile("lab", { seat: "team_premium" }), profile("solo", { plan: "max" })], slots: {}, current: {}, sides: [] });
  for (const plan of ["Team Standard", "Team Premium", "Max"]) assert.ok(texts(view).includes(plan), plan);
});
