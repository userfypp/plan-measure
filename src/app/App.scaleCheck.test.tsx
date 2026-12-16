// @vitest-environment jsdom
import {
  lifecycleHarness,
  container,
  buildSession,
  uniformScale,
  xyScale,
  currentSession,
  buttonByLabel,
  scaleToggle,
  buttonByText,
  setInputValue,
  renderApp,
} from "./appInteractionHarness";
import { chooseSelectOption } from "../components/ui/selectTestUtils";
import { act } from "react";
import { describe, expect, it } from "vitest";
import type { CurrentSession } from "../types/domain";

describe("App scale check", () => {
  async function startCheck(initial: CurrentSession) {
    await renderApp(initial);
    lifecycleHarness.autosave.mockClear();
    const name = initial.pages[1]!.calibrations[0]!.name;
    if (initial.pages[1]!.activeCalibrationId !== initial.pages[1]!.calibrations[0]!.id)
      act(() => scaleToggle(name).click());
    await act(async () => {
      buttonByLabel(`Check scale ${name}`).click();
      await import("../features/calibration/ScaleCheckPanel");
    });
  }
  function submitDistance(value: string) {
    setInputValue(document.querySelector<HTMLInputElement>("#calibration-distance")!, value);
    act(() =>
      document
        .querySelector("form")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
    );
  }
  it.each([uniformScale(), xyScale()])(
    "checks $mode without changing session, history, autosave or measurement renders",
    async (scale) => {
      const initial = buildSession(scale, { withMeasurement: true });
      const before = structuredClone(initial);
      await startCheck(initial);
      const persisted = currentSession();
      act(() => buttonByText("Mark check points").click());
      expect(document.querySelector("dialog")?.textContent).toContain("Check scale");
      const renders = lifecycleHarness.measurementRenders.mock.calls.length;
      submitDistance("1");
      expect(lifecycleHarness.measurementRenders).toHaveBeenCalledTimes(renders);
      const status = document.querySelector('[role="status"][aria-live="polite"]');
      // The marked span is (10, 20) PDF points at 1:50 or X 1:70, Y 1:30.
      // One point on paper is 25.4 / 72 mm. Compare with a known metre.
      const [measured, difference, percentage] =
        scale.mode === "uniform"
          ? ["0.39 m", "−0.61 m", "−60.56%"]
          : ["0.33 m", "−0.67 m", "−67.48%"];
      const values = document.querySelectorAll(
        `[role="group"][aria-label="Scale check: ${scale.name}"] dd`,
      );
      expect(Array.from(values, (item) => item.textContent)).toEqual([
        measured,
        "1.00 m",
        difference,
        percentage,
      ]);
      expect(status?.textContent).toBe(
        `Measured distance: ${measured}. Real distance: 1.00 m. Difference (measured − real): ${difference}. Percentage difference (relative to real): ${percentage}`,
      );
      expect(status?.getAttribute("aria-atomic")).toBe("true");
      expect(
        document.querySelector('[data-layout-slot="scale-check-interaction-shield"]'),
      ).toBeNull();
      expect(document.querySelector("dialog")).toBeNull();
      expect(
        document.querySelector(`[role="group"][aria-label="Scale check: ${scale.name}"]`),
      ).not.toBeNull();
      expect(currentSession()).toEqual(before);
      expect(currentSession()).toBe(persisted);
      expect(container!.querySelector('[data-testid="history"]')!.textContent).toBe("false:false");
      expect(lifecycleHarness.autosave).not.toHaveBeenCalled();
      act(() => buttonByText("Dismiss").click());
      expect(
        document.querySelector(`[role="group"][aria-label="Scale check: ${scale.name}"]`),
      ).toBeNull();
      expect(currentSession()).toBe(persisted);
      expect(lifecycleHarness.autosave).not.toHaveBeenCalled();
    },
  );
  it.each(["mm", "cm", "m", "in", "ft", "ft-in"])(
    "uses the calibration parser for %s input",
    async (unit) => {
      const initial = buildSession(uniformScale());
      initial.settings.displayUnit = "mm";
      await startCheck(initial);
      expect(
        document.querySelector('[data-layout-slot="scale-check-interaction-shield"]'),
      ).toBeNull();
      expect(document.querySelector('[role="status"][aria-live="polite"]')?.textContent).toBe("");
      act(() => buttonByText("Mark check points").click());
      expect(
        document.querySelector('[data-layout-slot="scale-check-interaction-shield"]'),
      ).not.toBeNull();
      const select = document.querySelector<HTMLButtonElement>(
        'button[aria-label="Calibration unit"]',
      )!;
      chooseSelectOption(
        select,
        {
          mm: "Millimetres",
          cm: "Centimetres",
          m: "Metres",
          in: "Inches",
          ft: "Feet",
          "ft-in": "Feet & inches",
        }[unit as string]!,
      );
      if (unit === "ft-in") {
        setInputValue(document.querySelector<HTMLInputElement>("#calibration-feet")!, "1");
        setInputValue(document.querySelector<HTMLInputElement>("#calibration-inches")!, "6");
        act(() =>
          document
            .querySelector("form")!
            .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
        );
      } else submitDistance("1.5");
      // Literal conversions for 1.5 of the selected unit (1 ft 6 in for structured input).
      const real = {
        mm: "1.50 mm",
        cm: "15.00 mm",
        m: "1500.00 mm",
        in: "38.10 mm",
        ft: "457.20 mm",
        "ft-in": "457.20 mm",
      }[unit as string]!;
      expect(document.querySelector('[role="status"][aria-live="polite"]')?.textContent).toContain(
        `Real distance: ${real}`,
      );
    },
  );
  it("clears a pending check when another tool is selected", async () => {
    await startCheck(buildSession(uniformScale()));
    act(() => buttonByText("Choose hand tool").click());
    expect(document.querySelector('[aria-label="Check scale controls"]')).toBeNull();
    expect(lifecycleHarness.autosave).not.toHaveBeenCalled();
  });
  it("handles Escape before the deferred panel can mount", async () => {
    await renderApp(buildSession(uniformScale()));
    lifecycleHarness.autosave.mockClear();
    act(() => {
      buttonByLabel("Check scale Ground floor").click();
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    await act(async () => {
      await import("../features/calibration/ScaleCheckPanel");
    });
    expect(document.querySelector('[aria-label="Check scale controls"]')).toBeNull();
    expect(document.querySelector("dialog")).toBeNull();
    expect(lifecycleHarness.autosave).not.toHaveBeenCalled();
  });
  it("does not create history when completing a check", async () => {
    await startCheck(buildSession(uniformScale(), { withMeasurement: true }));
    act(() => buttonByText("Mark check points").click());
    submitDistance("1");
    expect(container!.querySelector('[data-testid="history"]')!.textContent).toBe("false:false");
  });
  it("does not consume Escape needed by the viewer to cancel a measurement drag", async () => {
    await startCheck(buildSession(uniformScale(), { withMeasurement: true }));
    act(() => buttonByText("Mark check points").click());
    submitDistance("1");
    const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    act(() => window.dispatchEvent(escape));
    expect(escape.defaultPrevented).toBe(false);
    expect(
      document.querySelector('[role="group"][aria-label="Scale check: Ground floor"]'),
    ).toBeNull();
    expect(lifecycleHarness.autosave).not.toHaveBeenCalled();
  });
  it("does not enqueue autosave when completing a check", async () => {
    await startCheck(buildSession(uniformScale(), { withMeasurement: true }));
    act(() => buttonByText("Mark check points").click());
    submitDistance("1");
    expect(lifecycleHarness.autosave).not.toHaveBeenCalled();
  });
  it.each(["0", "-1", "text"])(
    "rejects a fresh invalid distance of %s before reporting a result",
    async (value) => {
      await startCheck(buildSession(uniformScale()));
      act(() => buttonByText("Mark check points").click());
      const dialog = document.querySelector("dialog")!;
      expect(dialog.querySelector('[role="alert"]')).toBeNull();
      submitDistance(value);
      expect(dialog.open).toBe(true);
      expect(dialog.querySelector('[role="alert"]')?.textContent).toContain(
        "Enter a distance greater than zero.",
      );
      expect(lifecycleHarness.autosave).not.toHaveBeenCalled();
    },
  );

  it("validates the shared input and cancels both marking and the result with Escape", async () => {
    const initial = buildSession(uniformScale());
    await startCheck(initial);
    act(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(document.querySelector('[aria-label="Check scale controls"]')).toBeNull();
    await act(async () => buttonByLabel("Check scale Ground floor").click());
    act(() => buttonByText("Mark check points").click());
    submitDistance("1e308");
    expect(document.querySelector('[role="alert"]')?.textContent).toContain(
      "Enter a valid distance that is not excessively large.",
    );
    submitDistance("1e-300");
    const result = () =>
      document.querySelector('[role="group"][aria-label="Scale check: Ground floor"]');
    expect(result()?.textContent).toContain("Unavailable:");
    act(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(result()).toBeNull();
    expect(
      document.querySelector('[role="status"][aria-live="polite"]')?.textContent,
    ).not.toContain("Unavailable:");
    expect(lifecycleHarness.autosave).not.toHaveBeenCalled();
  });
  it.each(["page", "scale", "project"])("clears a result on %s changes", async (change) => {
    const initial = buildSession(uniformScale(), { withOtherScale: true });
    initial.pages[1]!.activeCalibrationId = "target-scale";
    initial.pageCount = 2;
    initial.pages[2] = { ...initial.pages[1]!, pageNumber: 2 };
    await startCheck(initial);
    act(() => buttonByText("Mark check points").click());
    submitDistance("1");
    const result = () =>
      document.querySelector('[role="group"][aria-label="Scale check: Ground floor"]');
    expect(result()?.textContent).toContain("1.00 m");
    if (change === "page") act(() => buttonByText("Next viewer page").click());
    else {
      const next = structuredClone(currentSession());
      if (change === "scale") next.pages[1]!.activeCalibrationId = "other-scale";
      else next.pdf.name = "another.pdf";
      act(() => lifecycleHarness.loadSession!(next));
    }
    if (change === "page") expect(currentSession().currentPage).toBe(2);
    expect(result()).toBeNull();
  });
});
