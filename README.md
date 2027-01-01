<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/dotagents-sidebar-lockup-dark.png">
    <img alt="dotagents-sidebar" src="assets/dotagents-sidebar-lockup-light.png" width="420">
  </picture>
</p>

<p align="center"><b>Claude Code and Codex in VS Code's secondary sidebar.<br>Terminals that outlive a window reload, run by dotagents.</b></p>

<p align="center">
  <a href="#architecture">Architecture</a>&nbsp;&nbsp;&nbsp;
  <a href="#features">Features</a>&nbsp;&nbsp;&nbsp;
  <a href="#quick-start">Quick start</a>&nbsp;&nbsp;&nbsp;
  <a href="docs/README.md">Documentation</a>&nbsp;&nbsp;&nbsp;
  <a href="CHANGELOG.md">Changelog</a>
</p>

<p align="center">
  <img alt="VS Code 1.106 or later" src="https://img.shields.io/badge/vscode-%E2%89%A5%201.106-171717">
  <img alt="Local, WSL, SSH, containers" src="https://img.shields.io/badge/runs-local%2C%20WSL%2C%20SSH%2C%20containers-171717">
  <img alt="Claude Code" src="https://img.shields.io/badge/agent-Claude%20Code-171717">
  <img alt="Codex" src="https://img.shields.io/badge/agent-Codex-171717">
  <img alt="MIT license" src="https://img.shields.io/badge/license-MIT-171717">
</p>

> [!NOTE]
> **An unofficial community project**, not affiliated with or endorsed by Anthropic or OpenAI. It runs Claude Code and Codex.

The official Claude Code and Codex extensions put the agent in a chat panel or a terminal tab. This extension gives each one a view of its own in the secondary sidebar, laid out like VS Code's terminal panel: the agent's terminal on the left, the session list on the right. The agents keep working while the window reloads.

