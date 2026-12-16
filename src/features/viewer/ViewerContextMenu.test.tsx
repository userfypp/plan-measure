/* @vitest-environment jsdom */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getSelectedCountItem, setSelectedCountItem } from "../measurements/countItemFocus";
import type { Measurement } from "../../types/domain";
import {
  buildViewerContextMenuItems,
  ViewerContextMenu,
  type ViewerContextMenuModel,
} from "./ViewerContextMenu";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const polygonMeasurement: Measurement = {
  id: "poly-1",
  name: "Parcel",
  type: "polygon",
  calibrationId: "cal-1",
  points: [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
    { x: 100, y: 100 },
    { x: 0, y: 100 },
  ],
  classificationValueIds: [],
  visible: true,
};

const lineMeasurement: Measurement = {
  id: "line-1",
  name: "Edge",
  type: "line",
  calibrationId: "cal-1",
  points: [
    { x: 0, y: 0 },
    { x: 50, y: 0 },
  ],
  classificationValueIds: [],
  visible: true,
};

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = null;
  container = null;
});

function renderHost(
  overrides: Partial<ViewerContextMenuModel & { onClose: (restoreFocus?: boolean) => void }> = {},
) {
  const onClose = overrides.onClose ?? vi.fn();
  const model: ViewerContextMenuModel = {
    request: { kind: "measurement", clientX: 120, clientY: 160, measurementId: "poly-1" },
    selectedMeasurements: [polygonMeasurement],
    pageMeasurementIds: ["poly-1", "line-1"],
    showLabels: true,
    canPaste: true,
    duplicateDisabled: false,
    copyDisabled: false,
    canSubtractArea: true,
    onOpenDetails: vi.fn(),
    onDuplicate: vi.fn(),
    onCopy: vi.fn(),
    onPaste: vi.fn(),
    onToggleVisibility: vi.fn(),
    onSubtractArea: vi.fn(),
    onDelete: vi.fn(),
    onToggleLabels: vi.fn(),
    onSelectAll: vi.fn(),
    ...overrides,
  };
  const items = buildViewerContextMenuItems(model);
  act(() => {
    root!.render(
      <ViewerContextMenu
        x={model.request.clientX}
        y={model.request.clientY}
        items={items}
        onClose={onClose}
      />,
    );
  });
  return { ...model, onClose };
}

function menuItems(): HTMLButtonElement[] {
  return Array.from(document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));
}

describe("ViewerContextMenu", () => {
  it("returns to the entire count and labels actions that affect all items", () => {
    setSelectedCountItem({ measurementId: "c1", index: 0 });
    const props = renderHost({
      request: { kind: "measurement", clientX: 120, clientY: 160, measurementId: "c1" },
      selectedMeasurements: [{ ...lineMeasurement, type: "count", id: "c1", calibrationId: null }],
    });
    expect(menuItems().map((item) => item.textContent)).toEqual([
      "Select entire count",
      "Count details",
      "Duplicate count",
      "Copy count",
      "Hide count",
      "Delete count",
    ]);
    act(() => menuItems()[0]!.click());
    expect(getSelectedCountItem()).toBeNull();
    expect(props.onClose).toHaveBeenCalledWith(true);
    expect(props.onDelete).not.toHaveBeenCalled();
  });

  it("shows single area measurement actions including Subtract area and runs callbacks", () => {
    const props = renderHost();
    expect(menuItems().map((item) => item.textContent)).toEqual([
      "Details",
      "Duplicate",
      "Copy",
      "Hide",
      "Subtract area",
      "Delete",
    ]);

    act(() => menuItems()[4]!.click());
    expect(props.onSubtractArea).toHaveBeenCalledOnce();
    expect(props.onClose).toHaveBeenCalledWith(false);
  });

  it("omits Subtract area for non-area measurements and omits single-only actions for multi-selection", () => {
    renderHost({
      request: { kind: "measurement", clientX: 120, clientY: 160, measurementId: "line-1" },
      selectedMeasurements: [lineMeasurement],
    });
    expect(menuItems().map((item) => item.textContent)).toEqual([
      "Details",
      "Duplicate",
      "Copy",
      "Hide",
      "Delete",
    ]);

    renderHost({
      selectedMeasurements: [polygonMeasurement, lineMeasurement],
    });
    expect(menuItems().map((item) => item.textContent)).toEqual([
      "Duplicate",
      "Copy",
      "Hide",
      "Delete",
    ]);
  });

  it("shows empty-canvas actions and draft actions with disabled states", () => {
    const onFitPage = vi.fn();
    const onActualSize = vi.fn();
    const canvasProps = renderHost({
      request: { kind: "canvas", clientX: 80, clientY: 90, onFitPage, onActualSize },
      canPaste: false,
      showLabels: false,
    });
    const canvasButtons = menuItems();
    expect(canvasButtons.map((item) => item.textContent)).toEqual([
      "Paste",
      "Fit page",
      "Actual size",
      "Show labels",
      "Select all",
    ]);
    expect(canvasButtons[0]!.disabled).toBe(true);
    act(() => canvasButtons[1]!.click());
    expect(onFitPage).toHaveBeenCalledOnce();
    act(() => canvasButtons[4]!.click());
    expect(canvasProps.onSelectAll).toHaveBeenCalledOnce();

    const onFinish = vi.fn();
    const onUndoPoint = vi.fn();
    const onCancel = vi.fn();
    renderHost({
      request: {
        kind: "draft",
        clientX: 100,
        clientY: 100,
        showFinish: true,
        canFinish: false,
        canUndoPoint: true,
        onFinish,
        onUndoPoint,
        onCancel,
      },
    });
    const draftButtons = menuItems();
    expect(draftButtons.map((item) => item.textContent)).toEqual([
      "Finish",
      "Undo last point",
      "Cancel",
    ]);
    expect(draftButtons[0]!.disabled).toBe(true);
    expect(draftButtons[1]!.disabled).toBe(false);
    act(() => draftButtons[1]!.click());
    expect(onUndoPoint).toHaveBeenCalledOnce();
  });

  it("supports keyboard navigation skipping disabled items, Escape dismissal, and outside dismissal", () => {
    const props = renderHost({
      request: {
        kind: "canvas",
        clientX: 80,
        clientY: 90,
        onFitPage: vi.fn(),
        onActualSize: vi.fn(),
      },
      canPaste: false,
    });
    const items = menuItems();
    const menu = document.body.querySelector<HTMLDivElement>('[role="menu"]')!;
    expect(document.activeElement).toBe(menu);

    // ArrowDown skips disabled Paste and lands on Fit page
    act(() => {
      menu.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    });
    expect(document.activeElement).toBe(items[1]);

    act(() => {
      menu.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    });
    expect(document.activeElement).toBe(items[2]);

    act(() => {
      menu.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    });
    expect(document.activeElement).toBe(items[4]);

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(props.onClose).toHaveBeenCalledWith(true);

    act(() => {
      window.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    });
    expect(props.onClose).toHaveBeenCalledWith(false);
  });
});
