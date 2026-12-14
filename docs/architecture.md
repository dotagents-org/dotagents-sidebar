# Architecture and development

## The webview

VS Code's API only lets extensions put terminals in the terminal panel or the editor, not in a sidebar, so the view is a webview that draws its own terminals with [xterm.js](https://xtermjs.org), the library the integrated terminal uses. The accounts panel loads on the same page the first time it opens. Its avatar script draws still faces for sessions and live ones for the sticky summary. The summary uses the existing usage message even before the panel opens.

## The host

The agents don't run in the extension. On first use, the extension starts a host as a detached process, one per workspace, and talks to it over a socket in a folder only you can open (0700). With dotagents installed on the window's side, the host is `dotagents host`, which runs with no VS Code at all; without it, or with a dotagents too old to have the command, the extension starts its own copy, `src/host/host.js`, which borrows the **node-pty** that ships inside VS Code (loaded from `vscode.env.appRoot`). Both speak the same messages on the same socket, run each agent in a terminal and keep a headless copy of each screen ([`@xterm/headless`](https://www.npmjs.com/package/@xterm/headless)). After a reload, the extension connects again and the view redraws every screen from those copies. With no extension connected for a minute, the host stops the agents and exits. Agents run with VS Code's own `ELECTRON_*` and `VSCODE_*` variables removed from their environment, as in the integrated terminal.

The host is named by workspace and protocol (`PROTOCOL` in `src/host/host.js`), not by the extension's version, so an update reaches the host the old version started and the agents keep running. An incompatible change to the messages between the two raises the protocol and starts a new host.

## The accounts

`src/accounts/server-client.js` is the client of `dotagents start` (the address and token in `start.json`, the authenticated call, the background start when none answers, the refusal of another `apiVersion`). `src/accounts/accounts.js` uses it, shows the status bar and the switch, and gives the view what the account summary and panel need: the panel's folder, what the panel is told and when it changes, and its actions. The rules (the states, the projections, the switch itself) live in dotagents; the extension only shows them ([Accounts](accounts.md)).

## Files

The extension's own code is in `src/`, by area: `host/`, `sessions/`, `accounts/`, and `shared/` for the pure modules the webview also loads. The webview's pages are in `webview/`, `media/` holds only icons, and the tests in `test/` follow the same folders.

| File | Role |
|---|---|
| `src/extension.js` | The view provider, the sessions, the commands, what the host's messages mean, the updates |
| `src/host/host.js` | The extension's own host, for a side without `dotagents host`: the detached process that owns the agents and their screen copies |
| `src/host/host-client.js` | Reaching the window's host, or starting one: `dotagents host` first, then `host.js` |
| `src/host/host-client.js` | The extension's side of the connection to the host: reaching or starting it, sending, the snapshot request, waiting for a killed process to exit before deletion, noticing a lost connection |
| `src/sessions/agent.js` | The table of the session agents (Claude Code, Codex) and the terminal: commands, environment, conversation flags, newline keys |
| `src/sessions/session-hook.js` | The `SessionStart` hook each agent session starts with (the settings for Claude Code, the `-c` override for Codex, per platform) and the reading of the file it writes: the conversation the agent is in |
| `src/sessions/codex-sessions.js` | Guesses the conversation a Codex session started when its hook told nothing: reads the rollouts in `$CODEX_HOME/sessions/` and gives each pending session the first one in its folder no other session took. Pure apart from the reading, so it is tested without VS Code |
| `src/sessions/actions.js` | Resolves menu actions and workspace clicks against the current snapshot, reconciles conversation changes, archives or deletes through the core, and selects, resumes or opens a workspace session |
| `src/sessions/workspaces.js` | Groups all sessions by the closest open workspace root or their own folder and translates paths between Windows and WSL |
| `src/sessions/history.js` | Reads workspace conversations through the accounts client, sorts them by last activity and resumes a conversation selected from that snapshot |
| `src/shared/recent.js` | Filters out open and duplicate conversations, formats elapsed time and matches transcript labels to usage profiles, falling back to the local slot for open agents |
| `src/sessions/sessions.js` | The session list: add, split, close, rename, colors, restore, and each split's layout |
| `src/accounts/accounts.js` | The Claude and ChatGPT accounts: the status bar, the switch, what the account summary and panel are told |
| `src/accounts/server-client.js` | The client of `dotagents start`: finds the server in `start.json`, calls it with the token, starts one in the background when none answers, refuses an answer of another `apiVersion`. Needs no VS Code |
| `src/log.js` | The sidebar's logs, `sidebar.log` and `host.log`, in the format of the core's `docs/logs.md` (a copy of its writer) |
| `src/accounts/providers.js` | The one table of the account providers (Claude, ChatGPT): name, tool, mark and status bar icon. `src/accounts/accounts.js` reads it and posts it to the panel with the usage; a provider the table lacks is skipped |
| `webview/terminals/view.js`, `webview/terminals/view.css` | The webview: a terminal per session, shared dividers for splits, the title strip |
| `src/shared/drag.js` | What dragging a session in the list does, worked out as the terminal panel's tabs do it |
| `src/shared/layout.js` | How a split's panes share the view: a tree of halves side by side or one over the other, with their ratios, as herdr lays out its panes |
| `src/shared/keys.js` | Which keys go to VS Code, worked out from the keybindings |
| `shell/bash-cwd.sh` | Run by a terminal session's bash after `~/.bashrc`: reports the current folder (OSC 7) at each prompt |
| `webview/terminals/cwd.js` | The folder a terminal reports (OSC 7, OSC 9;9) and the path its title shows |
| `webview/terminals/links.js` | The file paths in a terminal line, as candidates for links; the extension says which exist and opens them |
| `webview/terminals/title.js` | What an agent's window title says about its conversation: the status mark dropped, and for Codex the project part, the last one when it is the session's folder's name |
| `webview/terminals/list.js` | The session list: collapsible sections with per-workspace state, process dots from the host snapshot and lifecycle messages, the sticky account summary and dragging rows; the view hands in the state and what a click does |
| `webview/terminals/hover.js` | The hover card of a session row: shown beside the row after a short rest, closed on leaving, a click, a key or a scroll |
| `webview/accounts/usage.js` | Formats usage levels, window labels and elapsed time and selects the summary windows and active slots |
| `webview/accounts/workspaces.js` | Draws running and recent conversations below the cards with the list's conversation button. Only expanded folders paint recent avatars. The view requests a snapshot on opening Accounts and on session changes, independently of usage updates |
| `webview/accounts/` | The accounts: the summary at the foot of the session list (`summary.js`), the full panel (`panel.js`, `panel.css`), the usage formatting both share (`usage.js`) and the avatars, drawn live (`avatar.js`) |
| `src/skip-shell.json` | VS Code's default commands that skip the shell, copied from its source |
| `scripts/avatars/generate.mjs` | The avatars as still pictures and strips, for documents (`assets/avatars/`); the same rules as `avatar.js` |
| `scripts/readme/generate.mjs` | The README's pictures (`assets/readme/`): how the view works, how a session finds its conversation again, the avatars |
| `scripts/vscode-icon.py` | The status bar's marks (accounts, Claude, OpenAI), glyphs of `media/icons.woff` |
| `scripts/lockup.py` | The README lockup (SVG, then the PNGs the README shows) from the mark and Geist Mono |

## Development

There is no build step: the extension is plain JavaScript.

```bash
git clone https://github.com/dotagents-org/dotagents-sidebar.git
cd dotagents-sidebar
npm install
npm test # node:test, test/*.test.mjs
npm run package # writes dotagents-sidebar.vsix
```

To debug, open the folder in VS Code and press <kbd>F5</kbd> to start an Extension Development Host. The tests cover what the extension decides without VS Code (sessions, the agent, keys, the accounts' status bar and the switch list, the manifest against the code); the rest is checked by hand in VS Code. CI runs the tests and packages the `.vsix` on every push.

## Releases

Versions follow [Semantic Versioning 2.0.0](https://semver.org/spec/v2.0.0.html), and there is no release yet: `package.json` says `0.0.0`. Every change goes to `main` and into the **Unreleased** section of [`CHANGELOG.md`](../CHANGELOG.md). A build to try is `npm run package` with a pre-release of the next version in `package.json` (`0.1.0-dev.N`, `N` counting the builds), set only for packaging, so VS Code loads the new code and a release later replaces it. A release, when it is time, turns **Unreleased** into the version, sets `package.json`, and gets a signed tag `vX.Y.Z`. The README shows PNG pictures: the packager refuses SVGs in a README.
