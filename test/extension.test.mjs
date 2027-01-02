import assert from "node:assert/strict";
import fs from "node:fs";
import Module, { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const sessions = require("../src/sessions/sessions.js");
const { AGENTS, command, conversationArgs, env, terminalCommand } = require("../src/sessions/agent.js");
const sessionHook = require("../src/sessions/session-hook.js");
const { sessionAction } = require("../src/sessions/actions.js");

// Never this machine's accounts: a state folder of the tests' own, with no account chosen
const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "dotagents-sidebar-state-"));
process.env.DOTAGENTS_STATE_DIR = stateDir;
process.on("exit", () => fs.rmSync(stateDir, { recursive: true, force: true }));

// Load the real view with VS Code and logging replaced; keep its class private in production.
function view(kind, { picks = [], config = {}, storage, folder = true, workspace = new Map() } = {}) {
  const messages = [];
  let disposed = 0;
  const ran = [];
  const asked = []; // the quick picks shown: their items and options
  const clipboard = [];
  const told = []; // the information messages shown
  const warned = [];
  const global = new Map();
  const vscode = {
    commands: { executeCommand: (...args) => ran.push(args) },
    workspace: {
      workspaceFolders: [{ uri: { scheme: "file", fsPath: "/work/project" } }],
      getConfiguration: (section) => ({ get: (key) => (key === "scrollback" ? 4321 : config[`${section}.${key}`]) }),
    },
    window: {
      createOutputChannel: () => ({ appendLine() {}, dispose() { disposed++; } }),
      showInformationMessage: (text) => told.push(text),
      showWarningMessage: (text) => warned.push(text),
      showInputBox: async (options) => {
        asked.push({ options });
        return picks.shift();
      },
      // Each list answers with the item whose label the test gave, in order (undefined: Escape); a
      // function stands for what happens while the list is open, and returns the label
      showQuickPick: async (items, options) => {
        asked.push({ items, options });
        const pick = picks.shift();
        const label = typeof pick === "function" ? pick() : pick;
        return items.find((i) => i.label === label);
      },
    },
    ThemeIcon: class { constructor(id) { this.id = id; } },
    Uri: { joinPath: (...parts) => parts.join("/") },
    env: { clipboard: { writeText: async (text) => clipboard.push(text), readText: async () => "pasted" } },
  };
  const file = path.join(import.meta.dirname, "..", "src/extension.js");
  const extension = new Module(file);
  const localRequire = createRequire(file);
  extension.require = (id) => id === "vscode" ? vscode : id === "./log.js" ? { writer: () => () => {} } : localRequire(id);
  extension._compile(`${fs.readFileSync(file, "utf8")}\nmodule.exports.SidebarView = SidebarView;\nmodule.exports.hostOwner = hostOwner;`, file);
  const context = {
    extensionUri: "/ext",
    workspaceState: { get: (key) => (key === "sessions" ? undefined : workspace.get(key)), update: (key, value) => workspace.set(key, value) },
    globalState: { get: (key) => global.get(key), update: (key, value) => global.set(key, value) },
    ...(storage ? { globalStorageUri: { fsPath: storage }, ...(folder ? { storageUri: { fsPath: path.join(storage, "workspace") } } : {}) } : {}),
  };
  const view = new extension.exports.SidebarView(context);
  view.state = sessions.add(view.state, kind === "terminal" ? "Terminal" : "Claude Code", kind);
  view.view = { webview: { postMessage: (msg) => messages.push(msg) } };
  const realHostClient = view.hostClient;
  view.hostClient = { send: async (msg) => messages.push(msg), snapshot: async () => ({}), waitForStop: async () => {}, close() {} };
  return { view, realHostClient, messages, ran, asked, clipboard, told, warned, global, vscode, extension, disposed: () => disposed };
}

test("the title strip's buttons run only the commands it draws", () => {
  const { view: sidebar, ran } = view();
  sidebar.onMessage({ type: "command", command: "dotagentsSidebar.new.codex" });
  sidebar.onMessage({ type: "command", command: "dotagentsSidebar.split" });
  sidebar.onMessage({ type: "command", command: "dotagentsSidebar.restart" });
  sidebar.onMessage({ type: "command", command: "workbench.action.terminal.sendSequence" });
  sidebar.onMessage({ type: "command", command: "toString" });
  assert.deepEqual(ran, [["dotagentsSidebar.new.codex"], ["dotagentsSidebar.split"], ["dotagentsSidebar.restart"]]);
});

test("the panel takes the empty editor area's place only once the last file closes, in view and with the setting on", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const after = ({ on = true, visible = true, closed = [{}], left = [], disposed = false }) => {
    const { view: sidebar, vscode, ran } = view(undefined, { config: { "dotagentsSidebar.maximizePanelWithoutFiles": on } });
    sidebar.view.visible = visible;
    vscode.window.tabGroups = { all: [{ tabs: [] }, { tabs: left }] };
    sidebar.onTabs({ closed });
    sidebar.onTabs({ closed });
    if (disposed) sidebar.dispose();
    t.mock.timers.tick(100);
    return ran;
  };
  assert.deepEqual(after({}), [["workbench.action.toggleMaximizedPanel"]]);
  for (const kept of [{ on: false }, { visible: false }, { closed: [] }, { left: [{}] }, { disposed: true }]) assert.deepEqual(after(kept), []);
});

test("a message of an unknown type, or named like an inherited key, is ignored", () => {
  const { view: sidebar, messages, ran } = view();
  const before = sidebar.state;
  for (const type of ["nope", "constructor", "__proto__", "toString", "hasOwnProperty", undefined, 7, ["ready"], ["command"]]) sidebar.onMessage({ type, command: "dotagentsSidebar.split" });
  assert.equal(sidebar.state, before);
  assert.deepEqual([messages, ran], [[], []]);
});

for (const kind of [undefined, "terminal"]) {
  test(`starting ${kind || "an agent"} clears its pane and sends the full host create message`, async () => {
    const { view: sidebar, messages, extension } = view(kind);
    const id = sidebar.state.active;
    sidebar.terminal(id).size = { cols: 123, rows: 45 };
    sidebar.start(id);
    await Promise.resolve();
    const conversation = sidebar.session(id).conversation;
    const launch = kind === "terminal" ? terminalCommand(process.platform, process.env) : command(process.platform, AGENTS.claude, conversationArgs(AGENTS.claude, conversation, false));
    assert.deepEqual(messages.slice(-2), [
      { type: "clear", id },
      { type: "create", id, ...launch, cwd: "/work/project", env: { ...env(process.env), DOTAGENTS_HOST_OWNER: extension.exports.hostOwner(sidebar.windowId()), DOTAGENTS_HOST_SESSION: id }, cols: 123, rows: 45, scrollback: 4321 },
    ]);
    assert.equal(sidebar.terminal(id).started, true);
    assert.equal(sidebar.terminal(id).exited, false);
    sidebar.dispose();
  });
}

