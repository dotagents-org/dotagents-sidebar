const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const vscode = require("vscode");
const { writer } = require("./log.js");
const { HostClient } = require("./host/host-client.js");
const { AGENTS, agentOf, TERMINAL, terminalCommand, newConversation, command, conversationArgs, env } = require("./sessions/agent.js");
const { sessionAction } = require("./sessions/actions.js");
const history = require("./sessions/history.js");
const sessions = require("./sessions/sessions.js");
const layout = require("./shared/layout.js");
const codexSessions = require("./sessions/codex-sessions.js");
const keys = require("./shared/keys.js");
const colors = require("./shared/colors.js");
const sessionHook = require("./sessions/session-hook.js");

const { startAccounts, stateDir } = require("./accounts/accounts.js");
const { accountEnv } = require("./accounts/current.js");
const SKIP_SHELL = require("./skip-shell.json");
const { contributes } = require("../package.json");

// The buttons at the right of the title strip, in order, with the icon each command declares
// (webview/terminals/view.js draws them; the strip replaces VS Code's title bar buttons)
const TITLE_BUTTONS = ["dotagentsSidebar.new", "dotagentsSidebar.new.codex", "dotagentsSidebar.newTerminal"];
// The round buttons at its left, for the active session: red closes it (a message of its own), amber
// splits it, green restarts it
const SESSION_BUTTONS = ["dotagentsSidebar.split", "dotagentsSidebar.restart"];

// Whose sessions these are, for dotagents' host, which serves every window on this side: the
// workspace, so a reload finds its agents and an update of the extension too. An empty window's is its
// own, by the id it keeps across reloads (windowId), the one its hook files are named by too: a
// reload finds its agents, and never starts a second set writing the same files
function hostOwner(windowId) {
  const workspace = vscode.workspace.workspaceFile || vscode.workspace.workspaceFolders?.[0]?.uri;
  const id = workspace ? workspace.toString() : `window-${windowId}`;
  return crypto.createHash("sha256").update(id).digest("hex").slice(0, 16);
}

// The workspace's name without what VS Code adds in a remote window (" [WSL: Ubuntu]")
function workspaceName() {
  return (vscode.workspace.name || "").replace(/\s*\[[^\]]*\]$/, "");
}

