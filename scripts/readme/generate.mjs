// Generates the README's pictures into assets/readme/, each in a light and a dark
// version (the README picks one with <picture>): how the view works, how a session finds its
// conversation again:
//   node scripts/readme/generate.mjs
// GitHub shows these through <img>, so they carry no web fonts and no scripts; the motion is SMIL.
// The README shows PNGs of them, since the extension packager refuses SVGs in a README; after
// generating, render each <name>.svg at 2x with a transparent background, for example:
//   chrome --headless=new --force-device-scale-factor=2 --default-background-color=00000000 \
//     --window-size=<width>,<height> --screenshot=<name>.png <a page with the SVG at its size>

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ASSETS = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "assets");
const OUT = path.join(ASSETS, "readme");
fs.mkdirSync(OUT, { recursive: true });

// The identity's roles, light and dark.
const THEMES = {
  light: { text: "#171717", muted: "#666666", card: "#ffffff", line: "#e3e3e3", group: "#fafafa", arrow: "#a1a1a1", pill: "#171717", pillText: "#ffffff", shadow: "#000000", shadowOpacity: 0.06, work: "#D77655", personal: "#376B80" },
  dark: { text: "#ededed", muted: "#a0a0a0", card: "#111111", line: "#2b2b2b", group: "#0a0a0a", arrow: "#6b6b6b", pill: "#ededed", pillText: "#0a0a0a", shadow: "#000000", shadowOpacity: 0.5, work: "#e39478", personal: "#6fa3b8" },
};
const FONT = `ui-monospace, 'Geist Mono', SFMono-Regular, Menlo, Consolas, monospace`;
const CHAR = 0.6; // a monospace character's width, in em

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const width = (text, size) => text.length * size * CHAR;

// --- Building blocks ---------------------------------------------------------------------------
function frame(w, h, t, body, label) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(label)}" font-family="${FONT}">
<defs>
<filter id="shadow" x="-10%" y="-10%" width="120%" height="140%"><feDropShadow dx="0" dy="2" stdDeviation="4" flood-color="${t.shadow}" flood-opacity="${t.shadowOpacity}"/></filter>
<marker id="head" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M1 1L9 5L1 9" fill="none" stroke="${t.arrow}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></marker>
</defs>
${body}
</svg>
`;
}

// A card: a title and a few lines; accent paints a strip on the left.
function card(t, { x, y, w, h, title, lines = [], accent, icon }) {
  const left = x + (icon ? 52 : 16);
  let s = `<g filter="url(#shadow)"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="12" fill="${t.card}" stroke="${t.line}"/></g>`;
  if (accent) s += `<rect x="${x}" y="${y + 12}" width="3" height="${h - 24}" rx="1.5" fill="${accent}"/>`;
  if (icon) s += `<svg x="${x + 12}" y="${y + h / 2 - 16}" width="32" height="32" viewBox="-6 -6 112 112" overflow="visible">${icon}</svg>`;
  const top = y + h / 2 - ((lines.length + 1) * 18) / 2 + 13;
  s += `<text x="${left}" y="${top}" font-size="14" font-weight="700" fill="${t.text}">${esc(title)}</text>`;
  lines.forEach((l, i) => (s += `<text x="${left}" y="${top + 19 * (i + 1)}" font-size="12" fill="${t.muted}">${esc(l)}</text>`));
  return s;
}

// A group: a soft dashed frame with its name on top.
function group(t, { x, y, w, h, label }) {
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="16" fill="${t.group}" stroke="${t.line}" stroke-dasharray="4 4"/><text x="${x + 16}" y="${y + 22}" font-size="11" letter-spacing="1" fill="${t.muted}">${esc(label.toUpperCase())}</text>`;
}

// A command, in a pill centered on (cx, cy).
function pill(t, cx, cy, text, { fill = t.pill, color = t.pillText } = {}) {
  const w = width(text, 12) + 20;
  return `<rect x="${cx - w / 2}" y="${cy - 12}" width="${w}" height="24" rx="12" fill="${fill}"/><text x="${cx}" y="${cy + 4}" font-size="12" font-weight="600" text-anchor="middle" fill="${color}">${esc(text)}</text>`;
}

