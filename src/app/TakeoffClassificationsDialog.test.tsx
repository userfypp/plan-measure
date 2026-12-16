/* @vitest-environment jsdom */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stubDialogMethods } from "../test/domTestUtils";
import type { ClassificationCatalog, PageState } from "../types/domain";
import TakeoffClassificationsDialog, {
  type TakeoffClassificationsDialogProps,
} from "./TakeoffClassificationsDialog";

const catalog: ClassificationCatalog = {
  dimensions: [
    {
      id: "house",
      name: "House",
      archived: false,
      values: [
        { id: "living", name: "Living", archived: false },
        { id: "kitchen", name: "Kitchen", archived: false },
      ],
    },
  ],
};

const pages: Record<number, PageState> = {
  1: {
    pageNumber: 1,
    activeCalibrationId: "cal-1",
    nextCalibrationNumber: 2,
    calibrations: [
      {
        id: "cal-1",
        name: "Site 1:100",
        mode: "uniform",
        start: { x: 0, y: 0 },
        end: { x: 100, y: 0 },
        referenceDistanceMm: 10000,
      },
    ],
    measurements: [
      {
        id: "m-1",
        type: "rectangle",
        name: "Living room",
        calibrationId: "cal-1",
        classificationValueIds: ["living"],
        visible: true,
        points: [
          { x: 0, y: 0 },
          { x: 40, y: 0 },
          { x: 40, y: 30 },
          { x: 0, y: 30 },
        ],
      },
      {
        id: "m-2",
        type: "line",
        name: "Kitchen counter",
        calibrationId: "cal-1",
        classificationValueIds: ["kitchen"],
        visible: true,
        points: [
          { x: 0, y: 0 },
          { x: 50, y: 0 },
        ],
      },
    ],
    nextMeasurementNumber: {
      line: 2,
      polyline: 1,
      polygon: 1,
      rectangle: 2,
      ellipse: 1,
      cloud: 1,
      count: 1,
    },
  },
};

let container: HTMLDivElement;
let root: Root;
let restoreDialogMethods: () => void;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  restoreDialogMethods = stubDialogMethods();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  restoreDialogMethods();
  container.remove();
});

function createProps(
  overrides: Partial<TakeoffClassificationsDialogProps> = {},
): TakeoffClassificationsDialogProps {
  return {
    initialTab: "takeoff",
    pages,
    catalog,
    rates: [
      {
        valueId: "living",
        derivation: null,
        price: { amount: 100, unit: "m²", basis: "area" },
      },
    ],
    currency: "EUR",
    displayUnit: "m",
    decimalPlaces: 2,
    areaDisplay: "auto",
    measureClouds: false,
    pageLabelOverrides: { 1: "A-101" },
    sourcePageLabels: null,
    onOpenMeasurement: vi.fn(),
    onCreateDimension: vi.fn(),
    onRenameDimension: vi.fn(),
    onDeleteDimension: vi.fn(),
    onArchiveDimension: vi.fn(),
    onRestoreDimension: vi.fn(),
    onCreateValue: vi.fn(),
    onRenameValue: vi.fn(),
    onDeleteValue: vi.fn(),
    onArchiveValue: vi.fn(),
    onRestoreValue: vi.fn(),
    onSetValueRates: vi.fn(() => true),
    onApplyTemplate: vi.fn(() => true),
    onClose: vi.fn(),
    ...overrides,
  };
}

