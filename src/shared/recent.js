// The workspace history is a snapshot. The open conversations can change between reads.
const agentRecent = (() => {
  function available(history, sessions) {
    const seen = new Set(sessions.map((s) => s.conversation));
    return history.filter(({ id }) => {
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
  }

  function age(time, now) {
    if (!time) return "";
    const minutes = Math.floor((now - time) / 60000);
    if (minutes < 1) return "now";
    if (minutes < 60) return `${minutes} min`;
    if (minutes < 1440) return `${Math.floor(minutes / 60)} h`;
    return `${Math.floor(minutes / 1440)} d`;
  }

  // A transcript names its own accounts. Only an open agent without one can use the local slot.
  function account(session, record, usage, open) {
    if (session.kind === "terminal") return { name: "" };
    const provider = session.provider === "codex" ? "chatgpt" : "claude";
    const slot = usage?.slots?.[provider]?.[usage.sides[0]];
    const names = record?.accounts?.length ? record.accounts : open && slot ? [slot] : [];
    const profile = usage?.profiles.find((p) => (p.provider || "claude") === provider && p.name === names[0]);
    return { name: names.join(", "), color: profile?.color, who: profile?.name };
  }

  return { available, age, account };
})();
if (typeof module === "object") module.exports = { ...agentRecent };
