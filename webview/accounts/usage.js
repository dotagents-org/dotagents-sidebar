const agentUsage = (() => {
  const level = (pct) => (pct >= 90 ? "high" : pct >= 70 ? "warn" : "ok");
  const label = (w) => (w.kind === "session" ? "5h" : w.kind === "week" ? "7d" : w.model || "model");
  const span = (ms) => {
    const m = Math.floor(ms / 60000);
    if (m < 1) return "<1m";
    if (m < 60) return `${m}m`;
    const h = Math.floor(m / 60);
    return h < 24 ? `${h}h ${m % 60}m` : `${Math.floor(h / 24)}d ${h % 24}h`;
  };

  function summary(profile, slots) {
    const windows = (profile.windows || []).filter((w) => w.kind === "session" || w.kind === "week");
    const worst = windows.reduce((a, b) => !a || b.pct > a.pct ? b : a, undefined);
    const inUse = Object.values(slots?.[profile.provider || "claude"] || {}).includes(profile.name);
    return { windows, worst, inUse };
  }

  return { level, label, span, summary };
})();
if (typeof module === "object") module.exports = { ...agentUsage };
