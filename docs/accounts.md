# Accounts

With [dotagents](https://github.com/dotagents-org/dotagents-core), one person holds several Claude accounts (and, with the Codex support, ChatGPT accounts for Codex) on one machine: each signed in in a folder of its own, `dotagents switch` chooses the one new sessions open in, and `dotagents usage` says how much of each plan is used. The view shows the same, live, and switches.

## When it shows

Accounts at the foot of the session list, its panel and the status bar appear when dotagents is installed on the side of the window and knows an account there: a `current.json` (written by `dotagents install` for the accounts signed in in `~/.claude` and `~/.codex`) or a `profiles.json` in dotagents' state folder (`$DOTAGENTS_STATE_DIR`, or `~/.dotagents`). Without it, the view has the sessions only.

## The panel

Accounts sits at the foot of the session list, a bar like the Sessions and Recent headings. It opens the panel right above it, in the list's own column: the terminal stays as it is, and the list scrolls behind. Accounts again, Escape while the focus is in the panel, or selecting a session puts it away. In a narrow sidebar the list, and the panel with it, drops down from the session's title. The panel shows:

- the accounts grouped by provider, Claude first, under the provider's mark (Claude, OpenAI) and name;
- for the only account of a provider, its plan by the product's name (*Pro*, *Plus*), the first name and the email of the account, as the provider keeps them with the login, and no control;
- under the email, the organization of a Claude Team or Enterprise account (ChatGPT's login tells none);
- for several, a row each with its email and plan. A check marks the one in use; **click another to use it in new sessions**, on both sides of the machine (one side only is `dotagents switch <profile> --here`, in a terminal). When each side is in an account of its own, both have the check and say their side (*on WSL*). After a switch, the panel and the notification say what to do next, in the words `dotagents switch` ends with: new sessions open in that account, and the ones already open stay in theirs until you restart them;
- each usage window as a bar, with its percentage, both in the theme's green below 70%, amber from 70% and red from 90%, and its reset time. Both providers show the 5-hour and weekly windows. Claude also shows per-model windows when available;
- why an account can't be read, when it can't (*no login here, run: dotagents login work*);
- above the accounts, how old the snapshot is and a ↻ button to run a refresh for both providers, subject to each profile's polling interval and retry delay. When the other side is offline, the same line shows its name and *off*.

## The status bar

One group per provider, side by side: Claude's, and ChatGPT's only when there is a ChatGPT account. Each group is the provider's mark and the usage of the account in use (each side's, the worse of the two), in the theme's colors: each window's bar and percentage, green below 70% (`[mark] 5h ━─────── 18%  7d ──────── 3%`). From 70% on a window turns amber and says the time to its reset (`5h ━━━━━━── 79% ↻ 3h17m`), and from 90% red. An account that needs its login says *sign in* in place of the numbers. With several accounts of one provider, the plan of the one in use follows the mark.

Only the mark answers the mouse: its tooltip has the plan, the name, the email, the organization, the usage and the resets of each of the provider's accounts, and a click opens the accounts panel. The command *Switch Account* picks from the accounts of both providers and switches the chosen one on every side, even if it is already current on one side. All the items share one priority, so no other extension's item lands between them, and the status bar's right-click menu names each one (*dotagents: Claude 5h percentage*).

The marks are glyphs of `media/icons.woff`, which `scripts/vscode-icon.py` writes (the status bar takes icons only from fonts).

## Where the data comes from

From `dotagents start`, on the side of the window: a local API on 127.0.0.1 that answers only with the token it leaves in `start.json`, in the same state folder. The view asks it every 10 seconds. When none answers, the view starts one in the background (at most once a minute), on its own: on Windows through a hidden `Start-Process`, so no console window holds it and closing VS Code doesn't stop it; a `start.json` left behind by a server that stopped, after a WSL shutdown for example, doesn't count. One server serves every window on that side.

Every answer carries `apiVersion`. The view knows version 3; with another, it says which side to update: `dotagents update` when dotagents is older (and the `dotagents start` it left running is ended, so the new one starts), this extension when dotagents is newer. The API is described in dotagents' [commands](https://github.com/dotagents-org/dotagents-core/blob/main/docs/commands.md#dotagents-start).

## Without the accounts

`dotagents usage` shows the same numbers in a terminal, and `dotagents usage --short` fits a status line.
