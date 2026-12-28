// Builds a test version (0.1.0-dev.N) and installs it on both sides, WSL and Windows, so they never
// run different ones. Run it from WSL, with the work committed: npm run install-build [-- --dry-run]
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const NEXT = "0.1.0"; // the release the test builds come before
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const { publisher, name } = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const id = `${publisher}.${name}`;

// The versions of the extension that an extensions.json, VS Code's list of what is installed, names
export const installed = (list) => list.filter((e) => e.identifier.id.toLowerCase() === id.toLowerCase()).map((e) => e.version);

// One above every build of the same release seen on either side
export function nextBuild(versions, next = NEXT) {
  const builds = versions.filter((v) => v.startsWith(`${next}-dev.`)).map((v) => Number(v.slice(`${next}-dev.`.length)));
  return `${next}-dev.${Math.max(0, ...builds) + 1}`;
}

function main() {
  const run = (file, args, options = {}) => execFileSync(file, args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], ...options }).trim();
  const windows = (command) => run("cmd.exe", ["/c", command], { cwd: "/mnt/c" });
  const windowsFolder = (variable) => run("wslpath", [windows(`echo %${variable}%`)]);

  const servers = path.join(os.homedir(), ".vscode-server/bin");
  const server = fs.readdirSync(servers).map((commit) => path.join(servers, commit, "bin/code-server")).filter((file) => fs.existsSync(file)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
  if (!server) throw new Error(`no VS Code Server in ${servers}: open a WSL window once`);
  const sides = {
    WSL: path.join(os.homedir(), ".vscode-server/extensions/extensions.json"),
    Windows: path.join(windowsFolder("USERPROFILE"), ".vscode/extensions/extensions.json"),
  };
  const versions = (side) => installed(JSON.parse(fs.readFileSync(sides[side], "utf8")));

  const version = nextBuild(Object.keys(sides).flatMap(versions));
  const commit = run("git", ["log", "-1", "--format=%h %s"]);
  console.log(`${version} from ${run("git", ["branch", "--show-current"])}, ${commit}`);
  if (process.argv.includes("--dry-run")) return;
  if (run("git", ["status", "--porcelain"])) throw new Error("commit first: a build has to match a commit");

  const vsix = path.join(root, `${name}.vsix`);
  // The version goes into the package only: package.json keeps its own
  run("npx", ["--yes", "@vscode/vsce@3", "package", version, "--no-git-tag-version", "--no-update-package-json", "-o", vsix]);
  run(server, ["--install-extension", vsix, "--force"]);
  fs.copyFileSync(vsix, path.join(windowsFolder("LOCALAPPDATA"), "Temp", `${name}.vsix`));
  windows(`code --install-extension %LOCALAPPDATA%\\Temp\\${name}.vsix --force`);

  const missing = Object.keys(sides).filter((side) => !versions(side).includes(version));
  if (missing.length) throw new Error(`${version} is not installed on ${missing.join(" and ")}`);
  console.log("installed on WSL and Windows; reload the VS Code windows to use it");
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  }
}
