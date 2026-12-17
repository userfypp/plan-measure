import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);

// Preview and publication read the checkout. Recovery must use only the
// validated revision, even if today's working tree has different versions.
export async function readReleaseFiles(sha, cwd = process.cwd()) {
  const git = async (...args) => (await exec("git", args, { cwd, encoding: "utf8" })).stdout;
  const read = (path) =>
    sha === undefined ? readFile(join(cwd, path), "utf8") : git("show", `${sha}:${path}`);
  // Revisions before the desktop port had no src-tauri directory. A partial
  // tree or a failed git read is not evidence that a manifest was optional.
  const desktop =
    sha === undefined ||
    (await git("ls-tree", "--name-only", sha, "--", "src-tauri")).trim() !== "";
  const [manifest, pkg, lock, changelog, tauri, cargoToml] = await Promise.all([
    read(".release-please-manifest.json"),
    read("package.json"),
    read("package-lock.json"),
    read("CHANGELOG.md"),
    desktop ? read("src-tauri/tauri.conf.json") : undefined,
    desktop ? read("src-tauri/Cargo.toml") : undefined,
  ]);
  return {
    manifest: JSON.parse(manifest),
    pkg: JSON.parse(pkg),
    lock: JSON.parse(lock),
    changelog,
    ...(desktop ? { tauriConf: JSON.parse(tauri), cargoToml } : {}),
  };
}
