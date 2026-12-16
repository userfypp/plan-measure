/* @vitest-environment jsdom */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getSelectedCountItem,
  setSelectedCountItem,
} from "../features/measurements/countItemFocus";
import type { CountMeasurement, Measurement } from "../types/domain";
import CountItemToolbar from "./CountItemToolbar";

const mocks = vi.hoisted(() => ({
  session: { currentPage: 1, pages: { 1: { pageNumber: 1, measurements: [] as Measurement[] } } },
  renameCountItem: vi.fn(),
  removeCountItem: vi.fn(),
}));

vi.mock("./sessionState", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./sessionState")>()),
  useSessionState: () => mocks,
}));

function countMeasurement(
  id: string,
  name: string,
  count = 3,
  itemNames?: string[],
): CountMeasurement {
  return {
    id,
    name,
    type: "count",
    calibrationId: null,
    classificationValueIds: [],
    visible: true,
    points: Array.from({ length: count }, (_, idx) => ({ x: 10 + idx * 10, y: 20 })),
    itemNames,
  };
}

function setInputValue(input: HTMLInputElement, value: string) {
  const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!;
  descriptor.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  mocks.renameCountItem.mockReset();
  mocks.removeCountItem.mockReset();
  setSelectedCountItem(null);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  setSelectedCountItem(null);
  container.remove();
  vi.restoreAllMocks();
});

function renderToolbar(
  measurement: CountMeasurement,
  otherMeasurements: Measurement[] = [],
  onMove = vi.fn(),
  onDeleteCount = vi.fn(),
) {
  mocks.session = {
    currentPage: 1,
    pages: {
      1: {
        pageNumber: 1,
        measurements: [measurement, ...otherMeasurements],
      },
    },
  };
  act(() => {
    root.render(
      <CountItemToolbar measurement={measurement} onMove={onMove} onDeleteCount={onDeleteCount}>
        <div data-testid="fallback-controls">Count controls</div>
      </CountItemToolbar>,
    );
  });
  return { onMove, onDeleteCount };
}

