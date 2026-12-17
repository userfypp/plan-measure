import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { PDFDocument, PDFName, decodePDFRawStream } from "pdf-lib";
import { compareBenchmarks, summarizeScenarios } from "./benchmark.mjs";
import { generateFixtures, writeScan } from "./fixtures.mjs";
import { finishPageBrowserRun, pageBrowserFixture } from "./page-browser.mjs";
import { startPreview } from "./preview.mjs";

test("a different server on the preview port is never used as the build", async (t) => {
  const requests = [];
  const other = createServer((request, response) => {
    requests.push(request.url);
    response.end("older preview");
  });
  await new Promise((resolve, reject) => {
    other.once("error", reject);
    other.listen(0, "127.0.0.1", resolve);
  });
  t.after(() => other.close());
  await assert.rejects(async () => {
    const unexpected = await startPreview(other.address().port);
    await unexpected.close();
  }, /already in use|EADDRINUSE/);
  assert.deepEqual(requests, []);
});

function temporary(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "planispan-harness-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function run(cwd, script, args = [], overrides = {}) {
  const result = spawnSync(process.execPath, [script, ...args], {
    cwd,
    env: {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      HOME: cwd,
      npm_config_offline: "true",
      ...overrides,
    },
    encoding: "utf8",
    timeout: 30000,
  });
  assert.ifError(result.error);
  return result;
}

test("run rejects partial baseline writes before starting a browser or generating fixtures", (t) => {
  const dir = temporary(t);
  const cli = (args, env) =>
    run(dir, fileURLToPath(new URL("./run.mjs", import.meta.url)), args, {
      PLAN_MEASURE_REPO: dir,
      ...env,
    });
  for (const filter of [
    { PERF_COUNT: "1" },
    { PERF_CPU: "4" },
    { PERF_SAMPLES: "4" },
    { PERF_SKIP_PDF: "1" },
  ]) {
    const result = cli(["--update-baseline"], filter);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /requires the full matrix and five samples/);
  }
  for (const flag of ["--record-page-browser-baseline", "--update-page-browser-baseline"]) {
    const result = cli([flag], { PERF_SKIP_PDF: "1" });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /both CPU rates with PDFs enabled/);
  }
  assert.match(cli([]).stderr, /Run npm run build before the benchmark/);
  for (const [args, env] of [
    [["--capture", "--update-baseline"], {}],
    [["--capture", "--update-page-browser-baseline"], {}],
    [["--capture", "--page-browser-only"], {}],
    [["--capture"], { PERF_SAMPLES: "4" }],
    [["--capture"], { PERF_URL: "https://example.com/" }],
  ])
    assert.match(
      cli(args, env).stderr,
      /requires the full matrix, an owned preview and no other mode/,
    );
  assert.match(cli(["--capture"]).stderr, /requires an absolute PERF_CAPTURE_DIR/);
});

