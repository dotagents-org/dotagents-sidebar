// Keep paths and account ids out of the page. A label can include a profile's email.
const path = require("node:path");
const fs = require("node:fs");
const { refusal } = require("../accounts/server-client.js");
const { available } = require("../shared/recent.js");
const sessions = require("./sessions.js");
const { agentOf } = require("./agent.js");

function historyOf(records, peer = undefined) {
  const local = new Set(records.filter((s) => !peer || s.side !== peer).map((s) => s.id));
  return records
    .filter((s) => (s.agent === "claude" || s.agent === "codex") && typeof s.id === "string" && /^[a-z0-9][a-z0-9_-]*$/i.test(s.id))
    .filter((s) => !peer || s.side !== peer || !local.has(s.id))
    .map((s) => ({
      remote: peer && s.side === peer ? peer : undefined,
      side: s.side,
      cwd: s.cwd,
      id: s.id,
      provider: s.agent,
      title: s.title,
      started: Date.parse(s.started),
      time: Date.parse(s.ended) || Date.parse(s.started) || 0,
      accounts: s.accounts.map((a) => a.label?.split(" (")[0] || "Unknown"),
      running: s.running,
    }))
    .sort((a, b) => b.time - a.time);
}

async function readRecords(client, query) {
  const { ok, json, status } = await client.call("GET", `/api/sessions?${query}`, undefined, { timeout: 90_000 });
  if (status === 404 || (ok && refusal(json) && !json.error)) return null;
  if (!ok || refusal(json) || !Array.isArray(json.sessions)) throw new Error("Could not list sessions");
  return json.sessions;
}

async function readHistory(client, folder, peer) {
  const records = await readRecords(client, `under=${encodeURIComponent(folder)}`);
  return records && historyOf(records, peer);
}

// A pending Codex process may still claim a rollout in its launch folder.
function excludePending(rows, pending) {
  return rows.filter((row) => row.remote || row.provider !== "codex" || !pending.some((s) => s.cwd === row.cwd && row.started >= s.startedAt));
}

function resumeFolder(folder, dir) {
  if (!dir) return folder;
  try {
    const relative = path.relative(fs.realpathSync(folder), fs.realpathSync(dir));
    if (!path.isAbsolute(relative) && relative.split(path.sep)[0] !== ".." && fs.statSync(dir).isDirectory()) return dir;
  } catch {
    // A transcript can outlive the directory it was written in.
  }
  return null;
}

// Only the id comes from the click. A second click or a late reply must not open a duplicate.
function resume(state, history, conversation, folder) {
  const row = available(history, state.sessions).find((s) => s.id === conversation);
  if (!row) return state;
  if (row.running) throw new Error(`This conversation is already running ${row.remote ? "on " + row.remote : "in another window or terminal"}.`);
  if (row.remote) throw new Error(`Resume this conversation on ${row.remote}.`);
  const dir = resumeFolder(folder, row.cwd);
  if (!dir) throw new Error("The conversation folder is no longer available in this workspace.");
  const next = sessions.add(state, agentOf(row).name, undefined, row.provider);
  return sessions.remember(next, next.active, { conversation, guessed: false, title: row.title, resumeCwd: row.cwd });
}

module.exports = { historyOf, readRecords, readHistory, excludePending, resume };
