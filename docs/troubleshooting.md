# Troubleshooting and limits

## The accounts

- **No Accounts in the list.** dotagents knows no account on this side of the window (WSL and Windows are separate): sign in with `claude auth login` or `codex login` there, run `dotagents install`, then reload the window.
- **The accounts panel says to run `dotagents update`, or to update this extension.** The two speak different versions of `dotagents start`'s API; update the side it names.
- **The accounts panel stays on "Starting the dotagents server...".** The view couldn't start `dotagents start`: check that `dotagents` is on the `PATH` of the window's side (`dotagents --version` in a terminal there), or start it by hand and see what it prints.
- **The numbers are old.** The panel's ↻ asks Anthropic and OpenAI now; `dotagents usage --refresh` does the same in a terminal.

## The sessions

- **A session says dotagents isn't installed.** The sessions run in `dotagents host`: install dotagents on the side of the window (WSL and Windows are separate), then reload.
- **A session says `dotagents host` did not start, or that dotagents is older than this extension.** Run `dotagents update` on that side; if a host of the old version is still running, end it (its pid is in `host.json` in dotagents' state folder), then reload. `dotagents logs` shows `host.log`.

## Known limits

- **Shortcuts without `when`.** The extension can't ask VS Code which command a key runs at the moment, so it leaves the `when` conditions out (but for bindings that need a focus the view never has). Your own `keybindings.json` is only read in a local window; in a remote one, add your keys with `dotagentsSidebar.keysForVsCode`.
- **Pasting images.** Ctrl+V pastes text only.
- **An update that changes the host's messages stops the agents.** Most updates reach the running host and the agents keep working; when the host protocol changes (`PROTOCOL` in `src/host/host-client.js` and in dotagents), the side that is behind is refused with what to update, and after that the sessions reopen their conversations.