test("an agent starts in the current account's folder, chosen again at each start; a terminal doesn't", async (t) => {
  const file = path.join(stateDir, "current.json");
  t.after(() => fs.rmSync(file));
  const choose = (folder) => fs.writeFileSync(file, JSON.stringify({ version: 1, claude: { profile: "x", env: { CLAUDE_CONFIG_DIR: folder } } }));
  const started = async (kind) => {
    const { view: sidebar, messages } = view(kind);
    const id = sidebar.state.active;
    sidebar.terminal(id).size = { cols: 80, rows: 24 };
    sidebar.start(id);
    await Promise.resolve();
    sidebar.dispose();
    return messages.find((m) => m.type === "create").env.CLAUDE_CONFIG_DIR;
  };
  choose("/home/me/.claude-personal");
  assert.equal(await started(), "/home/me/.claude-personal");
  assert.equal(await started("terminal"), process.env.CLAUDE_CONFIG_DIR);
  choose("/home/me/.claude-other");
  assert.equal(await started(), "/home/me/.claude-other");
});

test("the host client greets dotagents' host as the workspace, and passes the host's messages and loss to the view", () => {
  const made = view();
  const { view: sidebar, realHostClient: client, extension, messages } = made;
  const where = client.where();
  assert.equal(where.owner, extension.exports.hostOwner(sidebar.windowId()));
  assert.match(where.owner, /^[0-9a-f]{16}$/);
  assert.equal(typeof where.state, "string");
  const id = sidebar.state.active;
  sidebar.session(id);
  sidebar.terminal(id).started = true;
  client.onMessage({ type: "output", id, data: "hi" });
  assert.deepEqual(messages.at(-1), { type: "output", id, data: "hi" });
  client.onLost();
  assert.equal(sidebar.terminal(id).exited, true);
  assert.equal(messages.at(-1).type, "output");
  sidebar.dispose();
});

test("dispose closes the host channel and the output channel", async () => {
  const { view: sidebar, disposed } = view();
  let closed = 0;
  sidebar.hostClient = { close() { closed++; } };
  sidebar.dispose();
  assert.equal(closed, 1);
  assert.equal(disposed(), 1);
});

test("an agent exit keeps the dim notice in the host's screen", async () => {
  const { view: sidebar, messages } = view();
  const id = sidebar.state.active;
  sidebar.terminal(id);
  sidebar.exited(id, 3);
  await Promise.resolve();
  assert.deepEqual(messages.at(-1), { type: "note", id, data: "\r\n\x1b[2m[Claude Code exited with code 3. Press Enter to start it again.]\x1b[0m\r\n" });
  sidebar.dispose();
});

test("Split Session... asks the side, then the kind, the last side and the session's kind first", async () => {
  const { view: sidebar, asked, global } = view("terminal", { picks: ["Down", "Codex"] });
  await sidebar.split();
  assert.deepEqual(asked[0].items.map((i) => i.label), ["Right", "Down", "Left", "Up"]); // nothing used yet
  assert.deepEqual(asked[1].items.map((i) => i.label), ["Terminal", "Claude Code", "Codex"]); // the terminal's kind first
  assert.ok(asked[1].items.every((i) => i.kind === undefined), "kind is VS Code's QuickPickItemKind (a separator or not)");
  assert.deepEqual(sidebar.state.sessions.map((s) => [s.id, s.provider]), [["s1", undefined], ["s2", "codex"]]);
  assert.equal(sidebar.state.layouts.s1.axis, "column");
  assert.equal(global.get("splitDirection"), "down");
  // The next time, the side used last comes first
  const again = view(undefined, { picks: ["Down", "Claude Code"] });
  again.global.set("splitDirection", "left");
  await again.view.split();
  assert.deepEqual(again.asked[0].items.map((i) => i.label), ["Left", "Right", "Down", "Up"]); // the last one first, the rest in order
  assert.deepEqual(again.asked[1].items.map((i) => i.label), ["Claude Code", "Codex", "Terminal"]);
});

test("Split Session... splits the session it was asked for, and Escape changes nothing", async () => {
  const { view: sidebar } = view(undefined, { picks: ["Left", "Terminal"] });
  sidebar.state = sessions.add(sidebar.state, "Claude Code"); // s2, active
  await sidebar.split("s1");
  assert.deepEqual(sidebar.state.sessions.map((s) => s.id), ["s3", "s1", "s2"]);
  assert.equal(sidebar.state.sessions[0].kind, "terminal");
  assert.equal(sidebar.state.active, "s3");
  const before = sidebar.state;
  await sidebar.split(); // no picks left: Escape on the first list
  assert.equal(sidebar.state, before);
  const { view: other, global } = view(undefined, { picks: ["Right"] }); // Escape on the second
  const state = other.state;
  await other.split();
  assert.equal(other.state, state);
  assert.equal(global.get("splitDirection"), undefined);
});

test("a dragged border is checked before it changes the split", async () => {
  const { view: sidebar, messages } = view(undefined, { picks: ["Right", "Claude Code"] });
  await sidebar.split();
  const tree = () => sidebar.state.layouts.s1;
  const shape = "row(s1,s2)";
  sidebar.onMessage({ type: "resizeSplit", group: "s1", shape, path: [], ratio: 0.3, request: 7 });
  assert.equal(tree().ratio, 0.3);
  assert.deepEqual(messages.slice(-2).map((m) => m.type), ["state", "resized"]); // the state first, then the answer
  assert.equal(messages.at(-1).request, 7);
  sidebar.onMessage({ type: "resizeSplit", group: "s1", shape: "row(s2,s1)", path: [], ratio: 0.6, request: 8 });
  assert.deepEqual(messages.at(-1), { type: "resized", request: 8 }); // turned down, but answered
  for (const bad of [
    { group: "s1", shape, path: [], ratio: "0.6" },
    { group: "s1", shape, path: "a", ratio: 0.6 },
    { group: "s1", shape, path: ["c"], ratio: 0.6 },
    { group: "s1", shape, path: Array(17).fill("a"), ratio: 0.6 },
    { group: 1, shape, path: [], ratio: 0.6 },
    { group: "s1", path: [], ratio: 0.6 },
    { group: "s1", shape: "row(s2,s1)", path: [], ratio: 0.6 },
    { group: "constructor", shape: "s1", path: [], ratio: 0.6 },
  ]) sidebar.onMessage({ type: "resizeSplit", ...bad });
  assert.equal(Object.hasOwn(sidebar.state.layouts, "constructor"), false);
  assert.equal(tree().ratio, 0.3);
});

