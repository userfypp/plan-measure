/* @vitest-environment jsdom */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MeasurementViewModel } from "./measurementViewModels";
import { MeasurementCollection } from "./MeasurementCollection";

let root: Root | null = null;
let container: HTMLDivElement | null = null;

const measurements: Array<MeasurementViewModel & { selected: boolean }> = [
  {
    id: "line-1",
    type: "line",
    name: "Line 1",
    typeLabel: "Line",
    valueLabel: "1.00 m",
    calibrationSummary: "Scale 1 · Uniform",
    hasCalibration: true,
    visible: true,
    selected: true,
  },
  {
    id: "line-2",
    type: "line",
    name: "Line 2",
    typeLabel: "Line",
    valueLabel: "2.00 m",
    calibrationSummary: "Scale 1 · Uniform",
    hasCalibration: true,
    visible: true,
    selected: false,
  },
  {
    id: "polygon-1",
    type: "polygon",
    name: "Polygon 1",
    typeLabel: "Polygon",
    valueLabel: "P 4.00 m · A 1.00 m²",
    calibrationSummary: "Scale 1 · Uniform",
    hasCalibration: true,
    visible: true,
    selected: false,
  },
];

function renderCollection(
  list = measurements,
  onSelectMeasurement = vi.fn(),
  onToggleVisibility = vi.fn(),
) {
  act(() =>
    root!.render(
      <MeasurementCollection
        measurements={list}
        emptyMessage="Empty"
        onSelectMeasurement={onSelectMeasurement}
        onToggleVisibility={onToggleVisibility}
      />,
    ),
  );
  return { onSelectMeasurement, onToggleVisibility };
}

function renderGroupedCollection() {
  const onSetMeasurementsVisibility = vi.fn();
  act(() =>
    root!.render(
      <MeasurementCollection
        measurements={measurements}
        emptyMessage="Empty"
        onSelectMeasurement={vi.fn()}
        onToggleVisibility={vi.fn()}
        groupByDimensionId="trade"
        groups={[
          {
            key: "dimension:trade:value:first",
            dimensionLabel: "Trade",
            label: "First",
            archived: false,
            unassigned: false,
            measurementIds: ["line-1"],
            visibility: "visible",
          },
          {
            key: "dimension:trade:value:second",
            dimensionLabel: "Trade",
            label: "Second",
            archived: false,
            unassigned: false,
            measurementIds: ["line-2", "polygon-1"],
            visibility: "visible",
          },
        ]}
        onSetMeasurementsVisibility={onSetMeasurementsVisibility}
      />,
    ),
  );
  return { onSetMeasurementsVisibility };
}

function control(measurementId: string, kind: "selection" | "visibility"): HTMLButtonElement {
  const button = container?.querySelector<HTMLButtonElement>(
    `[data-measurement-id="${measurementId}"][data-measurement-control="${kind}"]`,
  );
  if (!button) throw new Error(`Missing ${kind} control for ${measurementId}`);
  return button;
}

function press(key: string) {
  act(() =>
    document.activeElement?.dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
    ),
  );
}

beforeEach(() => {
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value: vi.fn(),
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  if (root) act(() => root?.unmount());
  container?.remove();
  document.querySelectorAll('[role="tooltip"]').forEach((element) => element.remove());
  root = null;
  container = null;
});

