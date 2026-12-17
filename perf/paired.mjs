import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { closeCsvWorkload, compareBenchmarks, summarizeScenarios } from "./benchmark.mjs";
import { fpsWarnings } from "./budgets.mjs";

// Both archived macOS references measured this tree. Don't follow main or a
// mutable tag: that would silently move the target every time CI runs.
const referenceCommit = "6fe54a11583e33e4ee8358fc3d8ed491edbb8511";
const root = path.dirname(fileURLToPath(import.meta.url));
const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const suites = [
  {
    name: "editor",
    result: "latest.json",
    archive: "baseline.json",
    fixtures: ["control", "scan"],
  },
  {
    name: "pages",
    result: "page-browser-latest.json",
    archive: "page-browser-baseline.json",
    fixtures: ["labels", "scan"],
  },
];

function validate(run, suite, shape, sha) {
  const label = `${suite.name} capture at ${sha}`;
  assert.equal(run.schema, 1, `${label}: unsupported schema`);
  assert.equal(run.samples, 5, `${label}: need five samples`);
  assert.equal(run.environment?.sourceCommit, sha, `${label}: wrong source commit`);
  assert.equal(run.environment.sourceDirty, false, `${label}: dirty source`);
  assert.match(
    run.environment.indexHtmlSha256 ?? "",
    /^[a-f0-9]{64}$/,
    `${label}: missing build fingerprint`,
  );
  if (suite.name === "editor") {
    assert.equal(run.closeCsvWorkload, closeCsvWorkload, `${label}: wrong closeCSV workload`);
    assert.deepEqual(
      run.viewport,
      { width: 1440, height: 900, dpr: 2 },
      `${label}: wrong viewport`,
    );
  }
  for (const field of ["node", "platform", "arch", "osRelease"])
    assert.ok(run.environment[field], `${label}: missing ${field}`);
  assert.ok(run.browser, `${label}: missing browser`);
  assert.deepEqual(
    Object.keys(run.fixtureHashes ?? {}).sort(),
    suite.fixtures,
    `${label}: missing fixture fingerprints`,
  );
  for (const hash of Object.values(run.fixtureHashes))
    assert.match(hash, /^[a-f0-9]{64}$/, `${label}: invalid fixture fingerprint`);
  assert.ok(Array.isArray(run.rawSamples), `${label}: missing raw samples`);
  const rows = Map.groupBy(run.rawSamples, (row) => row.name);
  assert.deepEqual(
    [...rows.keys()].sort(),
    [...shape.keys()].sort(),
    `${label}: incomplete scenarios`,
  );
  for (const [name, group] of rows) {
    assert.deepEqual(
      group.map((row) => row.sample).sort(),
      [0, 1, 2, 3, 4],
      `${label}: incomplete or duplicate samples in ${name}`,
    );
    for (const row of group) {
      assert.deepEqual(
        Object.keys(row.metrics).sort(),
        shape.get(name),
        `${label}: incomplete metrics in ${name}`,
      );
      // The in-memory fallback measures painting, not opening a saved project.
      if (suite.name === "editor" && name.startsWith("M"))
        assert.equal(
          row.persistence,
          "IndexedDB + reapertura",
          `${label}: IndexedDB workload missing in ${name}`,
        );
    }
  }
}

function compareSuite(location, suite, candidateCommit, strict) {
  // Archived timing values play no role; their schema specifies exactly which
  // scenarios and metrics cannot disappear from both captures unnoticed.
  const shape = new Map(
    read(path.join(root, suite.archive)).scenarios.map((row) => [
      row.name,
      Object.keys(row.metrics).sort(),
    ]),
  );
  const load = (arm) => read(path.join(location, arm, suite.result));
  const reference = load("reference");
  const candidate = load("candidate");
  validate(reference, suite, shape, referenceCommit);
  validate(candidate, suite, shape, candidateCommit);
  for (const key of ["node", "platform", "arch", "osRelease"])
    assert.equal(
      candidate.environment[key],
      reference.environment[key],
      `${suite.name}: mismatched ${key}`,
    );
  assert.equal(candidate.browser, reference.browser, `${suite.name}: mismatched browser`);
  assert.deepEqual(
    candidate.fixtureHashes,
    reference.fixtureHashes,
    `${suite.name}: mismatched fixtures`,
  );

  const rawFps = suite.name === "editor";
  reference.scenarios = summarizeScenarios(reference.rawSamples, null, { rawFps });
  candidate.scenarios = summarizeScenarios(candidate.rawSamples, reference, { rawFps });
  const warnings = rawFps ? fpsWarnings(candidate) : [];
  const failures = compareBenchmarks(candidate, reference, { strict: strict && rawFps });
  return {
    ...(rawFps && { closeCsvWorkload }),
    reference: reference.scenarios,
    candidate: candidate.scenarios,
    warnings,
    failures,
  };
}