test("a right click follows dotagentsSidebar.rightClickBehavior, else the integrated terminal", () => {
  const page = (config) => {
    const { view: sidebar } = view(undefined, { config });
    const html = sidebar.html({ asWebviewUri: (u) => u, cspSource: "csp" });
    return JSON.parse(html.match(/DOTAGENTS_SIDEBAR_SETTINGS = (\{.*\});/)[1]).rightClickBehavior;
  };
  assert.equal(page({}), "copyPaste");
  assert.equal(page({ "terminal.integrated.rightClickBehavior": "paste" }), "paste");
  assert.equal(page({ "terminal.integrated.rightClickBehavior": "selectWord" }), "menu");
  assert.equal(page({ "terminal.integrated.rightClickBehavior": "paste", "dotagentsSidebar.rightClickBehavior": "menu" }), "menu");
  assert.equal(page({ "dotagentsSidebar.rightClickBehavior": "copyPaste", "terminal.integrated.rightClickBehavior": "default" }), "copyPaste");
});

test("Copy and Paste in a pane's menu go through VS Code's clipboard", async () => {
  const { view: sidebar, messages, clipboard, warned } = view();
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  sidebar.onMessage({ type: "copied", text: "unasked" }); // no Copy asked for
  sidebar.copy("s1");
  const { request } = messages.at(-1);
  assert.deepEqual(messages.at(-1), { type: "copy", id: "s1", request });
  sidebar.onMessage({ type: "copied", request: "other", text: "stale" });
  sidebar.onMessage({ type: "copied", request, text: "selected" });
  sidebar.onMessage({ type: "copied", request, text: "again" }); // one answer per Copy
  await settle();
  assert.deepEqual(clipboard, ["selected"]);
  assert.deepEqual(messages.at(-1), { type: "copiedDone", id: "s1", request }); // the page clears the selection
  // Copy twice before the first answer: the first answer is ignored, the second taken
  sidebar.copy("s1");
  const first = messages.at(-1).request;
  sidebar.copy("s1");
  const second = messages.at(-1).request;
  sidebar.onMessage({ type: "copied", request: first, text: "old" });
  sidebar.onMessage({ type: "copied", request: second, text: "new" });
  await settle();
  assert.deepEqual(clipboard, ["selected", "new"]);
  // Too long: nothing copied, and the view says so
  sidebar.copy("s1");
  sidebar.onMessage({ type: "copied", request: messages.at(-1).request, text: "x".repeat((1 << 20) + 1) });
  await settle();
  assert.deepEqual(clipboard, ["selected", "new"]);
  assert.equal(warned.length, 1);
  await sidebar.paste("s1");
  assert.deepEqual(messages.at(-1), { type: "paste", id: "s1", text: "pasted" });
});

test("Copy Session ID copies the agent's conversation id: the hook's over the remembered one, never a guess", async () => {
  const { view: sidebar, clipboard, warned } = view();
  const id = sidebar.state.active;
  sidebar.state = sessions.remember(sidebar.state, id, { conversation: "remembered" });
  await sidebar.copySessionId(); // the palette: the active session
  sidebar.told = () => ({ conversation: "told" }); // after /clear
  await sidebar.copySessionId({ webviewSection: "session", sessionId: id, conversation: "remembered" });
  await sidebar.copySessionId({ webviewSection: "recent", conversation: "recent" });
  assert.deepEqual(clipboard, ["remembered", "told", "recent"]);
  assert.deepEqual(warned, []);

  sidebar.told = () => undefined;
  sidebar.state = sessions.add(sidebar.state, "Codex", undefined, "codex");
  const codex = sidebar.state.active;
  sidebar.state = sessions.remember(sidebar.state, codex, { conversation: "guess", guessed: true });
  await sidebar.copySessionId({ webviewSection: "pane", sessionId: codex });
  assert.equal(clipboard.length, 3);
  assert.match(warned[0], /not reported/);
  sidebar.state = sessions.remember(sidebar.state, codex, { guessed: false });
  await sidebar.copySessionId({ webviewSection: "pane", sessionId: codex });
  assert.equal(clipboard[3], "guess");

  sidebar.state = sessions.add(sidebar.state, "Terminal", "terminal");
  await sidebar.copySessionId();
  assert.equal(clipboard.length, 4);
  assert.equal(warned.length, 1);
});

test("a session ID the clipboard refuses says so", async () => {
  const { view: sidebar, warned, vscode } = view();
  vscode.env.clipboard.writeText = async () => { throw new Error("denied"); };
  await sidebar.copySessionId({ webviewSection: "recent", conversation: "recent" });
  assert.deepEqual(warned, ["Could not copy the session ID."]);
});

test("Rename Session asks the agent to name its conversation, and the name shows once it has", async () => {
  const { view: sidebar, messages, asked, warned } = view(undefined, { picks: ["  fix\n the\x1b login ", undefined, "  "] });
  const { id } = sidebar.state.sessions[0];
  Object.assign(sidebar.terminal(id), { started: true });
  sidebar.state = sessions.remember(sessions.rename(sidebar.state, id, "an old label"), id, { title: "its topic" });
  await sidebar.rename(id);
  assert.equal(asked[0].options.value, "an old label");
  assert.deepEqual(messages, [{ type: "rename", id, name: "fix the login" }], "in one line, with no control characters");
  assert.equal(sidebar.session(id).name, "an old label", "nothing changes before the agent has it");
  sidebar.onMessage({ type: "renamed", id, name: "fix the login", result: "renamed" });
  assert.deepEqual([sidebar.session(id).name, sidebar.session(id).title], ["Claude Code", "fix the login"]);
  messages.length = 0;
  await sidebar.rename(id); // Escape
  assert.equal(asked[1].options.value, "fix the login");
  assert.deepEqual(messages, []);
  sidebar.state = sessions.rename(sidebar.state, id, "an old label");
  await sidebar.rename(id); // blank: the agent suggests one
  assert.deepEqual(messages, [{ type: "rename", id, name: "" }]);
  sidebar.onMessage({ type: "renamed", id, name: "", result: "renamed" });
  assert.deepEqual([sidebar.session(id).name, sidebar.session(id).title], ["Claude Code", "fix the login"], "the title stays until the agent's comes");
  assert.deepEqual(warned, []);
});

test("a rename the agent can't take changes nothing and says why", async () => {
  const { view: sidebar, messages, warned } = view(undefined, { picks: ["a", "b"] });
  const { id } = sidebar.state.sessions[0];
  const before = sidebar.state;
  await sidebar.rename(id); // not started
  Object.assign(sidebar.terminal(id), { started: true, exited: true });
  await sidebar.rename(id);
  sidebar.onMessage({ type: "renamed", id, name: "a", result: "busy" });
  sidebar.onMessage({ type: "renamed", id, name: "a", result: "unsent" });
  sidebar.onMessage({ type: "renamed", id: "gone", name: "a", result: "renamed" });
  assert.equal(sidebar.state, before);
  assert.deepEqual(messages, []);
  assert.deepEqual(warned.map((w) => /isn't running|has to be empty|didn't take/.exec(w)?.[0]), ["isn't running", "isn't running", "has to be empty", "didn't take"]);
});

test("a terminal's name is kept in the view", async () => {
  const { view: sidebar, messages } = view("terminal", { picks: ["server", " "] });
  const { id } = sidebar.state.sessions[0];
  await sidebar.rename(id);
  await sidebar.rename(id); // blank: ignored
  assert.equal(sidebar.session(id).name, "server");
  assert.equal(messages.some((m) => m.type === "rename"), false);
});

