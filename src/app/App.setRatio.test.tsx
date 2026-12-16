// @vitest-environment jsdom
import {
  lifecycleHarness,
  buildSession,
  uniformScale,
  xyScale,
  currentSession,
  measurementLength,
  scaleToggle,
  dialogButtonByText,
  renderApp,
  chooseScaleMenuAction,
  openSetRatio,
  saveUniformRatio,
  saveXyRatio,
} from "./appInteractionHarness";
import { act } from "react";
import { describe, expect, it } from "vitest";
import type { CurrentSession } from "../types/domain";
// This fixture spans one inch horizontally and half an inch vertically (72 PDF units/in).
const reference60 = {
  id: "target-scale",
  name: "Ground floor",
  mode: "uniform",
  start: { x: 0, y: 0 },
  end: { x: 72, y: 0 },
  referenceDistanceMm: 60 * 25.4,
};

describe("App Set ratio impact confirmation", () => {
  it("applies a Uniform ratio immediately when no measurements use the scale", async () => {
    await renderApp(buildSession(uniformScale()));
    openSetRatio("Ground floor");
    saveUniformRatio(60);

    expect(document.querySelector("dialog")).toBeNull();
    expect(currentSession().pages[1]!.calibrations[0]).toEqual(reference60);
  });

  it("does not recalibrate before confirmation and Cancel preserves calibration and results", async () => {
    const initial = buildSession(uniformScale(), { withMeasurement: true });
    const calibrationBefore = initial.pages[1]!.calibrations[0]!;
    const resultBefore = measurementLength(initial);
    await renderApp(initial);

    openSetRatio("Ground floor");
    saveUniformRatio(60);

    expect(currentSession().pages[1]!.calibrations[0]).toEqual(calibrationBefore);
    expect(measurementLength(currentSession())).toBe(resultBefore);
    expect(document.querySelector("dialog")?.textContent).toContain(
      "1 measurement uses this scale. Their values will be recalculated using the new ratio.",
    );

    act(() => dialogButtonByText("Cancel").click());

    expect(currentSession().pages[1]!.calibrations[0]).toEqual(calibrationBefore);
    expect(measurementLength(currentSession())).toBe(resultBefore);
    expect(document.querySelector("dialog")).toBeNull();
  });

  it("confirms a Uniform ratio in place and updates linked measurement results", async () => {
    const initial = buildSession(uniformScale(), { withMeasurement: true });
    const resultBefore = measurementLength(initial);
    await renderApp(initial);

    openSetRatio("Ground floor");
    saveUniformRatio(60);
    act(() => dialogButtonByText("Set ratio").click());

    const page = currentSession().pages[1]!;
    expect(page.calibrations[0]).toEqual(reference60);
    expect(page.measurements[0]!.calibrationId).toBe("target-scale");
    expect(resultBefore).toBeCloseTo(Math.hypot(50, 25) * 25.4, 8);
    expect(measurementLength(currentSession())).toBeCloseTo(Math.hypot(60, 30) * 25.4, 8);
  });

  it("uses the same confirmation policy for X/Y ratios", async () => {
    const initial = buildSession(xyScale(), { withMeasurement: true });
    const resultBefore = measurementLength(initial);
    await renderApp(initial);

    openSetRatio("Survey correction");
    saveXyRatio(80, 40);

    expect(currentSession().pages[1]!.calibrations[0]).toEqual(initial.pages[1]!.calibrations[0]);
    expect(document.querySelector("dialog")?.textContent).toContain(
      "1 measurement uses this scale",
    );
    act(() => dialogButtonByText("Set ratio").click());

    const page = currentSession().pages[1]!;
    expect(page.calibrations[0]).toEqual({
      id: "target-scale",
      name: "Survey correction",
      mode: "xy",
      xReference: { start: { x: 0, y: 0 }, end: { x: 72, y: 0 }, referenceDistanceMm: 80 * 25.4 },
      yReference: { start: { x: 0, y: 0 }, end: { x: 0, y: 72 }, referenceDistanceMm: 40 * 25.4 },
    });
    expect(page.measurements[0]!.calibrationId).toBe("target-scale");
    expect(resultBefore).toBeCloseTo(Math.hypot(70, 15) * 25.4, 8);
    expect(measurementLength(currentSession())).toBeCloseTo(Math.hypot(80, 20) * 25.4, 8);
  });

  it("fails safely if the pending target disappears before confirmation", async () => {
    const initial = buildSession(uniformScale(), { withMeasurement: true, withOtherScale: true });
    await renderApp(initial);
    const otherBefore = initial.pages[1]!.calibrations.find(
      (calibration) => calibration.id === "other-scale",
    )!;

    act(() => scaleToggle("Ground floor").click());
    chooseScaleMenuAction("Ground floor", "Set ratio");
    saveUniformRatio(60);

    const staleSession: CurrentSession = {
      ...currentSession(),
      pages: {
        ...currentSession().pages,
        1: {
          ...currentSession().pages[1]!,
          calibrations: currentSession().pages[1]!.calibrations.filter(
            (calibration) => calibration.id !== "target-scale",
          ),
          activeCalibrationId: "other-scale",
          measurements: [],
        },
      },
    };
    act(() => lifecycleHarness.loadSession?.(staleSession));
    act(() => dialogButtonByText("Set ratio").click());

    const page = currentSession().pages[1]!;
    expect(page.calibrations).toEqual([otherBefore]);
    expect(page.calibrations[0]).toEqual(otherBefore);
    expect(document.querySelector('[role="alert"]')?.textContent).toContain(
      "The scale to update is no longer available.",
    );
  });
});