describe("MeasurementCollection keyboard model", () => {
  it("exposes one Tab stop for the measurement list rather than one stop per row action", () => {
    renderCollection();
    const rowControls = Array.from(
      container!.querySelectorAll<HTMLButtonElement>("[data-measurement-control]"),
    );
    expect(rowControls.filter((button) => button.tabIndex === 0)).toEqual([
      control("line-1", "selection"),
    ]);
    expect(rowControls.every((button) => button.tabIndex <= 0)).toBe(true);
    // The list shows every page unless the Page filter narrows it, so its name names no page.
    expect(container!.querySelector('[role="list"]')?.getAttribute("aria-label")).toBe(
      "Measurements",
    );
  });

  it("uses vertical arrows for rows and horizontal arrows for the row action", () => {
    renderCollection();
    act(() => control("line-1", "selection").focus());

    press("ArrowDown");
    expect(document.activeElement).toBe(control("line-2", "selection"));
    press("ArrowRight");
    expect(document.activeElement).toBe(control("line-2", "visibility"));
    press("ArrowDown");
    expect(document.activeElement).toBe(control("polygon-1", "visibility"));
    press("ArrowLeft");
    expect(document.activeElement).toBe(control("polygon-1", "selection"));
    press("Home");
    expect(document.activeElement).toBe(control("line-1", "selection"));
    press("End");
    expect(document.activeElement).toBe(control("polygon-1", "selection"));

    const rowControls = Array.from(
      container!.querySelectorAll<HTMLButtonElement>("[data-measurement-control]"),
    );
    expect(rowControls.filter((button) => button.tabIndex === 0)).toEqual([
      control("polygon-1", "selection"),
    ]);
  });

  it("leaves arrows and Home/End with Alt, Ctrl or Cmd to the browser", () => {
    renderCollection();
    act(() => control("line-2", "selection").focus());
    for (const modifier of ["altKey", "ctrlKey", "metaKey"] as const) {
      for (const key of ["ArrowLeft", "ArrowRight", "ArrowDown", "ArrowUp", "Home", "End"]) {
        // ArrowLeft is a no-op on selection even if the modifier guard breaks.
        const start = control("line-2", key === "ArrowLeft" ? "visibility" : "selection");
        act(() => start.focus());
        const event = new KeyboardEvent("keydown", {
          key,
          [modifier]: true,
          bubbles: true,
          cancelable: true,
        });
        act(() => document.activeElement?.dispatchEvent(event));
        expect(event.defaultPrevented, `${modifier} ${key}`).toBe(false);
        expect(document.activeElement).toBe(start);
      }
    }
    press("ArrowRight");
    expect(document.activeElement).toBe(control("line-2", "visibility"));
  });

  it("keeps Enter/Space native activation semantics for selection and visibility", () => {
    const callbacks = renderCollection();
    act(() => control("line-2", "selection").click());
    act(() => control("line-2", "visibility").click());
    expect(callbacks.onSelectMeasurement).toHaveBeenCalledWith("line-2", false);
    expect(callbacks.onToggleVisibility).toHaveBeenCalledWith("line-2", false);
  });

  it("repairs the single Tab stop when the remembered row disappears", () => {
    renderCollection();
    act(() => control("line-2", "selection").focus());
    renderCollection(measurements.filter((measurement) => measurement.id !== "line-2"));

    const rowControls = Array.from(
      container!.querySelectorAll<HTMLButtonElement>("[data-measurement-control]"),
    );
    expect(rowControls.filter((button) => button.tabIndex === 0)).toEqual([
      control("line-1", "selection"),
    ]);
  });

  it("moves the single row Tab stop to a visible group when its remembered group collapses", () => {
    renderGroupedCollection();
    const collapseFirst = Array.from(container!.querySelectorAll<HTMLButtonElement>("button")).find(
      (button) => button.getAttribute("aria-label") === "Collapse Trade · First group",
    );
    if (!collapseFirst) throw new Error("First group toggle was not rendered.");

    act(() => collapseFirst.click());

    expect(control("line-1", "selection").closest("[hidden]")).not.toBeNull();
    const visibleRowControls = Array.from(
      container!.querySelectorAll<HTMLButtonElement>("[data-measurement-control]"),
    ).filter((button) => !button.closest("[hidden]"));
    expect(visibleRowControls.filter((button) => button.tabIndex === 0)).toEqual([
      control("line-2", "selection"),
    ]);
  });

  it("keeps one keyboard-focusable bulk visibility control per grouped header", () => {
    const { onSetMeasurementsVisibility } = renderGroupedCollection();
    const visibilityControls = Array.from(
      container!.querySelectorAll<HTMLButtonElement>("button[data-group-visibility]"),
    );

    expect(visibilityControls).toHaveLength(2);
    expect(visibilityControls.every((button) => button.tabIndex === 0)).toBe(true);
    expect(visibilityControls.every((button) => button.tabIndex <= 0)).toBe(true);
    expect(visibilityControls[0]?.getAttribute("aria-label")).toBe(
      "Hide all measurements in Trade · First; currently all visible",
    );

    act(() => visibilityControls[0]?.focus());
    expect(document.activeElement).toBe(visibilityControls[0]);
    act(() => visibilityControls[0]?.click());
    expect(onSetMeasurementsVisibility).toHaveBeenCalledWith(["line-1"], false);
  });

  it("merges identical single-child groups into one header with both controls", () => {
    const onSetMeasurementsVisibility = vi.fn();
    act(() =>
      root!.render(
        <MeasurementCollection
          measurements={measurements}
          emptyMessage="Empty"
          onSelectMeasurement={vi.fn()}
          onToggleVisibility={vi.fn()}
          groupByDimensionId="trade"
          groups={[
            {
              key: "trade:electrical",
              dimensionLabel: "Trade",
              label: "Electrical",
              archived: false,
              unassigned: false,
              measurementIds: ["line-1"],
              visibility: "visible",
              children: [
                {
                  key: "trade:electrical/status:unassigned",
                  dimensionLabel: "Status",
                  label: "Unclassified",
                  archived: false,
                  unassigned: false,
                  measurementIds: ["line-1"],
                  visibility: "visible",
                },
              ],
            },
          ]}
          onSetMeasurementsVisibility={onSetMeasurementsVisibility}
        />,
      ),
    );

    const merged = container!.querySelector<HTMLElement>(
      '[aria-label="Trade · Electrical, Status · Unclassified measurement group"]',
    );
    expect(merged).not.toBeNull();
    expect(merged!.querySelectorAll("section")).toHaveLength(0);
    const header = merged!.querySelector<HTMLElement>(":scope > header");
    expect(header?.querySelector('[aria-label="1 measurements"]')).not.toBeNull();
    const visibility = header?.querySelector<HTMLButtonElement>("[data-group-visibility]");
    expect(visibility?.getAttribute("aria-label")).toBe(
      "Hide all measurements in Trade · Electrical, Status · Unclassified; currently all visible",
    );
    act(() => visibility?.click());
    expect(onSetMeasurementsVisibility).toHaveBeenCalledWith(["line-1"], false);
    act(() => header?.querySelector<HTMLButtonElement>("button[aria-expanded]")?.click());
    expect(control("line-1", "selection").closest("[hidden]")).not.toBeNull();
  });

  it("collapses nested branches and applies visibility to exactly their descendant measurements", () => {
    const onSetMeasurementsVisibility = vi.fn();
    act(() =>
      root!.render(
        <MeasurementCollection
          measurements={measurements}
          emptyMessage="Empty"
          onSelectMeasurement={vi.fn()}
          onToggleVisibility={vi.fn()}
          groupByDimensionId="trade"
          groups={[
            {
              key: "trade:electrical",
              dimensionLabel: "Trade",
              label: "Electrical",
              archived: false,
              unassigned: false,
              measurementIds: ["line-1", "line-2"],
              visibility: "visible",
              children: [
                {
                  key: "trade:electrical/status:approved",
                  dimensionLabel: "Status",
                  label: "Approved",
                  archived: false,
                  unassigned: false,
                  measurementIds: ["line-1"],
                  visibility: "visible",
                },
                {
                  key: "trade:electrical/dimension:status:unclassified",
                  dimensionLabel: "Status",
                  label: "Unclassified",
                  archived: false,
                  unassigned: false,
                  measurementIds: ["line-2"],
                  visibility: "visible",
                },
              ],
            },
            {
              key: "trade:other",
              dimensionLabel: "Trade",
              label: "Other",
              archived: false,
              unassigned: false,
              measurementIds: ["polygon-1"],
              visibility: "visible",
            },
          ]}
          onSetMeasurementsVisibility={onSetMeasurementsVisibility}
        />,
      ),
    );

    expect(
      container!.querySelectorAll(
        '[data-measurement-id="line-1"][data-measurement-control="selection"]',
      ),
    ).toHaveLength(1);
    const approved = container!.querySelector<HTMLButtonElement>(
      '[aria-label="Collapse Status · Approved group"]',
    )!;
    act(() => approved.click());
    expect(control("line-1", "selection").closest("[hidden]")).not.toBeNull();
    expect(control("line-2", "selection").closest("[hidden]")).toBeNull();
    act(() =>
      container!
        .querySelector<HTMLButtonElement>(
          '[aria-label="Hide all measurements in Status · Unclassified; currently all visible"]',
        )
        ?.click(),
    );
    expect(onSetMeasurementsVisibility).toHaveBeenCalledWith(["line-2"], false);
    act(() =>
      container!
        .querySelector<HTMLButtonElement>(
          '[aria-label="Hide all measurements in Trade · Electrical; currently all visible"]',
        )
        ?.click(),
    );
    expect(onSetMeasurementsVisibility).toHaveBeenCalledWith(["line-1", "line-2"], false);

    act(() =>
      container!
        .querySelector<HTMLButtonElement>('[aria-label="Collapse Trade · Electrical group"]')
        ?.click(),
    );
    expect(control("line-2", "selection").closest("[hidden]")).not.toBeNull();
    expect(control("polygon-1", "selection").closest("[hidden]")).toBeNull();
    expect(control("polygon-1", "selection").tabIndex).toBe(0);
  });
});

