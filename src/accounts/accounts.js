// The accounts of dotagents (Claude and ChatGPT), when it is installed: the current account of each
// provider and its usage in the status bar, the switch command, and a summary and panel in the view. Everything
// comes from `dotagents start` on the side the window runs on (in WSL for a WSL window), found
// through <state>/start.json; with none answering, one is started in the background. The rules
// (states, projections, the switch) live in dotagents; this file only shows them.
//
// The functions above startAccounts decide without VS Code, so the tests run them.
"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { level, label, planOf, span } = require("../../webview/accounts/usage.js");
const { API_VERSION, STARTING, createServerClient, readServer, refusal, startCommand } = require("./server-client.js");

// The same folder as dotagents' stateDir: ~/.dotagents, or where earlier versions kept it while the state is
// still there (dotagents install moves it).
function stateDir(env = process.env, home = os.homedir()) {
  const earlier = path.join(env.XDG_CONFIG_HOME || path.join(home, ".config"), "dotagents");
  const inUse = ["workspaces.json", "profiles.json"].some((name) => fs.existsSync(path.join(earlier, name)));
  return env.DOTAGENTS_STATE_DIR || (inUse ? earlier : path.join(home, ".dotagents"));
}

// dotagents is set up on this side once it knows an account: one it was told about (profiles.json) or the
// agents' own, current since install (current.json). Then the accounts tab shows.
const hasAccounts = (dir) => ["profiles.json", "current.json"].some((name) => fs.existsSync(path.join(dir, name)));

// The windows the status bar and the pick list show; the per-model ones are the panel's.
const mainWindows = (profile) => profile.windows.filter((w) => w.kind !== "model-week");

// "5h 79%  7d 38%": the session and the week, two spaces apart (no middle dot, as in the CLI).
function usageText(profile) {
  return mainWindows(profile)
    .map((w) => `${label(w)} ${w.pct}%`)
    .join("  ");
}

// "3h17m", "4d18h": the time to a reset, short, as in the statusLine.
function shortSpan(ms) {
  const m = Math.max(0, Math.floor(ms / 60000));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h${String(m % 60).padStart(2, "0")}m` : `${Math.floor(h / 24)}d${h % 24}h`;
}

// The provider's mark leads its group in the status bar: the company's, as on the panel's cards.
const { PROVIDERS } = require("./providers.js");
// A profile's provider id (claude when the field is missing), or "" for one the table doesn't know.
const providerOf = (p) => { const id = p.provider || "claude"; return PROVIDERS[id] ? id : ""; };
// A profile's product plan ("Pro", "Team Standard").
const plan = (p) => planOf(p, PROVIDERS[providerOf(p)].plans);
// Why an account can't be read, in the panel's words; "" when it can.
const loginProblem = (p) => (p.avatar === "error" ? p.error || `no login here, run: dotagents login ${p.name}` : "");

// An account in the status bar, as parts with a tone each, since an item has one color, and a name
// each, for the status bar's own menu, which lists every item: the
// provider's mark, with the plan only when the provider has several accounts, then each window's
// label, its 8-cell bar (used in ━ in the level's color, the rest in ─) and its percentage in the
// level's color, from 70% on with ↻ and the time to the reset.
// [mark]  5h ━━━━━━── 79% ↻ 3h17m  7d ━━━───── 38%
function parts(profile, several, now = Date.now()) {
  const { title, icon } = PROVIDERS[providerOf(profile)];
  const out = [{ text: `$(${icon})`, tone: "mark", name: title }];
  if (several && plan(profile)) out.push({ text: plan(profile), tone: "label", name: `${title} plan` });
  if (loginProblem(profile)) return [...out, { text: "sign in", tone: "high", name: `${title} status` }];
  const windows = mainWindows(profile);
  if (!windows.length) return [...out, { text: "no data", tone: "label", name: `${title} status` }];
  for (const w of windows) {
    const reset = w.pct >= 70 && w.resetsAt ? ` ↻ ${shortSpan(Date.parse(w.resetsAt) - now)}` : "";
    const used = Math.max(0, Math.min(8, Math.round((w.pct / 100) * 8)));
    const tone = level(w.pct);
    const name = `${title} ${label(w)}`;
    out.push({ text: label(w), tone: "label", name });
    if (used) out.push({ text: "━".repeat(used), tone, name: `${name} bar, used` });
    if (used < 8) out.push({ text: "─".repeat(8 - used), tone: "track", name: `${name} bar, left` });
    out.push({ text: `${w.pct}%${reset}`, tone, name: `${name} percentage` });
  }
  return out;
}

// The theme's color of each tone, the panel's. The mark has its provider's, or the text's
// as in the panel, said outright: VS Code recolors an item with no color under the mouse, and the marks must act alike.
const TONES = { mark: "foreground", label: "descriptionForeground", track: "disabledForeground", ok: "charts.green", warn: "charts.orange", high: "charts.red" };

// Names and emails are data: none of their characters is Markdown in the tooltip.
const plain = (text) => String(text).replace(/[!-/:-@[-`{-~]/g, "\\$&");

