/* @vitest-environment jsdom */

import { chooseSelectOption, selectOptionLabels } from "../../components/ui/selectTestUtils";
import { act, useState, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CalibrationDialog } from "./CalibrationDialog";
import { stubDialogMethods } from "../../test/domTestUtils";

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let restoreDialogMethods = () => {};

function setInputValue(input: HTMLInputElement, value: string) {
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

const SELECT_LABELS: Record<string, string> = {
  mm: "Millimetres",
  cm: "Centimetres",
  m: "Metres",
  in: "Inches",
  ft: "Feet",
  "ft-in": "Feet & inches",
  "0": "0",
  "1": "1/16",
  "2": "1/8",
  "3": "3/16",
  "4": "1/4",
  "5": "5/16",
  "6": "3/8",
  "7": "7/16",
  "8": "1/2",
  "9": "9/16",
  "10": "5/8",
  "11": "11/16",
  "12": "3/4",
  "13": "13/16",
  "14": "7/8",
  "15": "15/16",
};

function setSelectValue(select: HTMLElement, value: string) {
  chooseSelectOption(select, SELECT_LABELS[value]!);
}

function saveButton(): HTMLButtonElement {
  const button = Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find(
    (candidate) => candidate.textContent?.trim() === "Save scale",
  );
  if (!button) throw new Error("Save scale button was not rendered.");
  return button;
}

function cancelButton(): HTMLButtonElement {
  const button = Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find(
    (candidate) => candidate.textContent?.trim() === "Cancel",
  );
  if (!button) throw new Error("Cancel button was not rendered.");
  return button;
}

function submitFormDirectly() {
  const form = document.querySelector<HTMLFormElement>("form");
  if (!form) throw new Error("Calibration form was not rendered.");
  act(() => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
}

type DialogProps = ComponentProps<typeof CalibrationDialog>;

function renderDialog(overrides: Partial<Omit<DialogProps, "onConfirm" | "onCancel">> = {}) {
  const onConfirm = vi.fn();
  const onCancel = vi.fn();
  act(() =>
    root!.render(
      <CalibrationDialog
        initialName="Scale 1"
        title="Add scale"
        onConfirm={onConfirm}
        onCancel={onCancel}
        {...overrides}
      />,
    ),
  );
  return { onConfirm, onCancel };
}

beforeEach(() => {
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  restoreDialogMethods = stubDialogMethods();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  if (root) act(() => root?.unmount());
  restoreDialogMethods();
  container?.remove();
  document.querySelectorAll('[role="dialog"]').forEach((element) => element.remove());
  root = null;
  container = null;
});

describe("CalibrationDialog", () => {
  it("hides scale-name editing for existing-scale recalibration while preserving the existing name", () => {
    const onConfirm = vi.fn();
    act(() =>
      root!.render(
        <CalibrationDialog
          initialName="Existing scale"
          title="Recalibrate scale"
          includeName={false}
          onConfirm={onConfirm}
          onCancel={vi.fn()}
        />,
      ),
    );

    expect(document.getElementById("calibration-name")).toBeNull();
    const distance = document.getElementById("calibration-distance") as HTMLInputElement | null;
    if (!distance) throw new Error("Reference distance input was not rendered.");
    setInputValue(distance, "2");
    act(() => saveButton().click());

    expect(onConfirm).toHaveBeenCalledWith({
      name: "Existing scale",
      referenceDistanceMm: 2000,
      unit: "m",
    });
  });

  it("keeps scale naming available for new-scale creation", () => {
    const onConfirm = vi.fn();
    act(() =>
      root!.render(
        <CalibrationDialog
          initialName="Scale 3"
          title="Add scale"
          includeName
          onConfirm={onConfirm}
          onCancel={vi.fn()}
        />,
      ),
    );

    const name = document.getElementById("calibration-name") as HTMLInputElement | null;
    const distance = document.getElementById("calibration-distance") as HTMLInputElement | null;
    if (!name || !distance) throw new Error("New-scale inputs were not rendered.");
    setInputValue(name, "  Named scale  ");
    setInputValue(distance, "1.5");
    act(() => saveButton().click());

    expect(onConfirm).toHaveBeenCalledWith({
      name: "Named scale",
      referenceDistanceMm: 1500,
      unit: "m",
    });
  });

  it("asks for the distance first and the scale name last", () => {
    renderDialog();
    const fields = Array.from(document.querySelectorAll("dialog input")).map((input) => input.id);
    expect(fields).toEqual(["calibration-distance", "calibration-name"]);
    expect(document.activeElement?.id).toBe("calibration-distance");
  });

  it("numbers the X step of an X/Y scale and leads on to the Y reference", () => {
    const { onConfirm } = renderDialog({
      referenceLabel: "horizontal X",
      step: { current: 1, total: 2 },
      includeName: false,
      confirmLabel: "Next: Y reference",
    });
    const dialog = document.querySelector("dialog")!;
    expect(dialog.textContent).toContain("Step 1 of 2 · Horizontal X reference");
    expect(dialog.textContent).not.toContain("This is the horizontal X reference.");
    expect(document.getElementById("calibration-name")).toBeNull();
    expect(
      Array.from(dialog.querySelectorAll("button")).map((button) => button.textContent),
    ).toContain("Next: Y reference");
    expect(document.activeElement?.id).toBe("calibration-distance");

    setInputValue(document.getElementById("calibration-distance") as HTMLInputElement, "4");
    submitFormDirectly();
    expect(onConfirm).toHaveBeenCalledWith({
      name: "Scale 1",
      referenceDistanceMm: 4000,
      unit: "m",
    });
  });

  it("names a new X/Y scale in its Y step, after the distance", () => {
    const { onConfirm } = renderDialog({
      initialName: "Scale 2",
      referenceLabel: "vertical Y",
      step: { current: 2, total: 2 },
    });
    expect(document.querySelector("dialog")?.textContent).toContain(
      "Step 2 of 2 · Vertical Y reference",
    );
    const fields = Array.from(document.querySelectorAll("dialog input")).map((input) => input.id);
    expect(fields).toEqual(["calibration-distance", "calibration-name"]);

    setInputValue(document.getElementById("calibration-distance") as HTMLInputElement, "3");
    setInputValue(document.getElementById("calibration-name") as HTMLInputElement, "Survey");
    act(() => saveButton().click());
    expect(onConfirm).toHaveBeenCalledWith({
      name: "Survey",
      referenceDistanceMm: 3000,
      unit: "m",
    });
  });

  it("opens on the unit it is given and focuses its first field", () => {
    const { onConfirm } = renderDialog({ initialUnit: "ft" });
    expect(document.querySelector('button[aria-label="Calibration unit"]')?.textContent).toContain(
      "Feet",
    );
    setInputValue(document.getElementById("calibration-distance") as HTMLInputElement, "10");
    act(() => saveButton().click());
    expect(onConfirm).toHaveBeenCalledWith({
      name: "Scale 1",
      referenceDistanceMm: 3048,
      unit: "ft",
    });

    act(() => root!.unmount());
    root = createRoot(container!);
    renderDialog({ initialUnit: "ft-in" });
    expect(document.getElementById("calibration-distance")).toBeNull();
    expect(document.activeElement?.id).toBe("calibration-feet");
  });

  it.each([
    ["mm", 12.5],
    ["cm", 125],
  ] as const)(
    "converts a decimal distance in %s to millimetres",
    (initialUnit, referenceDistanceMm) => {
      const { onConfirm } = renderDialog({ initialUnit });
      setInputValue(document.querySelector("#calibration-distance")!, "12.5");
      act(() => saveButton().click());
      expect(onConfirm).toHaveBeenCalledExactlyOnceWith({
        name: "Scale 1",
        unit: initialUnit,
        referenceDistanceMm,
      });
    },
  );
  it.each(["", "0", "-1", "1e308"])("rejects an invalid metre distance %s", (value) => {
    const { onConfirm } = renderDialog({ initialUnit: "m" });
    setInputValue(document.querySelector("#calibration-distance")!, value);
    submitFormDirectly();
    expect(document.body.textContent).toContain(
      value === "1e308"
        ? "Enter a valid distance that is not excessively large."
        : "Enter a distance greater than zero.",
    );
    expect(onConfirm).not.toHaveBeenCalled();
  });
  it("requires a nonblank new scale name", () => {
    const { onConfirm } = renderDialog({ includeName: true });
    setInputValue(document.querySelector("#calibration-distance")!, "5");
    setInputValue(document.querySelector("#calibration-name")!, "   ");
    submitFormDirectly();
    expect(document.body.textContent).toContain("Enter a scale name.");
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("allows the last safe architectural sixteenth but not the next one", () => {
    const { onConfirm } = renderDialog({ initialUnit: "ft-in" });
    const feet = document.querySelector<HTMLInputElement>("#calibration-feet")!;
    const inches = document.querySelector<HTMLInputElement>("#calibration-inches")!;
    const fraction = document.querySelector<HTMLButtonElement>("#calibration-fraction")!;
    // Each sixteenth is 127/80 mm. The largest safe integer numerator fits
    // 70,922,828,777,488 sixteenths = 369,389,733,216 feet and exactly 1 inch.
    expect(feet.max).toBe("369389733216");
    setInputValue(feet, "369389733217");
    submitFormDirectly();
    expect(onConfirm).not.toHaveBeenCalled();
    setInputValue(feet, "369389733216");
    setInputValue(inches, "1");
    setSelectValue(fraction, "1");
    submitFormDirectly();
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      "Enter whole feet and whole inches from 0 to 11 within the supported range.",
    );
    expect(onConfirm).not.toHaveBeenCalled();
    setSelectValue(fraction, "0");
    act(() => saveButton().click());
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith({
      name: "Scale 1",
      unit: "ft-in",
      referenceDistanceMm: (70_922_828_777_488 * 127) / 80,
    });
  });

  it.each(["m", "ft-in"] as const)(
    "links a confirmation error to %s inputs, giving local validation priority",
    (initialUnit) => {
      const confirmationError = "Choose two distinct calibration points.";
      const { onConfirm } = renderDialog({ initialUnit, confirmationError, includeName: false });
      const control = document.querySelector<HTMLInputElement>(
        initialUnit === "m" ? "#calibration-distance" : "#calibration-feet",
      )!;
      const message = () => document.getElementById(control.getAttribute("aria-describedby")!);
      expect(message()?.getAttribute("role")).toBe("alert");
      expect(message()?.textContent).toBe(confirmationError);
      if (initialUnit === "ft-in") {
        expect(document.querySelector("fieldset")?.getAttribute("aria-invalid")).toBe("true");
        expect(
          document.querySelector("#calibration-inches")?.getAttribute("aria-describedby"),
        ).toBe(message()!.id);
      }
      submitFormDirectly();
      expect(message()?.textContent).toBe("Enter a distance greater than zero.");
      expect(onConfirm).not.toHaveBeenCalled();
      setInputValue(control, "1");
      expect(message()?.textContent).toBe(confirmationError);
      act(() => saveButton().click());
      expect(onConfirm).toHaveBeenCalledExactlyOnceWith({
        name: "Scale 1",
        unit: initialUnit,
        referenceDistanceMm: initialUnit === "m" ? 1000 : 304.8,
      });
    },
  );

  it("offers all six calibration input modes", () => {
    act(() =>
      root!.render(
        <CalibrationDialog
          initialName="Scale 1"
          title="Add scale"
          onConfirm={vi.fn()}
          onCancel={vi.fn()}
        />,
      ),
    );

    const select = document.querySelector<HTMLButtonElement>(
      'button[aria-label="Calibration unit"]',
    );
    expect(selectOptionLabels(select!)).toEqual([
      "Millimetres",
      "Centimetres",
      "Metres",
      "Inches",
      "Feet",
      "Feet & inches",
    ]);
  });

  it.each([
    ["in", "148.5", 3771.9],
    ["ft", "12.375", 3771.9],
  ] as const)("converts decimal %s calibration input to millimetres", (unit, input, expectedMm) => {
    const onConfirm = vi.fn();
    act(() =>
      root!.render(
        <CalibrationDialog
          initialName="Imperial scale"
          title="Add scale"
          onConfirm={onConfirm}
          onCancel={vi.fn()}
        />,
      ),
    );
    const select = document.querySelector<HTMLButtonElement>(
      'button[aria-label="Calibration unit"]',
    )!;
    const distance = document.getElementById("calibration-distance") as HTMLInputElement;
    setSelectValue(select, unit);
    setInputValue(distance, input);
    act(() => saveButton().click());

    expect(onConfirm).toHaveBeenCalledWith({
      name: "Imperial scale",
      referenceDistanceMm: expectedMm,
      unit,
    });
  });

  it("uses structured Feet, Inches, and Fractional inches controls instead of architectural text", () => {
    renderDialog({ initialName: "Architectural scale" });
    const select = document.querySelector<HTMLButtonElement>(
      'button[aria-label="Calibration unit"]',
    )!;
    setSelectValue(select, "ft-in");

    expect(document.getElementById("calibration-distance")).toBeNull();
    expect(document.querySelector<HTMLInputElement>("#calibration-feet")?.type).toBe("number");
    expect(document.querySelector<HTMLInputElement>("#calibration-feet")?.min).toBe("0");
    expect(document.querySelector<HTMLInputElement>("#calibration-feet")?.step).toBe("1");
    expect(document.querySelector<HTMLInputElement>("#calibration-inches")?.min).toBe("0");
    expect(document.querySelector<HTMLInputElement>("#calibration-inches")?.max).toBe("11");
    expect(document.querySelector<HTMLInputElement>("#calibration-inches")?.step).toBe("1");
    const fraction = document.querySelector<HTMLButtonElement>("#calibration-fraction")!;
    expect(fraction.getAttribute("aria-label")).toBe("Fractional inches");
    expect(selectOptionLabels(fraction)).toEqual([
      "0",
      "1/16",
      "1/8",
      "3/16",
      "1/4",
      "5/16",
      "3/8",
      "7/16",
      "1/2",
      "9/16",
      "5/8",
      "11/16",
      "3/4",
      "13/16",
      "7/8",
      "15/16",
    ]);
  });

  it("converts 12 ft 4 in 1/2 exactly through integer sixteenths", () => {
    const { onConfirm } = renderDialog({ initialName: "Architectural scale" });
    const unit = document.querySelector<HTMLButtonElement>(
      'button[aria-label="Calibration unit"]',
    )!;
    setSelectValue(unit, "ft-in");
    setInputValue(document.getElementById("calibration-feet") as HTMLInputElement, "12");
    setInputValue(document.getElementById("calibration-inches") as HTMLInputElement, "4");
    setSelectValue(document.getElementById("calibration-fraction") as HTMLButtonElement, "8");
    act(() => saveButton().click());

    expect(onConfirm).toHaveBeenCalledWith({
      name: "Architectural scale",
      referenceDistanceMm: (2376 * 127) / 80,
      unit: "ft-in",
    });
    expect((2376 * 127) / 80).toBe(3771.9);
  });

  it.each([undefined, "horizontal X", "vertical Y"] as const)(
    "uses the structured conversion for %s calibration",
    (referenceLabel) => {
      const { onConfirm } = renderDialog({
        initialName: "X/Y scale",
        referenceLabel,
        includeName: false,
      });
      expect(document.querySelector("dialog")?.textContent).toContain(
        referenceLabel
          ? "Enter the real-world distance along the reference's axis."
          : "Enter the real-world distance between the two selected points.",
      );
      const select = document.querySelector<HTMLButtonElement>(
        'button[aria-label="Calibration unit"]',
      )!;
      setSelectValue(select, "ft-in");
      setInputValue(document.getElementById("calibration-feet") as HTMLInputElement, "12");
      setInputValue(document.getElementById("calibration-inches") as HTMLInputElement, "4");
      setSelectValue(document.getElementById("calibration-fraction") as HTMLButtonElement, "8");
      act(() => saveButton().click());

      expect(onConfirm).toHaveBeenCalledWith({
        name: "X/Y scale",
        referenceDistanceMm: 3771.9,
        unit: "ft-in",
      });
    },
  );

  it.each([
    ["0", "0", "1", 127 / 80],
    ["0", "11", "0", (176 * 127) / 80],
    ["0", "0", "8", (8 * 127) / 80],
    ["0", "0", "15", (15 * 127) / 80],
    ["250", "0", "0", (250 * 192 * 127) / 80],
  ] as const)(
    "accepts canonical structured input %s ft %s in fraction-sixteenths %s",
    (feet, inches, fraction, expectedMm) => {
      const { onConfirm } = renderDialog();
      setSelectValue(
        document.querySelector<HTMLButtonElement>('button[aria-label="Calibration unit"]')!,
        "ft-in",
      );
      setInputValue(document.getElementById("calibration-feet") as HTMLInputElement, feet);
      setInputValue(document.getElementById("calibration-inches") as HTMLInputElement, inches);
      setSelectValue(
        document.getElementById("calibration-fraction") as HTMLButtonElement,
        fraction,
      );
      act(() => saveButton().click());

      expect(onConfirm).toHaveBeenCalledWith({
        name: "Scale 1",
        referenceDistanceMm: expectedMm,
        unit: "ft-in",
      });
    },
  );

  it("rejects zero, inches 12, fractional feet, and exponential feet input at runtime", () => {
    const { onConfirm } = renderDialog();
    const unit = document.querySelector<HTMLButtonElement>(
      'button[aria-label="Calibration unit"]',
    )!;
    setSelectValue(unit, "ft-in");
    const feet = document.getElementById("calibration-feet") as HTMLInputElement;
    const inches = document.getElementById("calibration-inches") as HTMLInputElement;

    act(() => saveButton().click());
    expect(onConfirm).not.toHaveBeenCalled();
    expect(document.querySelector('[role="alert"]')?.textContent).toContain(
      "Enter a distance greater than zero.",
    );

    setInputValue(inches, "12");
    expect(inches.validity.rangeOverflow).toBe(true);
    submitFormDirectly();
    expect(onConfirm).not.toHaveBeenCalled();
    expect(document.querySelector('[role="alert"]')?.textContent).toContain(
      "whole inches from 0 to 11",
    );

    setInputValue(inches, "0");
    setInputValue(feet, "1.5");
    submitFormDirectly();
    expect(onConfirm).not.toHaveBeenCalled();

    setInputValue(feet, "1e2");
    submitFormDirectly();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("clears a validation error when the scale name is edited", () => {
    renderDialog({ includeName: true });
    act(() => saveButton().click());
    expect(document.querySelector('[role="alert"]')).not.toBeNull();

    setInputValue(document.getElementById("calibration-name") as HTMLInputElement, "Survey");

    expect(document.querySelector('[role="alert"]')).toBeNull();
  });

  it("resets hidden distance state and validation when changing input representation", () => {
    renderDialog();
    const unit = document.querySelector<HTMLButtonElement>(
      'button[aria-label="Calibration unit"]',
    )!;
    setInputValue(document.getElementById("calibration-distance") as HTMLInputElement, "5.2");
    setSelectValue(unit, "ft-in");
    act(() => saveButton().click());
    expect(document.querySelector('[role="alert"]')).not.toBeNull();

    setSelectValue(unit, "m");
    expect((document.getElementById("calibration-distance") as HTMLInputElement).value).toBe("");
    expect(document.querySelector('[role="alert"]')).toBeNull();

    setSelectValue(unit, "ft-in");
    expect((document.getElementById("calibration-feet") as HTMLInputElement).value).toBe("0");
    expect((document.getElementById("calibration-inches") as HTMLInputElement).value).toBe("0");
    expect((document.getElementById("calibration-fraction") as HTMLButtonElement).textContent).toBe(
      "0",
    );
  });

  it("keeps scoped dialog semantics without claiming document-wide aria modality", () => {
    renderDialog();

    const dialog = document.querySelector<HTMLDialogElement>('[role="dialog"]')!;
    expect(dialog.getAttribute("aria-modal")).toBeNull();
    expect(dialog.open).toBe(true);
  });

  it("confines Tab and Shift+Tab to the calibration dialog", () => {
    renderDialog();
    const dialog = document.querySelector<HTMLDialogElement>('[role="dialog"]')!;
    const first = document.getElementById("calibration-distance") as HTMLInputElement;
    const last = saveButton();

    act(() => last.focus());
    act(() =>
      last.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }),
      ),
    );
    expect(document.activeElement).toBe(first);

    act(() => first.focus());
    act(() =>
      first.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Tab",
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        }),
      ),
    );
    expect(document.activeElement).toBe(last);
    expect(dialog.contains(document.activeElement)).toBe(true);
  });

  it("recovers focus when focus is moved outside programmatically", () => {
    renderDialog();
    const first = document.getElementById("calibration-distance") as HTMLInputElement;
    const outside = document.createElement("button");
    outside.textContent = "Viewer control";
    document.body.append(outside);

    expect(document.activeElement).toBe(first);
    act(() => outside.focus());

    expect(document.activeElement).toBe(first);
    outside.remove();
  });

  it("cancels once on Escape and restores focus to the control that opened calibration", async () => {
    const onCancel = vi.fn();
    const onConfirm = vi.fn();

    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button id="calibration-trigger" type="button" onClick={() => setOpen(true)}>
            Calibrate
          </button>
          {open && (
            <CalibrationDialog
              initialName="Keyboard scale"
              title="Add scale"
              onConfirm={onConfirm}
              onCancel={() => {
                onCancel();
                setOpen(false);
              }}
            />
          )}
        </>
      );
    }

    act(() => root!.render(<Harness />));
    const trigger = document.getElementById("calibration-trigger") as HTMLButtonElement;
    act(() => {
      trigger.focus();
      trigger.click();
    });
    expect((document.activeElement as HTMLElement | null)?.id).toBe("calibration-distance");

    const focusedInput = document.getElementById("calibration-distance") as HTMLInputElement;
    act(() => {
      focusedInput.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
    });
    await new Promise<void>((resolve) => queueMicrotask(resolve));

    expect(onCancel).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(trigger);
  });

  it("keeps initial focus and the explicit Cancel button behavior intact", () => {
    const { onCancel } = renderDialog({ initialName: "Keyboard scale" });
    expect((document.activeElement as HTMLElement | null)?.id).toBe("calibration-distance");

    act(() => cancelButton().click());
    expect(onCancel).toHaveBeenCalledOnce();
  });
});