test("paired CLI distinguishes a regression from a mismatched or incomplete capture", (t) => {
  const dir = temporary(t);
  const candidate = path.join(dir, "candidate");
  const reference = path.join(dir, "reference");
  for (const repo of [candidate, reference]) {
    fs.mkdirSync(path.join(repo, "dist"), { recursive: true });
    const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
    git("init", "-q");
    fs.writeFileSync(path.join(repo, "id"), repo === candidate ? "candidate" : "reference");
    fs.writeFileSync(path.join(repo, ".gitignore"), "/dist/\n/perf/results/\n");
    fs.writeFileSync(path.join(repo, "dist/index.html"), "<!doctype html>");
    git("add", ".");
    git("-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", "fixture");
  }
  const ref = execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: reference,
    encoding: "utf8",
  }).trim();
  const perf = path.join(candidate, "perf");
  fs.mkdirSync(perf);
  for (const file of [
    "benchmark.mjs",
    "budgets.mjs",
    "size-budget.json",
    "baseline.json",
    "page-browser-baseline.json",
  ])
    fs.copyFileSync(new URL(file, import.meta.url), path.join(perf, file));
  const pinned = run(candidate, fileURLToPath(new URL("paired.mjs", import.meta.url)), [
    "--reference-commit",
  ]);
  assert.equal(pinned.status, 0, pinned.stderr);
  const originals = ["baseline.json", "page-browser-baseline.json"].map((file) => [
    file,
    fs.readFileSync(path.join(perf, file)),
  ]);
  for (const [, bytes] of originals)
    assert.equal(JSON.parse(bytes).environment.sourceCommit, pinned.stdout.trim());
  const script = fs.readFileSync(new URL("paired.mjs", import.meta.url), "utf8");
  fs.writeFileSync(path.join(perf, "paired.mjs"), script.replace(pinned.stdout.trim(), ref));
  // Stub the measurement worker at the subprocess boundary, not the actual
  // comparison, archive shape, checkout validation or chosen CLI exit code.
  fs.writeFileSync(
    path.join(perf, "run.mjs"),
    `
    import assert from "node:assert/strict";
    import fs from "node:fs";
import { createServer } from "node:http";
    import path from "node:path";
    import { execFileSync } from "node:child_process";
    assert.deepEqual(process.argv.slice(2), ["--capture"]);
    const cwd = process.env.PLAN_MEASURE_REPO;
    const dir = process.env.PERF_CAPTURE_DIR;
    const candidate = path.basename(cwd) === "candidate";
    const variant = candidate ? process.env.TEST_VARIANT : "";
    fs.mkdirSync(dir);
    for (const [archive, result, fixtures] of [
      ["baseline.json", "latest.json", ["control", "scan"]],
      ["page-browser-baseline.json", "page-browser-latest.json", ["labels", "scan"]],
    ]) {
      const { scenarios } = JSON.parse(fs.readFileSync(new URL(archive, import.meta.url)));
      const output = {
        schema: 1, samples: 5,
        closeCsvWorkload: variant === "legacy-close" ? undefined : "dismiss-open-export-v1",
        environment: {
          sourceCommit: execFileSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf8" }).trim(),
          sourceDirty: false, node: "node", platform: "linux", arch: "x64", osRelease: "test",
          indexHtmlSha256: "0".repeat(64),
        },
        viewport: { width: 1440, height: 900, dpr: 2 },
        browser: variant === "browser" ? "other" : "chrome",
        fixtureHashes: Object.fromEntries(fixtures.map((name) => [name, (variant === "fixture" ? "1" : "0").repeat(64)])),
        rawSamples: scenarios.flatMap(({ name, metrics }) =>
          Array.from({ length: 5 }, (_, sample) => ({
            name, sample, calibrationMs: 5, persistence: "IndexedDB + reapertura",
            metrics: { ...metrics, elapsedMs: variant === "slowdown" ? 150 : 100 },
          })),
        ),
      };
      if (variant === "incomplete") output.rawSamples.pop();
      fs.writeFileSync(path.join(dir, result), JSON.stringify(output));
    }
  `,
  );
  execFileSync("git", ["add", "perf"], { cwd: candidate });
  execFileSync(
    "git",
    ["-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", "harness"],
    { cwd: candidate },
  );
  const paired = (TEST_VARIANT) => run(candidate, "perf/paired.mjs", [reference], { TEST_VARIANT });
  const pass = paired("identity");
  assert.equal(pass.status, 0, pass.stderr);
  assert.match(pass.stdout, /editor: PASS[\s\S]*pages: PASS/);
  const slow = paired("slowdown");
  assert.equal(slow.status, 1, slow.stderr);
  assert.match(slow.stdout, /editor: FAIL[\s\S]*elapsedMs: 150\.00 > 100\.00[\s\S]*pages: FAIL/);
  for (const [variant, message] of [
    ["legacy-close", /wrong closeCSV workload/],
    ["browser", /mismatched browser/],
    ["fixture", /mismatched fixtures/],
    ["incomplete", /incomplete or duplicate samples/],
  ]) {
    const bad = paired(variant);
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, message);
    assert.doesNotMatch(bad.stdout, /: PASS/);
  }
  for (const [file, bytes] of originals)
    assert.deepEqual(fs.readFileSync(path.join(perf, file)), bytes);
});

