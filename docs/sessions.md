# Sessions

Each session is an agent running in its own terminal. The list on the right shows each one with the agent's mark in the session's color, as a terminal tab does (no account is shown); a click switches to it, and the others keep running.

With accounts set up in dotagents, a session opens in the current account of its provider (`src/accounts/current.js` reads `current.json` in dotagents' state folder at each launch and sets or removes `CLAUDE_CONFIG_DIR` or `CODEX_HOME`) and stays in it: a switch changes only the sessions opened or restarted after it. A restarted session goes on with its conversation in the current account.

## Sessions and splits

- **New session:** the three buttons at the right of the title strip (the line over the panes, with the active session's title) open one with Claude Code (its mark), with Codex (its mark) or with your shell (the terminal's).
- **New terminal:** the terminal button next to it opens a session with your shell (`$SHELL`, or PowerShell on Windows) in the workspace folder. Its title shows the folder the shell is in as a path (`~/work/app/src` from home and the whole path elsewhere, or `C:\Users\me\work` on Windows; cut on the left when long), which bash and PowerShell report at every prompt (other shells keep the starting folder). Exiting it cleanly closes the session; a shell that fails can be started again with Enter. It has no conversation to resume, and Restart starts a new shell.
- **Split:** `Split Session...` opens a session beside one you have open. It is the same from the amber button, the command palette, a pane's menu and a session's menu in the list. It asks two things in a row: which side (Right, Down, Left or Up; the side you used last comes first), then what opens there (Claude Code, Codex or Terminal; the kind of the session you split comes first). So Enter, Enter repeats your last split, and Escape at either step changes nothing. Splits nest: a pane split down can be split again to the right, as in herdr or the editor. A pane can be split while it sits under at most 16 splits, counted from the outermost; past that, the view says so. A pane under 64 px wide or tall is too small to show a terminal: its agent keeps its last size (a new one starts at 80x24) until the pane grows. Drag the line between two panes to resize them (each half keeps at least a tenth); the layout and its sizes are saved with the sessions. Closing a pane gives its space to the pane beside it. In a split, the pane you are typing in has a line around it in its session's color, and the sessions of a split are joined in the list by a line with a corner at each end, as the terminal panel's tabs are, in the order of the panes (left to right, top to bottom). A session that joins a split by dragging asks the side the same way (Right, Down, Left or Up, the side you used last first); Escape leaves it where it was.
- **Agents opened by a session:** when the agent in a session hands a task to another one with `dotagents agent` (you can too, from a terminal session), the new agent starts minimized: a row under the session that asked, indented, with a line from one to the other, and the view stays as it was. A click on the row opens it in a split on the right of that session, the next ones below it, and the blue round button minimizes it again while it goes on working. It is a session like any other: you see it work, type to it and answer its permission questions. Its row says how the task is going (Working…, Done, Failed). Closing the session that asked closes the ones it opened, and `dotagents agent stop` closes one; the conversations stay in Recent. Restarting one makes it yours: it goes on in its conversation, and the agent that asked no longer directs it.
- **Reorder:** drag a session in the list, as the terminal panel's tabs work. It takes its whole split with it next to the split of the row you drop it on (after it when dragging down, before it when dragging up); dropped on a row of its own split it is only reordered inside it; dropped below the last row it goes to the end. A line shows where, the sessions that move are dimmed, and the session you moved becomes the active one. Hold **Shift** to change its split instead: dropped on a row it joins that row's split on the side you pick (a box shows which), and dropped below the last row it leaves its split, alone at the end of the list. **Escape** gives the drag up. The order is saved. Accounts stays at the bottom.
- **Restart, split, close:** the round buttons at the right of the title strip, before the new-session ones, act on the active session: green restarts it, amber opens `Split Session...`, blue minimizes it (only one opened by another session) and red closes it, each with its sign. In a narrow sidebar they sit on the title's line. **Close** stops the agent and closes the session; when it was the active one inside a split, the focus stays in that split. **Restart** starts a new process in the same conversation.

- **Right click on a pane:** as `dotagentsSidebar.rightClickBehavior` says. By default it does what the integrated terminal does: on Windows it copies the selection, or pastes when there is none. Set it to `menu` to open the pane's menu instead: `Split Session...`, Copy, Paste, and the session's Rename, Color, Restart and Close. **Shift + right click** opens that menu whatever the setting.

## The list

- **List width.** The list is 300px wide, with full rows, beside the terminal. Under 800px of sidebar it leaves the terminal the whole width and drops down from the session's title instead, the full width; choosing a session, a click outside or Escape puts it away.
- **Section headings.** Click Sessions, Recent or Accounts, or focus the heading and press Enter or Space, to collapse or expand it. Each workspace remembers all three choices. Hover or focus Sessions to start a Claude Code session with **+**, or Accounts to refresh usage.
- **Session rows.** The title has a line of its own above the time since launch (last activity for recent conversations), and the agent. The icon is the agent's mark in the session's color, as a terminal tab shows it; the account isn't shown. A green dot means running and a gray dot means ended. Switching sessions scrolls the active row into view. Rest the pointer on a row for a card with its full name, agent, state and age.
- **Recent.** With dotagents set up and a core that lists sessions, expand Recent below the open sessions to resume a Claude Code or Codex conversation in the workspace folder. A local copy opens in its original folder. Clicking a running conversation tells you where it is already open. For a conversation only on the other side, the sidebar tells you where to resume it. The list remembers whether it was open and refreshes when expanded or when a session closes.
- **Archive and delete.** With dotagents, right-click an open or recent conversation. **Archive Session** writes Markdown in the workspace’s `.artifacts/sessions/` folder and offers to open it. The conversation stays available. **Delete Session** asks for confirmation, closes an open session and permanently removes its conversation on the selected side. Deletion waits up to five seconds for the agent to exit. If it is still running, retry from **Recent** after it stops.

## Back to the conversation

Each session remembers its agent's conversation. When its agent starts again (after a crash, a restart, the next day), it opens that conversation: `claude --resume`, or `codex resume`.

The agent tells which conversation it is in. The view starts each agent with a `SessionStart` hook given on its command line only (`--settings` for Claude Code, `-c` for Codex), never written to your settings, and with `DOTAGENTS_SESSION_FILE` in its environment, the session's file in the extension's workspace storage, or, in a window with no folder, in a folder of the extension's that only that window uses (`src/sessions/session-hook.js`). The agent runs the hook when a conversation starts, resumes, is cleared or forked; the hook writes the conversation's id there, and the view reads it before it resumes the session. So a Claude Code session resumes the conversation it moved to with `/clear` or `/resume`, and two Codex sessions started together in one folder keep their own. An agent started outside the view has no such variable, and there the hook does nothing. The files are in a folder named after their format (`session-hook-1`), so a later format never misreads them, and each start of an agent writes a file of its own, so a hook its previous process runs late is never read. Codex runs the hook at the first message after a start, `/resume` or `/clear`, so a Codex session restarted right after picking another conversation with `/resume`, before any message, opens the one it had.

Codex runs a hook only once you trust it: the first Codex session asks to review the hooks, and *Trust all and continue* (or `/hooks`) remembers it. Until then, and for Codex sessions from before the hook, the view guesses: the first rollout (`$CODEX_HOME/sessions/YYYY/MM/DD/rollout-<time>-<id>.jsonl`, `~/.codex` by default) created in the session's folder after the session started (`src/sessions/codex-sessions.js`). Codex may write it only when the first prompt is sent, so the view looks every few seconds until it finds one. A subagent's rollout is never taken, and a rollout another session's hook names is never kept by a guess. A guess, and a conversation a Codex session found before the hook, is never resumed on its own: when such a session restarts, Codex's own list of the folder's conversations (`codex resume`) asks which one. A Codex session with no conversation found yet starts a new one when it restarts.

## The title

The view is named after the active session's agent. The title strip shows the agent's mark, the workspace and the conversation's name when the agent reports one. Claude Code reports the name set with `/rename` or the topic it picks; Codex, the thread's name (`/rename`, or the one it gives), with the project, after it by default or wherever `tui.terminal_title` in its `config.toml` puts it: the strip leaves out the last part when it is the name of the session's folder (whole, or cut to 24 characters as Codex cuts it), and shows the title whole otherwise: in another order that part may be the thread's own name, and a session started below its project's root shows it whole. A Codex thread named as the window keeps its name. With `tui.terminal_title` reordered, a thread named as the session's folder may still lose its name, since neither the order in force nor the project's root is known here. A name given in the list wins.

## Keys

While a session has focus, the keys VS Code would keep in its integrated terminal go to VS Code: the keybindings of the commands in `terminal.integrated.commandsToSkipShell` and the first key of chords. Copy, paste and keys without Ctrl, Alt or Meta always go to the agent. Shift+Enter inserts a newline in Claude Code and in Codex. The keys in use are listed in the **dotagents-sidebar** output; `dotagentsSidebar.keysForVsCode` adds or takes back keys.

## Copy and paste

As in the integrated terminal: Ctrl+C copies when there is a selection (otherwise it goes to the agent), Ctrl+Shift+C always copies, Ctrl+V and Ctrl+Shift+V paste. A right click on a pane follows `dotagentsSidebar.rightClickBehavior` (see Sessions and splits): by default what `terminal.integrated.rightClickBehavior` says, so `copyPaste` (Windows' default) copies the selection or, with none, pastes, `paste` always pastes, and its other values open the pane's menu, which has Copy and Paste too. Shift + right click always opens the menu.

## File links

File paths an agent prints are links, underlined under the mouse: a click opens the file in the editor, at the line and column when the path says them (`src/a.ts:41`, `src/a.ts:41:7`, `src/a.ts (41,7)`, `"a.py", line 12`), and a folder in the Explorer. A path is a link only when it exists: as it is when absolute (`~` is home, `file://` too), else from the folder the sessions run in and from each workspace folder. A path with spaces is found only in double quotes. Links an agent marks itself (OSC 8) work too: web pages open in the browser, `file://` in the editor. Every link opens on a click, unlike the integrated terminal's Ctrl+click; dragging from a link still selects. A web page goes through VS Code's trusted domains, which ask before opening a site you haven't trusted; a file opens without asking.

## The terminal's look

The view uses `terminal.integrated.fontFamily`, `fontSize`, `lineHeight`, `letterSpacing`, `fontWeight`, `fontWeightBold`, `minimumContrastRatio` and `scrollback`, and the theme's terminal colors. Changes apply without restarting the agents.

## Colors and names

Right-click a session for *Rename*, *Change Color* (the terminal panel's eight colors, or none), *Restart* and *Close*.

*Rename* names the conversation in the agent itself, with its `/rename`, so the name is also in `claude --resume`, `codex resume` and `dotagents sessions`. It works while the agent works, but needs an empty prompt: with a draft in it, or a question open, the view types nothing and says so. Left empty, the agent finds the name: Claude Code takes one from the conversation, and Codex opens its own box with a suggestion. A terminal's name is kept only in the view.

## Terminal profiles

*Claude Code* and *Codex* entries in the terminal panel's `⌄` menu open them in a regular terminal, with the same command and environment as the view.

## Commands

| Command | Where | What it does |
|---|---|---|
| `dotagents-sidebar: New Claude Code Session` | title strip, Claude Code's mark | A Claude Code session |
| `dotagents-sidebar: New Codex Session` | title strip, Codex's mark | A Codex session |
| `dotagents-sidebar: New Terminal` | title strip | A session with your shell |
| `dotagents-sidebar: Split Session...` | title strip's amber button, pane and session menus | Asks the side, then Claude Code, Codex or Terminal, and opens it beside the session |
| `dotagents-sidebar: Restart Session` | title strip's green button, pane and session menus | A new process in the same conversation |
| `dotagents-sidebar: Close Session` | title strip's red button, pane and session menus | Stops the agent and closes the session |
| `dotagents-sidebar: Rename Session...` | pane and session menus | Names the conversation in the agent (`/rename`), or the terminal in the view |
| `dotagents-sidebar: Change Session Color...` | pane and session menus | One of the terminal panel's colors, or none |
| `dotagents-sidebar: Copy Session ID` | pane, session and recent menus | Copies the conversation's id, for `claude --resume <id>` or `codex resume <id>`; not in a terminal session |
| Copy, Paste | pane menu | Copies the pane's selection, or pastes into it |
| `dotagents-sidebar: Switch Account` | command palette | Lists the accounts and switches, on both sides ([Accounts](accounts.md)) |

## Settings

| Setting | Default | What it does |
|---|---|---|
| `dotagentsSidebar.renderer` | `webgl` | `webgl` or `dom`: how the view draws the terminal. WebGL draws block characters without hairlines between rows |
| `dotagentsSidebar.rightClickBehavior` | `terminal` | What a right click on a pane does: `terminal` (as `terminal.integrated.rightClickBehavior`), `copyPaste`, `paste` or `menu`. Shift + right click always opens the menu |
| `dotagentsSidebar.maximizePanelWithoutFiles` | `false` | With the view moved to the panel (**Move To** > **Panel**), maximizes the panel when the last open file closes, so no empty editor area stays on the screen. Opening a file brings the editor back |
| `dotagentsSidebar.keysForVsCode` | `[]` | Keys that go to VS Code on top of the worked-out ones (`"ctrl+e"`), or back to the agent (`"-ctrl+p"`) |