function revision(repo) {
  const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
  assert.equal(git("status", "--porcelain"), "", `Not a clean checkout: ${repo}`);
  assert.ok(fs.existsSync(path.join(repo, "dist/index.html")), `Build the checkout first: ${repo}`);
  return git("rev-parse", "HEAD");
}

function main(args) {
  if (args.length === 1 && args[0] === "--reference-commit") {
    console.log(referenceCommit);
    return;
  }
  if (
    args.length < 1 ||
    args.length > 2 ||
    args[0].startsWith("-") ||
    (args[1] && args[1] !== "--strict")
  )
    throw Error("Usage: npm run perf:e2e:paired -- <built-reference-checkout> [--strict]");
  const repos = {
    reference: fs.realpathSync(args[0]),
    candidate: path.dirname(root),
  };
  assert.notEqual(repos.reference, repos.candidate, "Use a separate reference checkout");
  assert.equal(revision(repos.reference), referenceCommit, "Wrong reference checkout");
  const candidateCommit = revision(repos.candidate);
  for (const key of ["PERF_URL", "PERF_CPU", "PERF_COUNT", "PERF_SKIP_PDF", "PERF_SAMPLES"])
    assert.equal(process.env[key], undefined, `Unset ${key} for a full paired comparison`);

  const results = path.join(root, "results");
  fs.mkdirSync(results, { recursive: true });
  const location = fs.mkdtempSync(path.join(results, "paired-"));
  console.log(`Raw paired captures: ${location}`);
  // Fresh browser processes on one runner, sequentially: neither arm adds
  // resource contention to the other. Only the current harness is executed.
  for (const [arm, repo] of Object.entries(repos)) {
    console.log(`Capturing ${arm}: ${repo}`);
    const run = spawnSync(process.execPath, [path.join(root, "run.mjs"), "--capture"], {
      stdio: "inherit",
      env: { ...process.env, PLAN_MEASURE_REPO: repo, PERF_CAPTURE_DIR: path.join(location, arm) },
    });
    if (run.error) throw run.error;
    if (run.status !== 0) throw Error(`${arm} capture failed (${run.signal ?? run.status})`);
  }
  const report = Object.fromEntries(
    suites.map((suite) => [
      suite.name,
      compareSuite(location, suite, candidateCommit, args[1] === "--strict"),
    ]),
  );
  const order = Object.keys(repos);
  fs.writeFileSync(
    path.join(location, "comparison.json"),
    JSON.stringify({ referenceCommit, candidateCommit, order, suites: report }, null, 2),
  );
  const lines = [
    "## Paired E2E performance",
    `Reference: ${referenceCommit}`,
    `Candidate: ${candidateCommit}`,
    `Order: ${order.join(" then ")}`,
    "",
  ];
  for (const [name, { warnings, failures }] of Object.entries(report)) {
    lines.push(`### ${name}: ${failures.length ? "FAIL" : "PASS"}`);
    for (const line of warnings) lines.push(`- Warning: ${line}`);
    for (const line of failures) lines.push(`- ${line}`);
  }
  console.log(lines.join("\n"));
  if (process.env.GITHUB_STEP_SUMMARY)
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join("\n") + "\n");
  if (Object.values(report).some((suite) => suite.failures.length)) process.exitCode = 1;
}

main(process.argv.slice(2));
