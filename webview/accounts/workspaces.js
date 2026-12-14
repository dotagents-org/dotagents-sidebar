// The accounts cards refresh independently. Keep the workspace disclosures across snapshots.
const agentWorkspaces = (() => {
  function create(root, button, post) {
    const expanded = new Set();
    let groups = [];

    function section(group) {
      const element = document.createElement("section");
      const heading = document.createElement("h3");
      heading.textContent = group.name;
      heading.title = group.folder;
      element.append(heading);
      function item(row) {
        const el = button(row, () => post({
          type: "openWorkspaceSession", folder: group.folder, conversation: row.id, provider: row.provider, side: row.side,
        }));
        el.dataset.vscodeContext = JSON.stringify({ preventDefaultContextMenuItems: true });
        el.addEventListener("contextmenu", (event) => event.preventDefault());
        return el;
      }
      for (const row of group.running) element.append(item(row));
      if (group.recent.length) {
        const details = document.createElement("details");
        const summary = document.createElement("summary");
        summary.textContent = "Recent (" + group.recent.length + ")";
        details.append(summary);
        // Most transcripts stay collapsed. Only paint their canvases when needed.
        function toggle() {
          if (!details.open) {
            expanded.delete(group.folder);
            details.replaceChildren(summary);
          } else {
            expanded.add(group.folder);
            if (details.childElementCount === 1) for (const row of group.recent) details.append(item(row));
          }
        }
        details.open = expanded.has(group.folder);
        toggle();
        details.addEventListener("toggle", toggle);
        element.append(details);
      }
      return element;
    }

    return function render(next = groups) {
      groups = next;
      root.replaceChildren(...groups.map(section));
    };
  }

  return { create };
})();
if (typeof module === "object") module.exports = { ...agentWorkspaces };