// The tooltip: the panel's data of each of a provider's accounts, the one in use checked when there
// are several. An account the core doesn't say whose it is goes by the profile's name.
function tooltipFor(title, profiles, current, now) {
  const several = profiles.length > 1;
  const accounts = profiles.map((p) => {
    const { name = "", email = "", org = "" } = p.account || {};
    const identity = plain([name.split(" ")[0], email].filter(Boolean).join(", ") || p.name);
    const lines = mainWindows(p).map((w) => `${label(w)} ${w.pct}%${w.resetsAt && !w.reset ? `, resets ${span(Date.parse(w.resetsAt) - now)}` : ""}`);
    const problem = loginProblem(p);
    if (problem) lines.unshift(plain(problem));
    else if (!lines.length) lines.push("no data");
    const head = several ? [`${p === current ? "✓ " : ""}**${identity}** ${plain(plan(p))}`] : [`**${title}** ${plain(plan(p))}`, identity];
    return [...head.map((line) => line.trimEnd()), ...(org ? [plain(org)] : []), ...lines].join("  \n");
  });
  return [...(several ? [`**${title}**`] : []), ...accounts].join("\n\n");
}

// One provider's part of an API 3 answer, as the functions below take it: its profiles, its slots
// ({ WSL: "work" }) and its current account.
const forProvider = (data, id) => ({ ...data, profiles: data.profiles.filter((p) => providerOf(p) === id), slots: (data.slots && data.slots[id]) || {}, current: data.current && data.current[id] });

// The answer without the profiles of a provider this sidebar doesn't know.
const known = (data) => ({ ...data, profiles: data.profiles.filter((p) => providerOf(p)) });

// What the panel needs of the table (it runs in a webview and can't require): each provider's account
// name, tool and mark.
const panelProviders = Object.fromEntries(Object.entries(PROVIDERS).map(([id, { title, agent, mark, color, plans }]) => [id, { title, agent, mark, color, plans }]));

// The providers that have a profile, Claude first.
const providersOf = (data) => Object.keys(PROVIDERS).filter((id) => data.profiles.some((p) => providerOf(p) === id));

// A provider's group of the status bar: its current account's usage, in parts. No background: it
// would override the parts' colors. `view` is forProvider's.
function statusFor(view, now = Date.now()) {
  const current = view.profiles.find((p) => p.name === view.current?.profile) || view.profiles[0];
  if (!current) return { parts: [{ text: "$(dotagents-accounts) dotagents", tone: "mark", name: "accounts" }], title: "dotagents", tooltip: "Not signed in: claude auth login" };
  const { title, color } = PROVIDERS[providerOf(current)];
  return { parts: parts(current, view.profiles.length > 1, now), title, color, tooltip: tooltipFor(title, view.profiles, current, now) };
}

// Every group of the status bar, one per provider, Claude first: Claude's even with no profile
// (the brand and how to add one), ChatGPT's only when there is a ChatGPT profile.
function groupsFor(data, now = Date.now()) {
  const ids = ["claude", ...providersOf(data).filter((id) => id !== "claude")];
  return ids.map((id) => statusFor(forProvider(data, id), now));
}

// The accounts to pick from, both providers' (Claude first), each provider's current one marked.
function pickItems(data) {
  return known(data).profiles.map((p) => {
    const id = providerOf(p);
    const slots = (data.slots && data.slots[id]) || {};
    const sides = Object.keys(slots).filter((s) => slots[s] === p.name);
    return {
      label: `${p.name === data.current?.[id]?.profile ? "$(check) " : ""}${p.account?.email || p.name}`,
      profile: p.name,
      provider: id,
      description: [PROVIDERS[id].title, plan(p), usageText(p)].filter(Boolean).join("  "),
      detail: sides.length ? `current on ${sides.join(" and ")}` : p.avatar === "error" ? "no login here" : "",
    };
  });
}

// The status bar's current account may be so on just one side. Switching targets every side.
function inEverySlot(data, { provider, profile }) {
  const sides = data?.sides || [];
  const slots = data?.slots?.[provider];
  return sides.length > 0 && sides.every((side) => slots?.[side] === profile);
}

const POLL_MS = 10_000;

