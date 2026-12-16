/* @vitest-environment jsdom */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ClassificationCatalog, Measurement, PageState } from "../../types/domain";
import { scaleDisplayMetadata } from "../viewer/scaleDisplay";
import { MeasurementDetails, type MeasurementDetailsProps } from "./MeasurementDetails";
import { getSelectedCountItem, setSelectedCountItem } from "./countItemFocus";

let root: Root | null = null;
let container: HTMLDivElement | null = null;

const firstMeasurement: Measurement = {
  id: "line-1",
  type: "line",
  name: "Hallway",
  calibrationId: "historical",
  classificationValueIds: ["electrical"],
  visible: true,
  points: [
    { x: 0, y: 0 },
    { x: 10, y: 0 },
  ],
};

const secondMeasurement: Measurement = {
  ...firstMeasurement,
  id: "line-2",
  name: "Lobby",
  classificationValueIds: [],
};

const page: PageState = {
  pageNumber: 7,
  calibrations: [
    {
      id: "historical",
      name: "Original scale",
      mode: "uniform",
      start: { x: 0, y: 0 },
      end: { x: 10, y: 0 },
      referenceDistanceMm: 1000,
    },
    {
      id: "active",
      name: "Current active scale",
      mode: "uniform",
      start: { x: 0, y: 0 },
      end: { x: 10, y: 0 },
      referenceDistanceMm: 5000,
    },
  ],
  activeCalibrationId: "active",
  nextCalibrationNumber: 3,
  measurements: [firstMeasurement, secondMeasurement],
  nextMeasurementNumber: {
    line: 3,
    polyline: 1,
    polygon: 1,
    rectangle: 1,
    ellipse: 1,
    cloud: 1,
    count: 1,
  },
};

const catalog: ClassificationCatalog = {
  dimensions: [
    {
      id: "trade",
      name: "Trade",
      archived: false,
      values: [{ id: "electrical", name: "Electrical", archived: false }],
    },
  ],
};

function createProps(overrides: Partial<MeasurementDetailsProps> = {}): MeasurementDetailsProps {
  return {
    page,
    measurement: firstMeasurement,
    displayUnit: "m",
    areaDisplay: "auto",
    measurementDecimalPlaces: 2,
    catalog,
    returnModule: "takeoff",
    onBack: vi.fn(),
    onSaveNote: vi.fn(),
    onAssignClassification: vi.fn(),
    onDelete: vi.fn(),
    ...overrides,
  };
}

function renderDetails(props: MeasurementDetailsProps) {
  act(() => root!.render(<MeasurementDetails key={props.measurement.id} {...props} />));
}

function buttonByLabel(label: string): HTMLButtonElement {
  const button = container?.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  if (!button) throw new Error(`Button ${label} was not rendered.`);
  return button;
}

function propertyValue(label: string) {
  const cells = container!.querySelectorAll('dl[aria-label="Measurement properties"] dt');
  return Array.from(cells).find((cell) => cell.textContent === label)?.nextElementSibling
    ?.textContent;
}

function classificationTrigger(): HTMLButtonElement {
  const trigger = container?.querySelector<HTMLButtonElement>(
    'section[aria-label="Classification assignment"] button[aria-haspopup="menu"]',
  );
  if (!trigger) throw new Error("Classification value trigger was not rendered.");
  return trigger;
}

beforeEach(() => {
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  setSelectedCountItem(null);
  if (root) act(() => root?.unmount());
  container?.remove();
  root = null;
  container = null;
});

