import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { readReleaseFiles } from "./release-files.mjs";

const repo = fileURLToPath(new URL("../../", import.meta.url));
// Never inherit Actions credentials, output files, or fetch from GitHub after a guard regresses.
const offline =
  "data:text/javascript," +
  encodeURIComponent('globalThis.fetch=()=>{throw Error("unexpected network request")}');
function cli(name, env = {}, args = []) {
  const result = spawnSync(
    process.execPath,
    ["--import", offline, join(repo, ".github/scripts", name + ".mjs"), ...args],
    {
      cwd: repo,
      encoding: "utf8",
      timeout: 10000,
      env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, ...env },
    },
  );
  assert.ifError(result.error);
  return result;
}
function rejects(name, env, pattern, args) {
  const result = cli(name, env, args);
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stderr, pattern);
}

function temporary(t) {
  const dir = mkdtempSync(join(tmpdir(), "planispan-workflow-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const main = {
  GITHUB_REPOSITORY: "planispan/planispan",
  GITHUB_REF: "refs/heads/main",
  GITHUB_SHA: "0".repeat(40),
  GITHUB_EVENT_NAME: "push",
  GITHUB_RUN_ID: "123",
  GITHUB_RUN_ATTEMPT: "1",
};

test("publication and recovery reject bad run identifiers and a different checkout", () => {
  rejects(
    "publish-release",
    { ...main, GITHUB_EVENT_NAME: "pull_request" },
    /require a push to main/,
  );
  for (const patch of [{ GITHUB_RUN_ID: "" }, { GITHUB_RUN_ATTEMPT: "0" }])
    rejects(
      "publish-release",
      { ...main, ...patch },
      /Expected workflow run and attempt identifiers/,
    );
  rejects("publish-release", main, /Checkout does not match the validated commit/);
  rejects("recover-release", main, /requires a manual dispatch on main/);
  const manual = { ...main, GITHUB_EVENT_NAME: "workflow_dispatch" };
  rejects("recover-release", manual, /Expected the original CI run ID/);
  rejects(
    "recover-release",
    { ...manual, RECOVERY_RUN_ID: "14" },
    /Checkout does not match the recovery workflow commit/,
  );
});

test("Pages and release bump validate credentials, main, repository and modes", () => {
  rejects("plan-pages-deployment", main, /GH_TOKEN is required/);
  const workflow = { ...main, GH_TOKEN: "offline" };
  for (const patch of [{ GITHUB_EVENT_NAME: "pull_request" }, { GITHUB_REF: "refs/heads/draft" }])
    rejects("plan-pages-deployment", { ...workflow, ...patch }, /require a push to main/);
  rejects("release-bump", { ...workflow, GITHUB_REF: "refs/heads/other" }, /chosen on main/, [
    "save",
  ]);
  rejects(
    "release-bump",
    { ...workflow, GITHUB_REPOSITORY: "invalid" },
    /Expected a GitHub repository/,
    ["resolve"],
  );
  rejects(
    "release-bump",
    { ...workflow, RELEASE_BUMP: "unknown" },
    /Expected a release version choice/,
    ["resolve"],
  );
  rejects("release-bump", workflow, /Expected "resolve" or "save"/, ["invalid"]);
  rejects("release-bump", main, /GH_TOKEN is required/, ["save"]);
});

test("automatic bump appends the empty override and keep does not need a write", (t) => {
  const output = join(temporary(t), "output");
  writeFileSync(output, "prior=1\n");
  const env = { ...main, GH_TOKEN: "offline", GITHUB_OUTPUT: output };
  const resolve = cli("release-bump", { ...env, RELEASE_BUMP: "auto" }, ["resolve"]);
  assert.equal(resolve.status, 0, resolve.stderr);
  assert.match(resolve.stdout, /follows Conventional Commits/);
  const save = cli("release-bump", { ...env, RELEASE_BUMP: "keep" }, ["save"]);
  assert.equal(save.status, 0, save.stderr);
  assert.equal(readFileSync(output, "utf8"), "prior=1\nrelease_as=\n");
});

test("preview renders the current changelog offline and only appends successful notes", (t) => {
  const summary = join(temporary(t), "summary");
  writeFileSync(summary, "prior\n");
  const env = { GITHUB_STEP_SUMMARY: summary };
  const result = cli("preview-release-notes", env);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^## Use$/m);
  assert.match(result.stdout, /https:\/\/planispan\.github\.io\/planispan\//);
  rejects("preview-release-notes", env, /Only --with-pull-requests is supported/, ["--write"]);
  rejects("preview-release-notes", env, /GH_TOKEN is required/, ["--with-pull-requests"]);
  assert.equal(
    readFileSync(summary, "utf8"),
    "prior\n# Release notes preview\n\n" + result.stdout.slice(0, -1),
  );
});

test("the React stack distinguishes renderer patch drift from incompatible adapter or type lines", (t) => {
  const lock = join(temporary(t), "package-lock.json");
  const run = (value) => {
    writeFileSync(lock, value);
    return cli("check-react-stack", {}, [lock]);
  };
  const stack = {
    react: "19.2.3",
    "react-dom": "19.2.3",
    "@types/react": "19.2.0",
    "@types/react-dom": "19.2.9",
    "react-konva": "19.2.7",
  };
  const fixture = (versions) =>
    JSON.stringify({
      packages: Object.fromEntries(
        Object.entries(versions).map(([name, version]) => ["node_modules/" + name, { version }]),
      ),
    });
  const res = run(fixture(stack));
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /React stack aligned: react@19\.2\.3/);
  const missing = { ...stack };
  delete missing.react;
  for (const [input, reason] of [
    ["{", /could not read or parse/],
    ['{"packages":[]}', /lockfile structure/],
    [fixture(missing), /react: found no resolved package entry/],
    [fixture({ ...stack, react: null }), /non-empty semantic version/],
    [fixture({ ...stack, react: "^19.2.3" }), /unambiguous semantic version/],
    [fixture({ ...stack, "react-dom": "19.2.4" }), /expected exactly 19\.2\.3/],
    ...["react-konva", "@types/react", "@types/react-dom"].map((name) => [
      fixture({ ...stack, [name]: "19.1.3" }),
      /expected major.minor 19\.2\.x/,
    ]),
  ]) {
    const result = run(input);
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stderr, reason);
  }
  rejects("check-react-stack", {}, /at most one optional/, [lock, lock]);
});

test("release recovery reads the old Git tree and rejects partial desktop manifests", async (t) => {
  const cwd = temporary(t);
  // Never stage fixtures in an index inherited from a developer's Git hook.
  const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot };
  const git = (...args) => execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
  const snapshot = () => {
    git("add", ".");
    return git("write-tree");
  };
  git("init", "--quiet");
  for (const path of [".release-please-manifest.json", "package.json", "package-lock.json"])
    writeFileSync(join(cwd, path), "{}");
  writeFileSync(join(cwd, "CHANGELOG.md"), "old");
  const legacy = snapshot();
  await assert.rejects(() => readReleaseFiles(undefined, cwd), /ENOENT/);

  mkdirSync(join(cwd, "src-tauri"));
  writeFileSync(join(cwd, "src-tauri/tauri.conf.json"), '{"version":"3.0.0"}');
  const partial = snapshot();
  writeFileSync(join(cwd, "src-tauri/Cargo.toml"), '[package]\nversion = "3.0.0"\n');
  const complete = snapshot();
  const original = await readReleaseFiles(undefined, cwd);
  writeFileSync(join(cwd, "CHANGELOG.md"), "new");
  writeFileSync(join(cwd, "src-tauri/tauri.conf.json"), '{"version":"4.0.0"}');

  assert.deepEqual(await readReleaseFiles(complete, cwd), original);
  assert.deepEqual(await readReleaseFiles(legacy, cwd), {
    manifest: {},
    pkg: {},
    lock: {},
    changelog: "old",
  });
  await assert.rejects(() => readReleaseFiles(partial, cwd), /Cargo\.toml/);
});