test("per-sample calibration scales durations and FPS oppositely but not counts or raw FPS", () => {
  const samples = [1, 2, 4].map((calibrationMs, i) => ({
    name: "pan",
    calibrationMs,
    metrics: { elapsedMs: [20, 10, 40][i], fps: [10, 30, 20][i], domNodes: [12, 10, 11][i] },
  }));
  const baseline = { scenarios: [{ name: "pan", calibrationMs: 1 }] };
  assert.deepEqual(summarizeScenarios(samples, baseline, { rawFps: true }), [
    {
      name: "pan",
      calibrationMs: 2,
      referenceCalibrationMs: 1,
      rawMedianFps: 20,
      metrics: { elapsedMs: 10, fps: 60, domNodes: 11 },
    },
  ]);
  assert.deepEqual(summarizeScenarios(samples, null)[0].metrics, {
    elapsedMs: 20,
    fps: 30,
    domNodes: 11,
  });
  const bad = structuredClone(samples);
  bad[1].metrics.domNodes = -1;
  assert.throws(() => summarizeScenarios(bad, baseline), /Invalid sample pan\/domNodes/);
  delete bad[1].metrics.domNodes;
  assert.throws(() => summarizeScenarios(bad, baseline), /Incomplete metrics for pan/);
  bad[1].calibrationMs = 0;
  assert.throws(() => summarizeScenarios(bad, baseline), /Invalid calibration for pan/);
});

test("the editor baseline replays exactly from its raw samples", () => {
  const baseline = JSON.parse(fs.readFileSync(new URL("./baseline.json", import.meta.url)));
  assert.deepEqual(
    summarizeScenarios(baseline.rawSamples, baseline, { rawFps: true }),
    baseline.scenarios,
  );
});

test("page browser recording and replacement replay at their own calibration", (t) => {
  const root = temporary(t);
  fs.mkdirSync(path.join(root, "results"));
  const file = path.join(root, "page-browser-baseline.json");
  const { scenarios } = JSON.parse(
    fs.readFileSync(new URL("./page-browser-baseline.json", import.meta.url)),
  );
  const run = (scale, options = {}, slowdown = 1) => {
    const rawSamples = scenarios.flatMap(({ name, metrics }) =>
      Array.from({ length: 5 }, (_, sample) => ({
        name,
        sample,
        calibrationMs: 5 * scale,
        metrics: {
          ...metrics,
          maxPauseMs: 16 * scale,
          elapsedMs: 100 * scale * slowdown,
          ...("fps" in metrics ? { fps: 60 / scale } : {}),
        },
      })),
    );
    return finishPageBrowserRun({
      root,
      cpus: [1, 4],
      output: { schema: 1, samples: 5, rawSamples },
      ...options,
    });
  };
  run(1, { recordBaseline: true });
  const initial = fs.readFileSync(file, "utf8");
  assert.deepEqual(run(1).scenarios, JSON.parse(initial).scenarios);
  assert.throws(() => run(2, { recordBaseline: true }), /baseline already exists/);
  assert.equal(fs.readFileSync(file, "utf8"), initial);

  // The update flag also sets recordBaseline in run.mjs. A twice-as-slow
  // machine must not store timings in the previous machine's units.
  run(2, { recordBaseline: true, updateBaseline: true });
  const updated = fs.readFileSync(file, "utf8");
  assert.deepEqual(run(2).scenarios, JSON.parse(updated).scenarios);
  for (const row of run(1).scenarios) {
    assert.equal(row.referenceCalibrationMs, 10);
    assert.equal(row.metrics.elapsedMs, 200);
    if ("fps" in row.metrics) assert.equal(row.metrics.fps, 30);
  }
  assert.throws(
    () => run(2, {}, 1.5),
    /Page browser budgets failed:[\s\S]*elapsedMs: 300\.00 > 200\.00/,
  );
  assert.equal(fs.readFileSync(file, "utf8"), updated);
});

