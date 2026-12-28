// The account a session opens in: the current one of its provider, which `dotagents switch` writes in
// <state>/current.json with the variable that opens that account's folder (dotagents' ADR 0010).
// Read at each launch, so a switch needs no reload; a session already open stays in its account.
"use strict";

const fs = require("node:fs");
const path = require("node:path");

// Each agent's provider, and the one variable that says which folder it opens.
const ACCOUNTS = { claude: { provider: "claude", variable: "CLAUDE_CONFIG_DIR" }, codex: { provider: "chatgpt", variable: "CODEX_HOME" } };

// env with the agent's folder set, or taken away for the one the agent uses by itself (null in the
// file). Without the file, or without an account chosen there, env as it is.
function accountEnv(env, agentId, stateDir) {
  const account = ACCOUNTS[agentId];
  let folder;
  try {
    folder = JSON.parse(fs.readFileSync(path.join(stateDir, "current.json"), "utf8"))[account.provider]?.env?.[account.variable];
  } catch {
    return env; // no dotagents profiles here, or an older dotagents
  }
  if (folder !== null && typeof folder !== "string") return env;
  const { [account.variable]: _, ...rest } = env;
  return folder === null ? rest : { ...rest, [account.variable]: folder };
}

module.exports = { accountEnv };
