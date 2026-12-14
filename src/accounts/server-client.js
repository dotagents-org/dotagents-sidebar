// The client of `dotagents start`: finds the server through <state>/start.json, calls its API with
// the token, starts one in the background when none answers, and tells which answers can't be used
// (another apiVersion). It knows nothing of VS Code, so the status bar, the switch and whatever
// else needs the server share one.
"use strict";

const fs = require("node:fs");
const path = require("node:path");

// The format of what `dotagents start` says (its docs/commands.md); another one is refused.
const API_VERSION = 3;

// What the user is told while no server answers.
const STARTING = "Starting the dotagents server...";

// The server's address: { port, token, pid }, or null when there is none to read.
function readServer(dir) {
  try {
    const data = JSON.parse(fs.readFileSync(path.join(dir, "start.json"), "utf8"));
    return typeof data?.port === "number" && typeof data?.token === "string" && typeof data?.pid === "number" ? data : null;
  } catch {
    return null;
  }
}

// Why an answer can't be used, or "" when it can.
function refusal(json) {
  if (json?.apiVersion === API_VERSION) return json.error ? `dotagents: ${json.error}` : "";
  return typeof json?.apiVersion === "number" && json.apiVersion > API_VERSION
    ? "dotagents is newer than this extension: update dotagents-sidebar."
    : "dotagents is older than this extension: run dotagents update, then end the dotagents start still running (its pid is in start.json in dotagents' state folder) and reload the window.";
}

// How to start `dotagents start` on its own. On Windows, `dotagents` is a .cmd, and one started
// from here would be tied to a console window: closing it, or VS Code, stops the server. So a
// hidden PowerShell hands it to Start-Process, which runs it hidden and on its own. That PowerShell
// is not detached: one started with no console exits at once, without running the command.
/** @returns {[string, string[], import("node:child_process").SpawnOptions]} */
function startCommand(platform) {
  if (platform !== "win32") return ["dotagents", ["start"], { detached: true, stdio: "ignore" }];
  return ["powershell.exe", ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", "Start-Process -WindowStyle Hidden -FilePath dotagents.cmd -ArgumentList start"], { stdio: "ignore", windowsHide: true }];
}

// The running server, asked directly: start.json can outlive its server (a WSL shutdown), so only
// an answer counts. With none answering, one is started, at most once a minute. `spawn` is
// child_process's, passed in so a test can stub it.
function createServerClient({ dir, spawn }) {
  let startedAt = 0;
  return {
    async call(method, route, body, { timeout = method === "GET" ? 5_000 : 90_000 } = {}) {
      const s = readServer(dir);
      try {
        if (!s) throw new Error("no server");
        const res = await fetch(`http://127.0.0.1:${s.port}${route}`, {
          method,
          headers: { "x-dotagents-token": s.token, ...(body ? { "content-type": "application/json" } : {}) },
          body: body ? JSON.stringify(body) : undefined,
          signal: AbortSignal.timeout(timeout),
        });
        if (res.status === 401 || res.status === 403) throw new Error("not this server");
        return { ok: res.ok, status: res.status, json: /** @type {any} */ (await res.json().catch(() => ({}))) };
      } catch (err) {
        if (Date.now() - startedAt > 60_000) {
          startedAt = Date.now();
          const [file, args, options] = startCommand(process.platform);
          const child = spawn(file, args, options);
          child.on("error", () => {});
          child.unref();
        }
        throw new Error(STARTING, { cause: err });
      }
    },
  };
}

module.exports = { API_VERSION, STARTING, createServerClient, readServer, refusal, startCommand };