describe("CountItemToolbar", () => {
  it("renders fallback children unless a valid item of this measurement is selected", () => {
    const measurement = countMeasurement("c1", "Outlets", 2);
    renderToolbar(measurement);
    expect(container.querySelector('[data-testid="fallback-controls"]')).not.toBeNull();

    // Another measurement's item selected
    act(() => setSelectedCountItem({ measurementId: "other", index: 0 }));
    expect(container.querySelector('[data-testid="fallback-controls"]')).not.toBeNull();

    // Out-of-bounds item index
    act(() => setSelectedCountItem({ measurementId: "c1", index: 2 }));
    expect(container.querySelector('[data-testid="fallback-controls"]')).not.toBeNull();

    // Valid item selected replaces children with item controls
    act(() => setSelectedCountItem({ measurementId: "c1", index: 1 }));
    expect(container.querySelector('[data-testid="fallback-controls"]')).toBeNull();
    expect(container.querySelector('button[aria-label="Back to Outlets"]')).not.toBeNull();
  });

  it("keeps the parent visible and cycles between items without modifying the count", () => {
    const count = countMeasurement("c1", "Lights", 3, ["Lobby", "", "Desk"]);
    renderToolbar(count);
    act(() => setSelectedCountItem({ measurementId: count.id, index: 0 }));
    const button = (label: string) =>
      container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
    expect(button("Back to Lights").textContent).toBe("Lights");
    act(() => button("Previous item").click());
    expect(button("Rename item 3").textContent).toBe("Desk");
    expect(container.textContent).toContain("3 / 3");
    act(() => button("Next item").click());
    expect(button("Rename item 1").textContent).toBe("Lobby");
    expect(getSelectedCountItem()).toEqual({ measurementId: count.id, index: 0 });
    expect(mocks.removeCountItem).not.toHaveBeenCalled();
  });

  it("clears selected count item when clicking the Back button", () => {
    const measurement = countMeasurement("c1", "Doors", 2);
    renderToolbar(measurement);
    act(() => setSelectedCountItem({ measurementId: "c1", index: 0 }));

    const back = container.querySelector<HTMLButtonElement>('button[aria-label="Back to Doors"]')!;
    act(() => back.click());
    expect(getSelectedCountItem()).toBeNull();
    expect(container.querySelector('[data-testid="fallback-controls"]')).not.toBeNull();
  });

  it("supports inline renaming, IME Enter guard, Escape cancel with focus return, and edit.rename shortcut", () => {
    const measurement = countMeasurement("c1", "Fixtures", 2, ["First", ""]);
    renderToolbar(measurement);
    act(() => setSelectedCountItem({ measurementId: "c1", index: 0 }));

    const trigger = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Rename item 1"]',
    )!;
    act(() => trigger.click());

    const input = container.querySelector<HTMLInputElement>('input[aria-label="Name for item 1"]')!;
    expect(input.value).toBe("First");

    // IME composition Enter does not submit.
    act(() => {
      setInputValue(input, "Composed");
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true }),
      );
    });
    expect(mocks.renameCountItem).not.toHaveBeenCalled();

    // Escape cancels without renaming and returns focus to trigger.
    act(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(mocks.renameCountItem).not.toHaveBeenCalled();
    const reopenedTrigger = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Rename item 1"]',
    )!;
    expect(document.activeElement).toBe(reopenedTrigger);

    // edit.rename shortcut (F2) opens editor and trimmed submit saves.
    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "F2", bubbles: true, cancelable: true }),
      );
    });
    const shortcutInput = container.querySelector<HTMLInputElement>(
      'input[aria-label="Name for item 1"]',
    )!;
    act(() => setInputValue(shortcutInput, "  Panel A  "));
    const form = container.querySelector<HTMLFormElement>('form[aria-label="Rename item 1"]')!;
    act(() => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));

    expect(mocks.renameCountItem).toHaveBeenCalledWith({
      pageNumber: 1,
      id: "c1",
      itemIndex: 0,
      name: "Panel A",
    });
  });

  it("disables Move menu when no other count exists, and moves to another (including hidden) count when available", () => {
    const measurement = countMeasurement("c1", "Valves", 2);
    const { onMove } = renderToolbar(measurement);
    act(() => setSelectedCountItem({ measurementId: "c1", index: 1 }));

    const disabledMove = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Move item 2 to another count"]',
    )!;
    expect(disabledMove.disabled).toBe(true);

    const targetHidden: CountMeasurement = {
      ...countMeasurement("c2", "Backup Valves", 1),
      visible: false,
    };
    renderToolbar(measurement, [targetHidden], onMove);
    const enabledMove = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Move item 2 to another count"]',
    )!;
    expect(enabledMove.disabled).toBe(false);

    act(() => enabledMove.click());
    const menuItem = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]')).find(
      (el) => el.textContent?.includes("Backup Valves (hidden)"),
    );
    expect(menuItem).toBeDefined();

    act(() => menuItem!.click());
    expect(onMove).toHaveBeenCalledWith(1, "c2");
    expect(getSelectedCountItem()).toBeNull();
  });

  it("removes individual items (clamping selection index) and delegates deleting the last item to onDeleteCount", () => {
    const multi = countMeasurement("c1", "Lights", 3);
    const onDeleteCount = vi.fn();
    renderToolbar(multi, [], vi.fn(), onDeleteCount);
    act(() => setSelectedCountItem({ measurementId: "c1", index: 2 }));

    const deleteButton = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Delete item 3"]',
    )!;
    act(() => deleteButton.click());
    expect(mocks.removeCountItem).toHaveBeenCalledWith({
      pageNumber: 1,
      id: "c1",
      itemIndex: 2,
    });
    expect(getSelectedCountItem()).toEqual({ measurementId: "c1", index: 1 });
    expect(onDeleteCount).not.toHaveBeenCalled();

    // edit.delete shortcut (Delete) on a single-item count invokes onDeleteCount.
    const single = countMeasurement("c-single", "Single Light", 1);
    renderToolbar(single, [], vi.fn(), onDeleteCount);
    act(() => setSelectedCountItem({ measurementId: "c-single", index: 0 }));
    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Delete", bubbles: true, cancelable: true }),
      );
    });
    expect(onDeleteCount).toHaveBeenCalledOnce();
  });
});
