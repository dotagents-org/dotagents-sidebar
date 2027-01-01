<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/dotagents-sidebar-lockup-dark.png">
    <img alt="dotagents-sidebar" src="assets/dotagents-sidebar-lockup-light.png" width="420">
  </picture>
</p>

Claude Code and Codex in VS Code's secondary sidebar, laid out like the terminal panel: the agent's terminal on the left, the session list on the right. The agents keep working while the window reloads.

It is an unofficial community project, not affiliated with or endorsed by Anthropic or OpenAI.

- [Why](#why)
- [Sessions](#sessions)
- [Conversations](#conversations)
- [Agents that start agents](#agents-that-start-agents)
- [Accounts and usage](#accounts-and-usage)
- [Like the integrated terminal](#like-the-integrated-terminal)
- [How it works](#how-it-works)
- [The repository](#the-repository)
- [Status and limits](#status-and-limits)
- [Documentation](#documentation)

## Why

The official extensions put the agent in a chat panel or in a terminal tab. In a tab, it shares the space with every other terminal. In a chat, it is no longer the command-line agent, with its own screens and commands.

This extension runs the command-line agents as they are, in a view of their own, beside the code. Several can work at once, and reloading the window doesn't stop them.

## Sessions

A session is Claude Code, Codex or a shell in a terminal of its own.

- **The list** shows each session's title, agent and age, with a dot that says whether it is running. The icon is the agent's mark in the color given to the session. A card with the full details appears when the pointer rests on a row.
- **Splits** put sessions side by side or one over the other, nested, with dividers that can be dragged. The list groups the sessions of a split.
- **Order** follows dragging, as the terminal panel's tabs do, and a session can be dragged into or out of a split.
- **Names** are the conversation's own: renaming a session renames it in the agent too.
- **In a narrow sidebar,** the list gives the terminal the whole width and drops down from the session's title.

## Conversations

A session remembers which conversation its agent is in. When it starts again, after a crash, a restart or the next day, it goes back to that conversation:

1. The agent starts with a `SessionStart` hook given on its command line, never written to your settings.
2. The hook records the conversation's id, and again when you move to another one inside the agent.
3. A restart reads the id and resumes that conversation.

Codex runs the hook only at the first message, so a restart before it opens the conversation from before.

**Recent**, under the open sessions, has the past conversations of the workspace, Claude Code's and Codex's together. One can be resumed, written as Markdown in the workspace's `.artifacts/sessions/`, or deleted for good after a confirmation.

## Agents that start agents

When the agent in a session hands a task to another one through dotagents, the new agent appears as a row under the session that asked. It starts minimized, and opens in a split beside its parent. It is a session like any other: you can watch it, type to it and answer its questions.

## Accounts and usage

Accounts, at the foot of the list, opens a panel with the Claude and ChatGPT accounts in use: the plan, the name, the email and each usage window as a bar, with the time of its reset. The bars are green below 70%, amber from there and red from 90%.

The status bar shows the same windows in short, one group per provider, and the time to the reset once a window passes 70%.

One account per provider is the normal case. With several, the panel also chooses the one new sessions open in; the sessions already open stay in theirs until restarted.

## Like the integrated terminal

- The font, the sizes and the colors are the ones set for VS Code's terminal, and change with them.
- VS Code's shortcuts work while a session has focus, by the same rules the terminal follows. The other keys go to the agent.
- Copy, paste and the right click behave as they do there.
- File paths the agent prints are links, to the line and column when the path has them.

## How it works

VS Code doesn't let an extension put terminals in a sidebar. So the view is a webview that draws its own, with [xterm.js](https://xtermjs.org), the library the integrated terminal uses.

| Part | Runs in | Does |
|---|---|---|
| `webview/` | the webview | draws the terminals, the splits, the list and the accounts panel |
| `src/` | the extension host, where the workspace is | keeps the sessions, the commands, the keys and the status bar |
| `dotagents host` | a process of its own | owns each session's terminal and a copy of its screen |
| `dotagents start` | a process of its own | gives the accounts, the usage and the past conversations |

The last two belong to [dotagents](https://github.com/dotagents-org/dotagents-core), which the extension needs on the same side as the workspace. The extension finds them through files in dotagents' state folder, and starts them when none answers.

- **After a reload,** the extension greets the host again and redraws every screen from its copy.
- **With every window of a workspace closed,** an agent that is working or waiting for an answer goes on. An idle one stops after an hour, and a shell after a minute.
- **Each window sees only its workspace's sessions,** though one host serves them all.
- **The host and the API have versions of their own.** When one side is behind, the extension refuses it and says what to update.

It runs where the workspace runs: locally, in WSL, over SSH or in a dev container.

## The repository

Plain JavaScript, checked by TypeScript, with no build step.

| Folder | What it holds |
|---|---|
| `src/` | The extension, by area: `host/`, `sessions/`, `accounts/` and `shared/`, the modules the webview also loads |
| `webview/` | The page: `terminals/` and `accounts/` |
| `shell/` | What makes a shell session report its current folder |
| `media/` | The icons |
| `test/` | The tests of everything the extension decides without VS Code |

Details in [Architecture and development](docs/architecture.md).

## Status and limits

- There is no release yet, and it isn't on the Marketplace.
- It needs VS Code 1.106 or later, the first with views in the secondary sidebar.
- No session opens without dotagents.
- Pasting works for text only, not images.
- An update that changes the host's protocol stops the running agents; most don't.

## Documentation

| Page | What it covers |
|---|---|
| [Getting started](docs/getting-started.md) | Requirements, installation and the first session |
| [Sessions](docs/sessions.md) | Sessions, splits, keys, commands and settings |
| [Accounts](docs/accounts.md) | The panel, the status bar and where the data comes from |
| [Architecture and development](docs/architecture.md) | The parts, the files, tests and packaging |
| [Troubleshooting and limits](docs/troubleshooting.md) | What can go wrong |
| [Changelog](CHANGELOG.md) | What changed |

## The family

- **[dotagents-core](https://github.com/dotagents-org/dotagents-core)**: the tool.
- **dotagents-config**: your configuration, a repository of your own.
- **dotagents-sidebar**, this repository.

## Credits

- [xterm.js](https://github.com/xtermjs/xterm.js) (MIT).
- The Claude Code mark is Anthropic's, and the Codex mark OpenAI's; each belongs to its owner.
- The shortcut rules follow VS Code's integrated terminal ([MIT](https://github.com/microsoft/vscode/blob/main/LICENSE.txt)).

## License

[MIT](LICENSE)