test("a platform mismatch is explicit and never suppresses relative or strict failures", () => {
  const baseline = {
    environment: { platform: "darwin", arch: "arm64" },
    browser: "145.0",
    schema: 1,
    samples: 5,
    scenarios: [
      {
        name: "M1000/4x/zoom",
        metrics: { fps: 100, elapsedMs: 100, mountedShapes: 100 },
        rawMedianFps: 100,
      },
    ],
  };
  const warnings = [];
  const check = (run) =>
    compareBenchmarks(run, baseline, { strict: true, warn: (line) => warnings.push(line) });
  assert.deepEqual(check(baseline), []);
  assert.deepEqual(warnings, []);
  const linux = structuredClone(baseline);
  linux.environment = { platform: "linux", arch: "x64" };
  linux.browser = "146.0";
  const row = linux.scenarios[0];
  row.metrics = { fps: 70, elapsedMs: 130, mountedShapes: 70 };
  assert.deepEqual(check(linux), []);
  assert.deepEqual(warnings, [
    "WARNING: benchmark environment differs: baseline darwin/arm64 Chromium 145.0; current linux/x64 Chromium 146.0. All budgets still apply; confirm on a matching runner.",
  ]);
  row.metrics = { fps: 69, elapsedMs: 131, mountedShapes: 69 };
  row.rawMedianFps = 29;
  assert.deepEqual(check(linux), [
    "M1000/4x/zoom/elapsedMs: 131.00 > 100.00 +30 %",
    "M1000/4x/zoom/fps: drop of more than 30 %",
    "M1000/4x/zoom/raw fps: 29.00 < target 30",
  ]);
  assert.match(warnings.at(-1), /mountedShapes dropped from 100 to 69/);
  row.metrics.mountedShapes = 0;
  assert.ok(check(linux).includes("M1000/4x/zoom/mountedShapes: dropped from 100 to zero"));
});

test("size-diff builds a local base, detects untracked tooling and cleans up even on failure", (t) => {
  const dir = temporary(t);
  const git = (...args) =>
    execFileSync("git", args, {
      cwd: dir,
      encoding: "utf8",
      env: { PATH: process.env.PATH, HOME: dir, SystemRoot: process.env.SystemRoot },
    }).trim();
  const write = (file, content) => fs.writeFileSync(path.join(dir, file), content);
  const commit = () => {
    git("add", "perf", "package.json", "build.mjs");
    git(
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.invalid",
      "commit",
      "-qm",
      "fixture",
    );
  };
  git("init", "-q");
  fs.mkdirSync(path.join(dir, "perf"));
  for (const file of ["size-diff.mjs", "size.mjs", "budgets.mjs", "size-budget.json"])
    fs.copyFileSync(new URL(file, import.meta.url), path.join(dir, "perf", file));
  fs.mkdirSync(path.join(dir, "node_modules"));
  write("node_modules/marker", "unchanged");
  write(
    "package.json",
    JSON.stringify({ name: "local-fixture", private: true, scripts: { build: "node build.mjs" } }),
  );
  write(
    "build.mjs",
    `import fs from "node:fs";
import { createServer } from "node:http";
    fs.mkdirSync("dist/assets", {recursive:true});
    fs.writeFileSync("dist/index.html", '<script type="module" src="/assets/index.js"></script>');
    fs.writeFileSync("dist/assets/index.js", "export const app=1");
    fs.writeFileSync("dist/assets/PdfViewer-ABCD.js", "export const viewer=1");`,
  );
  commit();
  const check = (...args) => run(dir, "perf/size-diff.mjs", args);
  assert.match(check().stderr, /Specify the base revision/);
  assert.match(check("--base", "HEAD").stderr, /Missing dist/);
  assert.equal(run(dir, "build.mjs").status, 0);
  const worktrees = git("worktree", "list", "--porcelain");
  const pass = check("--base", "HEAD");
  assert.equal(pass.status, 0, pass.stderr);
  assert.match(pass.stdout, /\*\*Pass\.\*\*/);
  assert.equal(git("worktree", "list", "--porcelain"), worktrees);
  fs.mkdirSync(path.join(dir, ".github/workflows"), { recursive: true });
  write(".github/workflows/performance.yml", "name: example\n");
  const fail = check("--base", "HEAD");
  assert.equal(fail.status, 1);
  assert.match(fail.stdout, /performance\.yml.*changes how size is measured/);
  write("build.mjs", 'throw Error("base build failed")');
  commit();
  const before = git("worktree", "list", "--porcelain");
  const broken = check("--base", "HEAD");
  assert.equal(broken.status, 1);
  assert.match(broken.stderr, /base build failed/);
  assert.equal(git("worktree", "list", "--porcelain"), before);
  assert.equal(fs.readFileSync(path.join(dir, "node_modules/marker"), "utf8"), "unchanged");
});

