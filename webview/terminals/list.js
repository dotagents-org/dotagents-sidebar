// The session list: a row per session (and the accounts tab, first, when that extension is there), and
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
  // post(message): to the extension, for the drop of a drag.
  function create({ element: list, state, accountsShown, accounts, theme, kind, label, activate, openAccounts, post }) {
    // Dragging in the list. Pointer events rather than the browser's drag and drop, so it works the
    // same in every webview, scrolls the list near its edges and is cancelled by Escape. What a drop
    // does is src/shared/drag.js, as the terminal panel's tabs do it: a session's whole group goes next
    // to the group of the row under the pointer (inside its own group, the session is reordered),
    // and below the last row it goes to the end. With Shift the session joins the group of the row
    // instead, or, below the last row, leaves its group. A line (or a box, for joining) shows where it
    // would land
    const DRAG_FROM = 5; // px the pointer travels before a press is a drag, not a click
    let drag = null; // { id, x, y, last, active, shift, ghost, message, timer }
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
        const row = /** @type {HTMLElement | null} */ (document.elementFromPoint(event.clientX, event.clientY)?.closest(".item"));
        if (!row) found = agentDrag.planEnd(sessions, drag.id, shift); // below the last session: the end
        else if (row.dataset.session) {
          target = row.dataset.session; // (the accounts tab takes nothing)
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
      if (!drag || event.pointerId !== drag.pointer) return;
      if (!drag.active) {
        if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < DRAG_FROM) return;
        drag.active = true;
        // The pointer keeps reporting when it leaves the view, so the release is never missed
        try {
          list.setPointerCapture(event.pointerId);
        } catch {}
        drag.ghost = list.querySelector(`.item[data-session="${drag.id}"]`).cloneNode(true);
        drag.ghost.classList.add("ghost");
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
      const row = /** @type {HTMLElement | null} */ (/** @type {Element} */ (event.target).closest(".item[data-session]"));
      if (event.button !== 0 || !row || drag) return;
      drag = { id: row.dataset.session, pointer: event.pointerId, x: event.clientX, y: event.clientY, last: event, active: false, shift: false };
      window.addEventListener("pointermove", onDragMove);
      window.addEventListener("pointerup", onDragEnd);
      window.addEventListener("pointercancel", onDragCancel);
      window.addEventListener("keydown", onDragKey, true);
      window.addEventListener("keyup", onDragKey, true);
    });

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
      const name = label(session);
      el.title = name ? `${name} (${kind(session).name})` : kind(session).name;
      // The session's commands, in VS Code's own context menu
      el.dataset.vscodeContext = JSON.stringify({
        webviewSection: "session",
        sessionId: session.id,
        preventDefaultContextMenuItems: true,
      });
      el.addEventListener("click", () => activate(session));

      const icon = document.createElement("span");
      icon.className = "icon";
      icon.style.maskImage = `url("${kind(session).icon}")`;
      icon.style.backgroundColor = theme[session.color] || theme.foreground;
      el.append(icon);
      return el;
    }

    // The accounts tab: the mark, always first, never closed or split
    function accountsItem() {
      const el = document.createElement("div");
      el.className = "item fixed";
      el.classList.toggle("active", accountsShown());
      el.title = "Accounts";
      el.addEventListener("click", openAccounts);
      const icon = document.createElement("span");
      icon.className = "icon";
      icon.style.maskImage = `url("${accounts.icon}")`;
      icon.style.backgroundColor = theme.foreground;
      el.append(icon);
      return el;
    }

    let history = null;
    let expanded = false;
    let failed = false;

    function recent() {
      const section = document.createElement("div");
      const toggle = document.createElement("button");
      toggle.className = "item recent-toggle";
      toggle.title = failed ? "Could not read recent sessions. Reopen to retry." : "Recent";
      toggle.setAttribute("aria-label", "Recent");
      toggle.setAttribute("aria-expanded", String(expanded));
      toggle.textContent = failed ? "!" : expanded ? "▾" : "▸";
      toggle.addEventListener("click", () => {
        expanded = !expanded;
        post({ type: "recentOpen", open: expanded });
        render();
      });
      section.append(toggle);
      if (expanded) {
        for (const row of agentRecent.available(history, state().sessions)) {
          const el = document.createElement("button");
          el.className = "item recent";
          el.title = [row.title, agentRecent.age(row.time, Date.now()), kind(row).name, ...row.accounts, row.remote].filter(Boolean).join(" · ");
          el.setAttribute("aria-label", el.title);
          el.addEventListener("click", () => post({ type: "resumeRecent", conversation: row.id }));
          const icon = document.createElement("span");
          icon.className = "icon";
          icon.style.maskImage = `url("${kind(row).icon}")`;
          icon.style.backgroundColor = theme.foreground;
          el.append(icon);
          section.append(el);
        }
      }
      return section;
    }

    // Draw the rows for the state as it is now
    function render() {
      list.replaceChildren(...(accounts ? [accountsItem()] : []), ...state().sessions.map(item), ...(history ? [recent()] : []));
    }

    return {
      render,
      history(rows, open, error) {
        failed = error;
        history = rows;
        expanded = open;
        render();
      },
    };
  }

  return { create };
})();
if (typeof module === "object") module.exports = { ...agentList };