function submitName(label: string, name: string) {
  const input = container.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    setter.call(input, name);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const form = input.form!;
  act(() => form.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
  return form.querySelector('[role="alert"]')?.textContent;
}

function clickAction(label: string, value?: string) {
  if (value)
    act(() =>
      container
        .querySelector<HTMLButtonElement>(`button[aria-label="Actions for ${value}"]`)!
        .click(),
    );
  const choices = value
    ? document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')
    : container.querySelectorAll<HTMLButtonElement>("button");
  const button = [...choices].find((item) => item.textContent?.trim() === label);
  if (!button) throw new Error(`Missing action: ${label}`);
  act(() => button.click());
}

describe("TakeoffClassificationsDialog", () => {
  it("renders Takeoff KPI cards, distribution bars, and expandable breakdown rows", () => {
    const props = createProps();
    act(() => root.render(<TakeoffClassificationsDialog {...props} />));

    expect(container.textContent).toContain("Total area");
    expect(container.textContent).toContain("Estimated cost");
    expect(container.textContent).toContain("Distribution by Cost");
    expect(container.textContent).toContain("Share");

    const livingToggle = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(
      (button) => button.textContent?.includes("Living"),
    )!;
    act(() => livingToggle.click());

    const sourceButton = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(
      (button) => button.textContent?.includes("Living room"),
    )!;
    act(() => sourceButton.click());
    expect(props.onClose).toHaveBeenCalledOnce();
    expect(props.onOpenMeasurement).toHaveBeenCalledWith(1, "m-1");
  });

  it("supports switching between Classification, Page, and Type breakdowns in Takeoff", () => {
    const props = createProps();
    act(() => root.render(<TakeoffClassificationsDialog {...props} />));

    const groupByTrigger = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Group takeoff by"]',
    )!;
    expect(groupByTrigger.textContent).toBe("Classification");
    act(() => groupByTrigger.click());
    const typeOption = Array.from(
      document.querySelectorAll<HTMLElement>('[role="menuitemradio"]'),
    ).find((option) => option.textContent === "Type")!;
    act(() => typeOption.click());
    expect(container.textContent).toContain("Rectangle");
    expect(container.textContent).toContain("Line");
  });

  it("falls back to Page grouping when the last classification dimension is removed", () => {
    const props = createProps();
    act(() => root.render(<TakeoffClassificationsDialog {...props} />));
    expect(
      container.querySelector<HTMLButtonElement>('button[aria-label="Group takeoff by"]')!
        .textContent,
    ).toBe("Classification");

    act(() =>
      root.render(<TakeoffClassificationsDialog {...props} catalog={{ dimensions: [] }} />),
    );
    expect(
      container.querySelector<HTMLButtonElement>('button[aria-label="Group takeoff by"]')!
        .textContent,
    ).toBe("Page");
  });

  it("switches tabs cleanly and supports dimension/value creation in Classifications", () => {
    const props = createProps({ initialTab: "classifications" });
    act(() => root.render(<TakeoffClassificationsDialog {...props} />));

    expect(container.textContent).toContain("Living");
    expect(container.textContent).toContain("Kitchen");
    expect(container.textContent).toContain("Edit rates");

    submitName("New dimension name", " Trade ");
    expect(props.onCreateDimension).toHaveBeenCalledExactlyOnceWith("Trade");
    submitName("Add value to House", " Bathroom ");
    expect(props.onCreateValue).toHaveBeenCalledExactlyOnceWith("house", "Bathroom");

    const templatesTab = container.querySelector<HTMLButtonElement>("#studio-tab-templates")!;
    act(() => templatesTab.click());
    expect(container.querySelector('input[aria-label="Search templates"]')).not.toBeNull();
  });

  it("explains invalid names on the Classifications tab without sending edits", () => {
    const source = structuredClone(catalog);
    source.dimensions.push({ id: "cafe", name: "Café", archived: true, values: [] });
    const props = createProps({ initialTab: "classifications", catalog: source });
    act(() => root.render(<TakeoffClassificationsDialog {...props} />));
    const dimError = "A dimension with this name already exists.";
    const valueError = "A value with this name already exists.";
    expect(submitName("New dimension name", " ")).toBe("Enter a dimension name.");
    expect(submitName("New dimension name", " CAFE\u0301 ")).toBe(dimError);
    expect(submitName("Add value to House", " ")).toBe("Enter a value name.");
    expect(submitName("Add value to House", " KITCHEN ")).toBe(valueError);
    expect(props.onCreateDimension).not.toHaveBeenCalled();
    expect(props.onCreateValue).not.toHaveBeenCalled();
    clickAction("Rename");
    expect(submitName("Rename dimension", "  ")).toBe("Enter a name.");
    expect(submitName("Rename dimension", " CAFE\u0301 ")).toBe(dimError);
    expect(props.onRenameDimension).not.toHaveBeenCalled();
    submitName("Rename dimension", " House ");
    expect(props.onRenameDimension).not.toHaveBeenCalled();
    clickAction("Rename", "Living");
    expect(submitName("Rename value", " ")).toBe("Enter a name.");
    expect(submitName("Rename value", "kitchen")).toBe(valueError);
    expect(props.onRenameValue).not.toHaveBeenCalled();
    submitName("Rename value", " Dining ");
    expect(props.onRenameValue).toHaveBeenCalledExactlyOnceWith("house", "living", "Dining");
  });

  it("routes archive and restore to the right IDs when the catalog changes", () => {
    const props = createProps({ initialTab: "classifications" });
    const render = (source: ClassificationCatalog) =>
      act(() => root.render(<TakeoffClassificationsDialog {...props} catalog={source} />));
    render(catalog);
    clickAction("Archive", "Living");
    expect(props.onArchiveValue).toHaveBeenCalledExactlyOnceWith("house", "living");
    const archivedValue = structuredClone(catalog);
    archivedValue.dimensions[0]!.values[0]!.archived = true;
    render(archivedValue);
    clickAction("Restore", "Living");
    expect(props.onRestoreValue).toHaveBeenCalledExactlyOnceWith("house", "living");
    render(catalog);
    clickAction("Archive");
    expect(props.onArchiveDimension).toHaveBeenCalledExactlyOnceWith("house");
    render({ dimensions: [{ ...catalog.dimensions[0]!, archived: true }] });
    expect(container.querySelector('input[aria-label="Add value to House"]')).toBeNull();
    clickAction("Restore");
    expect(props.onRestoreDimension).toHaveBeenCalledExactlyOnceWith("house");
    expect(props.onDeleteValue).not.toHaveBeenCalled();
    expect(props.onDeleteDimension).not.toHaveBeenCalled();
  });
});
