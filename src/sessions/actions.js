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
      { modal: true, detail: `${id}\n${menu.webviewSection === "session" ? "This closes the session and permanently deletes the conversation." : "This permanently deletes the conversation. If it is open in another window or terminal, close it there first."} This cannot be undone.` },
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
    if (closing) await view.close(menu.sessionId);
    const body = action === "archive" ? { ...selected, under: folder.fsPath } : { ...selected, confirmed: true };
    const { ok, status, json } = await api.client.call("POST", `/api/sessions/${action}`, body, { timeout: 150_000 });
    const reason = json ? refusal(json) : "No response from dotagents.";
    if (closing && status === 409) {
      window.showWarningMessage(`The session was closed, but its conversation was not deleted: ${reason || json.detail}. Try Delete Session again from Recent.`);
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

module.exports = { sessionAction };
