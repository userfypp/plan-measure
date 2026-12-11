/* @vitest-environment jsdom */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stubDialogMethods } from "../test/domTestUtils";
import type { ClassificationCatalog, PageState } from "../types/domain";
import TakeoffClassificationsDialog, {
  type TakeoffClassificationsDialogProps,
} from "./TakeoffClassificationsDialog";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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
    onExport: vi.fn(),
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

    const newDimInput = container.querySelector<HTMLInputElement>(
      'input[aria-label="New dimension name"]',
    )!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    act(() => {
      setter?.call(newDimInput, "Trade");
      newDimInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => {
      container.querySelector<HTMLButtonElement>('button[aria-label="Add dimension"]')?.click();
    });
    expect(props.onCreateDimension).toHaveBeenCalledWith("Trade");

    const templatesTab = container.querySelector<HTMLButtonElement>("#studio-tab-templates")!;
    act(() => templatesTab.click());
    expect(container.querySelector('input[aria-label="Search templates"]')).not.toBeNull();
  });
});
