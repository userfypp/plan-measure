import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import os from "node:os";
import { generateFixtures } from "./fixtures.mjs";
import { measureSize } from "./size.mjs";
import { pageBrowserBenchmarks } from "./page-browser.mjs";
import {
  recordCsvDialogClose,
  holdIdleCallbacks,
  instrument,
  ready,
  seed,
  calibration,
  measure,
  gesture,
  drag,
} from "./browser.mjs";
import { checkStartup, fpsWarnings } from "./budgets.mjs";
import { closeCsvWorkload, summarizeScenarios, compareBenchmarks } from "./benchmark.mjs";

const root = path.dirname(fileURLToPath(import.meta.url));
const repo = process.env.PLAN_MEASURE_REPO || path.dirname(root);
const capture = process.argv.includes("--capture");
const update = process.argv.includes("--update-baseline");
const strict = process.argv.includes("--strict");
const updatePageBrowserBaseline = process.argv.includes("--update-page-browser-baseline");
const recordPageBrowserBaseline =
  updatePageBrowserBaseline || process.argv.includes("--record-page-browser-baseline");
const pageBrowserOnly = recordPageBrowserBaseline || process.argv.includes("--page-browser-only");
const samples = Number(process.env.PERF_SAMPLES || 5);
const counts = process.env.PERF_COUNT ? [Number(process.env.PERF_COUNT)] : [1000, 5000];
const cpus = process.env.PERF_CPU ? [Number(process.env.PERF_CPU)] : [1, 4];
const partial =
  samples !== 5 || counts.length !== 2 || cpus.length !== 2 || process.env.PERF_SKIP_PDF === "1";
if (capture && (partial || pageBrowserOnly || update || strict || process.env.PERF_URL))
  throw Error("A paired capture requires the full matrix, an owned preview and no other mode");
if (capture && !path.isAbsolute(process.env.PERF_CAPTURE_DIR || ""))
  throw Error("A paired capture requires an absolute PERF_CAPTURE_DIR");
if (update && partial)
  throw Error("The baseline requires the full matrix and five samples; remove the PERF_* filters");
if (
  recordPageBrowserBaseline &&
  (samples !== 5 || cpus.length !== 2 || process.env.PERF_SKIP_PDF === "1")
)
  throw Error(
    "The page browser baseline requires five samples at both CPU rates with PDFs enabled.",
  );
if (!fs.existsSync(path.join(repo, "dist/index.html")))
  throw Error("Run npm run build before the benchmark");
const { chromium } = await import("playwright");
const fixtures = generateFixtures(path.join(root, ".tmp"), {
  large: process.env.PERF_SKIP_PDF !== "1",
});
const results = capture ? process.env.PERF_CAPTURE_DIR : path.join(root, "results");
fs.mkdirSync(results, { recursive: !capture });
const baselineFile = path.join(root, "baseline.json");
const baseline =
  !update && !capture && fs.existsSync(baselineFile)
    ? JSON.parse(fs.readFileSync(baselineFile))
    : null;