The sessions run in [dotagents](https://github.com/dotagents-org/dotagents-core), which the extension needs. It also gives the view your Claude and ChatGPT accounts, with their usage, and the workspace's past conversations.

## Architecture

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/readme/how-it-works-dark.png">
    <img alt="The webview and the extension run in the VS Code window and talk through postMessage; the extension reaches dotagents host over a socket, which runs claude, codex and shells in ptys, and dotagents start over HTTP, which asks Anthropic and OpenAI for usage" src="assets/readme/how-it-works-light.png" width="840">
  </picture>
</p>

VS Code doesn't let an extension put terminals in a sidebar, so the view is a webview that draws its own with [xterm.js](https://xtermjs.org). It is plain JavaScript, with no build step.

| Part | Runs in | Does |
|---|---|---|
| `webview/` | the webview | draws the terminals, the splits, the session list and the accounts panel |
| `src/` | the extension host, where the workspace is (local, WSL, SSH, container) | keeps the sessions, the commands, the keys and the status bar |
| `dotagents host` | a detached process, one per side of the machine | owns one pty per session and a headless copy of each screen ([protocol](https://github.com/dotagents-org/dotagents-core/blob/main/docs/host-protocol.md)) |
| `dotagents start` | a detached process, one per side | serves accounts, usage and past conversations on 127.0.0.1 ([API](https://github.com/dotagents-org/dotagents-core/blob/main/docs/start-api.md)) |

The extension finds each process through `host.json` and `start.json` in dotagents' state folder, and starts it when none answers. After a reload it greets the host again and redraws every screen from the copies. With all of a workspace's windows closed, an agent that is working or waiting for an answer goes on, an idle one stops after an hour and a shell after a minute. The host protocol and the API have versions of their own: a side that is behind is refused, with what to update.

### Back to the right conversation

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/readme/resume-dark.png">
    <img alt="The extension starts the agent with a SessionStart hook; the hook writes the conversation's id to one file per start; a restart reads the id and runs claude --resume or codex resume" src="assets/readme/resume-light.png" width="760">
  </picture>
</p>

Each session starts its agent with a `SessionStart` hook on the command line, never in your settings. The hook writes the conversation's id to a file, so a restart follows a `/clear` or `/resume` typed inside the agent. Codex runs the hook only at the first message: a restart right after `/resume`, before you send anything, opens the conversation from before.

More in [Architecture and development](docs/architecture.md).

## Features

**Sessions**

- **Sessions like terminals.** Each session is an agent in its own terminal. The Claude Code and Codex buttons open one, and the list moves between them while the others keep running.
- **List width.** The list is 300px wide, with full rows, beside the terminal. Under 800px of sidebar it leaves the terminal the whole width and drops down from the session's title instead, the full width; choosing a session, a click outside or Escape puts it away.
- **Section headings.** Click Sessions, Recent or Accounts, or focus the heading and press Enter or Space, to collapse or expand it. Each workspace remembers all three choices. Hover or focus Sessions to start a Claude Code session with **+**, or Accounts to refresh usage.
- **Session rows.** The title has a line of its own above the time since launch (last activity for recent conversations), and the agent. The icon is the agent's mark in the session's color, as a terminal tab shows it; the account isn't shown. A green dot means running and a gray dot means ended. Switching sessions scrolls the active row into view. Rest the pointer on a row for a card with its full name, agent, state and age.
- **Archive and delete.** With dotagents, right-click an open or recent conversation. **Archive Session** writes Markdown in the workspace’s `.artifacts/sessions/` folder and offers to open it. The conversation stays available. **Delete Session** asks for confirmation, closes an open session and permanently removes its conversation on the selected side. Deletion waits up to five seconds for the agent to exit. If it is still running, retry from **Recent** after it stops.
- **Recent.** With dotagents set up and a core that lists sessions, expand Recent below the open sessions to resume a Claude Code or Codex conversation in the workspace folder. A local copy opens in its original folder. Clicking a running conversation tells you where it is already open. For a conversation only on the other side, the sidebar tells you where to resume it. The list remembers whether it was open and refreshes when expanded or when a session closes.
- **Splits.** Right, left, down or up, nested, with a divider you can drag, and Claude Code, Codex or a terminal in the new pane; grouped in the list the way the terminal panel groups its tabs. Drag a session to reorder it, along with its split. Hold Shift to drop it on another session and join that split, or below the last one to leave its split.
- **Agents survive a reload.** They run in a small host process of their own, so **Developer: Reload Window** brings back every screen as it was.
- **Back to the right conversation.** A session that starts again (after a crash, a restart, the next day) reopens its conversation with `--resume`, or `codex resume` for Codex. The agent reports which conversation it is in through a `SessionStart` hook passed on its command line, so the restart follows a `/clear` or `/resume` typed inside it.
- **Like the integrated terminal.** Your terminal font and colors, VS Code's shortcuts while a session has focus, copy and paste, file paths you can click, Shift+Enter for a newline, and a name and color per session.

**Your Claude and ChatGPT accounts, with dotagents**

- **Accounts.** Accounts, at the foot of the session list, opens the panel right above it, in the list's column; click it again, press Escape inside it or select a session to put it away.
- **The accounts panel.** Each provider's account with its plan, name and email, and its 5-hour, weekly and per-model windows. With several accounts of one provider, a check marks the one in use, and a click on another chooses it for new sessions, on both sides of the machine; the sessions already open stay in theirs until restarted.
- **The status bar.** One group per provider: its mark and the usage of the account in use. The mark's tooltip has the plan, name and email, and a click on it opens the accounts panel.

**Everywhere**

- **Remote ready.** It runs where the workspace runs: locally, in WSL, over SSH and in dev containers.

## Quick start

You need VS Code 1.106 or later, and, on the `PATH` where the workspace runs, [dotagents](https://github.com/dotagents-org/dotagents-core) (it runs the sessions) and [Claude Code](https://claude.com/claude-code) or [Codex](https://developers.openai.com/codex/cli).

1. In a clone of this repository, run `npm install`, then `npm run package`. It writes `dotagents-sidebar.vsix`.
2. Run **Extensions: Install from VSIX...** (in a remote window, while connected), then **Developer: Reload Window**.
3. Open the secondary sidebar and pick **dotagents: Sidebar**. The Claude Code or Codex button starts a session.

Accounts shows the logins in `~/.claude` and `~/.codex` once `dotagents install` has run on the same side; it appears at the foot of the list after the next reload. More in [Getting started](docs/getting-started.md).

## Documentation

- [Getting started](docs/getting-started.md): requirements, installing, the first session, updates.
- [Sessions](docs/sessions.md): sessions and splits, the conversation, keys, commands and settings.
- [Accounts](docs/accounts.md): the accounts panel, the status bar, and how the view finds dotagents.
- [Architecture and development](docs/architecture.md): the webview and the host, the files, tests, releases.
- [Troubleshooting and limits](docs/troubleshooting.md).

## Contributing

Issues and pull requests are welcome. There is no build step: `npm install`, `npm test` (`node:test`) before a pull request, `npm run package` for the `.vsix`; details in [Architecture and development](docs/architecture.md#development). Commits are one line in English, gitmoji plus [Conventional Commits](https://www.conventionalcommits.org/) (`✨ feat: …`).

## The family

- **[dotagents-core](https://github.com/dotagents-org/dotagents-core)**: the `dotagents` command, the workspace standards, and the logic of the Claude and ChatGPT accounts, with the local API (`dotagents start`).
- **dotagents-config**: your configuration, a repository of your own next to dotagents-core.
- **dotagents-sidebar**, this repository: Claude Code, Codex and your Claude and ChatGPT accounts in VS Code's secondary sidebar.

## Credits

- [xterm.js](https://github.com/xtermjs/xterm.js) (MIT).
- The Claude Code mark in the session list is Anthropic's, and the Codex mark OpenAI's; each belongs to its owner.
- The shortcut rules follow VS Code's integrated terminal ([MIT](https://github.com/microsoft/vscode/blob/main/LICENSE.txt)).

## License

[MIT](LICENSE)