test("a Copy the clipboard refuses says so and leaves the selection", async () => {
  const { view: sidebar, messages, warned, vscode } = view();
  vscode.env.clipboard.writeText = async () => { throw new Error("denied"); };
  sidebar.copy("s1");
  sidebar.onMessage({ type: "copied", request: messages.at(-1).request, text: "selected" });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(warned.length, 1);
  assert.notEqual(messages.at(-1).type, "copiedDone");
});

test("dropping a session on another to join it asks the side first, the last one used on top, and Escape changes nothing", async () => {
  const { view: sidebar, asked, global } = view(undefined, { picks: ["Up", undefined] });
  sidebar.state = sessions.add(sessions.add(sidebar.state, "A"), "A");
  const [first, second] = sidebar.state.sessions.map((s) => s.id);
  global.set("splitDirection", "up");
  await sidebar.onMessage({ type: "join", id: second, target: first }); // dragged onto it with Shift
  assert.deepEqual(asked[0].items.map((i) => i.label), ["Up", "Right", "Down", "Left"]);
  assert.equal(asked[0].options.title, "Join Session");
  assert.deepEqual(sidebar.state.sessions.map((s) => s.id).slice(0, 2), [second, first]); // above it
  assert.equal(sidebar.session(second).group, sidebar.session(first).group);
  assert.equal(sidebar.state.layouts[sidebar.session(first).group].axis, "column");
  const third = (sidebar.state = sessions.add(sidebar.state, "A")).active;
  const before = sidebar.state;
  await sidebar.onMessage({ type: "join", id: third, target: first }); // Escape on the list
  assert.equal(sidebar.state, before);
});

// A session that closes on its own while a list is open (its agent or shell exited cleanly) puts
// another in view, and the view focuses it: with a list of VS Code's open, that would close it
test("while a list is open, the view is told to leave the focus alone", async () => {
  let during;
  const { view: sidebar, messages } = view(undefined, { picks: [() => ((during = messages.filter((m) => m.type === "picking").at(-1)), undefined)] });
  sidebar.state = sessions.add(sidebar.state, "A");
  const [first, second] = sidebar.state.sessions.map((s) => s.id);
  await sidebar.onMessage({ type: "join", id: second, target: first });
  assert.deepEqual(during, { type: "picking", on: true });
  assert.deepEqual(messages.filter((m) => m.type === "picking").at(-1), { type: "picking", on: false });
});

test("the status bar's click opens the accounts at once in a drawn page, and with its init in one still to come", async () => {
  const { view: sidebar, messages, ran } = view();
  sidebar.showAccounts();
  assert.deepEqual(ran, [["dotagentsSidebar.view.focus"]]);
  assert.equal(messages.some((m) => m.type === "showAccounts"), false, "no page to tell yet");
  const init = async () => (await sidebar.replay(), messages.filter((m) => m.type === "init").at(-1).accounts);
  assert.equal(await init(), true);
  assert.equal(await init(), false, "asked once");
  sidebar.showAccounts();
  assert.equal(messages.filter((m) => m.type === "showAccounts").length, 1);
});

test("a list opened over another keeps the view leaving the focus alone until the last one closes", async () => {
  let release;
  const { view: sidebar, messages, vscode } = view(undefined);
  const lists = [new Promise((resolve) => (release = resolve)), Promise.resolve(undefined)];
  vscode.window.showQuickPick = () => lists.shift();
  const first = sidebar.quickPick([], {});
  await sidebar.quickPick([], {}); // the second one closes while the first is still open
  assert.deepEqual(messages.filter((m) => m.type === "picking").at(-1), { type: "picking", on: true });
  release(undefined);
  await first;
  assert.deepEqual(messages.filter((m) => m.type === "picking").at(-1), { type: "picking", on: false });
});

test("a join whose target got too deep while the list was open says so and keeps the last side", async () => {
  const { DEPTH } = require("../src/shared/layout.js");
  let sidebar;
  let first;
  const tooDeepNow = () => {
    for (let i = 0; i <= DEPTH; i++) sidebar.state = sessions.split(sidebar.state, "A", undefined, undefined, i % 2 ? "down" : "right", first);
    return "Up";
  };
  const made = view(undefined, { picks: [tooDeepNow] });
  sidebar = made.view;
  sidebar.state = sessions.add(sidebar.state, "A");
  [first] = sidebar.state.sessions.map((s) => s.id);
  const second = sidebar.state.sessions[1].id;
  await sidebar.onMessage({ type: "join", id: second, target: first });
  assert.equal(made.told.length, 1);
  assert.notEqual(sidebar.session(second).group, sidebar.session(first).group);
  assert.equal(made.global.get("splitDirection"), undefined);
});

test("a pane too deep to split says so, before asking anything and without changing the last side", async () => {
  const { DEPTH } = require("../src/shared/layout.js");
  const { view: sidebar, asked, told, global } = view(undefined, { picks: ["Right", "Claude Code"] });
  for (let i = 0; i <= DEPTH; i++) sidebar.state = sessions.split(sidebar.state, "A", undefined, undefined, i % 2 ? "down" : "right");
  const state = sidebar.state;
  await sidebar.split();
  assert.equal(sidebar.state, state);
  assert.equal(asked.length, 0);
  assert.equal(told.length, 1);
  assert.equal(global.get("splitDirection"), undefined);
  sidebar.state = sessions.add(sidebar.state, "A");
  const other = sidebar.state.active;
  sidebar.onMessage({ type: "join", id: other, target: state.active }); // dragged onto it with Shift
  assert.equal(told.length, 2);
  assert.equal(sidebar.session(other).group, other);
});

// The view's storage in a temporary folder, removed after the test
function withStorage(run) {
  const storage = fs.mkdtempSync(path.join(os.tmpdir(), "sidebar-storage-"));
  return Promise.resolve(run(storage)).finally(() => fs.rmSync(storage, { recursive: true, force: true }));
}

// What a session's agent would write through its hook: to the file its launch was given
const tell = (sidebar, id, conversation, source) => fs.writeFileSync(sidebar.hookFile(id), JSON.stringify({ session_id: conversation, source }));

