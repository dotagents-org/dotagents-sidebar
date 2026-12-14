const fs = require("fs");
const net = require("net");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");

// The extension's side of the agents' host, which dotagents runs (`dotagents host`, ADR 0009: the core
// runs the agents, the sidebar draws them). One host serves every window on this side; each window greets
// it as its owner and sees only its own sessions. This finds the host through the file it leaves
// (<state>/host.json), starts it when none answers, sends to it, and asks for snapshots. What the host's
// messages mean is the owner's: it passes onMessage and onLost. The messages are the core's
// docs/host-protocol.md.

// The protocol this extension speaks; the host refuses another one instead of misreading it
const PROTOCOL = 2;

// How long a host has to answer the greeting, and to start
const GREET_MS = 3000;
const START_MS = 10_000;

// Lines of JSON over a socket
function channel(socket, onMessage, onClose) {
  let buffer = "";
  socket.setEncoding("utf8");
  socket.on("data", (chunk) => {
    buffer += chunk;
    let end;
    while ((end = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 1);
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        continue;
      }
      if (msg && typeof msg === "object" && typeof msg.type === "string") onMessage(msg);
    }
  });
  socket.on("error", () => {}); // a closed peer; "close" follows
  socket.on("close", () => onClose && onClose());
  return {
    send: (msg) => {
      if (!socket.destroyed) socket.write(JSON.stringify(msg) + "\n");
    },
    close: () => socket.end(),
    destroy: () => socket.destroy(),
  };
}

/** @returns {Promise<ReturnType<typeof channel>>} */
function connect(socketPath, onMessage, onClose) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(socketPath);
    socket.once("error", reject);
    socket.once("connect", () => {
      socket.off("error", reject);
      resolve(channel(socket, onMessage, onClose));
    });
  });
}

// The running host's socket, from the file it leaves; none when there is no file or it can't be read
function readEndpoint(state) {
  try {
    const endpoint = JSON.parse(fs.readFileSync(path.join(state, "host.json"), "utf8"));
    return typeof endpoint?.socket === "string" ? endpoint : null;
  } catch {
    return null;
  }
}

