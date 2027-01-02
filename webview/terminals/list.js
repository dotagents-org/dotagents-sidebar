// The session list: open sessions, recent conversations and dragging the rows. The view owns what the rows show (the sessions, the active one, the accounts
// tab) and what a click does, and hands them in; the list owns the rows and the drag in progress.
//
// A script that declares agentList, loaded before the view.

const agentList = (() => {
  // element: the list's own element.
  // state(): { sessions, active }, as the view has it now.
  // accounts: { icon } when the tab exists, else falsy. colors: the session colors by name, and foreground.
  // kind(session), label(session): what the session runs and its name.
  // activate(session): a row was clicked.
  // post(message): to the extension, for list actions.
  function create({ element: list, state, accounts, colors, kind, label, activate, post, hover = { set(_el, _build) {} } }) {
    // Dragging in the list. Pointer events rather than the browser's drag and drop, so it works the
    // same in every webview, scrolls the list near its edges and is cancelled by Escape. What a drop
    // does is src/shared/drag.js, as the terminal panel's tabs do it: a session's whole group goes next
    // to the group of the row under the pointer (inside its own group, the session is reordered),
    // and below the last row it goes to the end. With Shift the session joins the group of the row
    // instead, or, below the last row, leaves its group. A line (or a box, for joining) shows where it
    // would land
    const DRAG_FROM = 5; // px the pointer travels before a press is a drag, not a click
    let drag = null; // { id, x, y, last, active, shift, ghost, message, timer }
    let refreshPending = false;
    function refresh() {
      refreshPending = !!drag;
      if (!drag) render();
    }
    // The sessions opened by another that is open go under it, indented, and are not dragged: it takes them along
    const motherOf = (session) => session?.parent && state().sessions.find((s) => s.id === session.parent && !s.parent);
    const childrenOf = (session) => state().sessions.filter((s) => motherOf(s) === session);
    const roots = () => state().sessions.filter((s) => !motherOf(s));

    const unmark = () => {
      for (const el of list.querySelectorAll(".drop-before, .drop-after, .drop-into, .dragging")) {
        el.classList.remove("drop-before", "drop-after", "drop-into", "dragging");
      }
    };
    function track(event, shift) {
      const sessions = roots();
      drag.shift = shift;
      drag.last = event;
      drag.ghost.style.transform = `translate(${event.clientX - 22}px, ${event.clientY - 14}px)`;
      unmark();
      let found = null; // what a drop here does
      let target = null;
      const box = list.getBoundingClientRect();
      if (event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom) {
        const hit = document.elementFromPoint(event.clientX, event.clientY);
        const row = /** @type {HTMLElement | null} */ (hit?.closest(".item, .sessions-head"));
        if (!row || row.closest(".history")) found = agentDrag.planEnd(sessions, drag.id, shift); // below the last session: the end
        else if (row.dataset.session) {
          const over = state().sessions.find((s) => s.id === row.dataset.session);
          target = (motherOf(over) || over)?.id;
          found = agentDrag.plan(sessions, drag.id, target, shift);
        }
      }
      // Joining and leaving a split take the session alone; a drop moves its group, or just it inside its own group
      const moving = shift ? [drag.id] : agentDrag.moving(sessions, drag.id, target);
      for (const id of moving) list.querySelector(`.item[data-session="${id}"]`)?.classList.add("dragging");
      drag.message = found ? found.message : null;
      if (!found) return;
      const { id, where } = found.mark;
      const last = where === "after" && childrenOf(sessions.find((s) => s.id === id)).at(-1); // below its children too
      list.querySelector(`.item[data-session="${last ? last.id : id}"]`)?.classList.add(`drop-${where}`);
    }
    function finish() {
      window.removeEventListener("pointermove", onDragMove);
      window.removeEventListener("pointerup", onDragEnd);
      window.removeEventListener("pointercancel", onDragCancel);
      window.removeEventListener("keydown", onDragKey, true);
      window.removeEventListener("keyup", onDragKey, true);
      clearInterval(drag.timer);
      drag.ghost?.remove();
      document.body.classList.remove("moving");
      unmark();
      drag = null;
      // The browser sends click after pointerup, so keep the original target until then.
      if (refreshPending) setTimeout(refresh, 0);
    }
    // The click that ends a drag is not a click on a session
    function swallowClick() {
      const stop = (event) => {
        event.stopPropagation();
        event.preventDefault();
      };
      window.addEventListener("click", stop, { capture: true, once: true });
      setTimeout(() => window.removeEventListener("click", stop, true), 0);
    }
    function onDragMove(event) {
      if (!drag?.id || event.pointerId !== drag.pointer) return;
      if (!drag.active) {
        if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < DRAG_FROM) return;
        const session = state().sessions.find((s) => s.id === drag.id);
        if (!session) return onDragCancel();
        drag.active = true;
        // The pointer keeps reporting when it leaves the view, so the release is never missed
        try {
          list.setPointerCapture(event.pointerId);
        } catch {}
        // The list would clip a fixed descendant, so give the copy its own query container.
        drag.ghost = document.createElement("div");
        drag.ghost.className = "ghost";
        drag.ghost.style.width = `${list.clientWidth}px`;
        drag.ghost.append(item(session));
        document.body.append(drag.ghost);
        document.body.classList.add("moving");
        // The list scrolls while the pointer is near its top or bottom edge
        drag.timer = setInterval(() => {
          const box = list.getBoundingClientRect();
          const y = drag.last.clientY;
          if (y < box.top + 24) list.scrollTop -= 10;
          else if (y > box.bottom - 24) list.scrollTop += 10;
          else return;
          track(drag.last, drag.shift);
        }, 30);
      }
      track(event, event.shiftKey);
    }
    function onDragEnd(event) {
      if (!drag || event.pointerId !== drag.pointer) return;
      const { active, message } = drag;
      finish();
      if (!active) return;
      swallowClick();
      if (message) post(message);
    }
    function onDragCancel() {
      if (!drag) return;
      const { active } = drag;
      finish();
      if (active) swallowClick();
    }
    // Escape gives the drag up (the terminal doesn't get it); Shift going down or up switches between
    // moving and joining
    function onDragKey(event) {
      if (!drag?.active) return;
      if (event.key === "Escape" && event.type === "keydown") {
        event.preventDefault();
        event.stopPropagation();
        onDragCancel();
      } else if (event.key === "Shift") track(drag.last, event.type === "keydown");
    }
    list.addEventListener("pointerdown", (event) => {
      const row = /** @type {HTMLElement | null} */ (/** @type {Element} */ (event.target).closest(".item"));
      // A press whose pointerup was lost outside the webview never became a drag: drop it, or it would
      // hold the deferred renders and every later press
      if (drag && !drag.active) finish();
      if (event.button !== 0 || !row || drag || motherOf(state().sessions.find((s) => s.id === row.dataset.session))) return;
      drag = { id: row.dataset.session, pointer: event.pointerId, x: event.clientX, y: event.clientY, last: event, active: false, shift: false };
      window.addEventListener("pointermove", onDragMove);
      window.addEventListener("pointerup", onDragEnd);
      window.addEventListener("pointercancel", onDragCancel);
      window.addEventListener("keydown", onDragKey, true);
      window.addEventListener("keyup", onDragKey, true);
    });

    let working = new Set();
    let live = new Set();
    let waiting = new Map(); // what a session's agent needs from the person, while it does
    let records = new Map();

    function span(className, text = "") {
      const node = document.createElement("span");
      node.className = className;
      node.textContent = text;
      return node;
    }

    // Update the labels in place so time passing never interrupts a click or a drag.
    setInterval(() => {
      const now = Date.now();
      for (const age of document.querySelectorAll(".age")) age.textContent = agentRecent.age(Number(age.getAttribute("data-time")), now);
    }, 60000);

    function describe(el, session, record, open) {
      const agent = kind(session);
      const name = (open && label(session)) || record?.title || agent.name;
      const time = session.startedAt || record?.time;
      const running = open ? live.has(session.id) : record.running;
      // The agent's mark in the session's own color, as a terminal tab shows it. Not the account's:
      // an account can be switched while the session goes on
      const avatar = span("session-avatar");
      const icon = span("icon");
      icon.style.maskImage = `url("${agent.icon}")`;
      icon.style.backgroundColor = colors[session.color] || colors.foreground;
      avatar.append(icon);
      avatar.append(span(running ? "dot running" : "dot"));
      const text = span("session-text");
      const first = span("session-line");
      const age = span("age", agentRecent.age(time, Date.now()));
      age.dataset.time = String(time || 0);
      first.append(span("session-name", name), age);
      const second = span("session-line detail");
      const remote = record?.remote || "";
      second.append(span("agent", agent.name), span("remote", remote));
      text.append(first, second);
      const busy = working.has(open ? session.conversation : record.id);
      // What another agent asked of it, until the person restarts it
      const task = running && { working: "Working…", done: "Done", error: "Failed" }[session.task];
      const asks = open && running && waiting.get(session.id);
      const status = busy ? "Working…" : asks ? "Waiting for you" : task || (running ? "Running" : "Ended");
      el.setAttribute("aria-label", [name, name !== agent.name && agent.name, remote, status].filter(Boolean).join(", "));
      hover.set(el, () => {
        const who = span("hover-line");
        who.append(span("hover-agent", agent.name));
        const state = span("hover-line hover-muted");
        state.append(span(busy || running ? "hover-dot running" : "hover-dot"), span("", asks ? `${status}: ${asks === "auth" ? "sign in" : asks}` : status));
        const lines = [span("hover-title", name), who, state];
        const when = agentRecent.age(time, Date.now());
        if (when) lines.push(span("hover-line hover-muted", `${open ? "Started" : "Last active"} ${when === "now" ? "just now" : `${when} ago`}`));
        if (record?.remote) lines.push(span("hover-line hover-muted", record.remote));
        return lines;
      });
      // Working, what it waits for, or Ended for an open session whose agent stopped, at the end of the agent's line
      if (busy) {
        el.setAttribute("aria-busy", "true");
        second.append(span("state busy", "Working…"));
      } else if (open && (asks || task || !running)) second.append(span("state", status));
      el.append(avatar, text);
    }

    function item(session) {
      const { active } = state();
      const mother = motherOf(session);
      const el = document.createElement("div");
      el.className = "item";
      el.dataset.session = session.id;
      el.classList.toggle("active", session.id === active);
      // Sessions that show together are joined by a line, as the terminal panel's tabs join a split:
      // a corner on the first, a branch on those between, a corner on the last. It follows the run of
      // neighbors in the list, so a session moved away from its group stands alone
      const sessions = roots();
      const at = sessions.indexOf(session);
      const joinedBefore = sessions[at - 1]?.group === session.group;
      const joinedAfter = sessions[at + 1]?.group === session.group;
      if (mother) {
        el.classList.add("child");
        el.classList.toggle("child-last", childrenOf(mother).at(-1) === session);
      } else el.classList.toggle("mother", childrenOf(session).length > 0);
      if (!mother && (joinedBefore || joinedAfter)) el.classList.add("grouped", !joinedBefore ? "group-first" : !joinedAfter ? "group-last" : "group-middle");
      describe(el, session, records.get(session.conversation), true);
      if (mother) el.setAttribute("aria-label", `${el.getAttribute("aria-label")}, opened by ${label(mother) || kind(mother).name}`);
      // The session's commands, in VS Code's own context menu
      el.dataset.vscodeContext = JSON.stringify({
        webviewSection: "session",
        sessionId: session.id,
        agentSession: session.kind !== "terminal",
        agentConversation: !!accounts && session.kind !== "terminal",
        conversation: session.conversation,
        preventDefaultContextMenuItems: true,
      });
      el.addEventListener("click", () => activate(session));
      el.tabIndex = 0;
      el.addEventListener("keydown", (event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        activate(session);
      });

      return el;
    }

    const open = { sessions: true, recent: false };

    function heading(name, action = null) {
      const key = name.toLowerCase();
      const head = document.createElement("div");
      head.className = `section-head ${key}-head`;
      const toggle = document.createElement("button");
      toggle.className = "section-toggle";
      toggle.title = name;
      toggle.setAttribute("aria-label", name);
      toggle.addEventListener("click", () => {
        open[key] = !open[key];
        if (!open.recent) recentItems.clear();
        post({ type: key + "Open", open: open[key] });
        refresh();
      });
      toggle.append(span("section-icon"), span("section-name", name));
      head.append(toggle);
      if (action) {
        const button = document.createElement("button");
        button.className = "section-action";
        button.title = action.label;
        button.setAttribute("aria-label", action.label);
        button.innerHTML = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="${action.path}" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
        button.addEventListener("click", () => post(action.message));
        head.append(button);
      }
      const arrow = span("chevron");
      arrow.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 4l4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      head.append(arrow);
      return { head, toggle };
    }

    const sessionsHead = heading("Sessions");
    // Keep the headings mounted so a redraw preserves keyboard focus and the arrow transition.
    const sessionRows = document.createElement("div");
    const recentHead = heading("Recent");
    const section = document.createElement("div");
    section.className = "history";
    section.hidden = true;
    const recentRows = document.createElement("div");
    section.append(recentHead.head, recentRows);
    list.append(sessionsHead.head, sessionRows, section);

    // A title change in an open session should not repaint every transcript's canvas.
    const recentItems = new Map();
    let history = null;
    let failed = false;

    function conversationButton(row, click) {
      const el = document.createElement("button");
      el.className = "item recent";
      describe(el, row, row, false);
      el.disabled = working.has(row.id);
      el.addEventListener("click", click);
      return el;
    }

    function recent() {
      const { toggle } = recentHead;
      toggle.setAttribute("aria-busy", String(working.size > 0));
      toggle.title = failed ? "Could not read recent sessions. Reopen to retry." : working.size ? "Recent · Working…" : "Recent";
      toggle.setAttribute("aria-label", toggle.title);
      toggle.setAttribute("aria-expanded", String(open.recent));
      recentRows.replaceChildren();
      if (open.recent) {
        for (const row of agentRecent.available(history, state().sessions)) {
          if (recentItems.has(row)) {
            recentRows.append(recentItems.get(row));
            continue;
          }
          const el = conversationButton(row, () => post({ type: "resumeRecent", conversation: row.id }));
          el.dataset.vscodeContext = JSON.stringify({
            webviewSection: "recent",
            agentSession: true,
            agentConversation: true,
            conversation: row.id,
            side: row.side,
            provider: row.provider,
            preventDefaultContextMenuItems: true,
          });
          recentItems.set(row, el);
          recentRows.append(el);
        }
      }
    }

    // Draw the rows for the state as it is now
    function render() {
      sessionsHead.toggle.setAttribute("aria-expanded", String(open.sessions));
      sessionRows.replaceChildren(...(open.sessions ? roots().flatMap((s) => [s, ...childrenOf(s)]).map(item) : []));
      section.hidden = !history;
      if (history) recent();
    }

    return {
      render,
      restore(ids, sessionsOpen = true, asking = {}) {
        waiting = new Map(Object.entries(asking));
        open.sessions = sessionsOpen;
        live = new Set(ids);
      },
      running(id, running) {
        if (running) live.add(id);
        else live.delete(id);
        waiting.delete(id);
        refresh();
      },
      waiting(id, kind) {
        if (kind) waiting.set(id, kind);
        else waiting.delete(id);
        refresh();
      },
      working(ids) {
        working = new Set(ids);
        recentItems.clear();
        refresh();
      },
      history(rows, recentOpen, error) {
        recentItems.clear();
        records = new Map(agentRecent.available(rows || [], []).map((row) => [row.id, row]));
        failed = error;
        history = rows;
        open.recent = recentOpen;
        refresh();
      },
    };
  }

  return { create };
})();
if (typeof module === "object") module.exports = { ...agentList };