// CODEX_HOME in a temporary folder inside the storage, put back as it was after the test
async function withCodexHome(storage, run) {
  const codexHome = fs.mkdtempSync(path.join(storage, "codex-"));
  const before = process.env.CODEX_HOME;
  process.env.CODEX_HOME = codexHome;
  try {
    return await run(codexHome);
  } finally {
    if (before === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = before;
  }
}

// Today's folder of Codex's rollouts (sessions/YYYY/MM/DD), created
function codexDay(codexHome) {
  const day = new Date();
  const dir = path.join(codexHome, "sessions", String(day.getFullYear()), String(day.getMonth() + 1).padStart(2, "0"), String(day.getDate()).padStart(2, "0"));
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

// A rollout as Codex writes it: its first line tells the session; `modified` sets the file's time
function writeRollout(dir, id, meta, modified) {
  const file = path.join(dir, `rollout-${id}.jsonl`);
  fs.writeFileSync(file, JSON.stringify({ type: "session_meta", payload: { id, ...meta } }) + "\n");
  if (modified !== undefined) fs.utimesSync(file, new Date(modified), new Date(modified));
}

test("an agent starts with the session hook and the file it writes to", () =>
  withStorage(async (storage) => {
    const { view: sidebar, messages } = view(undefined, { storage });
    const id = sidebar.state.active;
    sidebar.start(id);
    await Promise.resolve();
    const settings = path.join(storage, "claude-session-hook.json");
    assert.deepEqual(JSON.parse(fs.readFileSync(settings, "utf8")), sessionHook.claudeSettings(process.platform));
    const create = messages.at(-1);
    assert.deepEqual(create.args, command(process.platform, AGENTS.claude, ["--settings", settings, "--session-id", sidebar.session(id).conversation]).args);
    assert.equal(create.env[sessionHook.VARIABLE], sidebar.hookFile(id));
    assert.match(path.basename(sidebar.hookFile(id)), new RegExp(`^${id}-[0-9a-f]{8}\\.json$`));
    assert.equal(path.dirname(sidebar.hookFile(id)), path.join(storage, "workspace", `session-hook-${sessionHook.FORMAT}`));
    sidebar.dispose();
  }));

test("Claude Code resumes the conversation its hook told last, as after /clear, and retries it after a failed resume", () =>
  withStorage(async (storage) => {
    const { view: sidebar, messages } = view(undefined, { storage });
    const id = sidebar.state.active;
    sidebar.start(id);
    await Promise.resolve();
    const first = sidebar.session(id).conversation;
    tell(sidebar, id, "cleared-1", "clear");
    sidebar.restart(id);
    await Promise.resolve();
    assert.equal(sidebar.session(id).conversation, "cleared-1");
    assert.match(messages.at(-1).args.at(-1), /--resume cleared-1$/);
    assert.notEqual(first, "cleared-1");
    // The process before writes late, after the restart: its file is never read again
    const before = sidebar.hookFile(id);
    sidebar.restart(id);
    await Promise.resolve();
    fs.writeFileSync(before, JSON.stringify({ session_id: "stale-1", source: "startup" }));
    sidebar.restart(id);
    await Promise.resolve();
    assert.equal(sidebar.session(id).conversation, "cleared-1");
    sidebar.exited(id, 1);
    await Promise.resolve();
    assert.equal(sidebar.terminal(id).exited, true);
    assert.equal(sidebar.session(id).conversation, "cleared-1");
    sidebar.onMessage({ type: "input", id, data: "\r" });
    await Promise.resolve();
    assert.match(messages.at(-1).args.at(-1), /--resume cleared-1$/);
    sidebar.close(id);
    sidebar.dispose();
  }));

test("two Codex sessions started together in one folder take the conversations their hooks told, not the rollouts' order", () =>
  withStorage((storage) =>
    withCodexHome(storage, async (codexHome) => {
      const { view: sidebar } = view(undefined, { storage });
      sidebar.state = sessions.add(sessions.add(sessions.EMPTY, "Codex", undefined, "codex"), "Codex", undefined, "codex");
      const [a, b] = sidebar.state.sessions.map((s) => s.id);
      sidebar.start(a);
      sidebar.start(b);
      // Both rollouts are in the same folder, the later session's first: a guess by time would swap them
      const dir = codexDay(codexHome);
      const startedAt = sidebar.session(a).startedAt;
      for (const [conversation, at] of [["conv-b", startedAt + 1], ["conv-a", startedAt + 2]]) {
        writeRollout(dir, conversation, { cwd: "/work/project", timestamp: new Date(at).toISOString() });
      }
      tell(sidebar, a, "conv-a", "startup");
      tell(sidebar, b, "conv-b", "startup");
      assert.equal(sidebar.findCodex(), false);
      assert.equal(sidebar.session(a).conversation, "conv-a");
      assert.equal(sidebar.session(b).conversation, "conv-b");
      sidebar.dispose();
    })));

test("a Codex session that moved on after /clear keeps its new conversation from another one still waiting in the folder", () =>
  withStorage((storage) =>
    withCodexHome(storage, async (codexHome) => {
      const { view: sidebar } = view(undefined, { storage });
      sidebar.state = sessions.add(sessions.add(sessions.EMPTY, "Codex", undefined, "codex"), "Codex", undefined, "codex");
      const [a, b] = sidebar.state.sessions.map((s) => s.id);
      sidebar.start(a);
      sidebar.start(b);
      tell(sidebar, a, "old-a", "startup");
      assert.equal(sidebar.findCodex(), true); // a has its conversation, b waits for a first prompt
      assert.equal(sidebar.session(a).conversation, "old-a");
      // /clear in a: Codex writes a new rollout in the folder, after b started, and a's hook tells it
      const dir = codexDay(codexHome);
      // The file clock may run a few ms behind Date.now(): written after b started, as Codex would
      writeRollout(dir, "new-a", { cwd: sidebar.session(b).cwd, timestamp: new Date(sidebar.session(b).startedAt + 1).toISOString() }, sidebar.session(b).startedAt + 1000);
      tell(sidebar, a, "new-a", "clear");
      sidebar.findCodex();
      assert.equal(sidebar.session(a).conversation, "new-a");
      assert.equal(sidebar.session(b).conversation, undefined);
      sidebar.dispose();
    })));

test("a guess that took a rollout before its own session's hook told it is dropped, and never resumed", () =>
  withStorage((storage) =>
    withCodexHome(storage, async (codexHome) => {
      const { view: sidebar, messages } = view(undefined, { storage });
      sidebar.state = sessions.add(sessions.add(sessions.EMPTY, "Codex", undefined, "codex"), "Codex", undefined, "codex");
      const [a, b] = sidebar.state.sessions.map((s) => s.id);
      sidebar.start(a);
      sidebar.start(b);
      tell(sidebar, a, "old-a", "startup");
      sidebar.findCodex();
      // /clear in a: the rollout comes first, the guess gives it to b, then a's hook tells it
      const dir = codexDay(codexHome);
      // The file clock may run a few ms behind Date.now(): written after b started, as Codex would
      writeRollout(dir, "new-a", { cwd: sidebar.session(b).cwd, timestamp: new Date(sidebar.session(b).startedAt + 1).toISOString() }, sidebar.session(b).startedAt + 1000);
      sidebar.findCodex();
      assert.equal(sidebar.session(b).conversation, "new-a"); // the guess, wrong for now
      tell(sidebar, a, "new-a", "clear");
      sidebar.restart(b);
      await Promise.resolve();
      assert.doesNotMatch(messages.at(-1).args.join(" "), /new-a/, "b doesn't resume a's conversation");
      assert.equal(sidebar.session(b).conversation, undefined);
      sidebar.findCodex();
      assert.equal(sidebar.session(a).conversation, "new-a");
      assert.equal(sidebar.session(b).conversation, undefined);
      sidebar.dispose();
    })));

test("a Codex conversation only guessed is never resumed on its own: Codex's list asks, and a subagent's rollout is never guessed", () =>
  withStorage((storage) =>
    withCodexHome(storage, async (codexHome) => {
      const { view: sidebar, messages } = view(undefined, { storage });
      sidebar.state = sessions.add(sessions.EMPTY, "Codex", undefined, "codex");
      const [a] = sidebar.state.sessions.map((s) => s.id);
      sidebar.start(a);
      const dir = codexDay(codexHome);
      const at = sidebar.session(a).startedAt;
      const rollout = (id, extra) => writeRollout(dir, id, { cwd: sidebar.session(a).cwd, timestamp: new Date(at + 1).toISOString(), ...extra }, at + 1000);
      rollout("helper-1", { source: { subagent: { thread_spawn: {} } }, parent_thread_id: "x" });
      sidebar.findCodex();
      assert.equal(sidebar.session(a).conversation, undefined, "a subagent's rollout isn't a session's");
      rollout("guess-1", {});
      sidebar.findCodex();
      assert.deepEqual([sidebar.session(a).conversation, sidebar.session(a).guessed], ["guess-1", true]);
      sidebar.restart(a);
      await Promise.resolve();
      assert.match(messages.at(-1).args.join(" "), /codex.* resume$/, "Codex's own list, not the guessed id");
      assert.doesNotMatch(messages.at(-1).args.join(" "), /guess-1/);
      sidebar.dispose();
    })));

test("a Codex conversation saved before the hook counts as a guess: Codex's list asks, once its hook confirms it no longer", () =>
  withStorage(async (storage) => {
    const { view: sidebar, messages } = view(undefined, { storage });
    // As main saved it: a conversation, no guessed at all
    sidebar.state = { ...sessions.add(sessions.EMPTY, "Codex", undefined, "codex") };
    const [a] = sidebar.state.sessions.map((s) => s.id);
    sidebar.state = sessions.remember(sidebar.state, a, { conversation: "019a0000-0000-7000-8000-000000000001", cwd: "/work", startedAt: 1 });
    sidebar.start(a);
    await Promise.resolve();
    assert.match(messages.at(-1).args.join(" "), / resume$/);
    // Its hook then tells one, the same a guess had found: confirmed
    sidebar.state = sessions.remember(sidebar.state, a, { conversation: "019a0000-0000-7000-8000-000000000002", guessed: true });
    tell(sidebar, a, "019a0000-0000-7000-8000-000000000002", "resume");
    sidebar.restart(a);
    await Promise.resolve();
    assert.match(messages.at(-1).args.join(" "), /resume 019a0000-0000-7000-8000-000000000002$/);
    sidebar.dispose();
  }));

test("a reload asks the host for all the history, whatever VS Code's own terminals keep", async () => {
  const made = view(undefined, { config: { "terminal.integrated.persistentSessionScrollback": 256 } });
  let asked;
  made.view.hostClient.snapshot = async (...limit) => ((asked = limit), {});
  await made.view.replay();
  assert.deepEqual(asked, []);
});

test("a window with sessions greets the host as it starts, before its view is shown; one without them doesn't", () => {
  const made = view();
  let reached = 0;
  made.view.hostClient = { connect: async () => { reached++; } };
  made.view.state = { ...made.view.state, sessions: [] };
  made.view.keepAgents();
  assert.equal(reached, 0);
  made.view.state = { ...made.view.state, sessions: [{ id: "s1", name: "Claude Code" }] };
  made.view.keepAgents();
  assert.equal(reached, 1);
});

test("an empty window's sessions are found again after a reload by the id the window keeps, and is another window's own", () => {
  const workspace = new Map();
  const key = (made) => {
    made.vscode.workspace.workspaceFolders = undefined; // no folder
    return made.extension.exports.hostOwner(made.view.windowId());
  };
  const first = key(view(undefined, { workspace }));
  assert.equal(key(view(undefined, { workspace })), first);
  assert.notEqual(key(view(undefined)), first);
});

test("the watch for Codex conversations goes on while one is only a guess, so a late hook can take it back", () =>
  withStorage((storage) =>
    withCodexHome(storage, async (codexHome) => {
      const { view: sidebar } = view(undefined, { storage });
      sidebar.state = sessions.add(sessions.add(sessions.EMPTY, "Codex", undefined, "codex"), "Codex", undefined, "codex");
      const [a, b] = sidebar.state.sessions.map((s) => s.id);
      sidebar.start(a);
      sidebar.start(b);
      tell(sidebar, a, "old-a", "startup");
      const dir = codexDay(codexHome);
      writeRollout(dir, "new-a", { cwd: sidebar.session(b).cwd, timestamp: new Date(sidebar.session(b).startedAt + 1).toISOString() }, sidebar.session(b).startedAt + 1000);
      assert.equal(sidebar.findCodex(), true, "b has a guess, a's hook may still say it's a's");
      assert.equal(sidebar.session(b).conversation, "new-a");
      tell(sidebar, a, "new-a", "clear"); // the hook comes late
      assert.equal(sidebar.findCodex(), true, "b is left waiting for its own");
      assert.equal(sidebar.session(b).conversation, undefined);
      assert.equal(sidebar.session(a).conversation, "new-a");
      sidebar.dispose();
    })));

test("a window with no folder keeps its agents' hook files apart from another such window's, across a reload", () =>
  withStorage(async (storage) => {
    const fileOf = async (made) => {
      const id = made.view.state.active;
      made.view.start(id);
      await Promise.resolve();
      const file = made.messages.at(-1).env[sessionHook.VARIABLE];
      made.view.dispose();
      return path.dirname(file); // the window's folder; each launch has its own file in it
    };
    const workspace = new Map();
    const first = await fileOf(view(undefined, { storage, folder: false, workspace }));
    assert.ok(first.startsWith(path.join(storage, "windows")));
    assert.equal(await fileOf(view(undefined, { storage, folder: false, workspace })), first, "the same window after a reload");
    assert.notEqual(await fileOf(view(undefined, { storage, folder: false })), first, "another window");
  }));

test("Sessions starts open and keeps a boolean choice per workspace", async () => {
  const workspace = new Map();
  async function reload() {
    const next = view(undefined, { workspace });
    await next.view.replay();
    return next.messages.find((m) => m.type === "init").sessionsOpen;
  }
  assert.equal(await reload(), true);
  const first = view(undefined, { workspace });
  first.view.onMessage({ type: "sessionsOpen", open: false });
  for (const open of ["true", 1, {}, null, undefined]) first.view.onMessage({ type: "sessionsOpen", open });
  assert.equal(await reload(), false);
  first.view.onMessage({ type: "sessionsOpen", open: true });
  assert.equal(await reload(), true);
});


test("closing a session reads Recent again once its process ended, so it can be resumed at once", async () => {
  const { view: sidebar } = view();
  const stopped = Promise.withResolvers();
  const asked = [];
  sidebar.hostClient.waitForStop = (id) => (asked.push(id), stopped.promise);
  let reads = 0;
  sidebar.refreshHistory = async () => { reads++; };
  const id = sidebar.state.active;
  const closing = sidebar.close(id);
  assert.deepEqual(asked, [id]);
  assert.equal(reads, 1);
  stopped.resolve();
  await closing;
  assert.equal(reads, 2);
});

test("a replay leaves another window's sessions on the same folder alone, and stops one this window closed while the host was away", async () => {
  const workspace = new Map();
  const first = view(undefined, { workspace });
  first.view.state = sessions.add(first.view.state, "Claude Code"); // a second session, not in the next window's state
  const id = first.view.state.active;
  assert.notEqual(id, view(undefined, { workspace: new Map() }).view.state.active);
  first.view.hostClient.send = async () => { throw new Error("The agents' host did not start."); };
  first.view.close(id);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(workspace.get("orphans"), [id]);
  // A host still out of reach: nothing to stop yet, and the closed session is still owed its kill
  const away = view(undefined, { workspace });
  away.view.hostClient.snapshot = async () => null;
  await away.view.replay();
  assert.deepEqual(workspace.get("orphans"), [id]);
  const next = view(undefined, { workspace });
  next.view.hostClient.snapshot = async () => ({ [id]: { running: true, screen: "" }, "other-window": { running: true, screen: "" } });
  await next.view.replay();
  assert.deepEqual(next.messages.filter((m) => m.type === "kill").map((m) => m.id), [id]);
  assert.equal(workspace.get("orphans"), undefined);
});

const CHILD = { parent: "s1", agent: "codex", state: "working" };

test("an agent opened by a session starts minimized, running, and opens beside it on a click", async () => {
  const { view: sidebar, messages } = view();
  sidebar.onHost({ type: "child", id: "agent-a", child: { ...CHILD, cwd: "/work/project/sub" }, opened: true });
  assert.equal(sidebar.state.active, "s1");
  const [mother, child] = sidebar.state.sessions;
  assert.deepEqual([child.id, child.group, child.provider, child.task], ["agent-a", "agent-a", "codex", "working"]);
  assert.deepEqual(messages.at(-1), { type: "clear", id: "agent-a" }, "its row says it runs");
  sidebar.onHost({ type: "output", id: "agent-a", data: "hi" });
  assert.equal(messages.at(-1).data, "hi");
  sidebar.onMessage({ type: "activate", id: "agent-a" });
  assert.deepEqual([sidebar.state.active, sidebar.session("agent-a").group], ["agent-a", mother.group]);
  sidebar.onMessage({ type: "minimize", id: "agent-a" });
  assert.equal(sidebar.state.active, "s1");
  assert.notEqual(sidebar.session("agent-a").group, mother.group);
  assert.equal(messages.some((m) => m.type === "kill"), false, "it goes on");
  // Its pane says its size, and typing goes to it: the host runs it already, so nothing is started
  sidebar.onMessage({ type: "resize", id: "agent-a", cols: 90, rows: 30 });
  sidebar.onMessage({ type: "input", id: "agent-a", data: "y" });
  assert.deepEqual(messages.slice(-2).map((m) => m.type), ["resize", "input"]);
  assert.equal(sidebar.codexWaiting(), false, "its conversation is told, never guessed");
  sidebar.onHost({ type: "child", id: "agent-a", child: { ...CHILD, state: "done", conversation: "abc" } });
  assert.deepEqual([sidebar.session("agent-a").task, sidebar.session("agent-a").conversation], ["done", "abc"]);
  assert.equal(messages.filter((m) => m.type === "clear").length, 1, "its screen stays");
  // It ended: the word about its task leaves what the screen says, and Enter starts it again
  sidebar.onHost({ type: "exit", id: "agent-a", exitCode: 3 });
  sidebar.onHost({ type: "child", id: "agent-a", child: { ...CHILD, state: "error" } });
  assert.equal(sidebar.session("agent-a").task, "error");
  assert.equal(sidebar.terminal("agent-a").exited, true);
  assert.equal(messages.filter((m) => m.type === "clear").length, 1);
  // Opened again for the next message, in the pane it has
  sidebar.onHost({ type: "child", id: "agent-a", child: CHILD, opened: true });
  assert.deepEqual([messages.at(-2).type, messages.at(-1)], ["clear", { type: "resize", id: "agent-a", cols: 90, rows: 30 }]);
  sidebar.onHost({ type: "closed", id: "agent-a" });
  assert.deepEqual(sidebar.state.sessions.map((s) => s.id), ["s1"]);
  sidebar.onHost({ type: "child", id: "agent-a", child: { ...CHILD, state: "error" } });
  assert.equal(sidebar.state.sessions.length, 1, "a late word doesn't bring it back");
});

test("a child restarted is a session like any other: it goes on in its conversation, and its agent can't close it", async () => {
  const { view: sidebar, messages } = view();
  sidebar.onHost({ type: "child", id: "agent-a", child: { ...CHILD, agent: "claude", cwd: "/work/project/sub", conversation: "abc" }, opened: true });
  sidebar.restart("agent-a");
  await Promise.resolve();
  const create = messages.findLast((m) => m.type === "create");
  assert.equal(create.child, undefined);
  assert.match(create.args.join(" "), /--resume abc/);
  assert.equal(create.cwd, "/work/project/sub", "in its own folder");
  assert.deepEqual([sidebar.session("agent-a").parent, sidebar.session("agent-a").task], [undefined, undefined]);
  sidebar.onHost({ type: "closed", id: "agent-a" });
  assert.ok(sidebar.session("agent-a"));
});

test("the page is told when a session's agent waits for the person, also after a reload", async () => {
  const { view: sidebar, messages } = view();
  sidebar.onHost({ type: "waiting", id: "s1", kind: "permission" });
  assert.deepEqual(messages.at(-1), { type: "waiting", id: "s1", kind: "permission" });
  const before = messages.length;
  sidebar.onHost({ type: "waiting", id: "closed-here", kind: "permission" });
  assert.equal(messages.length, before);
  sidebar.hostClient.snapshot = async () => ({ s1: { running: true, screen: "", waiting: "question" } });
  await sidebar.replay();
  assert.deepEqual(messages.findLast((m) => m.type === "init").waiting, { s1: "question" });
});

test("after a reload the children are the ones the host runs", async () => {
  const { view: sidebar, messages } = view();
  sidebar.onHost({ type: "child", id: "agent-gone", child: CHILD, opened: true });
  sidebar.hostClient.snapshot = async () => ({ s1: { running: true, screen: "" }, "agent-new": { running: true, screen: "new", child: { ...CHILD, conversation: "abc" } } });
  await sidebar.replay();
  const init = messages.findLast((m) => m.type === "init");
  assert.deepEqual(init.state.sessions.map((s) => s.id), ["s1", "agent-new"]);
  assert.deepEqual([init.live, init.screens["agent-new"]], [["s1", "agent-new"], "new"]);
  // With no host in reach nothing is known, so nothing is closed
  sidebar.hostClient.snapshot = async () => null;
  await sidebar.replay();
  assert.equal(sidebar.state.sessions.length, 2);
  // A host that started again runs neither: both are there to resume
  sidebar.hostClient.snapshot = async () => ({});
  await sidebar.replay();
  assert.deepEqual(sidebar.state.sessions.map((s) => [s.id, s.parent, s.task]), [["s1", undefined, undefined], ["agent-new", undefined, undefined]]);
});

test("when the host stops, the children are sessions to resume, and a reload keeps them", async () => {
  const { view: sidebar } = view();
  sidebar.onHost({ type: "child", id: "agent-a", child: { ...CHILD, conversation: "abc" }, opened: true });
  sidebar.onHostLost();
  sidebar.hostClient.snapshot = async () => ({ s1: { running: true, screen: "" } }); // only the one resumed
  await sidebar.replay();
  assert.deepEqual(sidebar.state.sessions.map((s) => [s.id, s.parent, s.task]), [["s1", undefined, undefined], ["agent-a", undefined, undefined]]);
});

// The real view and the real actions, against a core that keeps its conversations in a list
function recentFlow() {
  const made = view();
  const { view: sidebar, vscode, messages } = made;
  const row = (id, extra) => ({ id, agent: "claude", side: "WSL", cwd: "/work/project", title: id, started: "2026-01-02T10:00:00Z", ended: "2026-01-02T10:05:00Z", accounts: [], running: false, ...extra });
  const core = { sessions: [row("one"), row("two", { agent: "codex" })], calls: [], answer: undefined, listing: undefined };
  const client = {
    async call(method, route, body) {
      if (method === "GET") {
        const sessions = [...core.sessions];
        await core.listing;
        return { ok: true, status: 200, json: { apiVersion: 3, sessions } };
      }
      core.calls.push([route, body]);
      if (core.answer) return core.answer;
      if (route.endsWith("/delete")) core.sessions = core.sessions.filter((s) => s.id !== body.id);
      return { ok: true, status: 200, json: { apiVersion: 3, ok: true, path: "/work/project/.artifacts/sessions/one.md" } };
    },
  };
  sidebar.accounts = { api: { client, message: () => ({ type: "usage", data: { sides: ["WSL"] } }) } };
  vscode.window.showWarningMessage = async (text, ...rest) => (made.warned.push(text), rest.at(-1));
  vscode.window.showInformationMessage = async (text) => void made.told.push(text);
  const shown = () => messages.filter((m) => m.type === "history").at(-1)?.rows.map((r) => r.id);
  const act = (action, menu) => sessionAction(vscode, sidebar, action, menu);
  const recent = (id, provider = "claude") => ({ webviewSection: "recent", conversation: id, provider, side: "WSL" });
  return { ...made, core, row, shown, act, recent };
}

test("deleting from Recent takes the row off the page at once, and a slow listing does not bring it back", async () => {
  const { view: sidebar, core, shown, act, recent, warned, messages } = recentFlow();
  await sidebar.refreshHistory();
  assert.deepEqual(shown(), ["one", "two"]);
  const slow = Promise.withResolvers();
  core.listing = slow.promise;
  const stale = sidebar.refreshHistory(); // read before the deletion, answered after it
  await act("delete", recent("one"));
  assert.deepEqual(core.calls, [["/api/sessions/delete", { id: "one", agent: "claude", side: "WSL", confirmed: true }]]);
  assert.deepEqual(shown(), ["two"], "before any listing answers");
  slow.resolve();
  await stale;
  await new Promise(setImmediate);
  assert.deepEqual(shown(), ["two"]);
  assert.deepEqual(messages.filter((m) => m.type === "working").map((m) => m.ids), [["one"], []]);
  assert.equal(warned.length, 1, "only the confirmation");
});

test("deleting an open session closes it, waits for its process, then deletes only its conversation", async () => {
  const { view: sidebar, core, row, shown, act, messages } = recentFlow();
  const id = sidebar.state.active;
  sidebar.update(sessions.remember(sidebar.state, id, { conversation: "mine", guessed: false }));
  core.sessions.push(row("mine"));
  await sidebar.refreshHistory();
  const stopped = Promise.withResolvers();
  sidebar.hostClient.waitForStop = () => stopped.promise;
  const deleting = act("delete", { webviewSection: "session", sessionId: id, conversation: "mine" });
  await new Promise(setImmediate);
  assert.deepEqual(messages.filter((m) => m.type === "kill"), [{ type: "kill", id }]);
  assert.deepEqual(core.calls, [], "its agent may still write");
  stopped.resolve();
  await deleting;
  await new Promise(setImmediate);
  assert.equal(sidebar.session(id), undefined);
  assert.deepEqual(core.sessions.map((s) => s.id), ["one", "two"]);
  assert.deepEqual(shown(), ["one", "two"]);
});

test("a refused deletion keeps the row, frees it and says why, so it can be tried again", async () => {
  const { view: sidebar, core, shown, act, recent, warned } = recentFlow();
  await sidebar.refreshHistory();
  core.answer = { ok: false, status: 409, json: { apiVersion: 3, ok: false, detail: "one is still running; close it first" } };
  await act("delete", recent("one"));
  assert.equal(warned.at(-1), "one is still running; close it first");
  assert.deepEqual(shown(), ["one", "two"]);
  core.answer = undefined;
  await act("delete", recent("one"));
  assert.deepEqual(shown(), ["two"]);
});

test("archiving from Recent keeps the row, and a second click while it works asks nothing", async () => {
  const { view: sidebar, core, shown, act, recent, told } = recentFlow();
  await sidebar.refreshHistory();
  await Promise.all([act("archive", recent("two", "codex")), act("archive", recent("two", "codex")), act("delete", recent("two", "codex"))]);
  assert.deepEqual(core.calls, [["/api/sessions/archive", { id: "two", agent: "codex", side: "WSL", under: "/work/project" }]]);
  assert.deepEqual(shown(), ["one", "two"]);
  assert.match(told.at(-1), /Session archived to/);
});

test("a reload restores SGR mouse reports only for Codex screens tracking the mouse", async () => {
  const { view: sidebar, messages } = view();
  sidebar.state = sessions.add(sidebar.state, "Codex", undefined, "codex");
  const id = sidebar.state.active;
  const screen = "\x1b[?1049h\x1b[?1003h";
  sidebar.hostClient.snapshot = async () => ({ s1: { running: true, screen }, [id]: { running: true, screen } });
  await sidebar.replay();
  assert.deepEqual(messages.at(-1).screens, { s1: screen, [id]: screen + "\x1b[?1006h" });
  sidebar.dispose();
});