// A plain label on an arrow.
function note(t, cx, cy, text, anchor = "middle") {
  return `<text x="${cx}" y="${cy}" font-size="11" text-anchor="${anchor}" fill="${t.muted}">${esc(text)}</text>`;
}

// An arrow from (x1, y1) to (x2, y2): straight, or bent with a smooth curve.
function arrow(t, x1, y1, x2, y2, { bend = "h", dashed = false } = {}) {
  let d;
  if (x1 === x2 || y1 === y2) d = `M${x1} ${y1}L${x2} ${y2}`;
  else if (bend === "h") {
    const mx = (x1 + x2) / 2;
    d = `M${x1} ${y1}C${mx} ${y1} ${mx} ${y2} ${x2} ${y2}`;
  } else if (bend === "corner") {
    d = `M${x1} ${y1}C${x2} ${y1} ${x2} ${y1} ${x2} ${y2}`;
  } else {
    const my = (y1 + y2) / 2;
    d = `M${x1} ${y1}C${x1} ${my} ${x2} ${my} ${x2} ${y2}`;
  }
  return `<path d="${d}" fill="none" stroke="${t.arrow}" stroke-width="1.6"${dashed ? ` stroke-dasharray="5 5"` : ""} marker-end="url(#head)"/>`;
}

// On the dark background the brand's near-black body would vanish: there it is lifted a little.
function write(name, make) {
  for (const [theme, t] of Object.entries(THEMES)) {
    const svg = make(t);
    fs.writeFileSync(path.join(OUT, `${name}-${theme}.svg`), theme === "dark" ? svg.replace(/fill="#171717"/g, 'fill="#2e2e2e"') : svg);
  }
}

// --- How it works: the view, the extension, the host and dotagents -----------------------------
write("how-it-works", (t) => {
  let b = group(t, { x: 0, y: 0, w: 420, h: 300, label: "the VS Code window" });
  b += card(t, { x: 20, y: 40, w: 380, h: 100, title: "the view, a webview", lines: ["a terminal per session (xterm.js),", "the session list and the accounts"] });
  b += card(t, { x: 20, y: 180, w: 380, h: 100, title: "the extension", lines: ["sessions, commands, the status bar;", "connects to the host and to dotagents"] });
  b += arrow(t, 180, 140, 180, 176) + arrow(t, 240, 176, 240, 144) + note(t, 252, 163, "messages", "start");
  b += card(t, { x: 580, y: 20, w: 400, h: 120, title: "dotagents host", lines: ["one per side, for every window: Claude", "Code, Codex and terminals, with a copy", "of each screen; it outlives a reload"], accent: t.work });
  b += card(t, { x: 580, y: 170, w: 400, h: 120, title: "dotagents start", lines: ["the accounts' local API on 127.0.0.1,", "with a token; the extension starts it", "when none answers"], accent: t.personal });
  b += arrow(t, 400, 210, 576, 80) + note(t, 566, 64, "a private socket", "end");
  b += arrow(t, 400, 250, 576, 230) + note(t, 488, 222, "HTTP, live events");
  return frame(980, 300, t, b, "How it works: the webview and the extension run in the VS Code window; the agents run in a detached host process, and the accounts come from dotagents start");
});

// --- Back to the right conversation ------------------------------------------------------------
write("resume", (t) => {
  const steps = [
    ["a session starts", ["Claude Code or", "Codex, with a hook", "on its command line"]],
    ["SessionStart", ["the agent tells the", "conversation it is in,", "also after /clear"]],
    ["a file per session", ["the hook writes the", "conversation's id, the", "extension reads it"]],
    ["a restart", ["claude --resume <id>,", "codex resume <id>:", "the same conversation"]],
  ];
  const w = 215, gap = 40;
  let b = "";
  steps.forEach(([title, lines], i) => {
    const x = i * (w + gap);
    b += card(t, { x, y: 10, w, h: 110, title, lines, accent: i === 3 ? t.work : undefined });
    if (i) b += arrow(t, x - gap, 65, x - 4, 65);
  });
  return frame(4 * w + 3 * gap, 130, t, b, "Back to the right conversation: the agent's SessionStart hook tells which conversation it is in, and a restart resumes that one");
});