// How to start `dotagents host` on its own. On Windows `dotagents` is a .cmd, which a hidden
// PowerShell hands to Start-Process so no console window holds it, as `dotagents start` is started
// (src/accounts/server-client.js).
/** @returns {[string, string[], import("node:child_process").SpawnOptions]} */
function startCommand(platform = process.platform) {
  if (platform === "win32") return ["powershell.exe", ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", "Start-Process -WindowStyle Hidden -FilePath dotagents.cmd -ArgumentList host"], { stdio: "ignore", windowsHide: true, cwd: os.homedir() }];
  return ["dotagents", ["host"], { detached: true, stdio: "ignore", cwd: os.homedir() }];
}

// A host that answers but speaks another protocol: what to do about it, not worth retrying
class Refused extends Error {}

function refusal(theirs) {
  return theirs < PROTOCOL
    ? "dotagents is older than this extension: run dotagents update, then end the dotagents host still running (its pid is in host.json in dotagents' state folder) and reload the window."
    : "dotagents is newer than this extension: update dotagents-sidebar.";
}

const MISSING = "The sessions run in dotagents, which isn't installed on this side of the machine: install it (https://github.com/dotagents-org/dotagents-core), then reload the window.";
const NOT_STARTED = "dotagents host did not start: run dotagents update (an older dotagents has no host), then reload the window. dotagents logs says why it failed.";

class HostClient {
  /** @param {{ where: () => { owner: string, state: string }, onMessage: (msg: any) => void, onLost: () => void, log?: (text: string) => void, start?: () => [string, string[], import("node:child_process").SpawnOptions] }} options */
  constructor({ where, onMessage, onLost, log = (_text) => {}, start = () => startCommand() }) {
    this.where = where;
    this.onMessage = onMessage;
    this.onLost = onLost;
    this.log = log;
    this.start = start;
    this.stops = new Map();
    this.snapshots = []; // the replies the host still owes, in order
    this.held = undefined; // messages that came right after a snapshot, until whoever asked for it has drawn it
    this.greeting = undefined; // the greeting being answered: { resolve, reject }
    this.link = undefined; // the greeted connection
    this.ready = undefined;
    this.closed = false;
  }

  // The connection to the host, which is started when it isn't running
  connect() {
    if (!this.ready) {
      this.ready = this.reach().catch((err) => {
        this.ready = undefined;
        throw err;
      });
    }
    return this.ready;
  }

  // The host in host.json, greeted; a host that is gone, or a file left behind, counts as none
  async greet() {
    const { owner, state } = this.where();
    const endpoint = readEndpoint(state);
    if (!endpoint) throw new Error("no host");
    /** @type {any} */
    let link;
    link = await connect(
      endpoint.socket,
      (msg) => this.receive(msg),
      () => this.lost(link),
    );
    try {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("the host did not answer")), GREET_MS);
        this.greeting = {
          link,
          resolve: (msg) => (clearTimeout(timer), resolve(msg)),
          reject: (err) => (clearTimeout(timer), reject(err)),
        };
        link.send({ type: "hello", protocol: PROTOCOL, owner });
      });
    } catch (err) {
      link.destroy();
      throw err;
    } finally {
      this.greeting = undefined;
    }
    this.link = link;
    return link;
  }

  async reach() {
    try {
      return await this.greet();
    } catch (err) {
      if (err instanceof Refused) throw err;
    }
    // None answers: start one. A command that isn't there, or that ends before the host answers, is
    // told apart where it can be; on Windows the PowerShell ends at once by design, so only the wait tells.
    const [file, args, options] = this.start();
    let ended = false;
    let missing = false;
    const child = spawn(file, args, options);
    const deadline = Date.now() + START_MS; // greetings that wait count too
    child.on("error", (err) => {
      ended = true;
      missing = /** @type {NodeJS.ErrnoException} */ (err).code === "ENOENT";
    });
    if (file !== "powershell.exe") child.on("exit", () => (ended = true));
    child.unref();
    // One more try after it ends: a host that found another one running ends at once, and that one answers
    for (let last = false; Date.now() < deadline && !last; ) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      last = ended;
      try {
        const link = await this.greet();
        this.log(`started dotagents host for ${this.where().owner}`);
        return link;
      } catch (err) {
        if (err instanceof Refused) throw err;
      }
    }
    this.log(`dotagents host did not start${missing ? ": dotagents is not on the PATH" : ""}`);
    throw new Error(missing ? MISSING : NOT_STARTED);
  }

  // Rejects when the host can't be reached
  async send(msg) {
    (await this.connect()).send(msg);
  }

  // What the host is running for this window, by session id, each screen with at most `scrollback`
  // lines of history; null when it can't be reached, or is lost before it answers
  async snapshot(scrollback) {
    try {
      const link = await this.connect();
      return await new Promise((resolve) => {
        this.snapshots.push(resolve);
        link.send(scrollback === undefined ? { type: "snapshot" } : { type: "snapshot", scrollback });
      });
    } catch {
      return null;
    }
  }

  // Register before close sends kill. A host that never says "stopped" leaves deletion waiting at most
  // five seconds, after which the core checks whether the process still runs.
  waitForStop(id) {
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.stops.delete(id);
        resolve(undefined);
      };
      const timer = setTimeout(done, 5000);
      this.stops.set(id, done);
    });
  }

  receive(msg) {
    if (msg.type === "hello") {
      if (msg.protocol === PROTOCOL) this.greeting?.resolve(msg);
      else this.greeting?.reject(new Refused(refusal(msg.protocol)));
    } else if (msg.type === "refused") this.greeting?.reject(new Refused(refusal(msg.protocol)));
    else if (msg.type === "snapshot") {
      // The host sends what came after a snapshot right behind it, often in the same read. Whoever asked
      // draws the snapshot in the microtasks after this; the messages behind it wait until then, in order,
      // so a page never gets output for a screen it hasn't drawn yet.
      if (!this.held) {
        this.held = [];
        setImmediate(() => {
          const held = this.held || [];
          this.held = undefined;
          for (const m of held) this.onMessage(m);
        });
      }
      this.snapshots.shift()?.(msg.sessions);
    } else if (msg.type === "stopped") this.stops.get(msg.id)?.();
    else if (this.held) this.held.push(msg);
    else this.onMessage(msg);
  }

  // The host stopped (killed, or the machine is low on memory): the agents stopped with it. A
  // connection that never got past the greeting was never the window's, so its end means nothing.
  lost(link) {
    if (link && this.greeting?.link === link) this.greeting.reject(new Error("the host closed the connection"));
    if (this.closed || !link || link !== this.link) return;
    this.link = undefined;
    this.ready = undefined;
    for (const resolve of this.snapshots) resolve(null);
    this.snapshots = [];
    this.onLost();
  }

  // Let go of the host, which keeps the agents running
  close() {
    this.closed = true;
    this.ready?.then((link) => link.close()).catch(() => {});
  }
}

module.exports = { HostClient, PROTOCOL, connect, startCommand };