const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const sourceCommit = spawnSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" });
if (sourceCommit.status !== 0) throw Error("Could not identify the checkout commit");
const sourceDiff = spawnSync(
  "git",
  ["diff", "HEAD", "--", "src", "package.json", "package-lock.json", "vite.config.ts"],
  { cwd: repo, encoding: "utf8" },
);
if (sourceDiff.status !== 0) throw Error("Could not identify the source diff");
const buildMetrics = measureSize(path.join(repo, "dist"));
const index = fs.readFileSync(path.join(repo, "dist/index.html"));
const environment = {
  sourceCommit: sourceCommit.stdout.trim(),
  sourceDirty: sourceDiff.stdout.length > 0,
  sourceDiffSha256: sha256(sourceDiff.stdout),
  node: process.version,
  platform: process.platform,
  arch: process.arch,
  osRelease: os.release(),
  indexHtmlSha256: sha256(index),
  startupFiles: buildMetrics.startupFiles.map((file) => ({
    file,
    sha256: sha256(fs.readFileSync(path.join(repo, "dist", file))),
  })),
};
const port = Number(process.env.PERF_PORT || 4183);
// The pinned reference predates the rebrand and serves /plan-measure/.
const captureBase = capture && /<script\b[^>]*\bsrc="(\/(?:[\w-]+\/)*)assets\//.exec(index)?.[1];
if (capture && !captureBase) throw Error("Could not identify the Vite build base");
const url = process.env.PERF_URL || `http://127.0.0.1:${port}${captureBase || "/planispan/"}`;
let server;
if (!process.env.PERF_URL) {
  server = spawn(
    process.execPath,
    [
      path.join(repo, "node_modules/vite/bin/vite.js"),
      "preview",
      "--host",
      "127.0.0.1",
      "--port",
      String(port),
      "--strictPort",
    ],
    { cwd: repo, stdio: "pipe" },
  );
  let stderr = "";
  server.stderr.on("data", (data) => {
    stderr += data;
  });
  try {
    for (let attempt = 0; attempt < 60; attempt++) {
      if (server.exitCode !== null) throw Error("Preview exited: " + stderr);
      try {
        const response = await fetch(url);
        if (response.ok && (!capture || Buffer.from(await response.arrayBuffer()).equals(index)))
          break;
      } catch {
        /* server starting */
      }
      if (attempt === 59) throw Error("Preview not available");
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    if (capture) {
      // Check the JS that defines each build too, not just its HTML shell.
      for (const file of [...buildMetrics.startupFiles, ...buildMetrics.viewerFiles]) {
        const response = await fetch(new URL(file, url), { signal: AbortSignal.timeout(5000) });
        const local = fs.readFileSync(path.join(repo, "dist", file));
        if (!response.ok || !Buffer.from(await response.arrayBuffer()).equals(local))
          throw Error(`Preview did not serve the built asset: ${file}`);
      }
    }
  } catch (error) {
    server.kill();
    throw error;
  }
}
const output = {
  schema: 1,
  samples,
  environment,
  createdAt: new Date().toISOString(),
  viewport: { width: 1440, height: 900, dpr: 2 },
  ...(capture && {
    closeCsvWorkload,
    fixtureHashes: {
      control: sha256(fs.readFileSync(fixtures.control)),
      scan: sha256(fs.readFileSync(fixtures.scan)),
    },
  }),
  fixture: {
    seed: 20261009,
    pdfCBytes: fs.existsSync(fixtures.scan) ? fs.statSync(fixtures.scan).size : null,
  },
  rawSamples: [],
  scenarios: [],
};
let browser;
async function context(cpu) {
  const result = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
    acceptDownloads: true,
    serviceWorkers: "block",
  });
  await result.addInitScript(instrument);
  await result.addInitScript(holdIdleCallbacks);
  const page = await result.newPage();
  page.setDefaultTimeout(90000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  const cdp = await result.newCDPSession(page);
  await cdp.send("Performance.enable");
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpu });
  const requests = [];
  const workers = [];
  page.on("request", (request) => requests.push(request.url()));
  page.on("worker", (worker) => workers.push(worker.url()));
  await page.goto(url);
  await page.waitForLoadState("networkidle");
  checkStartup(requests, workers);
  // Right after the load, like the baseline's: later on the same loop runs almost twice as fast.
  const calibrationMs = await calibration(page);
  // PDF.js is the last idle preload: the scenarios must not measure it landing in the background.
  const preloaded = page.waitForResponse((response) => /\/pdf-[^/]+\.js$/.test(response.url()));
  await page.evaluate(() => window.releaseIdleCallbacks());
  await preloaded;
  return { result, page, cdp, errors, calibrationMs };
}
async function record(name, sample, c, action, { fps = false } = {}) {
  const { gestureTiming, ...metrics } = await measure(c.page, c.cdp, action);
  if (!fps) delete metrics.fps;
  if (name.includes("/zoom") && metrics.mountedShapes === 0)
    throw Error("Instrumentation found no mounted shapes");
  const row = {
    name,
    sample,
    calibrationMs: c.calibrationMs,
    metrics,
    gestureTiming,
    persistence: c.persistence,
  };
  output.rawSamples.push(row);
  fs.writeFileSync(path.join(results, "latest.json"), JSON.stringify(output, null, 2));
  console.log(JSON.stringify(row));
}
try {
  browser = await chromium.launch(
    process.env.PERF_BROWSER_CHANNEL ? { channel: process.env.PERF_BROWSER_CHANNEL } : {},
  );
  output.browser = browser.version();
  if (!pageBrowserOnly) {
    for (let sample = 0; sample < samples; sample++)
      for (const cpu of cpus) {
        for (const count of counts) {
          const c = await context(cpu);
          try {
            await c.page
              .locator('input[accept="application/pdf,.pdf"]')
              .setInputFiles(fixtures.control);
            await ready(c.page);
            await c.page.waitForTimeout(1000);
            c.persistence = await seed(c.page, count);
            const name = `M${count}/${cpu}x`;
            await record(name + "/pan", sample, c, () => gesture(c.page, "pan"), { fps: true });
            await c.page.getByRole("button", { name: "Fit page", exact: true }).click();
            await c.page.waitForTimeout(500);
            await record(name + "/zoom", sample, c, () => gesture(c.page, "zoom"), { fps: true });
            await c.page.getByRole("button", { name: "Fit page", exact: true }).click();
            await c.page.waitForTimeout(500);
            await record(name + "/drag", sample, c, () => drag(c.page), { fps: true });
            // Playwright waits for the dialog animation before clicking: measure the export, not it.
            await c.page.addStyleTag({
              content:
                ":root { --dialog-duration-enter: 0ms !important; --dialog-duration-exit: 0ms !important; }",
            });
            await record(name + "/firstCSV", sample, c, async () => {
              // Includes the initial chunk download and opening the dialog; the first real export.
              await c.page.getByRole("button", { name: "Export", exact: true }).click();
              const pending = c.page.waitForEvent("download");
              await c.page.getByRole("button", { name: "Export CSV", exact: true }).click();
              const download = await pending;
              await download.saveAs(path.join(root, ".tmp", "latest.csv"));
              if (fs.statSync(path.join(root, ".tmp", "latest.csv")).size === 0)
                throw Error("Empty CSV");
            });
            const recordClose = (action) => record(name + "/closeCSV", sample, c, action);
            if (capture) await recordCsvDialogClose(c.page, recordClose);
            else {
              // Preserve the single-checkout workload behind the archived macOS timing values.
              await recordClose(async () => {
                await c.page.keyboard.press("Escape");
                await c.page
                  .getByRole("button", { name: "Export CSV", exact: true })
                  .waitFor({ state: "hidden" });
                await c.page.evaluate(
                  () =>
                    new Promise((resolve) =>
                      requestAnimationFrame(() => requestAnimationFrame(resolve)),
                    ),
                );
              });
            }
            await record(name + "/panel", sample, c, async () => {
              await c.page.getByRole("button", { name: /^Workspace module:/ }).click();
              await c.page
                .getByRole("menuitemradio", { name: "Measurements", exact: true })
                .click();
              await c.page
                .locator('[data-measurement-id="perf-0"][data-measurement-control="selection"]')
                .waitFor({ state: "visible" });
              await c.page.evaluate(
                () =>
                  new Promise((resolve) =>
                    requestAnimationFrame(() => requestAnimationFrame(resolve)),
                  ),
              );
            });
            if (c.errors.length) throw Error(c.errors.join("\n"));
          } finally {
            await c.result.close();
          }
        }
        if (process.env.PERF_SKIP_PDF !== "1") {
          const c = await context(cpu);
          try {
            await record(`PDF-C/${cpu}x/open`, sample, c, async () => {
              await c.page
                .locator('input[accept="application/pdf,.pdf"]')
                .setInputFiles(fixtures.scan);
              await ready(c.page);
              await c.page.waitForTimeout(1200);
            });
            if (c.errors.length) throw Error(c.errors.join("\n"));
          } finally {
            await c.result.close();
          }
        }
      }
    output.scenarios = summarizeScenarios(output.rawSamples, baseline, { rawFps: true });
    if (!partial) {
      output.targetWarnings = fpsWarnings(output);
      if (output.targetWarnings.length)
        console.warn(
          "WARNING: absolute zoom minimums not met" +
            (strict ? " (strict mode: failure)" : " (normal mode: non-blocking)") +
            ":\n" +
            output.targetWarnings.join("\n"),
        );
      if (!capture && process.env.GITHUB_STEP_SUMMARY)
        fs.appendFileSync(
          process.env.GITHUB_STEP_SUMMARY,
          `## E2E performance: ${strict ? "strict" : "normal"} mode\n\n${output.targetWarnings.length ? "**Warning: absolute zoom minimums not met.**\n\n" + output.targetWarnings.map((warning) => "- " + warning).join("\n") : "Absolute zoom minimums met."}\n\n`,
        );
    }
    fs.writeFileSync(path.join(results, "latest.json"), JSON.stringify(output, null, 2));
    if (update) {
      // Recording a baseline keeps the warnings; strict mode enforces the minimums.
      fs.writeFileSync(baselineFile, JSON.stringify(output, null, 2) + "\n");
      console.log(
        "Baseline updated explicitly. Review and commit the diff; strict mode keeps the FPS minimums.",
      );
    } else if (capture) console.log("Editor capture complete; a paired comparison is required.");
    else if (partial)
      console.log("Partial diagnostic run: does not compare or update the baseline.");
    else {
      if (!baseline) throw Error("Missing perf/baseline.json: run perf:update-baseline explicitly");
      const failures = compareBenchmarks(output, baseline, { strict });
      if (failures.length) throw Error("Budgets exceeded:\n" + failures.join("\n"));
      console.log("All e2e budgets passed.");
    }
  }
  if (process.env.PERF_SKIP_PDF !== "1")
    await pageBrowserBenchmarks({
      context,
      root,
      results,
      capture,
      fixtures,
      samples,
      cpus,
      environment,
      browser: output.browser,
      recordBaseline: recordPageBrowserBaseline,
      updateBaseline: updatePageBrowserBaseline,
    });
} finally {
  await browser?.close();
  server?.kill("SIGTERM");
}
