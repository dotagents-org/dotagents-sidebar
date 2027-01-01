// The accounts tab's panel: draws the usage JSON of `dotagents start` (every profile, the account
// current on each side), which the extension (src/accounts/accounts.js) posts, and asks it for the actions.
"use strict";

(() => {
  // Styles go through the CSSOM: the page's security policy refuses style="..." attributes.
  function el(tag, attrs = {}, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === "style") Object.assign(node.style, v);
      else if (k === "class") node.className = v;
      else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v);
    }
    for (const c of children) if (c !== null && c !== undefined && c !== false) node.append(c);
    return node;
  }

  const { level, label, span } = agentUsage;

  // A window: its label, the bar, the percentage and when it resets.
  function windowRow(w, now) {
    const reset = w.reset || !w.resetsAt ? (w.kind === "session" ? "no window open" : "reset") : `resets ${span(Date.parse(w.resetsAt) - now)}`;
    return el(
      "span",
      { class: "window" },
      el("span", { class: "label" }, label(w)),
      el("span", { class: `bar ${level(w.pct)}` }, el("span", { style: { width: `${Math.max(0, Math.min(100, w.pct))}%` } })),
      el("span", { class: "pct" }, `${w.pct}%`),
      el("span", { class: "reset muted" }, reset)
    );
  }

  // Icons, drawn in the text's color. The Claude and OpenAI marks are LobeHub's (MIT);
  // refresh is Lucide's rotate-cw and the check of the account in use its check (ISC).
  function icon(paths, stroke) {
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    for (const d of paths) {
      const path = document.createElementNS(NS, "path");
      path.setAttribute("d", d);
      if (stroke) for (const [k, v] of Object.entries({ fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round" })) path.setAttribute(k, v);
      else path.setAttribute("fill", "currentColor");
      svg.append(path);
    }
    return svg;
  }

  // An action under way and the last failure live here, outside the drawing, so a redraw (new
  // data comes in the middle of a switch) keeps them. No text while it runs: the button clicked
  // pulses, the result shows in the data, and only a failure, or what to do after a switch, is
  // written, until the next action.
  let pending = null;
  let failure = "";
  let note = ""; // after a switch, what to do next, in the core's words
  let shown = null;

  // root: where to draw; data: the usage JSON; act(action, body): runs an action, resolves to
  // { ok, detail }.
  function render(root, data, { act, providers }) {
    shown = { root, data, act, providers };
    const redraw = () => render(shown.root, shown.data, shown);
    const now = Date.now();
    // Each side's current account, per provider (slots, apiVersion 3): { claude: { WSL: "work" }, chatgpt: { ... } }.
    const slotsOf = (p) => (data.slots && data.slots[p.provider || "claude"]) || {};
    const sides = data.sides || [];
    // key: which button shows the action under way; one action at a time.
    const run = (action, body, key) => async () => {
      if (pending) return;
      pending = key;
      failure = "";
      note = "";
      redraw();
      const res = await act(action, body).catch((err) => ({ ok: false, detail: String(err) }));
      pending = null;
      failure = res.ok ? "" : res.detail || "it failed";
      note = res.next || ""; // also after a switch that failed only on the other side
      redraw();
    };
    const busy = (key) => (pending && pending === key ? " busy" : "");
    // The sides a switch reaches now: the other one only while it is on.
    const reached = sides.filter((s) => !(data.peer && !data.peer.up && data.peer.name === s));
    // The plan as the product names it, with the seat the provider tells ("Team Standard").
    const planOf = (p) => {
      const seat = p.seat ? String(p.seat).replace(new RegExp(`^${p.plan}_`), "").split("_").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ") : "";
      return [(providers[p.provider || "claude"].plans || {})[p.plan] || p.plan, seat].filter(Boolean).join(" ");
    };
    // What an account shows under its identity: its windows, and why it can't be read when it can't.
    const body = (p) => [p.avatar === "error" && el("span", { class: "status high" }, p.error || `no login here, run: dotagents login ${p.name}`), ...p.windows.map((w) => windowRow(w, now))];
    // The only account of its provider: nothing to choose. The first name, then the email, or the
    // profile's name while dotagents doesn't say whose it is.
    const only = (p) => {
      const { name = "", email = "" } = p.account || {};
      return el("div", { class: "account" }, el("span", { class: "identity muted", title: [name, email].filter(Boolean).join(", ") }, [name.split(" ")[0], email].filter(Boolean).join(", ") || p.name), ...body(p));
    };
    // One of several: the account itself is the button that chooses it, on every side, and a check
    // marks the one in use. The side is said only when each has an account of its own.
    const choice = (p) => {
      const slots = slotsOf(p);
      const here = reached.filter((s) => slots[s] === p.name);
      const everywhere = here.length > 0 && here.length === reached.length;
      // A Claude and a ChatGPT profile may share a name: the provider tells them apart
      const id = p.provider || "claude";
      const key = `switch ${id} ${p.name}`;
      const shown = p.account?.email || p.name;
      const row = el(
        "button",
        { type: "button", "aria-pressed": String(here.length > 0), class: `account${here.length ? " current" : ""}${busy(key)}`, title: shown },
        el(
          "span",
          { class: "line" },
          el("span", { class: "check" }, here.length > 0 && icon(["M20 6 9 17l-5-5"], true)),
          el("span", { class: "identity" }, shown),
          el("span", { class: "plan muted" }, [planOf(p), here.length > 0 && !everywhere && `on ${here.join(" and ")}`].filter(Boolean).join("  ")),
          !everywhere && el("span", { class: "use muted" }, "Use in new sessions")
        ),
        ...body(p)
      );
      if (everywhere) row.disabled = true;
      else row.addEventListener("click", run("switch", { profile: p.name, provider: id }, key));
      return row;
    };
    // One group per provider, Claude first. Its accounts go by name: the core sends the one in use
    // first, and a row that moved under the mouse after a click would be a trap.
    const groups = Object.keys(providers)
      .map((id) => ({ id, profiles: data.profiles.filter((p) => (p.provider || "claude") === id).sort((a, b) => a.name.localeCompare(b.name)) }))
      .filter((g) => g.profiles.length);
    const blocks = groups.map(({ id, profiles }) => {
      const { title, mark } = providers[id];
      const alone = profiles.length === 1;
      return el(
        "section",
        { class: "provider", "aria-label": title },
        el("div", { class: "heading" }, icon([mark]), el("span", {}, title), alone && el("span", { class: "muted" }, planOf(profiles[0]))),
        alone ? only(profiles[0]) : el("div", { class: "accounts", role: "group", "aria-label": `${title} account for new sessions` }, ...profiles.map(choice))
      );
    });
    const age = data.generatedAt ? `updated ${span(now - Date.parse(data.generatedAt))} ago` : "";
    // The other side being off is the one thing worth saying on the left: a switch doesn't reach it
    const off = data.peer && !data.peer.up ? `${data.peer.name} off` : "";
    const sheet = el(
      "div",
      { class: "sheet" },
      el(
        "div",
        { class: "strip" },
        el("span", { class: "warn" }, off),
        el("span", { class: "line" }, age, el("button", { type: "button", class: `icon${busy("refresh")}`, title: "Ask for fresh numbers now", "aria-label": "Refresh", onclick: run("refresh", {}, "refresh") }, icon(["M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8", "M21 3v5h-5"], true)))
      ),
      ...blocks,
      failure && el("p", { class: "message high" }, failure),
      note && el("p", { class: "message" }, note)
    );
    // The windows' labels in one column for every account, as wide as the longest (5h, 7d, Fable),
    // so the bars of Claude's and ChatGPT's accounts line up.
    sheet.style.setProperty("--label", `${Math.max(2, ...data.profiles.flatMap((p) => p.windows.map((w) => label(w).length)))}ch`);
    root.replaceChildren(sheet);
  }

  const root = document.getElementById("panel");
  if (!root) return;

  // The extension posts the data and runs the actions.
  const vscode = acquireVsCodeApi();
  const waiting = new Map();
  let next = 0;
  const act = (action, body) =>
    new Promise((resolve) => {
      const id = ++next;
      waiting.set(id, resolve);
      vscode.postMessage({ type: "action", id, action, body });
    });
  addEventListener("message", (e) => {
    const m = e.data;
    if (m.type === "usage") render(root, m.data, { act, providers: m.providers });
    else if (m.type === "result" && waiting.has(m.id)) {
      waiting.get(m.id)(m.result);
      waiting.delete(m.id);
    } else if (m.type === "down") root.replaceChildren(el("p", { class: "message" }, m.detail));
  });
  vscode.postMessage({ type: "ready" });
})();
