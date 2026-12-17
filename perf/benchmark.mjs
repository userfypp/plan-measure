import assert from "node:assert/strict";
import { compareResults, median, relativeTolerance } from "./budgets.mjs";

export const closeCsvWorkload = "dismiss-open-export-v1";

// Both the editor and page-browser suites normalize each sample *before* taking
// medians. Wall times and FPS scale in opposite directions; counts are untouched.
export function summarizeScenarios(samples, baseline, { rawFps = false } = {}) {
  const scenarios = [];
  for (const [name, rows] of Map.groupBy(samples, (row) => row.name)) {
    const calibrationMs = median(rows.map((row) => row.calibrationMs));
    const referenceCalibrationMs =
      baseline?.scenarios.find((row) => row.name === name)?.calibrationMs ?? calibrationMs;
    const keys = Object.keys(rows[0].metrics);
    assert.ok(
      referenceCalibrationMs > 0 && Number.isFinite(referenceCalibrationMs),
      `Invalid reference calibration for ${name}`,
    );
    for (const row of rows) {
      assert.ok(
        row.calibrationMs > 0 && Number.isFinite(row.calibrationMs),
        `Invalid calibration for ${name}`,
      );
      assert.deepEqual(
        Object.keys(row.metrics).sort(),
        [...keys].sort(),
        `Incomplete metrics for ${name}`,
      );
      for (const [key, value] of Object.entries(row.metrics))
        assert.ok(Number.isFinite(value) && value >= 0, `Invalid sample ${name}/${key}`);
    }
    const metrics = {};
    for (const metric of keys) {
      metrics[metric] = median(
        rows.map((row) => {
          const ratio = referenceCalibrationMs / row.calibrationMs;
          return (
            row.metrics[metric] * (metric.endsWith("Ms") ? ratio : metric === "fps" ? 1 / ratio : 1)
          );
        }),
      );
    }
    scenarios.push({
      name,
      calibrationMs,
      referenceCalibrationMs,
      ...(rawFps && metrics.fps !== undefined
        ? { rawMedianFps: median(rows.map((row) => row.metrics.fps)) }
        : {}),
      metrics,
    });
  }
  return scenarios;
}

export function compareBenchmarks(current, baseline, { strict = false, warn = console.warn } = {}) {
  const platform = (run) =>
    `${run.environment?.platform ?? "unknown"}/${run.environment?.arch ?? "unknown"} Chromium ${run.browser ?? "unknown"}`;
  if (platform(current) !== platform(baseline))
    warn(
      `WARNING: benchmark environment differs: baseline ${platform(baseline)}; current ${platform(current)}. All budgets still apply; confirm on a matching runner.`,
    );

  const failures = compareResults(current, baseline, { strict });
  // Faster is good, but a collapse in the measured workload can also mean the
  // renderer or observer missed content. Never accept its disappearance as a win.
  for (const row of current.scenarios) {
    const previous = baseline.scenarios.find((item) => item.name === row.name);
    for (const metric of ["domNodes", "mountedShapes", "maxMountedRows"]) {
      const before = previous.metrics[metric];
      const after = row.metrics[metric];
      if (before > 0 && after === 0)
        failures.push(`${row.name}/${metric}: dropped from ${before} to zero`);
      else if (after < before * (1 - relativeTolerance))
        warn(
          `WARNING: ${row.name}/${metric} dropped from ${before} to ${after}; verify the measured workload.`,
        );
    }
  }
  return failures;
}
