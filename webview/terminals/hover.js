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
    // To the left of the row, over the terminal; under the row's top, kept in the window.
    const row = el.getBoundingClientRect();
    const { width, height } = card.getBoundingClientRect();
    const left = row.left - width - 6 >= 4 ? row.left - width - 6 : Math.max(4, row.right - width);
    const top = Math.min(Math.max(4, row.top), innerHeight - height - 4);
    card.style.left = `${left}px`;
    card.style.top = `${Math.max(4, top)}px`;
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
  for (const type of ["pointerdown", "keydown", "wheel", "blur"]) window.addEventListener(type, hide, true);
  document.addEventListener("pointerleave", hide);

  // The function returns the card's nodes; set again on each render of the row.
  function set(el, build) {
    builders.set(el, build);
    el.classList.add("hover-target");
  }

  return { set, hide };
})();

if (typeof module === "object") module.exports = agentHover;