// The accounts in VS Code: the status bar, the switch command, and what the view's accounts tab
// needs: the panel's folder (panelRoot), what the panel is told (message(), and onDidChange when it
// changes) and its actions (act). Null when dotagents isn't set up on this side.
function startAccounts(vscode, context) {
  const { spawn } = require("node:child_process");
  const dir = stateDir();
  if (!hasAccounts(dir)) return null;
  const api = createServerClient({ dir, spawn });

  let data = null;
  let down = STARTING;
  const listeners = new Set();

  const message = () => (data ? { type: "usage", data: known(data), providers: panelProviders } : { type: "down", detail: down });

  async function act(action, body) {
    let result;
    try {
      const { ok, json } = await api.call("POST", `/api/${action}`, body || {});
      // next: what to do after a switch, in the core's words (the switch command's last line)
      result = json.apiVersion !== API_VERSION ? { ok: false, detail: refusal(json) } : { ok, detail: json.detail || json.error || "", ...(json.next ? { next: json.next } : {}) };
    } catch (err) {
      result = { ok: false, detail: err.message };
    }
    refresh();
    return result;
  }

  // The status bar: one item per part of each provider's group, side by side, since an item has
  // one color. Only the first of a group, the mark, has the tooltip and opens the accounts panel on a
  // click (src/extension.js); with no command, VS Code leaves the rest still under the mouse. All items share one priority: VS Code breaks ties by a hash of the
  // extension id, then by the order the items were added, so no other extension's item can land
  // between them. The items live in one list, added in order and only shown or hidden, so the
  // groups stay together whatever their length. Each needs an id: without one VS Code numbers
  // them from zero in each extension host, and in a WSL window, which has two, the first one would
  // collide with the other side's first and take its place.
  const items = [];
  function showGroups(groups) {
    const list = groups.flatMap((g) => g.parts.map((part, n) => ({ ...part, first: n === 0, title: g.title, color: g.color, tooltip: g.tooltip })));
    while (items.length < list.length) {
      const item = vscode.window.createStatusBarItem(`dotagentsSidebar.account.${items.length}`, vscode.StatusBarAlignment.Right, 100);
      items.push(item);
    }
    items.forEach((item, n) => {
      const entry = list[n];
      if (!entry) return item.hide();
      item.name = `dotagents: ${entry.name}`;
      item.text = entry.text;
      item.color = entry.tone === "mark" && entry.color ? entry.color : new vscode.ThemeColor(TONES[entry.tone]);
      item.tooltip = entry.first ? entry.tooltip : undefined;
      item.command = entry.first ? "dotagentsSidebar.showAccounts" : undefined;
      // The mark alone says nothing to a screen reader
      item.accessibilityInformation = entry.first ? { label: entry.title } : undefined;
      item.show();
    });
  }
  const showDown = () => showGroups([{ parts: [{ text: "$(dotagents-accounts) dotagents", tone: "label", name: "accounts" }], title: "dotagents", tooltip: down }]);

  async function refresh() {
    try {
      const { ok, json } = await api.call("GET", "/api/usage");
      const why = refusal(json);
      if (!ok || why) throw new Error(why || "no answer");
      data = json;
      showGroups(groupsFor(data).map((g) => ({ ...g, tooltip: new vscode.MarkdownString(g.tooltip) })));
    } catch (err) {
      data = null;
      down = err.message;
      showDown();
    }
    for (const listener of listeners) listener(message());
  }

  async function switchAccount() {
    if (!data) return vscode.window.showWarningMessage(`dotagents: ${down}`);
    const pick = await vscode.window.showQuickPick(pickItems(data), { placeHolder: "Switch account, on every side" });
    if (!pick || inEverySlot(data, pick)) return;
    await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `dotagents: switching to ${pick.profile}` }, async () => {
      const result = await act("switch", { profile: pick.profile, provider: pick.provider });
      const next = result.next || ""; // only when the account changed
      if (result.ok) vscode.window.showInformationMessage(`dotagents: ${result.detail || `now ${pick.profile}`}${next ? `. ${next}` : ""}`);
      // A switch can change this side's account and then fail on the other: the next step still holds here
      else vscode.window.showErrorMessage(`dotagents: ${result.detail || "the switch failed"}${result.next ? `. ${result.next}` : ""}`);
    });
  }

  showDown();
  const timer = setInterval(refresh, POLL_MS);
  context.subscriptions.push(
    { dispose: () => items.forEach((i) => i.dispose()) },
    { dispose: () => clearInterval(timer) },
    vscode.commands.registerCommand("dotagentsSidebar.switchAccount", switchAccount)
  );
  refresh();
  return {
    client: api,
    get peer() {
      return data?.peer?.name;
    },
    panelRoot: vscode.Uri.joinPath(context.extensionUri, "webview", "accounts"),
    message,
    onDidChange(listener) {
      listeners.add(listener);
      return { dispose: () => listeners.delete(listener) };
    },
    act,
  };
}

module.exports = { API_VERSION, forProvider, groupsFor, startCommand, stateDir, hasAccounts, readServer, refusal, usageText, statusFor, pickItems, inEverySlot, known, panelProviders, startAccounts };
