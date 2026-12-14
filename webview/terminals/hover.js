// A hover card for the session list, as VS Code shows one on a terminal tab: it opens beside the row
// after a short rest of the pointer, stays while the pointer moves onto it, and closes on leaving,
// a click, a key or a scroll. Each row gives a function that builds the card's content when shown.
//
// A script that declares agentHover; the list gets it from the view.

const agentHover = (() => {
  const DELAY = 500;
  const builders = new WeakMap();
  let card;
  let timer;
  let shown;

  function hide() {
    clearTimeout(timer);
    timer = undefined;
    shown = undefined;
    card?.remove();
  }

  function show(el) {
    const build = builders.get(el);
    if (!build || !el.isConnected) return;
    card ??= Object.assign(document.createElement("div"), { className: "hover-card" });
    card.setAttribute("role", "tooltip");
    card.replaceChildren(...build());
    document.body.append(card);
    shown = el;
    // To the left of the row, over the terminal. Without room there it goes below the row, or above
    // it, never over the row itself, so the row stays clickable.
    card.style.maxHeight = "";
    const row = el.getBoundingClientRect();
    const { width, height } = card.getBoundingClientRect();
    let left = row.left - width - 6;
    let top = Math.min(Math.max(4, row.top), innerHeight - height - 4);
    if (left < 4) {
      // Below or above, whichever has more room, the card cut to it when even that is short.
      left = Math.min(Math.max(4, row.left), innerWidth - width - 4);
      const below = innerHeight - 4 - (row.bottom + 4);
      const above = row.top - 4 - 4;
      const room = Math.max(below, above);
      if (room < height) card.style.maxHeight = `${Math.max(0, room)}px`;
      const shown = Math.min(height, Math.max(0, room));
      top = below >= above ? row.bottom + 4 : row.top - 4 - shown;
    }
    card.style.left = `${Math.max(4, left)}px`;
    card.style.top = `${top}px`;
  }

  document.addEventListener("pointerover", (event) => {
    const target = /** @type {Element} */ (event.target);
    if (card?.contains(target)) return clearTimeout(timer);
    const el = target.closest?.(".hover-target");
    if (el === shown) return clearTimeout(timer);
    clearTimeout(timer);
    if (!el) {
      if (shown) timer = setTimeout(hide, 120);
      return;
    }
    timer = setTimeout(() => show(el), shown ? 0 : DELAY);
  });
  // Scrolling or clicking inside the card (a short window cuts it to fit) keeps it open.
  for (const type of ["pointerdown", "keydown", "wheel"]) {
    window.addEventListener(type, (event) => {
      if (!(card && event.target instanceof Node && card.contains(event.target))) hide();
    }, true);
  }
  window.addEventListener("blur", hide); // the window itself, not an element inside it losing focus
  document.addEventListener("pointerleave", hide);

  // The function returns the card's nodes; set again on each render of the row.
  function set(el, build) {
    builders.set(el, build);
    el.classList.add("hover-target");
  }

  return { set, hide };
})();

if (typeof module === "object") module.exports = agentHover;