describe("additive measurement selection", () => {
  it.each(["shiftKey", "ctrlKey", "metaKey"])("forwards %s from row activation", (modifier) => {
    const { onSelectMeasurement } = renderCollection();
    act(() =>
      control("line-2", "selection").dispatchEvent(
        new MouseEvent("click", { bubbles: true, [modifier]: true }),
      ),
    );
    expect(onSelectMeasurement).toHaveBeenCalledWith("line-2", true);
  });
});

describe("large measurement collection", () => {
  const largeMeasurements = Array.from({ length: 5000 }, (_, index) => ({
    ...measurements[0]!,
    id: `perf-${index}`,
    name: `Measurement ${index}`,
    selected: index === 0,
  }));

  it("mounts exactly 100 rows normally but virtualizes 101 without losing the last row", () => {
    renderCollection(largeMeasurements.slice(0, 100));
    expect(container!.querySelectorAll('[role="listitem"]')).toHaveLength(100);
    expect(control("perf-99", "selection").getAttribute("aria-label")).toBe(
      "Select measurement Measurement 99",
    );

    renderCollection(largeMeasurements.slice(0, 101));
    expect(container!.querySelectorAll('[role="listitem"]').length).toBeLessThan(100);
    expect(container!.querySelector('[data-measurement-id="perf-100"]')).toBeNull();
    act(() => control("perf-0", "selection").focus());
    press("End");
    const last = control("perf-100", "selection");
    expect(document.activeElement).toBe(last);
    expect(last.closest('[role="listitem"]')?.getAttribute("aria-setsize")).toBe("101");
  });

  it("bounds mounted rows and preserves Home/End focus across the entire model", () => {
    renderCollection(largeMeasurements);
    expect(container!.querySelectorAll('[role="listitem"]').length).toBeLessThan(40);
    expect(
      control("perf-0", "selection").closest('[role="listitem"]')?.getAttribute("aria-setsize"),
    ).toBe("5000");
    act(() => control("perf-0", "selection").focus());
    press("End");
    expect(document.activeElement).toBe(control("perf-4999", "selection"));
    expect(
      control("perf-4999", "selection").closest('[role="listitem"]')?.getAttribute("aria-posinset"),
    ).toBe("5000");
    press("ArrowUp");
    expect(document.activeElement).toBe(control("perf-4998", "selection"));
    press("ArrowRight");
    expect(document.activeElement).toBe(control("perf-4998", "visibility"));
    press("Home");
    expect(document.activeElement).toBe(control("perf-0", "visibility"));
  });

  it("renders the scrolled window while keeping a focused row mounted", () => {
    renderCollection(largeMeasurements);
    act(() => control("perf-0", "selection").focus());
    const collection = container!.querySelector<HTMLElement>(
      '[aria-label="Measurement collection"]',
    )!;
    act(() => {
      collection.scrollTop = 49 * 2500;
      collection.dispatchEvent(new Event("scroll"));
    });
    expect(document.activeElement).toBe(control("perf-0", "selection"));
    expect(control("perf-2500", "selection")).toBeDefined();
    expect(container!.querySelector('[data-measurement-id="perf-1000"]')).toBeNull();
    expect(container!.querySelectorAll('[role="listitem"]').length).toBeLessThan(40);
  });

  it("tracks the scroll in steps yet always mounts the whole visible band", () => {
    renderCollection(largeMeasurements);
    const collection = container!.querySelector<HTMLElement>(
      '[aria-label="Measurement collection"]',
    )!;
    const mounted = () =>
      Array.from(container!.querySelectorAll('[role="listitem"]')).map((item) =>
        item.getAttribute("aria-posinset"),
      );
    // A multiple of the 120 px step, so the offsets below stay inside one step.
    const stepTop = 120 * 1020;
    function scrollTo(top: number) {
      act(() => {
        collection.scrollTop = top;
        collection.dispatchEvent(new Event("scroll"));
      });
    }
    scrollTo(stepTop);
    const stepStart = mounted();
    // Pixels inside one step leave the rendered window as it was, so no row work runs for them.
    scrollTo(stepTop + 20);
    expect(mounted()).toEqual(stepStart);
    // The last pixel before the next step still has the 640 px fallback viewport mounted.
    scrollTo(stepTop + 119);
    const visibleFirst = Math.ceil((stepTop + 119) / 49) + 1;
    const visibleLast = Math.floor((stepTop + 119 + 640) / 49);
    for (let position = visibleFirst; position <= visibleLast; position += 1)
      expect(mounted()).toContain(String(position));
  });

  function renderManyGroups() {
    act(() =>
      root!.render(
        <MeasurementCollection
          measurements={largeMeasurements}
          emptyMessage="Empty"
          onSelectMeasurement={vi.fn()}
          onToggleVisibility={vi.fn()}
          groupByDimensionId="trade"
          groups={largeMeasurements.map((measurement, index) => ({
            key: `group-${index}`,
            dimensionLabel: "Trade",
            label: `Group ${index}`,
            archived: false,
            unassigned: false,
            measurementIds: [measurement.id],
            visibility: "visible" as const,
          }))}
          onSetMeasurementsVisibility={vi.fn()}
        />,
      ),
    );
  }

  it("updates virtual offsets from observed variable row heights", () => {
    let notify: ResizeObserverCallback | undefined;
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: ResizeObserverCallback) {
          notify = callback;
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    try {
      renderCollection(largeMeasurements);
      const row = control("perf-0", "selection").closest<HTMLElement>('[role="listitem"]')!;
      vi.spyOn(row, "getBoundingClientRect").mockReturnValue({ height: 500 } as DOMRect);
      const observation: ResizeObserverEntry = {
        target: row,
        contentRect: row.getBoundingClientRect(),
        borderBoxSize: [],
        contentBoxSize: [],
        devicePixelContentBoxSize: [],
      };
      act(() => notify!([observation], {} as ResizeObserver));
      expect(container!.querySelector('[data-measurement-id="perf-9"]')).toBeNull();
      expect(control("perf-7", "selection")).toBeDefined();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("virtualizes group headers and navigates rows across offscreen groups", () => {
    renderManyGroups();
    expect(container!.querySelectorAll("header").length).toBeLessThan(20);
    act(() => control("perf-0", "selection").focus());
    press("End");
    expect(document.activeElement).toBe(control("perf-4999", "selection"));
    expect(
      control("perf-4999", "selection").closest(
        '[aria-label="Trade · Group 4999 measurement group"]',
      ),
    ).not.toBeNull();
    press("Home");
    expect(document.activeElement).toBe(control("perf-0", "selection"));
  });

  it("preserves Tab navigation to group controls beyond the mounted window", () => {
    renderManyGroups();
    const firstToggle = container!.querySelector<HTMLButtonElement>(
      '[aria-label="Collapse Trade · Group 0 group"]',
    )!;
    act(() => firstToggle.focus());
    for (let index = 0; index < 45; index += 1) press("Tab");
    expect(document.activeElement?.getAttribute("aria-label")).toBe(
      "Collapse Trade · Group 22 group",
    );
    expect(container!.querySelectorAll("header").length).toBeLessThan(20);
  });

  it("excludes collapsed grouped rows from keyboard navigation", () => {
    act(() =>
      root!.render(
        <MeasurementCollection
          measurements={largeMeasurements}
          emptyMessage="Empty"
          onSelectMeasurement={vi.fn()}
          onToggleVisibility={vi.fn()}
          groupByDimensionId="trade"
          groups={[
            {
              key: "first",
              dimensionLabel: "Trade",
              label: "First",
              archived: false,
              unassigned: false,
              measurementIds: ["perf-0"],
              visibility: "visible",
            },
            {
              key: "remaining",
              dimensionLabel: "Trade",
              label: "Remaining",
              archived: false,
              unassigned: false,
              measurementIds: largeMeasurements.slice(1).map((measurement) => measurement.id),
              visibility: "visible",
            },
          ]}
          onSetMeasurementsVisibility={vi.fn()}
        />,
      ),
    );
    act(() =>
      container!
        .querySelector<HTMLButtonElement>('[aria-label="Collapse Trade · First group"]')!
        .click(),
    );
    expect(container!.querySelector('[data-measurement-id="perf-0"]')).toBeNull();
    expect(control("perf-1", "selection").tabIndex).toBe(0);
    act(() => control("perf-1", "selection").focus());
    press("End");
    expect(document.activeElement).toBe(control("perf-4999", "selection"));
  });
});
