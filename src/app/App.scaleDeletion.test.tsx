// @vitest-environment jsdom
import {
  lifecycleHarness,
  buildSession,
  uniformScale,
  currentSession,
  buttonByLabel,
  scaleToggle,
  dialogButtonByText,
  renderApp,
  chooseScaleMenuAction,
} from "./appInteractionHarness";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SCALE_DELETE_CONFIRMATION_STORAGE_KEY } from "./scaleDeletePreference";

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
