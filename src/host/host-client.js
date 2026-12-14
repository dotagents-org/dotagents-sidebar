const os = require("os");
const path = require("path");
const { spawn } = require("child_process");
const host = require("./host.js");

// The extension's side of the connection to the agents' host (host.js): reaching it, or starting it
// when it isn't running, sending to it, and asking for a snapshot. What the host's messages mean
// is the owner's: it passes onMessage and onLost. `where()` says, when the host is first needed,
// the socket to use, the socket an earlier version named it by, and VS Code's appRoot for node-pty.
class HostClient {
  constructor({ where, onMessage, onLost }) {
    this.where = where;
    this.onMessage = onMessage;
    this.onLost = onLost;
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
    // Detached, so it outlives the extension; ELECTRON_RUN_AS_NODE makes VS Code's own
    // executable run it as plain Node on the desktop
    const child = spawn(process.execPath, [path.join(__dirname, "host.js"), socket, appRoot], {
      detached: true,
      stdio: "ignore",
      cwd: os.homedir(),
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    });
    child.unref();
    for (let i = 0; i < 50; i++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      try {
        return await connect(socket);
      } catch {
        // still starting
      }
    }
    throw new Error("The agents' host did not start.");
  }

  // Rejects when the host can't be reached
  async send(msg) {
    (await this.connect()).send(msg);
  }

  // What the host is running, by session id; none when it can't be reached
  async snapshot() {
    try {
      const channel = await this.connect();
      return await new Promise((resolve) => {
        this.snapshots.push(resolve);
        channel.send({ type: "snapshot" });
      });
    } catch {
      return {};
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
    for (const resolve of this.snapshots) resolve({});
    this.snapshots = [];
    this.onLost();
  }

  // Let go of the host, which keeps the agents running
  close() {
    this.closed = true;
    this.ready?.then((channel) => channel.close()).catch(() => {});
  }
}

module.exports = { HostClient };
