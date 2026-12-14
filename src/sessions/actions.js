// Resolve the menu against the extension's current snapshot, including after a modal
// confirmation. A refresh can replace a peer transcript with a local copy of the same id.
const { refusal } = require("../accounts/server-client.js");
const { agentOf } = require("./agent.js");
const { resume } = require("./history.js");
const sessions = require("./sessions.js");
const { available } = require("../shared/recent.js");

function reconcileTold(state, session, told) {
  if (!told || told.conversation === session.conversation) return state;
  return sessions.remember(state, session.id, { conversation: told.conversation, guessed: false });
}

function target(view, menu, sides) {
  const id = menu?.conversation;
  if (!id) return;
  if (menu.webviewSection === "session") {
    const session = view.session(menu.sessionId);
    if (!session || session.kind === "terminal" || session.conversation !== id || !sides?.length) return;
    // /clear and /resume can change the conversation after the menu opens.
    const told = view.told(session.id);
    const state = reconcileTold(view.state, session, told);
    if (state !== view.state) {
      view.update(state);
      return;
    }
    // A guessed rollout might belong to a different Codex process.
    if (!told && session.provider === "codex" && session.guessed !== false) return;
    const agent = agentOf(session).id;
    // Without a peer the usage slot can be "this machine" while the transcript says Linux or macOS.
    const row = view.history.find((s) => !s.remote && s.id === id && s.provider === agent);
    const side = row?.side || (sides.length > 1 ? sides[0] : undefined);
    return side ? { id, agent, side } : { id, agent };
  }
  if (menu.webviewSection !== "recent") return;
  const row = available(view.history, view.state.sessions).find((s) => s.id === id);
  if (row && row.side === menu.side && row.provider === menu.provider) return { id, agent: row.provider, side: row.side };
}

async function sessionAction(vscode, view, action, menu) {
  const { window, workspace } = vscode;
  const api = view.accounts?.api;
  const folder = workspace.workspaceFolders?.[0]?.uri;
  const sides = api?.message().data?.sides;
  const selected = target(view, menu, sides);
  if (!api || folder?.scheme !== "file" || !selected) {
    window.showWarningMessage("Select a session with a confirmed conversation in a workspace with dotagents.");
    return;
  }
  const { id, agent, side } = selected;
  if (view.working.has(id)) return;
  if (action === "delete") {
    const yes = await window.showWarningMessage(
      `Delete this ${agent} conversation on ${side || "this machine"} forever?`,
      { modal: true, detail: `${id}\nThis closes the session if open and permanently deletes the conversation. This cannot be undone.` },
      "Delete Session"
    );
    if (yes !== "Delete Session" || view.working.has(id)) return;
    if (!target(view, menu, sides)) {
      window.showWarningMessage("The selected session changed. Open its menu again.");
      return;
    }
  }

  view.working.add(id);
  view.post({ type: "working", ids: [...view.working] });
  try {
    const closing = action === "delete" && menu.webviewSection === "session";
    if (closing) {
      const stopped = view.hostClient.waitForStop(menu.sessionId);
      view.close(menu.sessionId);
      await stopped;
    }
    const body = action === "archive" ? { ...selected, under: folder.fsPath } : selected;
    const { ok, status, json } = await api.client.call("POST", `/api/sessions/${action}`, body, { timeout: 150_000 });
    const reason = json ? refusal(json) : "No response from dotagents.";
    if (closing && status === 409) {
      window.showWarningMessage("The session was closed, but the conversation is still running. Try Delete Session again from Recent after it stops.");
    } else if (!ok || reason || !json.ok) window.showWarningMessage(reason || json.detail || `Could not ${action} the session.`);
    else if (action === "archive") {
      window.showInformationMessage(`Session archived to ${json.path}`, "Open File").then((choice) => {
        if (choice === "Open File") return window.showTextDocument(vscode.Uri.file(json.path));
      }).then(undefined, (err) => window.showWarningMessage(err.message));
    } else {
      view.forgetConversation(selected);
    }
  } catch (err) {
    window.showWarningMessage(err.message);
  } finally {
    view.working.delete(id);
    view.post({ type: "working", ids: [...view.working] });
    view.refreshHistory();
  }
}

// Only the snapshot can supply a folder to VS Code. The page identifies a row in it.
async function openWorkspaceSession(vscode, view, msg) {
  const group = view.groups.find((g) => g.folder === msg.folder);
  const row = group && [...group.running, ...group.recent].find((s) => s.id === msg.conversation && s.side === msg.side && s.provider === msg.provider);
  if (!row || view.working.has(row.id)) return;
  try {
    if (!group.current) {
      await vscode.commands.executeCommand("vscode.openFolder", vscode.Uri.file(group.folder), { forceNewWindow: true });
      return;
    }
    // /resume can change both the row to activate and which conversation is free to resume.
    let state = view.state;
    for (const s of state.sessions) {
      if (s.kind === "terminal" || agentOf(s).id !== row.provider) continue;
      state = reconcileTold(state, s, view.told(s.id));
    }
    if (state !== view.state) view.update(state);
    const open = !row.remote && state.sessions.find((s) => agentOf(s).id === row.provider && s.conversation === row.id);
    if (open) {
      view.update(sessions.activate(view.state, open.id), true);
      return;
    }
    const next = resume(view.state, [row], row.id, group.folder);
    if (next !== view.state) view.open(() => next);
  } catch (err) {
    vscode.window.showWarningMessage(err.message);
  }
}

module.exports = { sessionAction, openWorkspaceSession };
