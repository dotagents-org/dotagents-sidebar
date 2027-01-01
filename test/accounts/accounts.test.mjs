import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

// Plain CommonJS, loaded as VS Code loads it: what src/accounts/accounts.js decides without VS Code
const accounts = createRequire(import.meta.url)("../../src/accounts/accounts.js");
const drawn = (parts) => parts.map(({ name, ...part }) => part); // without the names of the menu

// One provider, an API 3 answer: what the sidebar showed before Codex.
const data = {
  current: { claude: { profile: "personal", state: "warn" } },
  slots: { claude: { WSL: "personal", Windows: "work" } },
  profiles: [
    { name: "personal", provider: "claude", state: "ok", avatar: "warn", windows: [{ kind: "session", pct: 79, resetsAt: "2026-11-12T15:17:00Z" }, { kind: "week", pct: 38 }, { kind: "model-week", model: "Opus", pct: 13 }] },
    { name: "work", provider: "claude", state: "ok", avatar: "ok", windows: [{ kind: "session", pct: 0 }, { kind: "week", pct: 11 }] },
  ],
};

test("the accounts show where dotagents has profiles, and the server is found where dotagents start leaves it", () => {
  assert.equal(accounts.stateDir({ DOTAGENTS_STATE_DIR: "/state" }, "/home/me"), "/state");
  assert.equal(accounts.stateDir({}, "/home/me"), path.join("/home/me", ".dotagents"));
  // Where earlier versions kept it, until install moves it
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "dotagents-sidebar-home-"));
  const earlier = path.join(home, ".config", "dotagents");
  fs.mkdirSync(path.join(earlier, "logs"), { recursive: true });
  assert.equal(accounts.stateDir({}, home), path.join(home, ".dotagents"));
  fs.writeFileSync(path.join(earlier, "profiles.json"), "{}");
  assert.equal(accounts.stateDir({}, home), earlier);
  fs.rmSync(home, { recursive: true });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dotagents-sidebar-accounts-"));
  try {
    assert.equal(accounts.hasAccounts(dir), false);
    fs.writeFileSync(path.join(dir, "profiles.json"), JSON.stringify({ version: 1, profiles: [] }));
    assert.equal(accounts.hasAccounts(dir), true);
    fs.renameSync(path.join(dir, "profiles.json"), path.join(dir, "current.json"));
    assert.equal(accounts.hasAccounts(dir), true, "the agents' own accounts have no profile");
    assert.equal(accounts.readServer(dir), null);
    fs.writeFileSync(path.join(dir, "start.json"), JSON.stringify({ port: 7337, token: "t", pid: 1 }));
    assert.deepEqual(accounts.readServer(dir), { port: 7337, token: "t", pid: 1 });
    fs.writeFileSync(path.join(dir, "start.json"), "{not json");
    assert.equal(accounts.readServer(dir), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("an answer in another API version is refused with what to update, and an error is passed on", () => {
  assert.equal(accounts.refusal({ apiVersion: 3, profiles: [] }), "");
  assert.match(accounts.refusal({ apiVersion: 1, profiles: [] }), /run dotagents update/, "version 1 is from before the providers");
  assert.equal(accounts.refusal({ apiVersion: 3, error: "profiles.json is not valid JSON" }), "dotagents: profiles.json is not valid JSON");
  assert.match(accounts.refusal({ apiVersion: 4 }), /update dotagents-sidebar/);
  assert.match(accounts.refusal({ apiVersion: 2, profiles: [] }), /run dotagents update/, "version 2 names the ChatGPT provider codex");
  assert.match(accounts.refusal({ version: 1, profiles: [] }), /run dotagents update/, "a server from before the API had a version");
});

const NOW = Date.parse("2026-11-12T12:00:00Z");
// The only account of its provider, as most people have it.
const one = { ...data, slots: { claude: { WSL: "personal" } }, profiles: [{ ...data.profiles[0], plan: "pro", avatar: "ok", account: { name: "Ana Example", email: "ana@example.com" } }] };
const withOne = (more) => accounts.groupsFor({ ...one, profiles: [{ ...one.profiles[0], ...more }] }, NOW)[0];

test("the status bar shows the only account's usage after the provider's mark: no name, no plan, no dot", () => {
  const groups = accounts.groupsFor(one, NOW);
  assert.equal(groups.length, 1, "one provider, one group");
  assert.deepEqual(drawn(groups[0].parts), [
    { text: "$(dotagents-claude)", tone: "mark" },
    { text: "5h", tone: "label" },
    { text: "━━━━━━", tone: "warn" },
    { text: "──", tone: "track" },
    { text: "79% ↻ 3h17m", tone: "warn" },
    { text: "7d", tone: "label" },
    { text: "━━━", tone: "ok" },
    { text: "─────", tone: "track" },
    { text: "38%", tone: "ok" },
  ]);
});

test("every part has a name of its own for the status bar's menu", () => {
  const names = accounts.groupsFor(both, NOW).flatMap((g) => g.parts.map((p) => p.name));
  assert.equal(new Set(names).size, names.length);
  assert.ok(names.every(Boolean));
  assert.deepEqual(withOne({}).parts.map((p) => p.name).slice(0, 5), ["Claude", "Claude 5h", "Claude 5h bar, used", "Claude 5h bar, left", "Claude 5h percentage"]);
});

test("a window says its reset from 70 percent and turns red at 90", () => {
  const resetsAt = "2026-11-12T13:00:00Z";
  const shown = (pct) => withOne({ windows: [{ kind: "session", pct, resetsAt }] }).parts.slice(-1).map(({ text, tone }) => ({ text, tone }))[0];
  assert.deepEqual(shown(69), { text: "69%", tone: "ok" });
  assert.deepEqual(shown(70), { text: "70% ↻ 1h00m", tone: "warn" });
  const bar = (pct) => withOne({ windows: [{ kind: "session", pct }] }).parts.slice(2, -1).map((p) => p.text).join("|");
  assert.deepEqual([bar(0), bar(100), bar(120)], ["────────", "━━━━━━━━", "━━━━━━━━"], "an empty or full bar has one piece");
  assert.deepEqual(shown(90), { text: "90% ↻ 1h00m", tone: "high" });
});

test("with several accounts of a provider, the plan of the one in use follows the mark", () => {
  const [{ parts }] = accounts.groupsFor({ ...data, profiles: data.profiles.map((p) => ({ ...p, plan: p.name === "personal" ? "max" : "pro" })) }, NOW);
  assert.deepEqual(parts.slice(0, 2).map((p) => p.text), ["$(dotagents-claude)", "Max"]);
});

test("an account that needs its login says so in place of the numbers, and one with no numbers yet says that", () => {
  const expired = withOne({ avatar: "error" });
  assert.deepEqual(drawn(expired.parts.slice(1)), [{ text: "sign in", tone: "high" }]);
  assert.match(expired.tooltip, /dotagents login personal/);
  const empty = withOne({ windows: [] });
  assert.deepEqual(drawn(empty.parts.slice(1)), [{ text: "no data", tone: "label" }]);
});

test("the tooltip has the account's plan, name, email, usage and resets, with nothing read as Markdown", () => {
  const lines = withOne({}).tooltip.replace(/\\/g, "").split(/ *\n+/);
  assert.deepEqual(lines, ["**Claude** Pro", "Ana, ana@example.com", "5h 79%, resets 3h 17m", "7d 38%"]);
  assert.match(withOne({ account: { name: "[x](command:y)", email: "" } }).tooltip, /\\\[x\\\]\\\(command\\:y\\\)/);
  assert.match(withOne({ account: { name: "Ana", email: "ana@example.com", org: "Example Org" } }).tooltip, /example\\.com {2}\nExample Org {2}\n5h/);
  const several = accounts.groupsFor(data, NOW)[0].tooltip;
  assert.match(several, /✓ \*\*personal\*\*/);
  assert.match(several, /\n\n\*\*work\*\* {2}\n5h 0% {2}\n7d 11%/);
});

test("the switch lists every account with its usage and where it is, the current one marked", () => {
  const items = accounts.pickItems(data);
  assert.deepEqual(items.map((i) => i.label), ["$(check) personal", "work"]);
  assert.equal(items[0].description, "Claude  5h 79%  7d 38%");
  assert.equal(items[1].detail, "current on Windows");
  assert.equal(items[1].profile, "work");
  const [own] = accounts.pickItems(one);
  assert.deepEqual([own.label, own.description], ["$(check) ana@example.com", "Claude  Pro  5h 79%  7d 38%"], "the account's own data, when the core says it");
});

test("dotagents start runs on its own: directly on Linux and macOS, through a hidden Start-Process on Windows", () => {
  assert.deepEqual(accounts.startCommand("linux"), ["dotagents", ["start"], { detached: true, stdio: "ignore" }]);
  assert.deepEqual(accounts.startCommand("darwin"), ["dotagents", ["start"], { detached: true, stdio: "ignore" }]);
  const [file, args, options] = accounts.startCommand("win32");
  assert.equal(file, "powershell.exe");
  // A detached PowerShell has no console and exits without running the command.
  assert.equal(options.detached, undefined);
  assert.ok(args.includes("Hidden"));
  assert.match(args.at(-1), /^Start-Process -WindowStyle Hidden -FilePath dotagents\.cmd -ArgumentList start$/);
});

// Two providers, an API 3 answer: Claude's pair and a ChatGPT seat in one slot.
const both = {
  ...data,
  current: { claude: data.current.claude, chatgpt: { profile: "hopper", state: "asleep" } },
  slots: { claude: data.slots.claude, chatgpt: { WSL: "hopper" } },
  profiles: [
    ...data.profiles,
    { name: "hopper", provider: "chatgpt", plan: "team", color: "#7B61A8", state: "ok", avatar: "ok", windows: [{ kind: "session", pct: 40 }, { kind: "week", pct: 95 }] },
    { name: "dijkstra", provider: "chatgpt", plan: "team", color: "#B8862B", state: "no-data", avatar: "asleep", windows: [] },
  ],
};

test("with a ChatGPT account the status bar has a second group, led by the OpenAI mark and reading the codex current", () => {
  const [claude, codex] = accounts.groupsFor(both, Date.parse("2026-11-12T12:00:00Z"));
  assert.equal(claude.parts[0].text, "$(dotagents-claude)");
  assert.equal(codex.parts[0].text, "$(dotagents-openai)");
  assert.equal(codex.parts[5].text, "40%", "the ChatGPT current's usage");
  assert.match(codex.tooltip, /✓ \*\*hopper\*\* Business {2}\n5h 40% {2}\n7d 95%/);
  assert.match(codex.tooltip, /\n\n\*\*dijkstra\*\* Business {2}\nno data/);
  assert.doesNotMatch(codex.tooltip, /personal/, "each group lists its own provider's accounts");
  assert.doesNotMatch(claude.tooltip, /hopper/);
});

test("a ChatGPT profile without a codex current falls back to the first one, and with none there is no ChatGPT group", () => {
  const { current, ...rest } = both;
  const [, codex] = accounts.groupsFor({ ...rest, current: { claude: current.claude } });
  assert.equal(codex.parts[0].text, "$(dotagents-openai)");
  assert.equal(accounts.groupsFor(data).length, 1);
});

test("with no Claude profile the first group is the brand, and the ChatGPT one still shows", () => {
  const onlyCodex = { ...both, profiles: both.profiles.filter((p) => p.provider === "chatgpt"), current: { claude: { profile: "dotagents", state: "asleep" }, codex: both.current.codex } };
  const [brand, codex] = accounts.groupsFor(onlyCodex);
  assert.equal(brand.parts[0].text, "$(dotagents-accounts) dotagents");
  assert.equal(codex.parts[0].text, "$(dotagents-openai)");
});

test("the switch lists both providers' accounts, Claude first, the provider named and each current one marked", () => {
  const items = accounts.pickItems(both);
  assert.deepEqual(items.map((i) => [i.label, i.provider]), [["$(check) personal", "claude"], ["work", "claude"], ["$(check) hopper", "chatgpt"], ["dijkstra", "chatgpt"]]);
  assert.equal(items[2].description, "ChatGPT  Business  5h 40%  7d 95%");
  assert.equal(items[2].detail, "current on WSL");
  assert.equal(items[3].description, "ChatGPT  Business");
  assert.equal(items[3].profile, "dijkstra", "the switch posts the profile, whichever the provider");
});

test("a marked account can be switched until it is in every slot of its provider", () => {
  const sides = ["WSL", "Windows"];
  const slots = { ...both.slots, chatgpt: { WSL: "hopper", Windows: "dijkstra" } };
  const snapshot = { ...both, sides, slots };
  const [claude, , codex] = accounts.pickItems(snapshot);
  assert.equal(accounts.inEverySlot(snapshot, claude), false);
  assert.equal(accounts.inEverySlot(snapshot, codex), false);
  assert.equal(accounts.inEverySlot({ ...snapshot, slots: { ...slots, chatgpt: { WSL: "hopper", Windows: "hopper" } } }, codex), true);
  const peerOff = { ...snapshot, slots: both.slots, peer: { name: "Windows", up: false } };
  assert.equal(accounts.inEverySlot(peerOff, codex), false, "the offline side's slot is unknown");
  assert.equal(accounts.inEverySlot({ ...both, sides: ["WSL"] }, codex), true, "a standalone machine has one slot");
});

test("a provider's view takes its profiles, its slots and its current from an API 3 answer", () => {
  const codex = accounts.forProvider(both, "chatgpt");
  assert.deepEqual(codex.profiles.map((p) => p.name), ["hopper", "dijkstra"]);
  assert.deepEqual(codex.slots, { WSL: "hopper" });
  assert.equal(codex.current.profile, "hopper");
  assert.deepEqual(accounts.forProvider(both, "claude").slots, data.slots.claude);
  assert.deepEqual(accounts.forProvider({ ...data, slots: undefined }, "chatgpt").slots, {});
});

// What the sidebar shows of the table comes from src/accounts/providers.js, whatever the API's profiles say.
const withUnknown = { ...both, profiles: [...both.profiles, { name: "ghost", provider: "gemini", state: "ok", avatar: "ok", windows: [{ kind: "session", pct: 1 }] }] };

test("both providers: the panel is told each one's name, tool and mark, and the status bar and the pick list use the same table", () => {
  const table = accounts.panelProviders;
  assert.deepEqual(Object.keys(table), ["claude", "chatgpt"], "Claude first");
  assert.deepEqual([table.claude.title, table.claude.agent, table.chatgpt.title, table.chatgpt.agent], ["Claude", "Claude Code", "ChatGPT", "Codex"]);
  assert.notEqual(table.claude.mark, table.chatgpt.mark);
  assert.ok(table.claude.mark && table.chatgpt.mark);
  assert.equal(accounts.groupsFor(both).length, 2);
  assert.equal(accounts.pickItems(both).find((i) => i.provider === "chatgpt").description.split("  ")[0], "ChatGPT");
});

test("Claude only: with no ChatGPT profile there is no ChatGPT group in the status bar nor in the pick list", () => {
  const claudeOnly = { ...both, profiles: both.profiles.filter((p) => p.provider === "claude") };
  assert.equal(accounts.groupsFor(claudeOnly).length, 1);
  assert.deepEqual(accounts.pickItems(claudeOnly).map((i) => i.provider), ["claude", "claude"]);
  assert.equal(accounts.known(claudeOnly).profiles.length, 2);
});

test("an unknown provider id is skipped: no group, no pick item, and not in what the panel gets", () => {
  assert.equal(accounts.groupsFor(withUnknown).length, 2);
  assert.ok(!accounts.pickItems(withUnknown).some((i) => i.profile === "ghost"));
  assert.deepEqual(accounts.known(withUnknown).profiles.map((p) => p.name), ["personal", "work", "hopper", "dijkstra"]);
  assert.deepEqual(accounts.groupsFor({ ...data, profiles: [{ ...data.profiles[0], provider: "gemini" }] })[0].parts[0].text, "$(dotagents-accounts) dotagents", "only unknown profiles leave Claude's brand group");
});
