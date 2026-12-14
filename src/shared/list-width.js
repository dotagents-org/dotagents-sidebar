// The session list follows the pointer until release, unless full rows cannot fit at all.
const agentListWidth = (() => {
  const ICONS = 48;
  const ROWS = 180; // Keep in sync with the @container in view.css.
  const MAX = 4096;

  function valid(width) {
    return Number.isInteger(width) && width >= ICONS && width <= MAX;
  }

  function clamp(width, viewport, dragging = false) {
    const max = Math.min(MAX, viewport - 201); // Reserve 200px for the terminal and 1px for the border.
    if (max < ROWS) return ICONS;
    const size = Math.max(ICONS, Math.min(Math.round(width), max));
    return !dragging && size < ROWS ? ICONS : size;
  }

  return { valid, clamp };
})();
if (typeof module === "object") module.exports = { ...agentListWidth };
