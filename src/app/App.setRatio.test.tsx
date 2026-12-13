// @vitest-environment jsdom
import {
  lifecycleHarness,
  container,
  buildSession,
  uniformScale,
  xyScale,
  currentSession,
  measurementLength,
  buttonByLabel,
  scaleToggle,
  buttonByText,
  dialogButtonByText,
  renderApp,
  twoPageSession,
  chooseScaleMenuAction,
  openSetRatio,
  saveUniformRatio,
  saveXyRatio,
} from "./appInteractionHarness";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { CurrentSession } from "../types/domain";
import { createPageCalibrationFromRatio } from "../features/calibration/ratioCalibration";
import { SCALE_DELETE_CONFIRMATION_STORAGE_KEY } from "./scaleDeletePreference";

describe("App Set ratio impact confirmation", () => {
  it("preserves pending drawing work when a measurement on another page is selected", async () => {
    await renderApp(twoPageSession());
    act(() => buttonByText("Start pending drawing").click());

    expect(container?.querySelector('[data-testid="pending-draft"]')?.textContent).toBe("path:1");
    act(() => buttonByText("Select page 2 measurement").click());

    expect(currentSession().currentPage).toBe(1);
    expect(container?.querySelector('[data-testid="pending-draft"]')?.textContent).toBe("path:1");
    expect(container?.querySelector('[role="alert"]')?.textContent).toBe(
      "Finish or cancel the current measurement or scale workflow before switching pages.",
    );
  });

  it("applies a Uniform ratio immediately when no measurements use the scale", async () => {
    await renderApp(buildSession(uniformScale()));
    openSetRatio("Ground floor");
    saveUniformRatio(60);

    expect(document.querySelector("dialog")).toBeNull();
    expect(currentSession().pages[1]!.calibrations[0]).toEqual({
      id: "target-scale",
      name: "Ground floor",
      ...createPageCalibrationFromRatio({ mode: "uniform", denominator: 60 }),
    });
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
    expect(page.calibrations[0]).toEqual({
      id: "target-scale",
      name: "Ground floor",
      ...createPageCalibrationFromRatio({ mode: "uniform", denominator: 60 }),
    });
    expect(page.measurements[0]!.calibrationId).toBe("target-scale");
    expect(measurementLength(currentSession())).not.toBe(resultBefore);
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
      ...createPageCalibrationFromRatio({ mode: "xy", xDenominator: 80, yDenominator: 40 }),
    });
    expect(page.measurements[0]!.calibrationId).toBe("target-scale");
    expect(measurementLength(currentSession())).not.toBe(resultBefore);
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

describe("App scale deletion", () => {
  beforeEach(() => window.localStorage.removeItem(SCALE_DELETE_CONFIRMATION_STORAGE_KEY));
  afterEach(() => window.localStorage.removeItem(SCALE_DELETE_CONFIRMATION_STORAGE_KEY));

  it("deletes the unused active scale after confirmation and stops asking after Don’t ask again", async () => {
    const initial = buildSession(uniformScale(), { withMeasurement: true, withOtherScale: true });
    await renderApp(initial);
    const scaleIds = () => currentSession().pages[1]!.calibrations.map(({ id }) => id);

    act(() => scaleToggle("Ground floor").click());
    act(() => buttonByLabel("Edit scale Ground floor").click());
    const usedDelete = Array.from(
      document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
    ).find((candidate) => candidate.textContent?.startsWith("Delete"));
    expect(usedDelete?.getAttribute("aria-disabled")).toBe("true");
    act(() => buttonByLabel("Edit scale Ground floor").click());

    act(() => scaleToggle("Other scale").click());
    chooseScaleMenuAction("Other scale", "Delete");
    expect(document.querySelector("dialog")?.textContent).toContain("Delete scale “Other scale”?");
    act(() => dialogButtonByText("Cancel").click());
    expect(scaleIds()).toEqual(["target-scale", "other-scale"]);

    chooseScaleMenuAction("Other scale", "Delete");
    act(() => document.querySelector<HTMLInputElement>('dialog input[type="checkbox"]')?.click());
    act(() => dialogButtonByText("Delete").click());
    expect(scaleIds()).toEqual(["target-scale"]);
    expect(currentSession().pages[1]!.activeCalibrationId).toBe("target-scale");
    expect(document.querySelector('[data-testid="history"]')?.textContent).toBe("true:false");
    expect(window.localStorage.getItem(SCALE_DELETE_CONFIRMATION_STORAGE_KEY)).toBe("false");
    // The confirmation's focus fallback runs in a microtask; focus then moves on to Add scale.
    await act(async () => {});
    expect(document.activeElement).toBe(buttonByLabel("Add scale"));

    act(() => lifecycleHarness.loadSession?.(initial));
    // The restored scale's details stay open: they were the last ones inspected.
    expect(scaleToggle("Other scale").getAttribute("aria-expanded")).toBe("true");
    chooseScaleMenuAction("Other scale", "Delete");
    expect(document.querySelector("dialog")).toBeNull();
    expect(scaleIds()).toEqual(["target-scale"]);
  });
});
