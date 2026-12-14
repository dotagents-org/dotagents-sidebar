// Session folders are native to the agent. The transcript file is already visible from here.
const path = require("node:path");
const { historyOf, excludePending } = require("./history.js");

function localFolder({ cwd, side, file }, peer, paths) {
  if (!cwd || typeof cwd !== "string") return;
  if (peer && side === peer) {
    if (paths === path.posix) {
      const drive = /^([a-z]):[\\/](.*)$/i.exec(cwd);
      if (drive) return paths.resolve("/mnt", drive[1].toLowerCase(), drive[2].replaceAll("\\", "/"));
      const share = /^\\\\wsl(?:\.localhost|\$)\\[^\\]+(\\.*)$/i.exec(cwd)?.[1];
      return share && paths.resolve(share.replaceAll("\\", "/"));
    }
    const mount = /^\/mnt\/([a-z])(?:\/(.*))?$/.exec(cwd);
    if (mount) return paths.resolve(mount[1].toUpperCase() + ":\\", mount[2] || "");
    const share = /^\\\\wsl(?:\.localhost|\$)\\[^\\]+/i.exec(file);
    if (share && cwd.startsWith("/")) return paths.join(share[0], cwd);
    return;
  }
  return paths.isAbsolute(cwd) ? paths.resolve(cwd) : undefined;
}

function workspaces(records, roots, peer, pending, paths = path) {
  const folders = roots.map((root) => paths.resolve(root)).sort((a, b) => b.length - a.length);
  const groups = new Map();
  const normalized = records.map((s) => ({ ...s, cwd: localFolder(s, peer, paths) })).filter((s) => s.cwd);
  // A running copy on the other side still belongs in the overview.
  const rows = historyOf(normalized).map((row) => ({ ...row, remote: row.side === peer ? peer : undefined }));
  const seen = new Set();
  for (const row of excludePending(rows, pending)) {
    const key = JSON.stringify([row.provider, row.side, row.id]);
    if (seen.has(key)) continue;
    seen.add(key);
    const root = folders.find((dir) => {
      const relative = paths.relative(dir, row.cwd);
      return !paths.isAbsolute(relative) && relative.split(paths.sep)[0] !== "..";
    });
    const folder = root || row.cwd;
    const id = paths === path.win32 ? folder.toLowerCase() : folder;
    if (!groups.has(id)) groups.set(id, { folder, name: paths.basename(folder) || folder, current: !!root, running: [], recent: [] });
    const group = groups.get(id);
    (row.running ? group.running : group.recent).push(row);
  }
  // historyOf visits the newest row first, so insertion order already follows activity.
  return [...groups.values()].sort((a, b) => Number(b.current) - Number(a.current));
}

module.exports = { workspaces };
