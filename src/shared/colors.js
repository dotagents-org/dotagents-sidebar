// The colors a session can take: eight named hues of our own, one shade for dark themes and one
// for light ones (GitHub's Primer scale), so they stay apart whatever the theme does with its
// ANSI colors (Monokai Pro paints terminal.ansiBlue orange)
const agentColors = (() => {
  const PALETTE = {
    red: { dark: "#f47067", light: "#cf222e" },
    orange: { dark: "#f0883e", light: "#bc4c00" },
    yellow: { dark: "#e3b341", light: "#9a6700" },
    green: { dark: "#57ab5a", light: "#1a7f37" },
    cyan: { dark: "#39c5cf", light: "#1b7c83" },
    blue: { dark: "#539bf5", light: "#0969da" },
    purple: { dark: "#b083f0", light: "#8250df" },
    pink: { dark: "#f778ba", light: "#bf3989" },
  };
  const COLORS = Object.keys(PALETTE);

  // The shade of a color for the theme, or undefined for no color (or one this build doesn't know)
  function of(name, light) {
    const shades = typeof name === "string" && Object.hasOwn(PALETTE, name) ? PALETTE[name] : undefined;
    return shades && (light ? shades.light : shades.dark);
  }

  return { COLORS, of };
})();
if (typeof module === "object") module.exports = { ...agentColors };
