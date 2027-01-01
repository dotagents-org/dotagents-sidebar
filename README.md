<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/dotagents-sidebar-lockup-dark.png">
    <img alt="dotagents-sidebar" src="assets/dotagents-sidebar-lockup-light.png" width="420">
  </picture>
</p>

Claude Code and Codex in VS Code's secondary sidebar, laid out like the terminal panel: the agent's terminal on the left, the session list on the right. The agents keep working while the window reloads.

It is an unofficial community project, not affiliated with or endorsed by Anthropic or OpenAI.

## What it does

- **Sessions:** several agents at once, each in a terminal of its own, with names, colors and splits.
- **Conversations:** a session that starts again goes back to the conversation it was in, and past ones can be resumed, archived or deleted.
- **Accounts:** your Claude and ChatGPT plans and how much of each is used, in a panel and in the status bar.
- **Like the integrated terminal:** the same font, colors, shortcuts and clickable file paths.
- **Remote:** it runs where the workspace runs: locally, in WSL, over SSH or in a dev container.

## How it is built

Plain JavaScript, with no build step. VS Code doesn't let an extension put terminals in a sidebar, so the view is a webview that draws its own with [xterm.js](https://xtermjs.org).

| Part | What it is |
|---|---|
| `webview/` | The view: terminals, splits, the session list and the accounts panel. |
| `src/` | The extension: sessions, commands, keys and the status bar. |
| [dotagents](https://github.com/dotagents-org/dotagents-core) | Required, and separate: it runs the agents' terminals and reads the accounts and the past conversations. |

There is no release yet, and it isn't on the Marketplace.

## The family

- **[dotagents-core](https://github.com/dotagents-org/dotagents-core)**: the tool.
- **dotagents-config**: your configuration, a repository of your own.
- **dotagents-sidebar**, this repository.

Installation, settings and everything else are in the [documentation](docs/README.md). What changed is in the [changelog](CHANGELOG.md).

## Credits

- [xterm.js](https://github.com/xtermjs/xterm.js) (MIT).
- The Claude Code mark is Anthropic's, and the Codex mark OpenAI's; each belongs to its owner.
- The shortcut rules follow VS Code's integrated terminal ([MIT](https://github.com/microsoft/vscode/blob/main/LICENSE.txt)).

## License

[MIT](LICENSE)
