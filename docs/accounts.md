# Accounts

With [dotagents](https://github.com/dotagents-org/dotagents-core), one person holds several Claude accounts (and, with the Codex support, ChatGPT accounts for Codex) on one machine: each signed in in a folder of its own, `dotagents switch` chooses the one new sessions open in, and `dotagents usage` says how much of each plan is used. The view shows the same, live, and switches.

## When it shows

Accounts at the foot of the session list, its panel and the status bar appear when dotagents has profiles on the side of the window: a `profiles.json` in dotagents' state folder (`$DOTAGENTS_STATE_DIR`, or `~/.dotagents`). Without it, the view has the sessions only.

## The panel

Accounts sits at the foot of the session list, a bar like the Sessions and Recent headings. It opens the full panel in a drawer that rises over the lower part of the terminal; the terminal dims behind it and keeps its size, so the agent doesn't redraw its screen. Accounts again, the drawer's ×, a click on the dimmed terminal, Escape while the focus is in it, or selecting a session puts it away. In a narrow sidebar, open the list from the session's title first. With no session open, the drawer starts open. The panel shows:

- the accounts grouped by provider, Claude first, under the provider's mark (Claude, OpenAI) and name;
- for the only account of a provider, its plan by the product's name (*Pro*, *Plus*), the first name and the email of the account, as the provider keeps them with the login, and no control;
- for several, a row each with its email and plan. A check marks the one in use; **click another to use it in new sessions**, on both sides of the machine (one side only is `dotagents switch <profile> --here`, in a terminal). When each side is in an account of its own, both have the check and say their side (*on WSL*). After a switch, the panel and the notification say what to do next, in the words `dotagents switch` ends with: new sessions open in that account, and the ones already open stay in theirs until you restart them;
- each usage window as a bar, in the theme's progress color below 70%, amber from 70% and red from 90%, with its percentage and reset time. Both providers show the 5-hour and weekly windows. Claude also shows per-model windows when available;
- why an account can't be read, when it can't (*no login here, run: dotagents login work*);
- above the accounts, how old the snapshot is and a ↻ button to run a refresh for both providers, subject to each profile's polling interval and retry delay. When the other side is offline, the same line shows its name and *off*.

## The status bar

One group per provider, side by side: Claude's, and ChatGPT's only when there is a ChatGPT account. Each group shows the current account of its provider (each side's, the worse of the two) as the statusLine shows it: the provider's mark (Claude's, or OpenAI's on a ChatGPT account) and the name in its color, the state as a dot (red: sign in again, or a ring at the limit; amber: 70% or more, or the pace runs out before the reset, or a ring when a Claude Code session waits on you; green: fine; blue: no fresh data), and each window's bar and percentage, with ↻ and the time to the reset from 70% on (`personal ● 5h ━━━━━━── 79% ↻ 3h17m  7d ━━━───── 38%`). The tooltip lists its provider's accounts. Click the account name to pick from both providers and switch the chosen account on every side, even if it is already current on one side. All the items share one priority, so no other extension's item lands between them.

The marks are glyphs of `media/icons.woff`, which `scripts/vscode-icon.py` writes (the status bar takes icons only from fonts).

## Where the data comes from

From `dotagents start`, on the side of the window: a local API on 127.0.0.1 that answers only with the token it leaves in `start.json`, in the same state folder. The view asks it every 10 seconds. When none answers, the view starts one in the background (at most once a minute), on its own: on Windows through a hidden `Start-Process`, so no console window holds it and closing VS Code doesn't stop it; a `start.json` left behind by a server that stopped, after a WSL shutdown for example, doesn't count. One server serves every window on that side.

Every answer carries `apiVersion`. The view knows version 3; with another, it says which side to update: `dotagents update` when dotagents is older (and the `dotagents start` it left running is ended, so the new one starts), this extension when dotagents is newer. The API is described in dotagents' [commands](https://github.com/dotagents-org/dotagents-core/blob/main/docs/commands.md#dotagents-start).

## Without the accounts

`dotagents usage` shows the same numbers in a terminal, and `dotagents usage --short` fits a status line.
