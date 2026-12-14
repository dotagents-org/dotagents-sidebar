const os = require("os");
const path = require("path");
const { spawn } = require("child_process");
const host = require("./host.js");

// How to start a host on `socket`, in the order to try. dotagents' own first (`dotagents host`, ADR
// 0009: the core runs the agents), then the copy in this extension (host.js), for a machine without
// dotagents or with one too old to have the command. Both speak the same messages on the same socket.
// On Windows `dotagents` is a .cmd, which a hidden PowerShell hands to Start-Process so no console
// window holds it, as `dotagents start` is started (src/accounts/server-client.js).
/** @typedef {[string, string[], import("node:child_process").SpawnOptions]} Command */
/** @returns {{ name: string, command: Command }[]} */
function hostCommands({ socket, appRoot }, platform = process.platform) {
  const quoted = `'"${socket.replace(/'/g, "''")}"'`;
  /** @type {Command} */
  const dotagents =
    platform === "win32"
      ? ["powershell.exe", ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", `Start-Process -WindowStyle Hidden -FilePath dotagents.cmd -ArgumentList 'host',${quoted}`], { stdio: "ignore", windowsHide: true, cwd: os.homedir() }]
      : ["dotagents", ["host", socket], { detached: true, stdio: "ignore", cwd: os.homedir() }];
  // Detached, so it outlives the extension; ELECTRON_RUN_AS_NODE makes VS Code's own executable run it
  // as plain Node on the desktop
  /** @type {Command} */
  const own = [process.execPath, [path.join(__dirname, "host.js"), socket, appRoot], { detached: true, stdio: "ignore", cwd: os.homedir(), env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" } }];
  return [
    { name: "dotagents host", command: dotagents },
    { name: "the extension's host", command: own },
  ];
}

// The extension's side of the connection to the agents' host: reaching it, or starting it when it
// isn't running, sending to it, and asking for a snapshot. What the host's messages mean is the
// owner's: it passes onMessage and onLost. `where()` says, when the host is first needed, the socket to
// use, the socket an earlier version named it by, and VS Code's appRoot for the extension's host.
class HostClient {
  /** @param {{ where: () => any, onMessage: (msg: any) => void, onLost: () => void, log?: (text: string) => void, commands?: typeof hostCommands }} options */
  constructor({ where, onMessage, onLost, log = (_text) => {}, commands = hostCommands }) {
    this.where = where;
    this.onMessage = onMessage;
    this.onLost = onLost;
    this.log = log;
    this.commands = commands;
    this.stops = new Map();
    this.snapshots = []; // the replies the host still owes, in order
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

  async reach() {
    const { socket, legacySocket, appRoot } = this.where();
    const connect = (socketPath) =>
      host.connect(
        socketPath,
        (msg) => this.receive(msg),
        () => this.lost()
      );
    try {
      return await connect(socket);
    } catch {
      // not running yet
    }
    // A host started before the socket was named by protocol (an earlier version) was named by version
    try {
      return await connect(legacySocket);
    } catch {
      // none either
    }
    // A command that isn't there, or ends before the socket answers (a dotagents without `host`),
    // gives way to the next one at once. On Windows the PowerShell ends at once by design, so there
    // only the wait tells.
    for (const { name, command } of this.commands({ socket, appRoot })) {
      const [file, args, options] = command;
      let ended = false;
      const child = spawn(file, args, options);
      child.on("error", () => (ended = true));
      if (file !== "powershell.exe") child.on("exit", () => (ended = true));
      child.unref();
      for (let i = 0; i < 50 && !ended; i++) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        try {
          const channel = await connect(socket);
          this.log(`started ${name} on ${socket}`);
          return channel;
        } catch {
          // still starting
        }
      }
      this.log(`${name} did not start on ${socket}`);
    }
    throw new Error("The agents' host did not start.");
  }

  // Rejects when the host can't be reached
  async send(msg) {
    (await this.connect()).send(msg);
  }

  // What the host is running, by session id; null when it can't be reached, or is lost before it answers
  async snapshot() {
    try {
      const channel = await this.connect();
      return await new Promise((resolve) => {
        this.snapshots.push(resolve);
        channel.send({ type: "snapshot" });
      });
    } catch {
      return null;
    }
  }

  // Register before close sends kill. Older hosts never send "stopped", so after five seconds
  // the core checks whether the process is still running before deleting the conversation.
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
    if (msg.type === "snapshot") this.snapshots.shift()?.(msg.sessions);
    else if (msg.type === "stopped") this.stops.get(msg.id)?.();
    else this.onMessage(msg);
  }

  // The host stopped (killed, or the machine is low on memory): the agents stopped with it
  lost() {
    if (this.closed) return;
    this.ready = undefined;
    for (const resolve of this.snapshots) resolve(null);
    this.snapshots = [];
    this.onLost();
  }

  // Let go of the host, which keeps the agents running
  close() {
    this.closed = true;
    this.ready?.then((channel) => channel.close()).catch(() => {});
  }
}

module.exports = { HostClient, hostCommands };