// File links: which of the paths a session printed exist, and opening one. A path is tried as it
// is when absolute (~ is home), else from the folder the sessions run in and from each workspace
// folder, as the integrated terminal does from its cwd. What a lookup found, or didn't, is kept
// for 10 seconds, so hovering over the same line asks the disk once.
const FILE_CACHE_MS = 10_000;
const fileCache = new Map();
async function existingPath(text) {
  let p = text.replace(/^file:\/\//i, "");
  if (p === "~" || p.startsWith("~/")) p = path.join(os.homedir(), p.slice(2));
  const bases = [cwd(), ...(vscode.workspace.workspaceFolders || []).filter((f) => f.uri.scheme === "file").map((f) => f.uri.fsPath)];
  const tries = path.isAbsolute(p) ? [p] : [...new Set(bases.map((base) => path.resolve(base, p)))];
  for (const file of tries) {
    const hit = fileCache.get(file);
    if (hit && Date.now() - hit.at < FILE_CACHE_MS) {
      if (hit.kind) return { file, kind: hit.kind };
      continue;
    }
    const stat = await fs.promises.stat(file).catch(() => null);
    const kind = stat?.isFile() ? "file" : stat?.isDirectory() ? "folder" : null;
    fileCache.set(file, { kind, at: Date.now() });
    if (kind) return { file, kind };
  }
  return null;
}

// Opens a file at its line and column, or shows a folder in the Explorer; only what exists
async function openPath(text, line, column) {
  const found = await existingPath(text);
  if (!found) return;
  const uri = vscode.Uri.file(found.file);
  if (found.kind === "folder") return vscode.commands.executeCommand("revealInExplorer", uri);
  const position = new vscode.Position(Math.max(0, (line || 1) - 1), Math.max(0, (column || 1) - 1));
  await vscode.commands.executeCommand("vscode.open", uri, { selection: new vscode.Range(position, position), preview: false });
}

function cwd() {
  const folder = vscode.workspace.workspaceFolders?.[0];
  return folder && folder.uri.scheme === "file" ? folder.uri.fsPath : os.homedir();
}

// The view mirrors the integrated terminal's font settings, so text looks the way the user
// already tuned it for their screen
const WATCHED = [
  "dotagentsSidebar",
  "terminal.integrated.commandsToSkipShell",
  "terminal.integrated.sendKeybindingsToShell",
  "terminal.integrated.allowChords",
  "editor.fontFamily",
  "editor.fontSize",
  ...["fontFamily", "fontSize", "lineHeight", "letterSpacing", "fontWeight", "fontWeightBold", "minimumContrastRatio", "scrollback", "rightClickBehavior"].map(
    (key) => `terminal.integrated.${key}`
  ),
];

function terminalSettings() {
  const term = vscode.workspace.getConfiguration("terminal.integrated");
  const editor = vscode.workspace.getConfiguration("editor");
  return {
    fontFamily: term.get("fontFamily") || editor.get("fontFamily") || "monospace",
    fontSize: term.get("fontSize") || editor.get("fontSize") || 14,
    lineHeight: term.get("lineHeight") || 1,
    letterSpacing: term.get("letterSpacing") || 0,
    fontWeight: term.get("fontWeight") || "normal",
    fontWeightBold: term.get("fontWeightBold") || "bold",
    minimumContrastRatio: term.get("minimumContrastRatio") ?? 4.5,
    // For the agents that write their conversation to the normal screen
    scrollback: term.get("scrollback") ?? 1000,
    rightClickBehavior: rightClick(term.get("rightClickBehavior")),
    // Not the terminal's gpuAcceleration: block and box characters only draw seamlessly
    // with the WebGL renderer (DOM leaves hairlines)
    renderer: vscode.workspace.getConfiguration("dotagentsSidebar").get("renderer") || "webgl",
  };
}

// What a right click on a pane does (dotagentsSidebar.rightClickBehavior): copyPaste copies the
// selection or pastes, paste always pastes, menu opens the pane's menu. "terminal" (the default)
// does what the integrated terminal does (copyPaste is Windows' default); its other behaviors
// (default, selectWord, nothing) leave the click to VS Code, which opens the menu
function rightClick(terminal) {
  const own = vscode.workspace.getConfiguration("dotagentsSidebar").get("rightClickBehavior") || "terminal";
  const behavior = own === "terminal" ? terminal || "copyPaste" : own;
  return behavior === "copyPaste" || behavior === "paste" ? behavior : "menu";
}

// The sides a split can open on, in the order Split Session... lists them after the last one used
const DIRECTIONS = [
  { dir: "right", label: "Right", description: "beside it, on the right", icon: "split-horizontal" },
  { dir: "down", label: "Down", description: "below it", icon: "split-vertical" },
  { dir: "left", label: "Left", description: "beside it, on the left", icon: "split-horizontal" },
  { dir: "up", label: "Up", description: "above it", icon: "split-vertical" },
];

// The most text the page may hand over for the clipboard (a selection copied from a pane)
const MAX_COPY = 1 << 20;


const notice = (text) => `\r\n\x1b[2m[${text}]\x1b[0m\r\n`;

// What each message from the page does, by its type; each handler runs with the view as `this`
// and checks its own message, since the page is not trusted. A type not here is ignored
/** @type {Record<string, (this: SidebarView, msg: any) => unknown>} */
const PAGE_MESSAGES = {
  ready() {
    this.replay();
    this.post({ type: "working", ids: [...this.working] });
    if (this.accounts) this.post(this.accounts.api.message());
    this.refreshHistory();
  },
  sessionsOpen(msg) {
    if (typeof msg.open === "boolean") this.context.workspaceState.update("sessionsOpen", msg.open);
  },
  recentOpen(msg) {
    if (typeof msg.open !== "boolean") return;
    this.context.workspaceState.update("recentOpen", msg.open);
    if (msg.open) this.refreshHistory();
  },
  resumeRecent(msg) {
    if (this.working.has(msg.conversation)) return;
    try {
      const next = history.resume(this.state, this.history, msg.conversation, cwd());
      if (next !== this.state) this.open(() => next);
    } catch (err) {
      vscode.window.showWarningMessage(err.message);
    }
  },
  input(msg) {
    const terminal = this.terminal(msg.id);
    if (terminal.exited) {
      if (msg.data === "\r") this.start(msg.id);
    } else if (terminal.started) this.send({ type: "input", id: msg.id, data: msg.data });
  },
  // The first size a pane reports is when its agent starts, so it starts at the right size
  resize(msg) {
    const terminal = this.terminal(msg.id);
    terminal.size = { cols: msg.cols, rows: msg.rows };
    if (terminal.started) this.send({ type: "resize", id: msg.id, cols: msg.cols, rows: msg.rows });
    else this.start(msg.id);
  },
  activate(msg) {
    this.update(sessions.activate(this.state, msg.id));
  },
  minimize(msg) {
    this.update(sessions.minimize(this.state, msg.id));
  },
  // What dragging in the list does (src/shared/drag.js says which)
  drop(msg) {
    // a session dropped on another
    if (typeof msg.id === "string" && typeof msg.target === "string") this.update(sessions.drop(this.state, msg.id, msg.target));
  },
  dropEnd(msg) {
    // a session dropped below the last one
    if (typeof msg.id === "string") this.update(sessions.dropEnd(this.state, msg.id));
  },
  unsplit(msg) {
    // a session dropped below the last one with Shift, out of its split
    if (typeof msg.id === "string") this.update(sessions.unsplit(this.state, msg.id));
  },
  join(msg) {
    // a session dropped on another with Shift, into its group
    if (typeof msg.id === "string" && typeof msg.target === "string") return this.join(msg.id, msg.target);
  },
  resizeSplit(msg) {
    // a border between two panes dragged, in a tree of the shape it names
    if (
      typeof msg.group === "string" &&
      typeof msg.shape === "string" &&
      Array.isArray(msg.path) &&
      msg.path.length <= layout.DEPTH &&
      msg.path.every((side) => side === "a" || side === "b") &&
      Number.isFinite(msg.ratio)
    ) {
      const next = sessions.resize(this.state, msg.group, msg.shape, msg.path, msg.ratio);
      if (next !== this.state) this.update(next);
    }
    // Answered, taken or not: the border stops waiting and shows the state
    if (Number.isSafeInteger(msg.request)) this.post({ type: "resized", request: msg.request });
  },
  copied(msg) {
    // a pane's selection, the answer to the Copy asked for last (an older answer is ignored)
    if (!this.copying || msg.request !== this.copying.request || typeof msg.text !== "string") return;
    this.copied(this.copying.id, msg.request, msg.text);
    this.copying = undefined;
  },
  title(msg) {
    if (this.session(msg.id).title !== msg.title) this.update(sessions.remember(this.state, msg.id, { title: String(msg.title).slice(0, 200) }));
  },
  renamed(msg) {
    // the answer to the rename an agent's session was asked for
    const session = this.session(msg.id);
    if (!session) return;
    const agent = agentOf(session).name;
    if (msg.result === "renamed") {
      // The agent has the name now, and its title shows it: a name kept only here gives way
      // (with no name given, whatever the agent picks comes with its title)
      const next = sessions.rename(this.state, msg.id, agent);
      this.update(msg.name ? sessions.remember(next, msg.id, { title: String(msg.name).slice(0, 200) }) : next);
    } else if (msg.result === "busy") {
      vscode.window.showWarningMessage(`Not renamed: ${agent}'s prompt has to be empty. Send or clear what is in it, or answer its question, and rename again.`);
    } else {
      vscode.window.showWarningMessage(`Not renamed: ${agent} didn't take the command. It may still be in its prompt.`);
    }
  },
  cwd(msg) {
    // the folder a terminal session's shell reported
    if (this.session(msg.id).kind === "terminal" && typeof msg.cwd === "string" && msg.cwd.length <= 1024 && this.session(msg.id).cwd !== msg.cwd) {
      this.update(sessions.remember(this.state, msg.id, { cwd: msg.cwd }));
    }
  },
  close(msg) {
    this.close(msg.id);
  },
  // A button of the title strip: only the commands it draws
  command(msg) {
    if (TITLE_BUTTONS.includes(msg.command) || SESSION_BUTTONS.includes(msg.command)) vscode.commands.executeCommand(msg.command);
  },
  links(msg) {
    // Which of a hovered line's paths exist: { path: the file it is }
    const paths = Array.isArray(msg.paths) ? msg.paths.filter((p) => typeof p === "string" && p.length <= 1024).slice(0, 10) : [];
    Promise.all(paths.map((p) => existingPath(p).then((found) => [p, found?.file]))).then((pairs) => {
      this.post({ type: "links", request: msg.request, files: Object.fromEntries(pairs.filter(([, file]) => file)) });
    });
  },
  openFile(msg) {
    if (typeof msg.file === "string" && msg.file.length <= 1024) {
      openPath(msg.file, Number(msg.line) || undefined, Number(msg.column) || undefined).catch((err) => this.log.error(`Could not open ${msg.file}`, err));
    }
  },
  open(msg) {
    if (/^https?:\/\//i.test(msg.uri)) vscode.env.openExternal(vscode.Uri.parse(msg.uri));
  },
  view(msg) {
    if (this.view && typeof msg.title === "string") this.view.title = msg.title.slice(0, 100);
  },
  accounts(msg) {
    if (msg.message && typeof msg.message === "object") this.onAccounts(msg.message);
  },
};

class SidebarView {
  constructor(context) {
    this.context = context;
    this.view = undefined;
    this.working = new Set();
    this.history = [];
    this.historyRequest = 0;
    this.state = sessions.restore(context.workspaceState.get("sessions"));
    // Where each agent session's SessionStart hook writes its conversation (session-hook.js): a
    // file per session in the workspace's storage, and Claude Code's hook settings beside the
    // extension's other files. A window with no folder has no storage of its own, and the session
    // ids start over in every window: there it is a folder of the extension's named by an id the
    // window keeps, so two such windows never share a file
    // The folder names the files' format (sessionHook.FORMAT): a new one goes to a new folder, and
    // the files of the old one are never misread
    const folder = `session-hook-${sessionHook.FORMAT}`;
    this.hookFolder = context.storageUri ? path.join(context.storageUri.fsPath, folder) : context.globalStorageUri && path.join(context.globalStorageUri.fsPath, "windows", this.windowId(), folder);
    this.claudeSettings = context.globalStorageUri && path.join(context.globalStorageUri.fsPath, "claude-session-hook.json");
    // Session id -> what the extension knows of its agent; the process and the screen live in the host
    this.terminals = new Map();
    this.hostClient = new HostClient({
      where: () => ({ owner: hostOwner(this.windowId()), state: stateDir() }),
      onMessage: (msg) => this.onHost(msg),
      onLost: () => this.onHostLost(),
      log: (text) => this.log?.info(text),
    });
    this.keys = undefined; // the keys VS Code keeps, once worked out
    // The output channel, and sidebar.log for when the window is gone (src/log.js)
    const channel = vscode.window.createOutputChannel("dotagents-sidebar");
    const file = writer("sidebar");
    this.log = {
      info: (text) => {
        channel.appendLine(`${new Date().toISOString()} ${text}`);
        file("info", "extension", text);
      },
      error: (text, err) => {
        channel.appendLine(`${new Date().toISOString()} ${text}: ${err.message}`);
        file("error", "extension", `${text}: ${err.stack || err.message}`);
      },
      dispose: () => channel.dispose(),
    };
    this.accounts = undefined; // the accounts (src/accounts/accounts.js), when dotagents is set up here
  }

  // With dotagents set up on this side, the Accounts button opens the panel.
  // src/accounts/accounts.js talks to the server, this view draws the panel and passes the messages both ways.
  connectAccounts() {
    const api = startAccounts(vscode, this.context);
    this.accounts = api ? { api, subscription: api.onDidChange((message) => {
      this.post(message);
      if (message.type === "usage" && this.waitingForHistory) this.refreshHistory();
    }) } : undefined;
    if (this.accounts) this.context.subscriptions.push(this.accounts.subscription);
  }

  // The row leaves the page now, not seconds later with the next listing. A read started before the
  // deletion is stale too.
  forgetConversation({ id, agent, side }) {
    const keep = (row) => row.id !== id || row.provider !== agent || (side && row.side !== side);
    this.historyRequest++;
    this.history = this.history.filter(keep);
    this.postHistory(this.history);
  }

  postHistory(rows) {
    this.post({ type: "history", rows: rows?.map(({ cwd, started, ...row }) => row), open: this.context.workspaceState.get("recentOpen", false) });
  }

  async refreshHistory() {
    const api = this.accounts?.api;
    const folder = vscode.workspace.workspaceFolders?.[0]?.uri;
    if (!api || folder?.scheme !== "file") return;
    // The accounts client may still be starting the server when the page is ready.
    this.waitingForHistory = api.message().type !== "usage";
    if (this.waitingForHistory) return;
    const request = ++this.historyRequest;
    try {
      const records = await history.readHistory(api.client, folder.fsPath, api.peer);
      if (request !== this.historyRequest) return;
      const rows = records && history.excludePending(records, codexSessions.pending(this.state.sessions));
      this.history = rows || [];
      this.postHistory(rows);
    } catch {
      if (request !== this.historyRequest) return;
      this.post({ type: "history", rows: [], failed: true, open: this.context.workspaceState.get("recentOpen", false) });
    }
  }

  // The accounts panel, from the status bar. A page not drawn yet opens it with its init
  showAccounts() {
    if (this.drawn) this.post({ type: "showAccounts" });
    else this.accountsAsked = true;
    vscode.commands.executeCommand("dotagentsSidebar.view.focus");
  }

  async onAccounts(m) {
    const api = this.accounts?.api;
    if (!api) return;
    if (m.type === "ready") this.post(api.message());
    else if (m.type === "action") this.post({ type: "result", id: m.id, result: await api.act(m.action, m.body) });
  }

  // The keys that go to VS Code while a session has focus (src/shared/keys.js): the terminal's rule,
  // from VS Code's default bindings and the user's when they can be read
  async workOutKeys() {
    const read = async (uri) => {
      try {
        return Buffer.from(await vscode.workspace.fs.readFile(uri)).toString("utf8");
      } catch {
        try {
          return (await vscode.workspace.openTextDocument(uri)).getText();
        } catch {
          return undefined;
        }
      }
    };
    const defaults = keys.parseJsonc((await read(vscode.Uri.parse("vscode://defaultsettings/keybindings.json"))) || "");
    // globalStorageUri is <user data>/User/globalStorage/<extension>; in a remote window it is on
    // the remote side, where the user's keybindings.json isn't
    const userFile = vscode.Uri.joinPath(this.context.globalStorageUri, "..", "..", "keybindings.json");
    const user = keys.parseJsonc((await read(userFile)) || "") || [];
    const terminal = vscode.workspace.getConfiguration("terminal.integrated");
    this.keys = keys.keysForVsCode({
      bindings: Array.isArray(defaults) ? [...defaults, ...(Array.isArray(user) ? user : [])] : undefined,
      skip: keys.skipCommands(SKIP_SHELL.commands, terminal.get("commandsToSkipShell") || []),
      allowChords: terminal.get("allowChords") ?? true,
      sendKeybindingsToShell: terminal.get("sendKeybindingsToShell") ?? false,
      extra: vscode.workspace.getConfiguration("dotagentsSidebar").get("keysForVsCode") || [],
    });
    const source = Array.isArray(defaults)
      ? `VS Code's default keybindings (${defaults.length})${user.length ? ` and ${user.length} of yours` : ", without yours (not reachable from here)"}`
      : "the built-in list (VS Code's default keybindings could not be read)";
    this.log.info(`${this.keys.length} keys go to VS Code, from ${source}: ${this.keys.join(" ")}`);
    this.post({ type: "keys", keys: this.keys });
  }

  resolveWebviewView(view) {
    this.view = view;
    this.reload();
    view.webview.onDidReceiveMessage((msg) => this.onMessage(msg));
    view.onDidDispose(() => {
      if (this.view !== view) return;
      this.view = undefined;
      this.drawn = false;
    });
  }

  // In the panel, take the empty editor area's place once the last file closes. VS Code only has the
  // toggle and doesn't tell the state, but opening a file shows the editor area, so here the panel
  // isn't maximized yet. The exception: maximized by hand over an open file, closing that file
  // brings the empty area back. The wait lets a tab that replaces the closed one open.
  onTabs({ closed }) {
    if (!closed.length || !vscode.workspace.getConfiguration("dotagentsSidebar").get("maximizePanelWithoutFiles")) return;
    clearTimeout(this.emptied);
    this.emptied = setTimeout(() => {
      if (this.view?.visible && vscode.window.tabGroups.all.every((group) => !group.tabs.length)) vscode.commands.executeCommand("workbench.action.toggleMaximizedPanel");
    }, 100);
  }

  // Build the page, or rebuild it with the new settings; the running agents are kept and replayed
  reload() {
    if (!this.view) return;
    const roots = [["media"], ["webview"], ["src", "shared"], ["node_modules"]].map((p) => vscode.Uri.joinPath(this.context.extensionUri, ...p));
    this.drawn = false; // until its init
    this.view.webview.options = { enableScripts: true, localResourceRoots: roots };
    this.view.webview.html = this.html(this.view.webview);
  }

  update(state, showSession = false) {
    this.state = state;
    this.context.workspaceState.update("sessions", state);
    this.post({ type: "state", state, showSession });
  }

  session(id) {
    return this.state.sessions.find((s) => s.id === id);
  }

  terminal(id) {
    let terminal = this.terminals.get(id);
    if (!terminal) {
      terminal = { started: false, exited: false, startedAt: 0, size: { cols: 80, rows: 24 } };
      this.terminals.set(id, terminal);
    }
    return terminal;
  }

  async send(msg) {
    try {
      await this.hostClient.send(msg);
    } catch (err) {
      if (msg.id) this.post({ type: "output", id: msg.id, data: notice(err.message) });
    }
  }

  onHost(msg) {
    switch (msg.type) {
      case "output":
        if (this.session(msg.id)) this.post(msg);
        break;
      case "exit":
        this.exited(msg.id, msg.exitCode);
        if (this.terminals.get(msg.id)?.exited) this.post({ type: "stopped", id: msg.id });
        break;
      case "waiting": // what its agent needs from the person, or null
        if (this.session(msg.id)) this.post(msg);
        break;
      case "child":
        this.child(msg.id, msg.child, msg.opened === true);
        break;
      case "closed": // a child, by the agent that opened it
        if (!this.session(msg.id)?.parent) break;
        this.terminals.delete(msg.id);
        this.update(sessions.close(this.state, msg.id));
        this.refreshHistory();
        break;
    }
  }

  // A session an agent opened with `dotagents agent` (the core's docs/host-protocol.md): the host runs it
  // already, and the view shows its row, and its pane once it is asked for. No child: it was restarted here, or in another window
  // of this workspace, and is the person's from then on
  child(id, child, opened) {
    const session = this.session(id);
    if (!child) return session?.parent && this.update(sessions.remember(this.state, id, { parent: undefined, task: undefined }));
    const { conversation, state: task } = child;
    if (!session && !opened) return; // closed here while the word about it was on the way
    if (!session) this.update(sessions.adopt(this.state, id, agentOf({ provider: child.agent }).name, child));
    else this.update(sessions.remember(this.state, id, { parent: child.parent, task, ...(conversation ? { conversation, guessed: false } : {}) }));
    if (!opened) return;
    const terminal = this.terminal(id);
    Object.assign(terminal, { started: true, exited: false, startedAt: Date.now() });
    this.update(sessions.remember(this.state, id, { startedAt: terminal.startedAt }));
    this.post({ type: "clear", id });
    if (session) this.send({ type: "resize", id, ...terminal.size }); // its pane is there and says its size only when it changes
  }

  // The host stopped (killed, or the machine is low on memory): the agents stopped with it
  onHostLost() {
    for (const [id, terminal] of this.terminals) {
      if (terminal.exited || !terminal.started) continue;
      terminal.exited = true;
      this.post({ type: "stopped", id });
      this.post({ type: "output", id, data: notice("The agents' host stopped. Press Enter to resume the session.") });
    }
    // Nothing directs the agents a session opened any more: they are sessions to resume, like it
    for (const { id } of this.state.sessions.filter((s) => s.parent)) this.update(sessions.remember(this.state, id, { parent: undefined, task: undefined }));
  }

  onMessage(msg) {
    if (msg.id && !this.session(msg.id)) return; // a message about a session closed meanwhile
    // A string and an own key only: "constructor", "__proto__" or ["ready"] is no message
    if (typeof msg.type === "string" && Object.hasOwn(PAGE_MESSAGES, msg.type)) return PAGE_MESSAGES[msg.type].call(this, msg);
  }

  // Send the page everything it draws: the sessions and each screen as the host has it. After a
  // window reload, this is where the agents that kept running show up again
  // A window that reloads with the view hidden draws nothing, but its agents are still its own: it
  // greets the host at once, so they don't stop a minute later as a closed window's would
  keepAgents() {
    if (this.state.sessions.length) this.hostClient.connect().catch((err) => this.log.error("Could not reach dotagents host", err));
  }

  async replay() {
    if (!this.state.sessions.length) {
      this.state = sessions.add(this.state, AGENTS.claude.name);
      this.context.workspaceState.update("sessions", this.state);
    }
    this.watchCodex(); // a Codex session found no conversation before the window reloaded
    // With all the history the host keeps of each screen
    const answer = await this.hostClient.snapshot();
    const running = answer || {}; // none reached: nothing runs that the page could show
    const screens = {};
    const sizes = {}; // what size each screen was drawn at (a host from before this field has none)
    // A session this window closed while the host was out of reach is stopped now. Any other one the
    // host runs that this window doesn't know is another window's, on the same folder: left alone.
    const orphans = this.context.workspaceState.get("orphans");
    const closed = new Set(Array.isArray(orphans) ? orphans : []);
    if (answer && closed.size) this.context.workspaceState.update("orphans", undefined); // kept for a host that answers
    // The children closed, or opened, by their agents while the window was away
    let state = this.state;
    // With the session that asked gone too (the host stopped), they are sessions to resume, like it
    for (const { id, parent } of answer ? this.state.sessions.filter((s) => s.parent && !running[s.id]) : []) {
      state = running[parent] ? sessions.close(state, id) : sessions.remember(state, id, { parent: undefined, task: undefined });
    }
    for (const [id, s] of Object.entries(running)) {
      if (closed.has(id) || !s.child) continue;
      if (!this.session(id)) state = sessions.adopt(state, id, agentOf({ provider: s.child.agent }).name, s.child);
      else state = sessions.remember(state, id, { task: s.child.state, ...(s.child.conversation ? { conversation: s.child.conversation } : {}) });
    }
    if (state !== this.state) {
      this.state = state;
      this.context.workspaceState.update("sessions", state);
    }
    for (const [id, s] of Object.entries(running)) {
      if (!this.session(id)) {
        if (closed.has(id)) this.send({ type: "kill", id });
        continue;
      }
      const terminal = this.terminal(id);
      terminal.started = true;
      terminal.exited = !s.running;
      screens[id] = s.screen;
      // xterm serializes mouse tracking but omits SGR encoding. Without it, wheel reports bypass onData.
      if (this.session(id).provider === "codex" && /\x1b\[\?100[023]h/.test(s.screen)) screens[id] += "\x1b[?1006h";
      if (s.cols && s.rows) sizes[id] = { cols: s.cols, rows: s.rows };
    }
    const live = Object.keys(running).filter((id) => running[id].running);
    const waiting = Object.fromEntries(live.flatMap((id) => (running[id].waiting ? [[id, running[id].waiting]] : [])));
    const sessionsOpen = this.context.workspaceState.get("sessionsOpen") !== false;
    this.post({ type: "init", sessionsOpen, state: this.state, live, waiting, screens, sizes, picking: this.picking > 0, accounts: !!this.accountsAsked }); // picking: a page made anew while a list is open
    this.drawn = true;
    this.accountsAsked = false;
  }

  start(id) {
    const terminal = this.terminal(id);
    if (this.session(id).kind === "terminal") return this.startTerminal(id, terminal);
    // Open the session's conversation again; the first time, a new one with an id of our own
    const agent = agentOf(this.session(id));
    const told = this.told(id);
    // Told by the hook: confirmed, also when it is the conversation a guess had found
    if (told && (told.conversation !== this.session(id).conversation || this.session(id).guessed !== false)) this.update(sessions.remember(this.state, id, { conversation: told.conversation, guessed: false }));
    if (this.hookFile(id)) sessionHook.forget(this.hookFile(id));
    this.update(sessions.remember(this.state, id, { launch: crypto.randomBytes(4).toString("hex"), parent: undefined, task: undefined }));
    if (agent.id === "codex") this.dropClaimedGuesses(); // never resume another session's conversation
    // A Codex conversation only guessed from the rollouts is never resumed on its own: Codex's own
    // list of the folder's conversations asks which one, and its hook then tells the view
    // A conversation from before the hook (saved with no guessed at all) counts as a guess too
    const guessed = agent.id === "codex" && this.session(id).guessed !== false && this.session(id).conversation;
    if (guessed) this.update(sessions.remember(this.state, id, { conversation: undefined, guessed: false }));
    let conversation = this.session(id).conversation;
    const resume = !!conversation;
    const startedAt = Date.now();
    if (agent.id === "codex") {
      // Codex picks its own conversation id: a new one is looked for in its rollouts (watchCodex)
      this.update(sessions.remember(this.state, id, resume ? { startedAt } : { conversation: undefined, startedAt, cwd: this.session(id).resumeCwd || cwd() }));
      if (!resume) this.watchCodex();
    } else {
      if (!conversation) conversation = newConversation();
      this.update(sessions.remember(this.state, id, { conversation, startedAt }));
    }
    Object.assign(terminal, { started: true, exited: false, startedAt });
    const hook = this.hook(id, agent);
    const { file, args } = command(process.platform, agent, [...hook.args, ...(guessed ? ["resume"] : conversationArgs(agent, conversation, resume))]);
    this.createProcess(id, terminal, file, args, { ...accountEnv(env(process.env), agent.id, stateDir()), ...hook.env });
  }

  // An id for a window with no folder, kept in its own state across reloads
  windowId() {
    let id = this.context.workspaceState.get("hookWindow");
    if (typeof id !== "string" || !/^[0-9a-f-]{36}$/.test(id)) {
      id = crypto.randomUUID();
      this.context.workspaceState.update("hookWindow", id);
    }
    return id;
  }

  // Each launch of a session's agent writes a file of its own (the session's launch, set as it
  // starts): a hook the process before it runs late writes to that one's, which is never read again
  hookFile(id) {
    const launch = this.session(id)?.launch;
    return this.hookFolder && path.join(this.hookFolder, /^[0-9a-f]{8}$/.test(launch || "") ? `${id}-${launch}.json` : `${id}.json`);
  }

  // The conversation the session's agent said it was in last, which wins over the one the view
  // remembers: Claude Code moves to another one on /clear or /resume, and Codex picks its own.
  told(id) {
    const file = this.hookFile(id);
    if (!file) return undefined;
    return sessionHook.read(file);
  }

  // The arguments and the variable that give the agent its SessionStart hook; none when the
  // extension has no storage, or its files can't be written
  hook(id, agent) {
    if (!this.hookFolder || !this.claudeSettings) return { args: [], env: {} };
    try {
      fs.mkdirSync(this.hookFolder, { recursive: true });
      fs.mkdirSync(path.dirname(this.claudeSettings), { recursive: true });
      // Another window may be starting a Claude Code that reads it now: written whole beside it and
      // put in place in one step, and only when it changed
      const text = JSON.stringify(sessionHook.claudeSettings(process.platform), null, 2);
      if (!fs.existsSync(this.claudeSettings) || fs.readFileSync(this.claudeSettings, "utf8") !== text) {
        const next = `${this.claudeSettings}.${process.pid}~`;
        fs.writeFileSync(next, text);
        fs.renameSync(next, this.claudeSettings);
      }
    } catch (err) {
      this.log.error("Could not set up the session hook", err);
      return { args: [], env: {} };
    }
    return { args: sessionHook.args(process.platform, agent, this.claudeSettings), env: { [sessionHook.VARIABLE]: this.hookFile(id) } };
  }

  startTerminal(id, terminal) {
    Object.assign(terminal, { started: true, exited: false, startedAt: Date.now() });
    this.update(sessions.remember(this.state, id, { cwd: cwd(), startedAt: terminal.startedAt })); // until the shell says where it is
    const { file, args } = terminalCommand(process.platform, process.env);
    this.createProcess(id, terminal, file, args);
  }

  createProcess(id, terminal, file, args, environment = env(process.env)) {
    this.post({ type: "clear", id });
    this.send({
      type: "create",
      id,
      file,
      args,
      cwd: this.session(id).resumeCwd || cwd(),
      // So that `dotagents agent`, run in it, opens the agent beside it
      env: { ...environment, DOTAGENTS_HOST_OWNER: hostOwner(this.windowId()), DOTAGENTS_HOST_SESSION: id },
      cols: terminal.size.cols,
      rows: terminal.size.rows,
      scrollback: terminalSettings().scrollback,
    });
  }

  exited(id, exitCode) {
    const terminal = this.terminals.get(id);
    if (!terminal || !this.session(id)) return;
    if (this.session(id).kind === "terminal") {
      // Like the integrated terminal: a terminal that exits cleanly closes its session
      if (exitCode === 0) return this.close(id);
      terminal.exited = true;
      this.send({ type: "note", id, data: notice(`${TERMINAL.name} exited with code ${exitCode}. Press Enter to start it again.`) });
      return;
    }
    const agent = agentOf(this.session(id));
    // Leaving the agent closes its session, like a shell closes its terminal
    if (exitCode === 0) return this.close(id);
    terminal.exited = true;
    // 127 is bash's "command not found"
    const reason =
      exitCode === 127
        ? `${agent.command} was not found on the PATH set up by ~/.bashrc. ${agent.install}`
        : `${agent.name} exited with code ${exitCode}`;
    this.send({ type: "note", id, data: notice(`${reason}. Press Enter to start it again.`) });
  }

  // Split Session...: which side, then what opens there. The last side used comes first, and the
  // kind of the session being split, so Enter, Enter repeats the last split
  async split(id = this.state.active) {
    const target = this.session(id);
    if (target && !sessions.canSplit(this.state, id)) return this.tooDeep();
    const current = !target ? "claude" : target.kind === "terminal" ? "terminal" : target.provider === "codex" ? "codex" : "claude";
    let dir;
    if (target) {
      dir = await this.pickSide("Split Session");
      if (!dir) return;
    }
    const icon = (name) => ({
      light: vscode.Uri.joinPath(this.context.extensionUri, "media", `${name}-light.svg`),
      dark: vscode.Uri.joinPath(this.context.extensionUri, "media", `${name}-dark.svg`),
    });
    const kinds = [
      { agent: "claude", label: AGENTS.claude.name, iconPath: icon("claude-code") },
      { agent: "codex", label: AGENTS.codex.name, iconPath: icon("codex") },
      { agent: "terminal", label: TERMINAL.name, iconPath: icon("terminal") },
    ];
    const ordered = [...kinds.filter((k) => k.agent === current), ...kinds.filter((k) => k.agent !== current)];
    const pick = await this.quickPick(
      ordered.map((k) => ({ ...k, description: target && k.agent === current ? "the same as this session" : "" })),
      { title: "Split Session", placeHolder: "Open what?" }
    );
    if (!pick) return;
    if (!target) return this.open(sessions.add, pick.agent === "terminal" ? "terminal" : undefined, pick.agent);
    if (!this.session(id)) return; // closed while the lists were open
    if (!sessions.canSplit(this.state, id)) return this.tooDeep();
    this.context.globalState.update("splitDirection", dir);
    const action = (state, name, kind, provider) => sessions.split(state, name, kind, provider, dir, id);
    this.open(action, pick.agent === "terminal" ? "terminal" : undefined, pick.agent);
  }

  // Which side a split goes, the side used last on top; undefined on Escape
  async pickSide(title) {
    const last = this.context.globalState.get("splitDirection");
    const order = [...DIRECTIONS.filter((d) => d.dir === last), ...DIRECTIONS.filter((d) => d.dir !== last)];
    const side = await this.quickPick(
      order.map((d) => ({ label: d.label, description: d.description, iconPath: new vscode.ThemeIcon(d.icon), dir: d.dir })),
      { title, placeHolder: "Which side?" }
    );
    return side?.dir;
  }

  // A session dropped on another to join its split: asks the side, as Split Session does, then joins it there
  async join(id, targetId) {
    const session = this.session(id);
    const target = this.session(targetId);
    if (!session || !target || session.group === target.group) return;
    if (!sessions.canSplit(this.state, targetId)) return this.tooDeep();
    const dir = await this.pickSide("Join Session");
    if (!dir || !this.session(id) || !this.session(targetId)) return; // Escape, or one closed while the list was open
    if (!sessions.canSplit(this.state, targetId)) return this.tooDeep(); // moved deeper while the list was open
    this.context.globalState.update("splitDirection", dir);
    this.update(sessions.join(this.state, id, targetId, dir));
  }

  tooDeep() {
    vscode.window.showInformationMessage(`This pane can't be split again: a split goes at most ${layout.DEPTH} levels deep. Split a pane nearer the outside.`);
  }

  // Copy and Paste in a pane's menu: the page has the selection, VS Code the clipboard
  copy(id = this.state.active) {
    if (!this.session(id)) return;
    this.copying = { id, request: crypto.randomBytes(8).toString("hex") }; // the one answer taken
    this.post({ type: "copy", id, request: this.copying.request });
  }

  // The selection to the clipboard; once it is there, the page clears it
  async copied(id, request, text) {
    if (!text) return;
    if (text.length > MAX_COPY) {
      vscode.window.showWarningMessage(`The selection is too long to copy from the menu (over ${MAX_COPY / 1024} KiB). Use Ctrl+Shift+C.`);
      return;
    }
    try {
      await vscode.env.clipboard.writeText(text);
    } catch (err) {
      this.log.error("Could not copy the selection", err);
      vscode.window.showWarningMessage("Could not copy the selection.");
      return;
    }
    this.post({ type: "copiedDone", id, request });
  }

  async paste(id = this.state.active) {
    const text = await vscode.env.clipboard.readText();
    if (text && this.session(id)) this.post({ type: "paste", id, text });
  }

  // The id the agent itself uses (claude --resume <id>, codex resume <id>), not the view's own
  async copySessionId(menu) {
    let id = menu?.conversation;
    if (menu?.webviewSection !== "recent") {
      const session = this.session(menu?.sessionId ?? this.state.active);
      if (!session || session.kind === "terminal") return;
      // A Codex conversation only guessed from the rollouts might be another session's
      const guessed = session.provider === "codex" && session.guessed !== false;
      const told = this.told(session.id);
      id = told ? told.conversation : guessed ? undefined : session.conversation;
    }
    if (!id) {
      vscode.window.showWarningMessage("The agent has not reported this session's ID yet.");
      return;
    }
    try {
      await vscode.env.clipboard.writeText(id);
    } catch (err) {
      this.log.error("Could not copy the session ID", err);
      vscode.window.showWarningMessage("Could not copy the session ID.");
    }
  }

  // The agent of a new session: the one asked for, else Claude Code
  open(action, kind, provider) {
    this.update(kind === "terminal" ? action(this.state, TERMINAL.name, "terminal") : action(this.state, agentOf({ provider }).name, undefined, provider));
    vscode.commands.executeCommand("dotagentsSidebar.view.focus");
  }

  // Resolves once its process ended, with Recent read again: read before that, it still says running
  close(id = this.state.active) {
    if (!this.session(id)) return;
    const stopped = this.hostClient.waitForStop(id);
    // Out of reach, the host keeps it running: the next replay stops it
    this.hostClient.send({ type: "kill", id }).catch(() => {
      const orphans = this.context.workspaceState.get("orphans");
      this.context.workspaceState.update("orphans", [...(Array.isArray(orphans) ? orphans : []), id]);
    });
    this.terminals.delete(id);
    // Every launch's file, a late one's too
    let names = [];
    try {
      names = this.hookFolder ? fs.readdirSync(this.hookFolder) : [];
    } catch {
      // none written yet
    }
    for (const name of names) if (name === `${id}.json` || name.startsWith(`${id}-`)) sessionHook.forget(path.join(this.hookFolder, name));
    this.update(sessions.close(this.state, id));
    this.refreshHistory();
    return stopped.then(() => this.refreshHistory());
  }

  // Codex tells nothing of its conversation, so the sessions still without one look for it in the
  // rollouts every few seconds (a rollout may only appear once the first prompt is sent), until
  // each has one
  watchCodex() {
    if (this.watching || !this.codexWaiting()) return;
    this.watching = setInterval(() => {
      if (this.findCodex()) return;
      clearInterval(this.watching);
      this.watching = undefined;
    }, 3000);
  }

  // A guess may have taken a rollout before the hook of the session it belongs to said so (Codex
  // writes the rollout of a /clear first, then runs the hook): a guess another session's hook
  // claims is dropped, and its session waits for its own conversation again
  dropClaimedGuesses() {
    const told = new Map();
    for (const s of this.state.sessions) {
      const t = s.provider === "codex" && this.told(s.id);
      if (t) told.set(t.conversation, s.id);
    }
    for (const s of this.state.sessions) {
      const owner = s.guessed && told.get(s.conversation);
      if (owner && owner !== s.id) this.update(sessions.remember(this.state, s.id, { conversation: undefined, guessed: false }));
    }
  }

  // Whether a Codex session still waits for its conversation: it has none, or only a guess, which the hook
  // of another session (late after a /clear) may still take back
  codexWaiting() {
    return codexSessions.pending(this.state.sessions).length > 0 || this.state.sessions.some((s) => s.provider === "codex" && s.guessed === true);
  }

  // One look for the Codex sessions' conversations; true while one still has none
  findCodex() {
    try {
      // What Codex told through the hook first, for every Codex session: one that moved on (/clear)
      // holds its new conversation, which the guess must not give to another. The rollouts' folder
      // and time are a guess
      for (const s of this.state.sessions.filter((s) => s.provider === "codex")) {
        const told = this.told(s.id);
        if (told && (told.conversation !== s.conversation || s.guessed)) this.update(sessions.remember(this.state, s.id, { conversation: told.conversation, guessed: false }));
      }
      this.dropClaimedGuesses();
      for (const [id, conversation] of Object.entries(codexSessions.discover(this.state.sessions))) {
        if (this.session(id)) this.update(sessions.remember(this.state, id, { conversation, guessed: true }));
      }
      return this.codexWaiting();
    } catch (err) {
      this.log.error("Could not look for the Codex conversations", err);
      return false;
    }
  }

  // A new process in the same conversation
  restart(id = this.state.active) {
    if (this.session(id)) this.start(id);
  }

  async rename(id = this.state.active) {
    const session = this.session(id);
    if (!session) return;
    // An agent's session shows the conversation's title, unless it has a name kept only here
    const terminal = session.kind === "terminal";
    const value = terminal || session.name !== agentOf(session).name ? session.name : session.title || "";
    const answer = await vscode.window.showInputBox({ prompt: terminal ? "Session name" : `Session name (empty: ${agentOf(session).name} suggests one)`, value });
    const name = answer?.replace(/[\s\p{Cc}]+/gu, " ").trim();
    if (name === undefined || !this.session(id)) return; // Escape
    if (terminal) return this.update(sessions.rename(this.state, id, name));
    // The agent names its conversation (webview/terminals/view.js), and "renamed" comes back
    const { started, exited } = this.terminal(id);
    if (started && !exited) this.post({ type: "rename", id, name });
    else vscode.window.showWarningMessage(`Not renamed: ${agentOf(session).name} isn't running in this session. Restart it and rename again.`);
  }

  async recolor(id = this.state.active) {
    if (!this.session(id)) return;
    // Like the terminal panel's Change Color: each color with a dot of itself, then a reset
    const name = (c) => c[0].toUpperCase() + c.slice(1);
    const dots = await this.dots();
    const items = [
      ...sessions.COLORS.map((c) => ({
        label: name(c),
        iconPath: dots[c],
        color: c,
      })),
      { label: "", kind: vscode.QuickPickItemKind.Separator },
      { label: "Reset to default", color: null },
    ];
    const pick = await this.quickPick(items, { placeHolder: "Session color" });
    if (pick && this.session(id)) this.update(sessions.recolor(this.state, id, pick.color));
  }

  // A dot of each color in the shade for this theme, for the color picker, which ignores the color
  // of a theme icon. They are files, one per color value, in the extension's storage
  async dots() {
    const dots = {};
    const light = [vscode.ColorThemeKind.Light, vscode.ColorThemeKind.HighContrastLight].includes(vscode.window.activeColorTheme.kind);
    const folder = vscode.Uri.joinPath(this.context.globalStorageUri, "dots");
    await vscode.workspace.fs.createDirectory(folder);
    for (const name of sessions.COLORS) {
      const value = colors.of(name, light);
      const file = vscode.Uri.joinPath(folder, `${value.slice(1)}.svg`);
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><circle cx="8" cy="8" r="5" fill="${value}"/></svg>`;
      try {
        await vscode.workspace.fs.stat(file);
      } catch {
        await vscode.workspace.fs.writeFile(file, Buffer.from(svg));
      }
      dots[name] = file;
    }
    return dots;
  }

  // One of VS Code's lists, over the view. While it is open the view leaves the focus alone even when
  // another session comes into view (one whose agent exited cleanly closes), which would close the list
  /**
   * @template {import("vscode").QuickPickItem} T
   * @param {readonly T[]} items
   * @param {import("vscode").QuickPickOptions} options
   * @returns {Promise<T | undefined>}
   */
  async quickPick(items, options) {
    // Counted: a list opened over another closes it, and the first one's end must not clear the second
    this.picking = (this.picking || 0) + 1;
    this.post({ type: "picking", on: true });
    try {
      return await vscode.window.showQuickPick(items, options);
    } finally {
      this.picking--;
      this.post({ type: "picking", on: this.picking > 0 });
    }
  }

  post(msg) {
    if (this.view) this.view.webview.postMessage(msg);
  }

  // The window is reloading or closing: let go of the host, which keeps the agents running
  dispose() {
    clearInterval(this.watching);
    clearTimeout(this.emptied);
    // The host first: its channel closes even if anything after this fails
    this.hostClient.close();
    this.log.dispose();
  }

  html(webview) {
    const uri = (...p) => webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, ...p));
    const nonce = crypto.randomBytes(16).toString("base64");
    const mark = (agent) => ({ name: agent.name, newline: agent.newline, icon: String(uri("media", `${agent.id === "codex" ? "codex" : "claude-code"}-dark.svg`)) });
    const agents = { claude: mark(AGENTS.claude), codex: mark(AGENTS.codex) };
    const terminal = { name: TERMINAL.name, icon: String(uri("media", "terminal.svg")) };
    const buttons = TITLE_BUTTONS.map((name) => {
      const { title, icon } = contributes.commands.find((c) => c.command === name);
      return { command: name, title, light: String(uri(icon.light)), dark: String(uri(icon.dark)) };
    });
    const panel = (name) => String(webview.asWebviewUri(vscode.Uri.joinPath(this.accounts.api.panelRoot, name)));
    // The list shares the usage script. The panel itself waits until its drawer opens.
    const accounts = this.accounts ? { icon: String(uri("media", "accounts.svg")), scripts: [panel("panel.js")], nonce } : null;
    const settings = JSON.stringify({ ...terminalSettings(), agents, terminal, buttons, workspace: workspaceName(), home: os.homedir(), keys: this.keys, accounts }).replace(/</g, "\\u003c");
    return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}'; font-src ${webview.cspSource}; img-src ${webview.cspSource};">
<link rel="stylesheet" href="${uri("node_modules", "@xterm", "xterm", "css", "xterm.css")}">
${accounts ? `<link rel="stylesheet" href="${panel("panel.css")}">` : ""}
<link rel="stylesheet" href="${uri("webview", "terminals", "view.css")}">
</head>
<body>
<div id="main">
<div id="header"></div>
<div id="panes"></div>
</div>
<div id="list">${accounts ? `<section id="drawer" aria-label="Accounts" tabindex="-1"><div id="accounts"><main id="panel" class="panel" aria-live="polite"></main></div></section>` : ""}</div>
<script nonce="${nonce}">window.DOTAGENTS_SIDEBAR_SETTINGS = ${settings};</script>
<script nonce="${nonce}" src="${uri("node_modules", "@xterm", "xterm", "lib", "xterm.js")}"></script>
<script nonce="${nonce}" src="${uri("node_modules", "@xterm", "addon-fit", "lib", "addon-fit.js")}"></script>
<script nonce="${nonce}" src="${uri("node_modules", "@xterm", "addon-webgl", "lib", "addon-webgl.js")}"></script>
<script nonce="${nonce}" src="${uri("node_modules", "@xterm", "addon-web-links", "lib", "addon-web-links.js")}"></script>
<script nonce="${nonce}" src="${uri("src", "shared", "keys.js")}"></script>
<script nonce="${nonce}" src="${uri("webview", "terminals", "links.js")}"></script>
<script nonce="${nonce}" src="${uri("webview", "terminals", "cwd.js")}"></script>
<script nonce="${nonce}" src="${uri("webview", "terminals", "title.js")}"></script>
<script nonce="${nonce}" src="${uri("webview", "terminals", "prompt.js")}"></script>
<script nonce="${nonce}" src="${uri("webview", "terminals", "canvas-font.js")}"></script>
<script nonce="${nonce}" src="${uri("src", "shared", "recent.js")}"></script>
<script nonce="${nonce}" src="${uri("src", "shared", "colors.js")}"></script>
<script nonce="${nonce}" src="${uri("src", "shared", "drag.js")}"></script>
<script nonce="${nonce}" src="${uri("src", "shared", "layout.js")}"></script>
${accounts ? `<script nonce="${nonce}" src="${panel("usage.js")}"></script>` : ""}
<script nonce="${nonce}" src="${uri("webview", "terminals", "hover.js")}"></script>
<script nonce="${nonce}" src="${uri("webview", "terminals", "list.js")}"></script>
<script nonce="${nonce}" src="${uri("webview", "terminals", "view.js")}"></script>
</body>
</html>`;
  }
}

function terminalOptions(context, agent) {
  const { file, args } = command(process.platform, agent);
  const icon = agent.id === "codex" ? "codex" : "claude-code";
  return {
    name: agent.name,
    shellPath: file,
    shellArgs: args,
    iconPath: {
      light: vscode.Uri.joinPath(context.extensionUri, "media", `${icon}-light.svg`),
      dark: vscode.Uri.joinPath(context.extensionUri, "media", `${icon}-dark.svg`),
    },
  };
}

async function activate(context) {
  const view = new SidebarView(context);
  view.keepAgents();
  view.workOutKeys().catch((err) => view.log.error("Could not work out the shortcut keys", err));
  // Before the view is drawn, so the page is built once, with the accounts tab or without it
  try {
    view.connectAccounts();
  } catch (err) {
    view.log.error("Could not set up the accounts", err);
  }
  // A command run from a session's context menu gets that session; from the title bar, the active one
  const onSession = (name, run) => vscode.commands.registerCommand(`dotagentsSidebar.${name}`, (arg) => run(arg?.sessionId));
  context.subscriptions.push(
    view,
    vscode.window.registerWebviewViewProvider("dotagentsSidebar.view", view, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    vscode.workspace.onDidChangeConfiguration(async (event) => {
      if (!WATCHED.some((key) => event.affectsConfiguration(key))) return;
      await view.workOutKeys().catch(() => {});
      view.reload();
    }),
    vscode.window.tabGroups.onDidChangeTabs((event) => view.onTabs(event)),
    // The view reads the theme's colors when it loads
    vscode.window.onDidChangeActiveColorTheme(() => view.reload()),
    vscode.commands.registerCommand("dotagentsSidebar.new", () => view.open(sessions.add)),
    vscode.commands.registerCommand("dotagentsSidebar.new.codex", () => view.open(sessions.add, undefined, "codex")),
    vscode.commands.registerCommand("dotagentsSidebar.newTerminal", () => view.open(sessions.add, "terminal")),
    vscode.commands.registerCommand("dotagentsSidebar.showAccounts", () => view.showAccounts()),
    // The same Split Session... from the amber button, the palette and the menus
    onSession("split", (id) => view.split(id)),
    onSession("copy", (id) => view.copy(id)),
    onSession("paste", (id) => view.paste(id)),
    vscode.commands.registerCommand("dotagentsSidebar.copySessionId", (menu) => view.copySessionId(menu)),
    vscode.commands.registerCommand("dotagentsSidebar.archive", (menu) => sessionAction(vscode, view, "archive", menu)),
    vscode.commands.registerCommand("dotagentsSidebar.delete", (menu) => sessionAction(vscode, view, "delete", menu)),
    onSession("close", (id) => view.close(id)),
    onSession("restart", (id) => view.restart(id)),
    onSession("rename", (id) => view.rename(id)),
    onSession("recolor", (id) => view.recolor(id)),
    vscode.window.registerTerminalProfileProvider("dotagentsSidebar.profile.claude", {
      provideTerminalProfile: () => new vscode.TerminalProfile(terminalOptions(context, AGENTS.claude)),
    }),
    vscode.window.registerTerminalProfileProvider("dotagentsSidebar.profile.codex", {
      provideTerminalProfile: () => new vscode.TerminalProfile(terminalOptions(context, AGENTS.codex)),
    })
  );
}

module.exports = { activate, deactivate() {} };