test("control and labelled fixtures open, preserve page order and have valid byte offsets", async (t) => {
  const dir = temporary(t);
  const { control, scan } = generateFixtures(dir, { large: false });
  assert.equal(fs.existsSync(scan), false);
  const labels = pageBrowserFixture(dir);
  for (const [file, count] of [
    [control, 1],
    [labels, 120],
  ]) {
    const bytes = fs.readFileSync(file);
    const text = bytes.toString("latin1");
    const start = Number(text.match(/startxref\n(\d+)\n%%EOF/)[1]);
    const [xref, size, , ...entries] = text.slice(start).split("\n");
    assert.equal(xref, "xref");
    const objects = Number(size.split(" ")[1]) - 1;
    for (const [i, entry] of entries.slice(0, objects).entries())
      assert.ok(text.startsWith(`${i + 1} 0 obj\n`, Number(entry.slice(0, 10))));
    const document = await PDFDocument.load(bytes);
    assert.equal(document.getPageCount(), count);
    const streams = document
      .getPages()
      .map((page) => Buffer.from(page.node.Contents().getContents()).toString());
    if (file === control) {
      assert.equal(streams[0].match(/ l S\n/g).length, 50);
      assert.equal(streams[0].match(/\(WALL \d+ 1:100\) Tj/g).length, 1500);
    } else {
      assert.match(
        text,
        /0 << \/S \/r >> 4 << \/S \/D \/P \(Plan-\) \/St 1 >> 64 << \/S \/D \/St 1 >>/,
      );
      streams.forEach((value, i) => assert.ok(value.includes(`(Page ${i + 1}) Tj`)));
    }
  }
});

test("a small scan decodes with the same filters and repeatable grayscale pattern as the A0 fixture", async (t) => {
  const dir = temporary(t);
  const file = path.join(dir, "scan.pdf");
  writeScan(file, 1024, 769);
  const bytes = fs.readFileSync(file);
  writeScan(file, 1024, 769);
  assert.deepEqual(fs.readFileSync(file), bytes);
  const document = await PDFDocument.load(bytes);
  const page = document.getPage(0);
  assert.deepEqual(page.getSize(), { width: 2383.937, height: 3370.394 });
  const image = page.node.Resources().lookup(PDFName.of("XObject")).lookup(PDFName.of("Im0"));
  const pixels = decodePDFRawStream(image).decode();
  assert.equal(pixels.length, 1024 * 769);
  assert.equal(pixels[0], 30);
  assert.deepEqual(
    [...new Set(pixels)].sort((a, b) => a - b),
    [30, ...Array.from({ length: 16 }, (_, i) => 240 + i)],
  );
});
