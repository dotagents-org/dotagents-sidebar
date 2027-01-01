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

  // The plan as the product names it (plans: the provider's names), with the seat the provider tells
  // ("Team Standard").
  const planOf = (p, plans = {}) => {
    const seat = p.seat ? String(p.seat).replace(new RegExp(`^${p.plan}_`), "").split("_").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ") : "";
    return [plans[p.plan] || p.plan, seat].filter(Boolean).join(" ");
  };

  return { level, label, planOf, span };
})();
if (typeof module === "object") module.exports = { ...agentUsage };