describe("MeasurementDetails", () => {
  it("bounds a 5000-item count and preserves global indices when paging and moving", () => {
    const count: Measurement = {
      ...firstMeasurement,
      type: "count",
      calibrationId: null,
      points: Array.from({ length: 5000 }, (_, index) => ({ x: index, y: 0 })),
    };
    const target: Measurement = {
      ...count,
      id: "target",
      name: "Target",
      points: [{ x: 0, y: 0 }],
    };
    const props = createProps({
      measurement: count,
      page: { ...page, measurements: [count, target] },
      onRemoveCountItem: vi.fn(),
      onMoveCountItem: vi.fn(),
    });
    renderDetails(props);
    expect(container!.querySelectorAll("[data-count-item-remove]")).toHaveLength(50);
    expect(buttonByLabel("Previous items").disabled).toBe(true);
    act(() => buttonByLabel("Next items").click());
    expect(container!.querySelector('[aria-label="Delete item 51"]')).not.toBeNull();
    expect(container!.querySelector('[aria-label="Delete item 1"]')).toBeNull();
    act(() =>
      container!
        .querySelector<HTMLButtonElement>('[aria-label="Move item 51 to another count"]')!
        .click(),
    );
    const option = document.querySelector<HTMLButtonElement>('[role="menuitem"]')!;
    expect(document.activeElement).toBe(option);
    act(() => option.click());
    expect(props.onMoveCountItem).toHaveBeenCalledWith(50, "target");
    act(() =>
      container!.querySelector<HTMLButtonElement>('[aria-label="Delete item 51"]')!.click(),
    );
    expect(props.onRemoveCountItem).toHaveBeenCalledWith(50);
    renderDetails({ ...props, measurement: { ...count, name: "Renamed" } });
    expect(container!.querySelector('[aria-label="Delete item 51"]')).not.toBeNull();
    act(() => buttonByLabel("Previous items").click());
    expect(container!.querySelector('[aria-label="Delete item 1"]')).not.toBeNull();
  });

  it("clamps the last item page after removal and focuses the nearest remaining item", () => {
    let frame: FrameRequestCallback | undefined;
    const raf = vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      frame = callback;
      return 1;
    });
    try {
      const count: Measurement = {
        ...firstMeasurement,
        type: "count",
        calibrationId: null,
        points: Array.from({ length: 51 }, (_, index) => ({ x: index, y: 0 })),
      };
      const props = createProps({ measurement: count, onRemoveCountItem: vi.fn() });
      renderDetails(props);
      act(() => buttonByLabel("Next items").click());
      act(() =>
        container!.querySelector<HTMLButtonElement>('[aria-label="Delete item 51"]')!.click(),
      );
      renderDetails({ ...props, measurement: { ...count, points: count.points.slice(0, 50) } });
      act(() => frame!(0));
      expect(document.activeElement).toBe(
        container!.querySelector('[aria-label="Delete item 50"]'),
      );
      expect(container!.querySelectorAll("[data-count-item-remove]")).toHaveLength(50);
      expect(container!.querySelector('[aria-label="Count items pagination"]')).toBeNull();
    } finally {
      raf.mockRestore();
    }
  });

  it("keeps keyboard focus on the nearest remaining item after removal", () => {
    let frame: FrameRequestCallback | undefined;
    const animationFrame = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((callback) => {
        frame = callback;
        return 1;
      });
    try {
      const count: Measurement = { ...firstMeasurement, type: "count", calibrationId: null };
      const props = createProps({ measurement: count, onRemoveCountItem: vi.fn() });
      renderDetails(props);
      const remove = container!.querySelector<HTMLButtonElement>('[aria-label="Delete item 2"]')!;
      act(() => {
        remove.focus();
        remove.click();
      });
      renderDetails({ ...props, measurement: { ...count, points: [count.points[0]!] } });
      act(() => frame!(0));
      expect(document.activeElement).toBe(container!.querySelector('[aria-label="Delete item 1"]'));
    } finally {
      animationFrame.mockRestore();
    }
  });

  it("offers direct item addition and a destination menu containing only other counts on this page", () => {
    const onAddCountItems = vi.fn();
    const onMoveCountItem = vi.fn();
    const count: Measurement = {
      ...firstMeasurement,
      id: "count",
      name: "Plug",
      type: "count",
      calibrationId: null,
    };
    const target: Measurement = { ...count, id: "target", name: "Light", visible: false };
    renderDetails(
      createProps({
        measurement: count,
        page: { ...page, measurements: [count, target, firstMeasurement] },
        onAddCountItems,
        onMoveCountItem,
        onRemoveCountItem: vi.fn(),
      }),
    );
    act(() => buttonByLabel("Add items").click());
    expect(onAddCountItems).toHaveBeenCalledOnce();
    act(() =>
      container!
        .querySelector<HTMLButtonElement>('[aria-label="Move item 2 to another count"]')!
        .click(),
    );
    const menu = document.querySelector('[role="menu"][aria-label="Move item 2 to count"]')!;
    const options = menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]');
    expect(Array.from(options, (option) => option.textContent)).toEqual(["Light (hidden)"]);
    act(() => options[0]!.click());
    expect(onMoveCountItem).toHaveBeenCalledExactlyOnceWith(1, "target");
    expect(document.querySelector('[role="menu"][aria-label="Move item 2 to count"]')).toBeNull();
    expect(container!.querySelectorAll('ul[aria-label="Items in Plug"] li')).toHaveLength(2);
    expect(container!.querySelector('[aria-label="Delete item 2"] svg')).not.toBeNull();
  });

  it("renames a count item inline: Enter commits, Escape cancels, names replace the Item N label", () => {
    const onRenameCountItem = vi.fn();
    const count: Measurement = {
      ...firstMeasurement,
      id: "count",
      name: "Plug",
      type: "count",
      calibrationId: null,
      itemNames: ["North wall"],
    };
    renderDetails(
      createProps({ measurement: count, onRenameCountItem, onRemoveCountItem: vi.fn() }),
    );
    const rows = () => container!.querySelectorAll('ul[aria-label="Items in Plug"] li');
    expect(rows()[0]!.textContent).toContain("North wall");
    expect(rows()[1]!.textContent).toContain("Item 2");

    const type = (input: HTMLInputElement, value: string) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      act(() => {
        setter.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };
    const editor = () =>
      container!.querySelector<HTMLInputElement>('input[aria-label="Name of item 2"]');

    act(() => buttonByLabel("Rename item 2").click());
    expect(editor()).not.toBeNull();
    expect(document.activeElement).toBe(editor());
    type(editor()!, "Kitchen");
    act(() =>
      editor()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })),
    );
    expect(onRenameCountItem).not.toHaveBeenCalled();
    expect(editor()).toBeNull();

    act(() => buttonByLabel("Rename item 2").click());
    type(editor()!, "Kitchen");
    act(() => editor()!.form!.requestSubmit());
    expect(onRenameCountItem).toHaveBeenCalledExactlyOnceWith(1, "Kitchen");
    expect(editor()).toBeNull();
  });

  it("drops an open item rename when the measurement changes", () => {
    const onRenameCountItem = vi.fn();
    const first: Measurement = {
      ...firstMeasurement,
      id: "count-a",
      name: "A",
      type: "count",
      calibrationId: null,
      itemNames: [],
    };
    const second: Measurement = { ...first, id: "count-b", name: "B" };
    const props = createProps({
      measurement: first,
      onRenameCountItem,
      onRemoveCountItem: vi.fn(),
    });
    act(() => root!.render(<MeasurementDetails {...props} />));
    act(() => buttonByLabel("Rename item 1").click());
    expect(container!.querySelector('input[aria-label="Name of item 1"]')).not.toBeNull();

    act(() => root!.render(<MeasurementDetails {...props} measurement={second} />));

    expect(container!.querySelector('input[aria-label="Name of item 1"]')).toBeNull();
    expect(onRenameCountItem).not.toHaveBeenCalled();
  });

  it("opens on the picked item and follows toolbar navigation across pages", () => {
    const count: Measurement = {
      ...firstMeasurement,
      id: "count",
      type: "count",
      calibrationId: null,
      points: Array.from({ length: 55 }, (_, x) => ({ x, y: 1 })),
    };
    setSelectedCountItem({ measurementId: count.id, index: 51 });
    renderDetails(createProps({ measurement: count, onRemoveCountItem: vi.fn() }));
    const picked = () => container!.querySelector('li[data-selected="true"]')?.textContent;
    expect(picked()).toContain("Item 52");
    act(() => setSelectedCountItem({ measurementId: count.id, index: 0 }));
    expect(picked()).toContain("Item 1");
  });

  it("picks a count item when its row is clicked and marks the item picked on the plan", () => {
    const count: Measurement = {
      ...firstMeasurement,
      id: "count",
      name: "Plug",
      type: "count",
      calibrationId: null,
      points: [
        { x: 0, y: 0 },
        { x: 1, y: 1 },
      ],
    };
    renderDetails(
      createProps({
        measurement: count,
        onRemoveCountItem: vi.fn(),
        onRenameCountItem: vi.fn(),
      }),
    );
    const rows = () =>
      container!.querySelectorAll<HTMLElement>('ul[aria-label="Items in Plug"] li');
    expect(rows()[1]!.dataset.selected).toBeUndefined();

    act(() => rows()[1]!.click());
    expect(getSelectedCountItem()).toEqual({ measurementId: "count", index: 1 });
    expect(rows()[1]!.dataset.selected).toBe("true");
    expect(rows()[0]!.dataset.selected).toBeUndefined();

    // A button inside the row keeps its own job and does not re-pick another item.
    act(() => buttonByLabel("Rename item 1").click());
    expect(getSelectedCountItem()).toEqual({ measurementId: "count", index: 1 });
  });

  it("disables transfers when no other count is available and respects blocked editing", () => {
    const count: Measurement = { ...firstMeasurement, type: "count", calibrationId: null };
    const onAddCountItems = vi.fn();
    renderDetails(
      createProps({
        measurement: count,
        page: { ...page, measurements: [count] },
        onAddCountItems,
        onMoveCountItem: vi.fn(),
        onRemoveCountItem: vi.fn(),
        addCountItemsDisabledReason: "Show this count before adding items",
      }),
    );
    expect(
      container!.querySelector<HTMLButtonElement>('[aria-label="Move item 1 to another count"]')!
        .disabled,
    ).toBe(true);
    act(() => buttonByLabel("Add items").click());
    expect(onAddCountItems).not.toHaveBeenCalled();
    renderDetails(
      createProps({
        measurement: count,
        onRemoveCountItem: vi.fn(),
        assignmentDisabled: true,
      }),
    );
    expect(
      container!.querySelector<HTMLButtonElement>('[aria-label="Delete item 1"]')!.disabled,
    ).toBe(true);
  });

  it("shows Count properties without unavailable scale warnings", () => {
    renderDetails(
      createProps({
        measurement: {
          ...firstMeasurement,
          type: "count",
          calibrationId: null,
          points: [{ x: 20, y: 30 }],
        },
      }),
    );
    expect(container!.textContent).toContain("1 item");
    expect(container!.textContent).not.toContain("Scale unavailable");
    expect(container!.textContent).not.toContain("Unavailable");
    expect(buttonByLabel("Save note")).toBeTruthy();
  });

  it("removes an individual Count item and uses deletion for the last item", () => {
    const onRemoveCountItem = vi.fn();
    const onDelete = vi.fn();
    const count: Measurement = {
      ...firstMeasurement,
      type: "count",
      calibrationId: null,
      points: [
        { x: 20, y: 30 },
        { x: 60, y: 70 },
      ],
    };
    renderDetails(createProps({ measurement: count, onRemoveCountItem, onDelete }));
    expect(container!.textContent).toContain("2 items");
    act(() => container!.querySelector<HTMLButtonElement>('[aria-label="Delete item 2"]')!.click());
    expect(onRemoveCountItem).toHaveBeenCalledExactlyOnceWith(1);
    expect(onDelete).not.toHaveBeenCalled();
    renderDetails(
      createProps({
        measurement: { ...count, points: [count.points[0]!] },
        onRemoveCountItem,
        onDelete,
      }),
    );
    act(() => container!.querySelector<HTMLButtonElement>('[aria-label="Delete item 1"]')!.click());
    expect(onDelete).toHaveBeenCalledOnce();
  });

  it("derives result and linked scale from the selected measurement, not the active scale", () => {
    renderDetails(createProps());

    expect(container?.textContent).toContain("Hallway");
    expect(container?.textContent).toContain("1.00 m");
    expect(container?.textContent).toContain(
      `Original scale · ${scaleDisplayMetadata(page.calibrations[0]!).ratioLabel}`,
    );
    expect(container?.textContent).not.toContain("Current active scale");
    expect(container?.querySelector("h3")?.textContent).not.toBe("Measurement");
    expect(container?.textContent).toContain("Uniform");
    expect(container?.textContent).toContain("Page7");
    const summary = container?.querySelector<HTMLDivElement>("[data-measurement-summary]");
    expect(summary).toBeTruthy();
    expect(summary?.textContent).toBe("1.00 m");
    expect(summary?.textContent).not.toContain("Hallway");
    expect(summary?.childElementCount).toBe(1);
    expect(classificationTrigger().textContent).toContain("Electrical");
    expect(classificationTrigger().getAttribute("aria-expanded")).toBe("false");
    expect(
      container?.querySelector('section[aria-label="Classification assignment"] select'),
    ).toBeNull();
    const backButton = buttonByLabel("Back to takeoff");
    expect(backButton.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    expect(backButton.hasAttribute("data-measurement-details-back")).toBe(true);
  });

  it("reports a missing linked scale without using the current active scale", () => {
    renderDetails(createProps({ page: { ...page, calibrations: [page.calibrations[1]!] } }));
    expect(propertyValue("Mode")).toBe("Unavailable");
    expect(propertyValue("Scale")).toBe("Scale unavailable");
    expect(container!.querySelector("[data-measurement-summary]")?.textContent).toBe(
      "Scale unavailable",
    );
    expect(container!.textContent).not.toContain("Current active scale");
    expect(container!.textContent).not.toContain("5.00 m");
  });

  it("uses the linked X/Y reference for the horizontal component", () => {
    const corrected: PageState = {
      ...page,
      calibrations: [
        {
          id: "historical",
          name: "Survey",
          mode: "xy",
          xReference: { start: { x: 0, y: 0 }, end: { x: 10, y: 0 }, referenceDistanceMm: 2500 },
          yReference: { start: { x: 0, y: 0 }, end: { x: 0, y: 10 }, referenceDistanceMm: 3500 },
        },
      ],
      activeCalibrationId: "historical",
    };
    renderDetails(createProps({ page: corrected }));
    expect(propertyValue("Mode")).toBe("X/Y");
    expect(propertyValue("Scale")).toBe("Survey · X 1:708.66 · Y 1:992.13");
    expect(container!.querySelector("[data-measurement-summary]")?.textContent).toBe("2.50 m");
  });

  it("updates an existing measurement value when display precision changes", () => {
    renderDetails(createProps({ measurementDecimalPlaces: 2 }));
    expect(container?.textContent).toContain("1.00 m");

    renderDetails(createProps({ measurementDecimalPlaces: 3 }));
    expect(container?.textContent).toContain("1.000 m");
  });

  it("shows architectural linear values and acres in Details", () => {
    const polygon: Measurement = {
      ...firstMeasurement,
      id: "acre-polygon",
      type: "polygon",
      name: "Acre polygon",
      points: [
        { x: 0, y: 0 },
        { x: 66, y: 0 },
        { x: 66, y: 660 },
        { x: 0, y: 660 },
      ],
    };
    const baseCalibration = page.calibrations[0]!;
    if (baseCalibration.mode !== "uniform") throw new Error("Expected uniform calibration.");
    const acrePage: PageState = {
      ...page,
      calibrations: [
        {
          ...baseCalibration,
          end: { x: 1, y: 0 },
          referenceDistanceMm: 1524 / 5,
        },
        page.calibrations[1]!,
      ],
      measurements: [polygon],
    };

    renderDetails(
      createProps({
        page: acrePage,
        measurement: polygon,
        displayUnit: "ft-in",
        areaDisplay: "ac",
      }),
    );

    const summary = container?.querySelector<HTMLDivElement>("[data-measurement-summary]");
    const result = summary?.children[0];
    expect(summary?.textContent).not.toContain("Acre polygon");
    expect(result?.children[0]?.textContent).toBe("A 1.00 ac");
    expect(result?.children[1]?.textContent).toBe("P 1452'");
  });

  it("keeps a long linked scale name recoverable while allowing visual truncation", () => {
    const longScaleName = "Architectural presentation scale for the complete east wing";
    const longScalePage: PageState = {
      ...page,
      calibrations: page.calibrations.map((calibration) =>
        calibration.id === "historical" ? { ...calibration, name: longScaleName } : calibration,
      ),
    };

    renderDetails(createProps({ page: longScalePage }));

    const scaleValue = Array.from(container?.querySelectorAll<HTMLElement>("dd") ?? []).find(
      (candidate) => candidate.textContent?.startsWith(longScaleName),
    );
    expect(scaleValue?.title).toBe(
      `${longScaleName} · ${scaleDisplayMetadata(longScalePage.calibrations[0]!).ratioLabel}`,
    );
  });

  it("reflects a renamed linked scale without changing the measurement calibration link or value", () => {
    renderDetails(createProps());
    const originalValue = "1.00 m";
    expect(container?.textContent).toContain("Original scale");
    expect(container?.textContent).toContain(originalValue);

    const renamedPage: PageState = {
      ...page,
      calibrations: page.calibrations.map((calibration) =>
        calibration.id === firstMeasurement.calibrationId
          ? { ...calibration, name: "Original scale revised" }
          : calibration,
      ),
    };
    renderDetails(createProps({ page: renamedPage }));

    expect(container?.textContent).toContain("Original scale revised");
    expect(container?.textContent).toContain(originalValue);
    expect(firstMeasurement.calibrationId).toBe("historical");
  });

  it("wires Back, delete, and classification assignment while omitting the redundant geometry action", () => {
    const props = createProps();
    renderDetails(props);

    act(() => buttonByLabel("Back to takeoff").click());
    const assignment = classificationTrigger();
    act(() => assignment.click());
    const unclassified = Array.from(
      document.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]'),
    ).find((candidate) => candidate.textContent?.trim() === "Unclassified");
    if (!unclassified) throw new Error("Unclassified assignment option was not rendered.");
    act(() => unclassified.click());

    expect(props.onBack).toHaveBeenCalledOnce();
    expect(props.onAssignClassification).toHaveBeenCalledWith("line-1", "trade", null);
    expect(container?.textContent).toContain("Organization");
    expect(container?.textContent).not.toContain("Edit geometry");
  });

  it("uses the shared menu trigger contract for compact classification assignment", () => {
    const props = createProps();
    renderDetails(props);

    const trigger = classificationTrigger();
    expect(trigger.disabled).toBe(false);
    expect(trigger.getAttribute("aria-haspopup")).toBe("menu");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(trigger.getAttribute("aria-label")).toBe("Trade: Electrical");
    expect(trigger.textContent).toContain("Electrical");

    act(() => trigger.click());
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    const items = Array.from(
      document.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]'),
    );
    expect(items.map((item) => item.textContent?.trim())).toEqual(["Unclassified", "Electrical"]);
    expect(items.map((item) => item.getAttribute("aria-checked"))).toEqual(["false", "true"]);

    act(() => items[1]?.click());
    expect(props.onAssignClassification).not.toHaveBeenCalled();
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
  });

  it("refreshes the note after undo and redo without discarding drafts on unrelated updates", () => {
    const props = createProps({ measurement: { ...firstMeasurement, note: "Saved" } });
    renderDetails(props);
    const textarea = container!.querySelector<HTMLTextAreaElement>("textarea")!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
        textarea,
        "Draft",
      );
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
    renderDetails({ ...props, measurement: { ...props.measurement, name: "Renamed" } });
    expect(textarea.value).toBe("Draft");
    renderDetails({ ...props, measurement: firstMeasurement });
    expect(textarea.value).toBe("");
    expect(buttonByLabel("Save note").disabled).toBe(true);
    renderDetails(props);
    expect(textarea.value).toBe("Saved");
  });

  it("saves an editable measurement note", () => {
    const props = createProps({
      measurement: { ...firstMeasurement, note: "Existing note" },
    });
    renderDetails(props);

    const textarea = container?.querySelector<HTMLTextAreaElement>("textarea");
    if (!textarea) throw new Error("Measurement note editor was not rendered.");
    expect(textarea.value).toBe("Existing note");
    expect(textarea.getAttribute("aria-label")).toBe("Note");
    expect(container?.textContent).not.toContain("Note or description");
    expect(textarea.form?.id).toBe("measurement-note-form");
    expect(buttonByLabel("Save note").getAttribute("form")).toBe("measurement-note-form");
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
      setter?.call(textarea, "Check the ceiling height.");
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => buttonByLabel("Save note").click());

    expect(props.onSaveNote).toHaveBeenCalledWith("Check the ceiling height.");
  });

  it("keeps Save note disabled when only spaces around the saved note change", () => {
    const props = createProps({ measurement: { ...firstMeasurement, note: "Existing note" } });
    renderDetails(props);
    const textarea = container!.querySelector<HTMLTextAreaElement>("textarea")!;
    const type = (value: string) =>
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(
          textarea,
          value,
        );
        textarea.dispatchEvent(new Event("input", { bubbles: true }));
      });

    type("Existing note  ");
    expect(buttonByLabel("Save note").disabled).toBe(true);
    type("  ");
    expect(buttonByLabel("Save note").disabled).toBe(false);
    type("Existing note!");
    expect(buttonByLabel("Save note").disabled).toBe(false);
  });

  it("shows the new measurement when canonical selection changes while Details stays open", () => {
    const props = createProps();
    renderDetails(props);

    renderDetails(createProps({ ...props, measurement: secondMeasurement }));

    expect(container?.textContent).toContain("Lobby");
    expect(container?.getAttribute("aria-label")).toBeNull();
    expect(container?.querySelector('section[aria-label="Details for Lobby"]')).not.toBeNull();
  });

  describe("label position", () => {
    const resetButton = () =>
      Array.from(container!.querySelectorAll<HTMLButtonElement>("button")).find(
        (button) => button.textContent === "Reset label position",
      );

    it("offers a reset only for a moved label and reports it", () => {
      const onResetLabelPosition = vi.fn();
      renderDetails(createProps({ onResetLabelPosition }));
      expect(resetButton()).toBeUndefined();
      renderDetails(
        createProps({
          measurement: { ...firstMeasurement, labelOffset: { x: 3, y: -2 } },
          onResetLabelPosition,
        }),
      );
      act(() => resetButton()!.click());
      expect(onResetLabelPosition).toHaveBeenCalledOnce();
    });
  });

  describe("cloud color", () => {
    const cloud: Measurement = {
      id: "cloud-1",
      type: "cloud",
      name: "Cloud 1",
      calibrationId: "historical",
      classificationValueIds: [],
      visible: true,
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 0, y: 10 },
      ],
    };
    const swatches = () =>
      Array.from(
        container!.querySelectorAll<HTMLButtonElement>('[role="radiogroup"] [role="radio"]'),
      );

    it("offers the palette as an accessible radio group with red as the default", () => {
      renderDetails(createProps({ measurement: cloud, onChangeColor: vi.fn() }));

      const group = container!.querySelector('[role="radiogroup"]')!;
      expect(group.getAttribute("aria-label")).toBe("Cloud color");
      expect(swatches().map((swatch) => swatch.getAttribute("aria-label"))).toEqual([
        "Red",
        "Orange",
        "Yellow",
        "Green",
        "Blue",
        "Purple",
        "Magenta",
        "Dark gray",
      ]);
      expect(
        swatches().filter((swatch) => swatch.getAttribute("aria-checked") === "true"),
      ).toHaveLength(1);
      expect(swatches()[0]!.getAttribute("aria-checked")).toBe("true");
      expect(swatches().map((swatch) => swatch.tabIndex)).toEqual([0, -1, -1, -1, -1, -1, -1, -1]);
    });

    it("reports the chosen color and moves with the arrow keys", () => {
      const onChangeColor = vi.fn();
      renderDetails(
        createProps({ measurement: { ...cloud, color: "#2465c7" } as Measurement, onChangeColor }),
      );
      expect(swatches()[4]!.getAttribute("aria-checked")).toBe("true");

      act(() => swatches()[6]!.click());
      expect(onChangeColor).toHaveBeenLastCalledWith("#d6338a");

      act(() => {
        swatches()[4]!.dispatchEvent(
          new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }),
        );
      });
      expect(onChangeColor).toHaveBeenLastCalledWith("#7a4bd1");
    });

    it("falls back to red for unknown colors and wraps both selection and keyboard focus", () => {
      const onChangeColor = vi.fn();
      const show = (color: string) =>
        renderDetails(createProps({ measurement: { ...cloud, color }, onChangeColor }));
      show("#123456");
      const [red] = swatches();
      const last = swatches().at(-1)!;
      expect(red!.getAttribute("aria-checked")).toBe("true");
      expect(red!.tabIndex).toBe(0);
      const press = (key: string) =>
        act(() => {
          document.activeElement!.dispatchEvent(
            new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
          );
        });
      act(() => red!.focus());
      press("ArrowUp");
      expect(onChangeColor).toHaveBeenLastCalledWith("#3b4350");
      expect(document.activeElement).toBe(last);
      show("#3b4350");
      expect(last.tabIndex).toBe(0);
      expect(red!.tabIndex).toBe(-1);
      press("ArrowDown");
      expect(onChangeColor).toHaveBeenLastCalledWith("#d92d20");
      expect(document.activeElement).toBe(red);
    });

    it("is disabled while editing is blocked and hidden for other types or without a handler", () => {
      const onChangeColor = vi.fn();
      renderDetails(createProps({ measurement: cloud, onChangeColor, assignmentDisabled: true }));
      expect(swatches()).toHaveLength(8);
      expect(swatches().every((swatch) => swatch.disabled)).toBe(true);
      act(() => {
        swatches()[1]!.click();
        swatches()[0]!.dispatchEvent(
          new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }),
        );
      });
      expect(onChangeColor).not.toHaveBeenCalled();
      renderDetails(createProps({ measurement: cloud }));
      expect(swatches()).toHaveLength(0);
      renderDetails(createProps({ onChangeColor: vi.fn() }));
      expect(swatches()).toHaveLength(0);
    });
  });

  describe("revision cloud without measures", () => {
    const cloud: Measurement = {
      id: "cloud-1",
      type: "cloud",
      name: "Cloud 1",
      calibrationId: "historical",
      classificationValueIds: [],
      visible: true,
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 0, y: 10 },
      ],
    };
    const summary = () => container!.querySelector("[data-measurement-summary]");
    const scaleCell = () =>
      Array.from(container!.querySelectorAll("dl[aria-label='Measurement properties'] > div")).find(
        (cell) => cell.querySelector("dt")?.textContent === "Scale",
      );

    it("shows no value card and no zero when the project does not measure clouds", () => {
      renderDetails(createProps({ measurement: cloud }));

      expect(summary()).toBeNull();
      expect(container!.textContent).not.toContain("P 0");
      expect(container!.textContent).not.toContain("Repair required");
      expect(container!.textContent).not.toContain("m²");
    });

    it("shows None as the scale of a cloud drawn without one, even when clouds are measured", () => {
      const free: Measurement = { ...cloud, calibrationId: null } as Measurement;
      renderDetails(createProps({ measurement: free, measureClouds: true }));

      expect(summary()).toBeNull();
      expect(scaleCell()?.querySelector("dd")?.textContent).toBe("None");
      expect(container!.textContent).not.toContain("Scale unavailable");
    });

    it("shows the area and perimeter of a cloud with a scale when clouds are measured", () => {
      renderDetails(createProps({ measurement: cloud, measureClouds: true }));

      expect(summary()?.textContent).toMatch(/m²/);
      expect(scaleCell()?.querySelector("dd")?.textContent).toContain("Original scale");
    });
  });
});
