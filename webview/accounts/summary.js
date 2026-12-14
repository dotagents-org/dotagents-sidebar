// The account summary at the foot of the session list: a live avatar, the 5h and 7d usage and a
// dot for accounts in use, one row per account; any row opens the full panel. The list owns the
// heading (it collapses the section with the others) and hands it in; this owns the rows.
//
// A script that declares agentSummary; it needs agentUsage and window.dotagentsAvatar.

const agentSummary = (() => {
  function span(className, text = "") {
    const node = document.createElement("span");
    node.className = className;
    node.textContent = text;
    return node;
  }

  function row(profile, slots, openAccounts) {
    const { name, color, avatar, working } = profile;
    const { windows, worst, inUse } = agentUsage.summary(profile, slots);
    const el = document.createElement("button");
    el.className = "account-row";
    el.title = [name, ...windows.map((w) => `${agentUsage.label(w)} ${w.pct}%`), inUse && "In use"].filter(Boolean).join("  ");
    el.setAttribute("aria-label", `Open Accounts, ${[name, ...windows.map((w) => `${agentUsage.label(w)} ${w.pct}%`), inUse && "in use"].filter(Boolean).join(", ")}`);
    el.addEventListener("click", openAccounts);
    const face = document.createElement("canvas");
    window.dotagentsAvatar.mount(face, { who: name, color, state: avatar || "asleep", working: !!working, size: 20 });
    const who = span("profile-name", name);
    if (color) who.style.setProperty("--profile-color", color);
    const meters = span("windows");
    for (const w of windows) {
      const tone = agentUsage.level(w.pct);
      const bar = span(`bar ${tone}`);
      const fill = span("fill");
      fill.style.width = `${w.pct}%`;
      bar.append(fill);
      meters.append(span("period", agentUsage.label(w)), bar, span(`pct ${tone}${w === worst ? " worst" : ""}`, `${w.pct}%`));
    }
    el.append(face, who, meters, span(inUse ? "slot in-use" : "slot"));
    return el;
  }

  // head and toggle: the list's Accounts heading; age: the span in it that shows how old the data is.
  function create({ head, toggle, age, icon, openAccounts }) {
    const element = document.createElement("section");
    element.className = "account-summary";
    element.setAttribute("aria-label", "Accounts");
    head.style.setProperty("--mark", `url("${icon}")`);
    const rows = document.createElement("div");
    rows.className = "account-rows";
    element.append(head, rows);
    let generatedAt;
    let drawn;

    function tick(now) {
      const text = generatedAt ? agentUsage.span(now - generatedAt) : "";
      age.textContent = text;
      toggle.setAttribute("aria-label", text ? `Accounts, updated ${text} ago` : "Accounts");
    }

    return {
      element,
      tick,
      open(open) {
        toggle.setAttribute("aria-expanded", String(open));
        rows.hidden = !open;
      },
      update(data) {
        generatedAt = Date.parse(data.generatedAt);
        tick(Date.now());
        // A poll that changes nothing the rows show (a projection, a reset time) keeps them, and with
        // them each avatar's animation.
        const key = JSON.stringify(data.profiles.map((profile) => {
          const { windows, inUse } = agentUsage.summary(profile, data.slots);
          return [profile.name, profile.color, profile.avatar, !!profile.working, windows.map((w) => [w.kind, w.pct]), inUse];
        }));
        if (key === drawn) return;
        drawn = key;
        const focus = Array.from(rows.children).indexOf(document.activeElement);
        const buttons = data.profiles.map((profile) => row(profile, data.slots, openAccounts));
        rows.replaceChildren(...buttons);
        if (focus >= 0) (buttons[focus] || toggle).focus({ preventScroll: true });
      },
    };
  }

  return { create };
})();
if (typeof module === "object") module.exports = { ...agentSummary };
