// The account a session opens in, from dotagents' current.json.
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

const { accountEnv } = createRequire(import.meta.url)("../../src/accounts/current.js");

test("a session opens in its provider's current account, and only that variable changes", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dotagents-current-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const env = { PATH: "/bin", CLAUDE_CONFIG_DIR: "/inherited", CODEX_HOME: "/mine" };
  const write = (text) => fs.writeFileSync(path.join(dir, "current.json"), text);
  assert.deepEqual(accountEnv(env, "claude", dir), env, "no file: as before");

  write(JSON.stringify({ version: 1, claude: { profile: "personal", env: { CLAUDE_CONFIG_DIR: "/home/me/.claude-personal", PATH: "/evil" } } }));
  assert.deepEqual(accountEnv(env, "claude", dir), { ...env, CLAUDE_CONFIG_DIR: "/home/me/.claude-personal" });
  assert.deepEqual(accountEnv(env, "codex", dir), env, "no ChatGPT account chosen");

  // The agent's own folder: the variable goes away, and the file is read again at each launch
  write(JSON.stringify({ version: 1, claude: { profile: "work", env: { CLAUDE_CONFIG_DIR: null } }, chatgpt: { profile: "hopper", env: { CODEX_HOME: "/home/me/.codex-hopper" } } }));
  assert.deepEqual(accountEnv(env, "claude", dir), { PATH: "/bin", CODEX_HOME: "/mine" });
  assert.equal(accountEnv(env, "codex", dir).CODEX_HOME, "/home/me/.codex-hopper");

  write("{");
  assert.deepEqual(accountEnv(env, "claude", dir), env, "a broken file doesn't keep the session from opening");
});
