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

  return { available, age };
})();
if (typeof module === "object") module.exports = { ...agentRecent };
