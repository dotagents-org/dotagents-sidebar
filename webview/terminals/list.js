// The session list: open sessions, recent conversations, an optional account summary and
// dragging the rows. The view owns what the rows show (the sessions, the active one, the accounts
// tab) and what a click does, and hands them in; the list owns the rows and the drag in progress.
//
// A script that declares agentList, loaded before the view.

const agentList = (() => {
  // element: the list's own element.
  // state(): { sessions, active }, as the view has it now. accountsShown(): the accounts tab is in view.
  // accounts: { icon } when the tab exists, else falsy. theme: the colors by name, and foreground.
  // kind(session), label(session): what the session runs and its name.
  // activate(session): a row was clicked. openAccounts(): the accounts row was clicked.
  // post(message): to the extension, for list actions.
  function create({ element: list, state, accountsShown, accounts, theme, kind, label, activate, openAccounts, post, hover = { set(_el, _build) {} } }) {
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
    const unmark = () => {
      for (const el of list.querySelectorAll(".drop-before, .drop-after, .drop-into, .dragging")) {
        el.classList.remove("drop-before", "drop-after", "drop-into", "dragging");
      }
    };
    function track(event, shift) {
      const { sessions } = state();
      drag.shift = shift;
      drag.last = event;
      drag.ghost.style.transform = `translate(${event.clientX - 22}px, ${event.clientY - 14}px)`;
      unmark();
      let found = null; // what a drop here does
      let target = null;
      const box = list.getBoundingClientRect();
      if (event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom) {
        const hit = document.elementFromPoint(event.clientX, event.clientY);
        const row = /** @type {HTMLElement | null} */ (hit?.closest(".item, .sessions-head, .account-summary"));
        if (!row || row.closest(".history")) found = agentDrag.planEnd(sessions, drag.id, shift); // below the last session: the end
        else if (row.dataset.session) {
          target = row.dataset.session;
          found = agentDrag.plan(sessions, drag.id, target, shift);
        }
      }
      // Joining and leaving a split take the session alone; a drop moves its group, or just it inside its own group
      const moving = shift ? [drag.id] : agentDrag.moving(sessions, drag.id, target);
      for (const id of moving) list.querySelector(`.item[data-session="${id}"]`)?.classList.add("dragging");
      drag.message = found ? found.message : null;
      if (found) list.querySelector(`.item[data-session="${found.mark.id}"]`)?.classList.add(`drop-${found.mark.where}`);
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
        // A cloned canvas loses its pixels, so draw the avatar again for the drag.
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
          else if (y > box.bottom - (footer?.offsetHeight || 0) - 24) list.scrollTop += 10;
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
      if (event.button !== 0 || !row || drag) return;
      drag = { id: row.dataset.session, pointer: event.pointerId, x: event.clientX, y: event.clientY, last: event, active: false, shift: false };
      window.addEventListener("pointermove", onDragMove);
      window.addEventListener("pointerup", onDragEnd);
      window.addEventListener("pointercancel", onDragCancel);
      window.addEventListener("keydown", onDragKey, true);
      window.addEventListener("keyup", onDragKey, true);
    });

    let working = new Set();
    let live = new Set();
    let usage;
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
      if (footer) updateAge(now);
      for (const age of document.querySelectorAll(".age")) age.textContent = agentRecent.age(Number(age.getAttribute("data-time")), now);
    }, 60000);

    function describe(el, session, record, open) {
      const agent = kind(session);
      const name = (open && label(session)) || record?.title || agent.name;
      const time = session.startedAt || record?.time;
      const running = open ? live.has(session.id) : record.running;
      const account = agentRecent.account(session, record, usage, open);
      const avatar = span("session-avatar");
      const icon = span("icon");
      icon.style.maskImage = `url("${agent.icon}")`;
      icon.style.backgroundColor = theme[session.color] || account.color || theme.foreground;
      avatar.append(icon);
      if (account.color) {
        const face = document.createElement("canvas");
        window.dotagentsAvatar.still(face, account.who, account.color, 34);
        avatar.append(face);
        avatar.classList.add("profile");
      }
      avatar.append(span(running ? "dot running" : "dot"));
      const text = span("session-text");
      const first = span("session-line");
      const age = span("age", agentRecent.age(time, Date.now()));
      age.dataset.time = String(time || 0);
      first.append(span("session-name", name), age);
      const second = span("session-line detail");
      const source = [account.name, record?.remote].filter(Boolean).join("  ");
      const accountColor = account.color && `color-mix(in srgb, ${account.color} var(--account-weight), var(--account-mix))`;
      const accountName = span("account", source);
      if (accountColor) accountName.style.color = accountColor;
      second.append(span("agent", agent.name), accountName);
      text.append(first, second);
      const busy = working.has(open ? session.conversation : record.id);
      const status = busy ? "Working…" : running ? "Running" : "Ended";
      el.setAttribute("aria-label", [name, name !== agent.name && agent.name, source, status].filter(Boolean).join(", "));
      hover.set(el, () => {
        const who = span("hover-line");
        const accountLine = span("hover-account", account.name || "");
        if (accountColor) accountLine.style.color = accountColor;
        who.append(span("hover-agent", agent.name), accountLine);
        const state = span("hover-line hover-muted");
        state.append(span(busy || running ? "hover-dot running" : "hover-dot"), span("", status));
        const lines = [span("hover-title", name), who, state];
        if (time) lines.push(span("hover-line hover-muted", `${open ? "Started" : "Last active"} ${agentRecent.age(time, Date.now())} ago`));
        if (record?.remote) lines.push(span("hover-line hover-muted", record.remote));
        return lines;
      });
      if (busy) {
        el.setAttribute("aria-busy", "true");
        second.replaceChildren(span("agent", "Working…"));
      }
      el.append(avatar, text);
    }

    function item(session) {
      const { sessions, active } = state();
      const el = document.createElement("div");
      el.className = "item";
      el.dataset.session = session.id;
      el.classList.toggle("active", !accountsShown() && session.id === active);
      // Sessions that show together are joined by a line, as the terminal panel's tabs join a split:
      // a corner on the first, a branch on those between, a corner on the last. It follows the run of
      // neighbors in the list, so a session moved away from its group stands alone
      const at = sessions.findIndex((s) => s.id === session.id);
      const joinedBefore = sessions[at - 1]?.group === session.group;
      const joinedAfter = sessions[at + 1]?.group === session.group;
      if (joinedBefore || joinedAfter) el.classList.add("grouped", !joinedBefore ? "group-first" : !joinedAfter ? "group-last" : "group-middle");
      describe(el, session, records.get(session.conversation), true);
      // The session's commands, in VS Code's own context menu
      el.dataset.vscodeContext = JSON.stringify({
        webviewSection: "session",
        sessionId: session.id,
        agentConversation: !!accounts && session.kind !== "terminal",
        conversation: session.conversation,
        preventDefaultContextMenuItems: true,
      });
      el.addEventListener("click", () => activate(session));

      return el;
    }

    const accountAge = span("account-age");
    const open = { sessions: true, recent: false, accounts: true };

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
      if (key === "accounts") head.append(accountAge);
      const arrow = span("chevron");
      arrow.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 4l4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      head.append(arrow);
      return { head, toggle };
    }

    const sessionsHead = heading("Sessions", {
      label: "New Claude Code Session", path: "M8 3.5v9M3.5 8h9",
      message: { type: "command", command: "dotagentsSidebar.new" },
    });
    const footer = accounts && document.createElement("section");
    const accountRows = accounts && document.createElement("div");
    const accountHead = accounts && heading("Accounts", {
      label: "Refresh", path: "M12.6 8A4.6 4.6 0 1 1 8 3.4c1.5 0 2.8.7 3.7 1.8M12 2.6v2.8H9.2",
      message: { type: "accounts", message: { type: "action", action: "refresh", body: {} } },
    });
    // Keep the headings mounted so a redraw preserves keyboard focus and the arrow transition.
    const sessionRows = document.createElement("div");
    const recentHead = heading("Recent");
    const section = document.createElement("div");
    section.className = "history";
    section.hidden = true;
    const recentRows = document.createElement("div");
    section.append(recentHead.head, recentRows);
    list.append(sessionsHead.head, sessionRows, section);
    let generatedAt;
    if (footer) {
      footer.className = "account-summary";
      footer.setAttribute("aria-label", "Accounts");
      accountHead.head.style.setProperty("--mark", `url("${accounts.icon}")`);
      accountRows.className = "account-rows";
      footer.append(accountHead.head, accountRows);
      list.append(footer);
      // Keep scrollIntoView and keyboard navigation above the sticky rows.
      new ResizeObserver(() => {
        list.style.scrollPaddingBottom = `${footer.offsetHeight}px`;
      }).observe(footer);
    }

    function updateAge(now) {
      const age = generatedAt ? agentUsage.span(now - generatedAt) : "";
      accountAge.textContent = age;
      accountHead.toggle.setAttribute("aria-label", age ? `Accounts, updated ${age} ago` : "Accounts");
    }

    function accountRow(profile, slots) {
      const { name, color, avatar, working } = profile;
      const { windows, worst, inUse } = agentUsage.summary(profile, slots);
      const row = document.createElement("button");
      row.className = "account-row";
      row.title = [name, ...windows.map((w) => `${agentUsage.label(w)} ${w.pct}%`), inUse && "In use"].filter(Boolean).join(" · ");
      row.setAttribute("aria-label", `Open Accounts, ${row.title}`);
      row.addEventListener("click", openAccounts);
      const face = document.createElement("canvas");
      window.dotagentsAvatar.mount(face, { who: name, color, state: avatar || "asleep", working: !!working, size: 20 });
      const who = span("profile-name", name);
      who.style.setProperty("--profile-color", color?.toLowerCase() === "#376b80" ? "#497d92" : color);
      const meters = span("windows");
      for (const w of windows) {
        const tone = agentUsage.level(w.pct);
        const bar = span(`bar ${tone}`);
        const fill = span("fill");
        fill.style.width = `${w.pct}%`;
        bar.append(fill);
        meters.append(span("period", agentUsage.label(w)), bar, span(`pct ${tone}${w === worst ? " worst" : ""}`, `${w.pct}%`));
      }
      row.append(face, who, meters, span(inUse ? "slot in-use" : "slot"));
      return row;
    }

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
      if (footer) {
        accountHead.toggle.setAttribute("aria-expanded", String(open.accounts));
        accountRows.hidden = !open.accounts;
      }
      sessionRows.replaceChildren(...(open.sessions ? state().sessions.map(item) : []));
      section.hidden = !history;
      if (history) recent();
    }

    return {
      render,
      conversationButton,
      restore(ids, sessionsOpen = true, accountsOpen = true) {
        open.sessions = sessionsOpen;
        open.accounts = accountsOpen;
        live = new Set(ids);
      },
      running(id, running) {
        if (running) live.add(id);
        else live.delete(id);
        refresh();
      },
      usage(data, onChange) {
        const { sides, slots } = data;
        if (footer) {
          const focus = Array.from(accountRows.children).indexOf(document.activeElement);
          generatedAt = Date.parse(data.generatedAt);
          updateAge(Date.now());
          const buttons = data.profiles.map((profile) => accountRow(profile, slots));
          accountRows.replaceChildren(...buttons);
          if (focus >= 0) (buttons[focus] || accountHead.toggle).focus({ preventScroll: true });
        }
        const profiles = data.profiles.map(({ name, color, provider }) => ({ name, color, provider }));
        const next = { sides, slots, profiles };
        if (JSON.stringify(next) === JSON.stringify(usage)) return;
        usage = next;
        recentItems.clear();
        refresh();
        onChange?.();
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
