(function () {
  const vscode = acquireVsCodeApi();
  const settings = window.DOTAGENTS_SIDEBAR_SETTINGS;
  // Before any terminal draws its glyph atlas (canvas-font.js)
  agentCanvasFont.trimLeadingWhitespace(window);
  const agents = settings.agents; // by provider: claude, codex
  const css = getComputedStyle(document.documentElement);
  const color = (name, fallback) => css.getPropertyValue(`--vscode-${name}`).trim() || fallback;

  const background = color("sideBar-background", color("terminal-background", "#1e1e1e"));
  const ansiNames = ["Black", "Red", "Green", "Yellow", "Blue", "Magenta", "Cyan", "White"];
  const xtermDefaults = [
    "#000000", "#cd3131", "#0dbc79", "#e5e510", "#2472c8", "#bc3fbc", "#11a8cd", "#e5e5e5",
    "#666666", "#f14c4c", "#23d18b", "#f5f543", "#3b8eea", "#d670d6", "#29b8db", "#e5e5e5",
  ];

  const theme = {
    background,
    foreground: color("terminal-foreground", color("sideBar-foreground", "#cccccc")),
    cursor: color("terminalCursor-foreground", undefined),
    selectionBackground: color("terminal-selectionBackground", undefined),
  };
  ansiNames.forEach((name, i) => {
    theme[name.toLowerCase()] = color(`terminal-ansi${name}`, xtermDefaults[i]);
    theme[`bright${name}`] = color(`terminal-ansiBright${name}`, xtermDefaults[i + 8]);
  });
  // Each session color in the shade for this theme (src/shared/colors.js), and the foreground for none.
  // A theme change reloads the view
  const light = document.body.classList.contains("vscode-light") || document.body.classList.contains("vscode-high-contrast-light");
  const sessionColors = { foreground: theme.foreground };
  for (const name of agentColors.COLORS) sessionColors[name] = agentColors.of(name, light);

  const header = document.getElementById("header");
  const panes = document.getElementById("panes");
  // The panes of the groups not in view wait here, hidden, with their terminals alive
  const stash = document.createElement("div");
  stash.className = "stash";
  panes.append(stash);
  const list = document.getElementById("list");
  const terminals = new Map(); // session id -> { el, term, fit, last }
  let restoring = new Set(); // the sessions whose screen is being written back after a reload
  let initialized = false; // init came: the state and the screens to draw
  let state = { sessions: [], active: null };

  // The keys VS Code keeps while a session has focus, worked out by the extension (src/shared/keys.js);
  // the built-in list until it has
  let vsCodeKeys = new Set(settings.keys || agentKeys.FALLBACK);
  const forVsCode = (event) => vsCodeKeys.has(agentKeys.eventCombo(event));

  // File links (webview/terminals/links.js finds the paths; the extension says which exist and opens them).
  // A request per hovered line, answered by id; the answers are cached there for a few seconds
  const linkRequests = new Map();
  let nextLinkRequest = 0;
  function existing(sessionId, paths) {
    return new Promise((resolve) => {
      // "request", not "id": the extension reads an id as a session's
      const request = ++nextLinkRequest;
      linkRequests.set(request, resolve);
      vscode.postMessage({ type: "links", request, session: sessionId, paths });
      setTimeout(() => linkRequests.delete(request) && resolve({}), 3000);
    });
  }
  // The text of the line at y and the lines wrapped onto it, with where each character sits on the
  // screen (a wide character takes two cells, its second one has no character)
  function wrappedLine(term, y) {
    const buffer = term.buffer.active;
    let first = y;
    while (first > 0 && buffer.getLine(first)?.isWrapped) first--;
    let last = y;
    while (buffer.getLine(last + 1)?.isWrapped) last++;
    let text = "";
    const cells = [];
    for (let row = first; row <= last; row++) {
      const line = buffer.getLine(row);
      if (!line) break;
      for (let x = 0; x < term.cols; x++) {
        const cell = line.getCell(x);
        if (!cell || cell.getWidth() === 0) continue;
        const chars = cell.getChars() || " ";
        for (let i = 0; i < chars.length; i++) cells.push({ x: x + 1, y: row + 1, width: cell.getWidth() });
        text += chars;
      }
    }
    const end = text.trimEnd().length;
    return { text: text.slice(0, end), cells: cells.slice(0, end) };
  }
  function linkProvider(term, session) {
    return {
      provideLinks(y, callback) {
        const { text, cells } = wrappedLine(term, y - 1);
        const found = agentLinks.findPaths(text);
        if (!found.length) return callback(undefined);
        existing(session.id, [...new Set(found.map((f) => f.path))]).then((files) => {
          const links = found
            .filter((f) => files[f.path])
            .map((f) => {
              const from = cells[f.start];
              const to = cells[f.end - 1];
              return {
                range: { start: { x: from.x, y: from.y }, end: { x: to.x + to.width - 1, y: to.y } },
                text: text.slice(f.start, f.end),
                // Underlined under the mouse, with a pointer, as in the integrated terminal
                decorations: { pointerCursor: true, underline: true },
                // A click opens it, as web links and the links an agent marks do here (xterm calls
                // this only when the press and the release are both on the link, so a drag selects)
                activate: () => vscode.postMessage({ type: "openFile", file: files[f.path], line: f.line, column: f.column }),
              };
            })
            .filter((link) => link.range.start.y <= y && link.range.end.y >= y);
          callback(links.length ? links : undefined);
        });
      },
    };
  }

  // The dotagents accounts panel, in a drawer of the list that Accounts at its foot opens: its
  // scripts load the first time the drawer opens, into #accounts. A webview gets one acquireVsCodeApi, so the
  // panel gets this page's, its messages marked as the accounts'; the answers come back as they are
  // (usage, result, down).
  const accounts = settings.accounts;
  const drawer = document.getElementById("drawer");
  let showAccounts = false; // the drawer is open
  let shownLast; // the session in view at the last redraw, or null
  let picking = false; // one of VS Code's lists is open over the view (src/extension.js, quickPick)
  window.acquireVsCodeApi = () => ({ postMessage: (message) => vscode.postMessage({ type: "accounts", message }) });
  let accountsLoaded = false;
  function loadAccounts() {
    if (accountsLoaded) return;
    accountsLoaded = true;
    for (const src of accounts.scripts) {
      const script = document.createElement("script");
      script.nonce = accounts.nonce;
      script.async = false;
      script.src = src;
      document.body.append(script);
    }
  }

  // One terminal per session. It stays alive while hidden, so switching back is instant
  function open(session) {
    const el = document.createElement("div");
    el.className = "pane";
    // The pane's menu (Split Session..., Copy, Paste and the session's commands) is VS Code's own
    el.dataset.vscodeContext = JSON.stringify({ webviewSection: "pane", sessionId: session.id, agentSession: session.kind !== "terminal", preventDefaultContextMenuItems: true });
    stash.appendChild(el);

    const term = new Terminal({
      fontFamily: settings.fontFamily,
      fontSize: settings.fontSize,
      lineHeight: settings.lineHeight,
      letterSpacing: settings.letterSpacing,
      fontWeight: settings.fontWeight,
      fontWeightBold: settings.fontWeightBold,
      minimumContrastRatio: settings.minimumContrastRatio,
      customGlyphs: true, // box drawing and block characters drawn to fill the cell, as in VS Code
      theme,
      allowProposedApi: true,
      // Claude Code writes its conversation to the normal screen, so the history lives in scrollback
      scrollback: settings.scrollback,
      scrollSensitivity: session.provider === "codex" ? 3 : 1, // xterm scales down small touchpad deltas
      // A right click is the pane's (copy, paste or its menu), not a word selected first, as xterm
      // does by default on macOS
      rightClickSelectsWord: false,
    });
    const fit = new FitAddon.FitAddon();
    term.loadAddon(fit);
    attachLinks(term);
    term.open(el);
    term.registerLinkProvider(linkProvider(term, session));
    attachKeys(term, session);
    term.onData((data) => vscode.postMessage({ type: "input", id: session.id, data }));
    attachRightClick(term, el);
    attachTitle(term, session);
    attachCwd(term, session);
    // Typing in a pane of a split makes its session the active one
    el.addEventListener("focusin", () => {
      if (state.active !== session.id) vscode.postMessage({ type: "activate", id: session.id });
    });

    // The selection's version: a Copy from the menu clears it only if it hasn't changed since
    const terminal = { el, term, fit, last: "", selection: 0 };
    term.onSelectionChange(() => terminal.selection++);
    attachMouse(terminal);
    new ResizeObserver(resizing).observe(el);
    return terminal;
  }

  function attachLinks(term) {
    // Webviews can't open links themselves; the extension opens them in the browser
    term.loadAddon(new WebLinksAddon.WebLinksAddon((_event, uri) => vscode.postMessage({ type: "open", uri })));
    // Links an agent marks itself (OSC 8): web pages in the browser, files in the editor
    term.options.linkHandler = {
      allowNonHttpProtocols: true,
      activate: (_event, uri) => {
        if (/^https?:\/\//i.test(uri)) vscode.postMessage({ type: "open", uri });
        else if (/^file:\/\//i.test(uri)) {
          const m = /^(.*?)(?::(\d+)(?::(\d+))?)?$/.exec(decodeURIComponent(uri.replace(/^file:\/\//i, "")));
          vscode.postMessage({ type: "openFile", file: m[1], line: m[2] && Number(m[2]), column: m[3] && Number(m[3]), check: true });
        }
      },
    };
  }

  // WebGL by default: it draws block and box characters to fill the cell exactly, where the DOM
  // renderer leaves hairlines between rows. Falls back to DOM without WebGL. Attached the first time
  // the pane shows (layout): a context per hidden session makes the view slow to open
  function attachRenderer(terminal) {
    if (terminal.rendered) return;
    terminal.rendered = true;
    if (settings.renderer === "dom") return;
    const { term } = terminal;
    try {
      const webgl = new WebglAddon.WebglAddon();
      webgl.onContextLoss(() => webgl.dispose());
      term.loadAddon(webgl);
    } catch {
      // no WebGL: xterm keeps its DOM renderer
    }
  }

  // The selection to the clipboard, cleared as the integrated terminal does
  function copySelection(term) {
    if (!term.hasSelection()) return;
    navigator.clipboard.writeText(term.getSelection()).catch(() => {});
    term.clearSelection();
  }

  function attachKeys(term, session) {
    term.attachCustomKeyEventHandler((event) => {
      // A key left to VS Code is not handled here: it bubbles out of the page, and VS Code runs
      // its shortcut, as the integrated terminal does for terminal.integrated.commandsToSkipShell
      if (forVsCode(event)) return false;
      if (event.type !== "keydown") return true;
      const key = event.key.toLowerCase();
      // Ctrl+C copies when there is a selection, otherwise it goes to the agent; Ctrl+Shift+C copies
      if (event.ctrlKey && key === "c" && (event.shiftKey || term.hasSelection())) {
        copySelection(term);
        return false;
      }
      // Ctrl+V and Ctrl+Shift+V paste through the browser's paste event, as the integrated terminal
      // does, without the ^V xterm would send first: on Windows, Claude Code reads it as pasting an
      // image and the text never comes
      if (event.ctrlKey && key === "v") return false;
      // Shift+Enter inserts a newline, sent as the sequence the agent reads as one
      if (session.kind !== "terminal" && kind(session).newline && event.shiftKey && !event.ctrlKey && !event.altKey && event.key === "Enter") {
        event.preventDefault();
        vscode.postMessage({ type: "input", id: session.id, data: kind(session).newline });
        return false;
      }
      return true;
    });
  }

  // A right click, as dotagentsSidebar.rightClickBehavior says (the extension works it out):
  // copyPaste and paste are handled here; with menu, or with Shift, VS Code opens the pane's menu
  function attachRightClick(term, el) {
    el.addEventListener("contextmenu", (event) => {
      const behavior = settings.rightClickBehavior;
      if (event.shiftKey || (behavior !== "copyPaste" && behavior !== "paste")) return;
      event.preventDefault();
      event.stopPropagation();
      if (behavior === "copyPaste" && term.hasSelection()) return copySelection(term);
      navigator.clipboard.readText().then((text) => text && term.paste(text), () => {});
    });
  }

  // The agent's window title names its conversation (Claude Code: "✳ fix login"; Codex: "⠋ fix
  // login | project", see title.js). Without the status mark in front, and only when it says more
  // than the agent's or the workspace's name
  function attachTitle(term, session) {
    let lastTitle;
    term.onTitleChange((raw) => {
      // The session as it is now: its folder may be known only after the terminal opened
      const now = state.sessions.find((s) => s.id === session.id) || session;
      const folder = now.cwd || now.resumeCwd; // a child has only the one it was opened in
      const clean = session.provider === "codex" ? agentTitle.codex(raw, [folder && agentCwd.segments(folder).at(-1)]) : agentTitle.strip(raw);
      // Claude Code's title may only name the folder; Codex's names the thread, kept even when it is the window's name
      const title = session.kind === "terminal" || clean === kind(session).name || (session.provider !== "codex" && clean === settings.workspace) ? "" : clean;
      if (title === lastTitle) return; // a spinner changes only the mark
      lastTitle = title;
      vscode.postMessage({ type: "title", id: session.id, title });
    });
  }

  // A terminal's shell says which folder it is in (OSC 7, or OSC 9;9 on Windows); the title shows it
  function attachCwd(term, session) {
    if (session.kind !== "terminal") return;
    for (const ident of [7, 9]) {
      term.parser.registerOscHandler(ident, (data) => {
        const path = agentCwd.fromOsc(ident, data);
        if (path) vscode.postMessage({ type: "cwd", id: session.id, cwd: path });
        return !!path;
      });
    }
  }

  // A right click belongs to the pane (copy, paste or its menu): its press and release don't
  // reach the terminal, where they would go to an agent that reads the mouse or open a link. The
  // contextmenu event, which VS Code opens the menu on, still comes. A left press starts a new
  // selection, so a Copy still on its way no longer clears it
  function attachMouse(terminal) {
    for (const type of ["mousedown", "mouseup", "auxclick"]) {
      terminal.el.addEventListener(
        type,
        (/** @type {MouseEvent} */ event) => {
          if (event.button === 2) event.stopPropagation();
          else if (type === "mousedown" && event.button === 0) terminal.selection++;
        },
        true
      );
    }
  }

  const MIN_PANE = 64; // px, either way: below it a pane is not fitted
  // Fit the terminal to its pane, then center the grid in the pixels the cells leave over
  function layout(id, terminal) {
    const { el, term, fit } = terminal;
    if (el.clientWidth === 0 || el.clientHeight === 0) return; // hidden; keep the last size
    attachRenderer(terminal); // before the fit: the cell's size is the renderer's
    if (restoring.has(id)) return; // its screen is still being written at the host's size (init)
    // Too small to show a terminal (a deep split, a narrow view): the agent keeps its last size.
    // A pane that never reported one reports the terminal's own once, since that first size is
    // what starts its agent (src/extension.js, resize)
    if (el.clientWidth < MIN_PANE || el.clientHeight < MIN_PANE) {
      if (!terminal.last) {
        terminal.last = `${term.cols}x${term.rows}`;
        vscode.postMessage({ type: "resize", id, cols: term.cols, rows: term.rows });
      }
      return;
    }
    try {
      fit.fit();
    } catch {
      return;
    }
    place(terminal);
    const key = `${term.cols}x${term.rows}`;
    if (key !== terminal.last) {
      terminal.last = key;
      vscode.postMessage({ type: "resize", id, cols: term.cols, rows: term.rows });
    }
  }

  function place({ el }) {
    const xterm = el.querySelector(".xterm");
    const screen = el.querySelector(".xterm-screen");
    if (xterm && screen) {
      // Center the grid, then snap it to whole device pixels: at fractional scales (125%,
      // zoomed windows) a grid on a half pixel gets resampled by the browser and looks blurry
      xterm.style.transform = "none";
      const dpr = window.devicePixelRatio || 1;
      const box = getComputedStyle(el);
      const area = el.getBoundingClientRect();
      const base = screen.getBoundingClientRect();
      const snap = (v) => Math.round(v * dpr) / dpr;
      const left = area.left + parseFloat(box.paddingLeft) + Math.max(0, (parseFloat(box.width) - base.width) / 2);
      const top = area.top + parseFloat(box.paddingTop) + Math.max(0, (parseFloat(box.height) - base.height) / 2);
      xterm.style.transform = `translate(${snap(left) - base.left}px, ${snap(top) - base.top}px)`;
    }
  }

  let settle;
  function layoutAll() {
    clearTimeout(settle);
    for (const [id, terminal] of terminals) layout(id, terminal);
  }

  // While the view is being resized, the grid keeps its size and only stays centered: every new
  // size makes the agent clear and redraw its whole screen, which flickers during a drag. The
  // grid fits, and the agent redraws, once the size holds still, as in the integrated terminal
  function resizing() {
    for (const terminal of terminals.values()) place(terminal);
    clearTimeout(settle);
    settle = setTimeout(layoutAll, 100);
  }

  // Gives the conversation its name in the agent itself, with the /rename both have. The command is
  // pasted, which a question that opens meanwhile ignores, and Enter goes only once the prompt
  // shows it whole. Says how it went: "renamed", "busy" (nothing was typed) or "unsent"
  async function renameConversation(term, id, name) {
    if (!term?.modes.bracketedPasteMode || !agentPrompt.empty(term.buffer.active)) return "busy";
    const command = `/rename ${name}`.trim(); // with no name, the agent suggests one
    term.paste(command);
    for (let i = 0; i < 40; i++) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      if (!agentPrompt.holds(term.buffer.active, command)) continue;
      vscode.postMessage({ type: "input", id, data: "\r" });
      return "renamed";
    }
    return "unsent";
  }

  // What a session runs: the agent, or a terminal
  function kind(session) {
    return session.kind === "terminal" ? settings.terminal : agents[session.provider === "codex" ? "codex" : "claude"];
  }

  // The session's name: the one given in the list, else the conversation's title from the agent
  function label(session) {
    return session.name !== kind(session).name ? session.name : session.title || "";
  }

  // The session list. The view keeps what it shows (state) and what a click does
  const sessionList = agentList.create({
    hover: agentHover,
    element: list,
    state: () => state,
    accounts,
    colors: sessionColors,
    kind,
    label,
    activate(session) {
      openList(false);
      showDrawer(false);
      vscode.postMessage({ type: "activate", id: session.id });
      if (session.id === state.active) focus(); // another one takes it when the new state comes in
    },
    post: (message) => vscode.postMessage(message),
  });


  // Accounts, at the foot of the list, opens the drawer right above it and closes it; so does Escape
  // inside it. Opened or closed by the user, the focus goes into the drawer, or back to where it was
  // opened from.
  const mark = () => {
    const el = document.createElement("span");
    el.className = "accounts-mark";
    el.style.maskImage = el.style.webkitMaskImage = `url("${accounts.icon}")`;
    return el;
  };
  let entry = null;
  if (accounts) {
    entry = document.createElement("button");
    entry.type = "button";
    entry.className = "accounts-entry";
    entry.setAttribute("aria-controls", "drawer");
    entry.setAttribute("aria-expanded", "false");
    const text = document.createElement("span");
    text.textContent = "Accounts";
    entry.append(mark(), text);
    entry.insertAdjacentHTML("beforeend", '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>');
    entry.addEventListener("click", () => showDrawer(!showAccounts, true));
    list.append(drawer, entry);
  }
  function showDrawer(open, user = false) {
    if (!accounts) return;
    if (open && user) openList(true); // narrow, the list may be away with the drawer open in it
    if (open === showAccounts) return;
    showAccounts = open;
    drawer.classList.toggle("open", open);
    entry.setAttribute("aria-expanded", String(open));
    if (open) loadAccounts();
    if (!user) return;
    if (open) drawer.focus({ preventScroll: true });
    else if (narrow.matches) /** @type {HTMLElement | null} */ (header.querySelector(".title"))?.focus({ preventScroll: true });
    else entry.focus();
  }

  // The active session, like a terminal tab: the agent's mark, the workspace
  // (dimmer) and the session's own name, when it has one other than the agent's. The agent's name is
  // the view's title.
  // At its left, the active session's round buttons (close, minimize for a child, split, restart); at its right, new
  // sessions, the buttons that were VS Code's title bar's. An empty view keeps only those.
  function title(session) {
    const text = session ? sessionTitle(session) : document.createElement("span");
    text.classList.add("title");
    // Narrow, the list waits under the strip: the title opens it
    const arrow = document.createElement("span");
    arrow.className = "menu-arrow";
    arrow.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 6.5 8 10l3.5-3.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    text.append(arrow);
    text.addEventListener("click", () => openList(!listOpen));
    text.setAttribute("aria-controls", "list");
    if (narrow.matches) {
      text.setAttribute("role", "button");
      text.tabIndex = 0;
      text.setAttribute("aria-expanded", String(listOpen));
      text.addEventListener("keydown", (event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        openList(!listOpen);
      });
    }
    header.replaceChildren(windowButtons(session), text, titleButtons());
  }

  // Under 800px (the 300px list and 500px of terminal) the list leaves the terminal's side and drops
  // down under the strip, the full width, from the title; choosing a session, a click outside or on
  // the strip's buttons, Escape or a wider view puts it away. While it is open, Tab skips what it
  // covers, and Escape gives the focus back to the title
  const narrow = matchMedia("(max-width: 799px)");
  let listOpen = false;
  const scrim = document.createElement("div");
  scrim.className = "scrim";
  scrim.addEventListener("click", () => openList(false));
  document.body.append(scrim);
  function openList(open) {
    listOpen = open && narrow.matches;
    document.body.classList.toggle("list-open", listOpen);
    panes.inert = listOpen;
    header.querySelector(".title[role=button]")?.setAttribute("aria-expanded", String(listOpen));
  }
  header.addEventListener("click", (event) => {
    if (/** @type {Element} */ (event.target).closest("button")) openList(false);
  });
  narrow.addEventListener("change", () => {
    openList(false);
    render();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (listOpen) {
      openList(false);
      /** @type {HTMLElement | null} */ (header.querySelector(".title"))?.focus({ preventScroll: true });
    } else if (showAccounts && drawer.contains(document.activeElement)) showDrawer(false, true);
  });

  // Round buttons for the active session, in the colors of the identity's levels: red closes it,
  // blue minimizes it (a child only), amber splits it, green restarts it. Each shows its sign, one shape apiece: a cross, a line, a filled
  // pane beside an empty one, an open arrow back to the start
  const SIGNS = {
    close: '<path d="m5 5 6 6m0-6-6 6"/>',
    minimize: '<path d="M5 8h6"/>',
    split: '<path fill="currentColor" stroke="none" fill-rule="evenodd" d="M3 4h4v8H3zm5.5 0H13v8H8.5zM10 5.5v5h1.5v-5z"/>',
    restart: '<path d="M4.2 7.3A3.9 3.9 0 1 1 5 10.6M4 4.1v3.4h3.3"/>',
  };
  function windowButtons(session) {
    const el = document.createElement("span");
    el.className = "window";
    if (!session) return el;
    const button = (cls, label, message) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = cls;
      b.title = label;
      b.setAttribute("aria-label", label);
      b.innerHTML = `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${SIGNS[cls]}</svg>`;
      b.addEventListener("click", () => vscode.postMessage(message));
      return b;
    };
    el.append(
      button("close", "Close Session", { type: "close", id: session.id }),
      ...(state.sessions.some((s) => s.id === session.parent) ? [button("minimize", "Minimize Session", { type: "minimize", id: session.id })] : []),
      button("split", "Split Session...", { type: "command", command: "dotagentsSidebar.split" }),
      button("restart", "Restart Session", { type: "command", command: "dotagentsSidebar.restart" })
    );
    return el;
  }

  // A new Claude Code, Codex or terminal session, with the icons the commands declare
  const lightTheme = document.body.classList.contains("vscode-light") || document.body.classList.contains("vscode-high-contrast-light");
  function titleButtons() {
    const el = document.createElement("span");
    el.className = "buttons";
    for (const { command, title, light, dark } of settings.buttons) {
      const b = document.createElement("button");
      b.type = "button";
      b.title = title;
      b.setAttribute("aria-label", title);
      const img = document.createElement("img");
      img.src = lightTheme ? light : dark;
      img.alt = "";
      b.append(img);
      b.addEventListener("click", () => vscode.postMessage({ type: "command", command }));
      el.append(b);
    }
    return el;
  }

  function sessionTitle(session) {
    const part = (cls, text) => {
      const el = document.createElement("span");
      el.className = cls;
      el.textContent = text;
      return el;
    };
    const icon = part("icon", "");
    icon.style.maskImage = `url("${kind(session).icon}")`;
    icon.style.backgroundColor = sessionColors[session.color] || sessionColors.foreground;
    const parts = []; // what follows the icon, joined without a gap
    if (session.kind === "terminal" && session.cwd) {
      // A terminal's title is the folder it is in, from the workspace; a long one is cut on the left,
      // so the folder you are in always shows
      const path = part("path", "");
      path.title = session.cwd;
      const inner = document.createElement("span");
      const folders = agentCwd.segments(session.cwd, { home: settings.home });
      const sep = agentCwd.separator(session.cwd);
      folders.forEach((folder, i) => {
        if (i) inner.append(part("slash", sep));
        inner.append(part(i === folders.length - 1 ? "here" : "workspace", folder));
      });
      path.append(inner);
      parts.push(path);
    } else if (settings.workspace) parts.push(part("workspace", settings.workspace));
    const name = label(session);
    if (name) parts.push(part("slash", "/"), part("session", name));
    const text = part("name", "");
    text.append(...parts);
    const el = document.createElement("span");
    el.append(icon, text);
    return el;
  }

  // Draw the state: a terminal per session, the active group's panes, the list
  function render() {
    for (const [id, terminal] of terminals) {
      if (state.sessions.some((s) => s.id === id)) continue;
      terminal.term.dispose();
      terminal.el.remove();
      terminals.delete(id);
    }
    const active = state.sessions.find((s) => s.id === state.active);
    for (const session of state.sessions) {
      if (!terminals.has(session.id)) terminals.set(session.id, open(session));
      terminals.get(session.id).el.style.setProperty("--session", sessionColors[session.color] || null); // the line around the focused pane
    }
    arrange(active ? active.group : null);
    panes.classList.toggle("empty", !state.sessions.length);
    sessionList.render();
    if (state.active && state.active !== shownLast) list.querySelector(".item.active")?.scrollIntoView({ block: "nearest" });
    title(active);
    viewTitle(active);
    // While a border is dragged, a state that comes in (a title, a folder) waits for the drag to
    // settle like the rest, instead of fitting the panes where the border is now
    if (stopResize) resizing();
    else layoutAll();
    // The terminal takes the focus when another session comes into view, and on any redraw while
    // the view has the focus (a drag, Restart, a neighbor pane that closed and moved it), unless it is
    // in the accounts drawer. With one of VS Code's lists open over the view (Split Session's, Join
    // Session's), the focus stays there, even when another session comes in.
    const shown = state.active;
    if (!picking && (shown !== shownLast || document.hasFocus())) focus();
    shownLast = shown;
  }

  // The active group's panes, laid out as its tree says (src/shared/layout.js): each split a row or a
  // column, its two halves sized by the ratio and a border between them that can be dragged. The
  // panes are only moved, never rebuilt, and only when the shape of the tree or the group in view
  // changes; a new ratio alone is set on the borders already there
  let arranged = null; // what is drawn: the group and the tree's shape, as text
  let root = null;
  let borders = new Map(); // a split's path, as text -> its border (see build)
  const resizes = new Map(); // the number of a ratio sent -> its border, until answered
  let stopResize = null; // ends the border drag under way, without saving it
  let nextResize = 0; // numbers the ratios sent, so each border knows when its own is answered
  function arrange(group) {
    const own = group !== null && state.layouts && Object.hasOwn(state.layouts, group);
    const tree = group === null ? null : own ? state.layouts[group] : state.sessions.find((s) => s.group === group)?.id;
    const key = JSON.stringify([group, tree && agentLayout.shape(tree)]);
    if (key === arranged) {
      if (tree) ratios(tree, []);
      return;
    }
    arranged = key;
    stopResize?.(); // its border is about to go
    for (const { el } of terminals.values()) stash.appendChild(el);
    root?.remove();
    borders = new Map();
    root = tree ? build(tree, group, []) : null;
    if (root) panes.insertBefore(root, stash);
  }

  // The ratios the extension has, on the borders already drawn. A border being dragged keeps the
  // drag; one whose drag was sent keeps that ratio until the extension answers that request
  // (resized), whatever states come in between
  function ratios(node, path) {
    if (typeof node === "string") return;
    const border = borders.get(path.join(""));
    if (border) {
      border.saved = node.ratio;
      if (!border.dragging && border.pending === null) border.size(node.ratio);
    }
    ratios(node.a, [...path, "a"]);
    ratios(node.b, [...path, "b"]);
  }

  // A pane sits in a cell of its own: the cell takes the share, with no padding of its own, and
  // the pane fills it, so the terminal fits the same box it is centered in
  function build(node, group, path) {
    if (typeof node === "string") {
      const cell = document.createElement("div");
      cell.className = "cell";
      const pane = terminals.get(node)?.el;
      if (pane) cell.append(pane);
      return cell;
    }
    const el = document.createElement("div");
    el.className = `split ${node.axis}`;
    const a = build(node.a, group, [...path, "a"]);
    const b = build(node.b, group, [...path, "b"]);
    // The first half takes its share of the split's box and the second the rest; the border takes
    // no room (view.css), so the shares are exact
    const border = {
      saved: node.ratio, // what the extension has
      pending: null, // the request of a dragged ratio sent and not yet answered
      dragging: false,
      size: (ratio) => {
        a.style.flex = `0 0 ${ratio * 100}%`;
        b.style.flex = "1 1 0";
      },
    };
    borders.set(path.join(""), border);
    border.size(node.ratio);
    const sash = attachSash(el, node, group, path, border);
    el.append(a, sash, b);
    return el;
  }

  function attachSash(el, node, group, path, border) {
    return createSash(node.axis, () => {
      border.dragging = true;
      const box = el.getBoundingClientRect();
      const shape = agentLayout.shape(state.layouts[group]);
      const from = border.pending?.ratio ?? border.saved;
      let ratio = from;
      const move = (e) => {
        const r = node.axis === "row" ? (e.clientX - box.left) / box.width : (e.clientY - box.top) / box.height;
        ratio = Math.min(agentLayout.MAX, Math.max(agentLayout.MIN, r));
        border.size(ratio);
      };
      const cancel = () => {
        border.dragging = false;
        border.size(border.pending?.ratio ?? border.saved);
      };
      const save = () => {
        border.dragging = false;
        ratio = Math.round(ratio * 1000) / 1000;
        border.size(ratio);
        if (ratio === from) return;
        border.pending = { request: ++nextResize, ratio };
        resizes.set(border.pending.request, border);
        vscode.postMessage({ type: "resizeSplit", group, shape, path, ratio, request: border.pending.request });
      };
      return { move, save, cancel };
    });
  }

  // Each press starts one drag. Losing capture or removing the border cancels it.
  function createSash(axis, start) {
    const sash = document.createElement("div");
    sash.className = "sash";
    sash.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || stopResize) return;
      event.preventDefault();
      sash.setPointerCapture(event.pointerId);
      sash.classList.add("active");
      document.body.classList.add("resizing", axis);
      const drag = start(event);
      const move = drag.move;
      const stop = (finish) => {
        sash.removeEventListener("pointermove", move);
        sash.removeEventListener("pointerup", save);
        sash.removeEventListener("pointercancel", cancel);
        sash.removeEventListener("lostpointercapture", cancel);
        sash.classList.remove("active");
        document.body.classList.remove("resizing", axis);
        stopResize = null;
        finish();
      };
      const cancel = () => stop(drag.cancel);
      const save = () => stop(drag.save);
      stopResize = cancel;
      sash.addEventListener("pointermove", move);
      sash.addEventListener("pointerup", save);
      sash.addEventListener("pointercancel", cancel);
      sash.addEventListener("lostpointercapture", cancel);
    });
    return sash;
  }

  // The view's title follows the active session's agent, "Sidebar" (the manifest's name) with none
  let shownTitle = null; // unknown until the first draw, so a reloaded page sets it again
  function viewTitle(session) {
    const text = session ? kind(session).name : "Sidebar";
    if (text === shownTitle) return;
    shownTitle = text;
    vscode.postMessage({ type: "view", title: text });
  }

  function focus() {
    if (drawer?.contains(document.activeElement)) return;
    const terminal = terminals.get(state.active);
    if (terminal && !terminal.el.contains(document.activeElement)) terminal.term.focus();
  }

  new ResizeObserver(resizing).observe(panes);

  // Zooming the window changes the device pixel ratio without resizing in CSS pixels
  function watchScale() {
    matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`).addEventListener(
      "change",
      () => {
        layoutAll();
        watchScale();
      },
      { once: true }
    );
  }
  watchScale();

  // What the extension sends, by message type. A type with no handler is ignored
  const EXTENSION_MESSAGES = {
    waiting(msg) {
      sessionList.waiting(msg.id, msg.kind);
    },
    stopped(msg) {
      sessionList.running(msg.id, false);
    },
    init(msg) {
      sessionList.restore(msg.live, msg.sessionsOpen, msg.waiting);
      initialized = true;
      state = msg.state;
      picking = !!msg.picking;
      // The panes with a screen to restore are not fitted (nor is the host told a size) until the
      // screen is in: the first render would otherwise resize the agent before it is drawn
      restoring = new Set(Object.keys(msg.screens).filter((id) => msg.screens[id] !== undefined));
      render();
      showDrawer(!state.sessions.length || !!msg.accounts, !!msg.accounts); // with no session yet, or asked for before the page was up
      // The sessions in view first, then the hidden ones
      const inView = (id) => (terminals.get(id)?.el.clientWidth ? 0 : 1);
      for (const [id, screen] of Object.entries(msg.screens).sort(([a], [b]) => inView(a) - inView(b))) {
        const terminal = terminals.get(id);
        if (!terminal) continue;
        // The screen is written at the size the host drew it at, then the pane fits it to its own:
        // written straight into another size, its lines would wrap wrong and stay that way. That
        // goes for a hidden pane too, which can't be fitted and is still 80x24. A host from before
        // it said its sizes (it outlives an update) leaves a showing pane as it is, and a hidden one
        // takes the size of one that is showing, what the panes had before the reload
        // (proposeDimensions only measures: nothing is resized, here or in the host)
        const showing = [terminal, ...terminals.values()].find((t) => t.el.clientWidth > 0);
        const size = msg.sizes?.[id] || showing?.fit.proposeDimensions();
        if (size?.cols && size?.rows) terminal.term.resize(size.cols, size.rows);
        terminal.term.write(screen, () => {
          restoring.delete(id);
          layout(id, terminal);
        });
      }
    },
    // A click on the status bar's accounts
    showAccounts() {
      showDrawer(true, true);
    },
    working(msg) {
      sessionList.working(msg.ids);
    },
    history(msg) {
      sessionList.history(msg.rows, msg.open, msg.failed);
    },
    state(msg) {
      // Before init nothing is drawn: init brings the state as it is then, with the screens. A pane
      // drawn earlier would report its size, and the extension, not yet knowing the agent runs,
      // would start it again
      if (!initialized) return;
      // Another session made active (a click, a new one) puts the accounts drawer away
      if (msg.showSession || msg.state.active !== state.active) showDrawer(false);
      state = msg.state;
      render();
    },
    output(msg) {
      terminals.get(msg.id)?.term.write(msg.data);
    },
    links(msg) {
      if (!linkRequests.has(msg.request)) return;
      linkRequests.get(msg.request)(msg.files || {});
      linkRequests.delete(msg.request);
    },
    clear(msg) {
      sessionList.running(msg.id, true);
      terminals.get(msg.id)?.term.reset();
    },
    // Copy and Paste from a pane's menu: the selection goes to the extension, which has the clipboard
    copy(msg) {
      const terminal = terminals.get(msg.id);
      const text = terminal?.term.hasSelection() ? terminal.term.getSelection() : "";
      if (terminal) terminal.copying = { request: msg.request, selection: terminal.selection };
      vscode.postMessage({ type: "copied", request: msg.request, text });
    },
    paste(msg) {
      terminals.get(msg.id)?.term.paste(msg.text);
    },
    async rename(msg) {
      const result = await renameConversation(terminals.get(msg.id)?.term, msg.id, msg.name);
      vscode.postMessage({ type: "renamed", id: msg.id, name: msg.name, result });
    },
    copiedDone(msg) {
      // Copied: the selection goes, as after Ctrl+C, when it is still the one that was copied
      const terminal = terminals.get(msg.id);
      if (terminal?.copying?.request === msg.request) {
        if (terminal.copying.selection === terminal.selection) terminal.term.clearSelection();
        terminal.copying = undefined;
      }
    },
    resized(msg) {
      // The extension has a ratio sent from a border (or turned it down): the border shows what
      // the extension has, unless it is being dragged again or another of its ratios is on the way
      const border = resizes.get(msg.request);
      resizes.delete(msg.request);
      if (border && border.pending?.request === msg.request) {
        border.pending = null;
        if (!border.dragging) border.size(border.saved);
      }
    },
    keys(msg) {
      vsCodeKeys = new Set(msg.keys);
    },
    picking(msg) {
      picking = msg.on;
    },
  };

  window.addEventListener("message", (event) => {
    const msg = event.data;
    if (typeof msg.type === "string" && Object.hasOwn(EXTENSION_MESSAGES, msg.type)) EXTENSION_MESSAGES[msg.type](msg);
  });
  window.addEventListener("focus", focus);

  document.fonts.ready.then(() => vscode.postMessage({ type: "ready" }));
})();
