/* @vitest-environment jsdom */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEmptySession } from "../../app/sessionState";
import { resetAppPreferences, setAppPreference } from "../../utils/appPreferences";
import type { PageCalibration, PathMeasurement } from "../../types/domain";
import { TakeoffWorkspace } from "./TakeoffWorkspace";

let container: HTMLDivElement;
let root: Root;

function fixture() {
  const session = createEmptySession({ name: "Plan.pdf", size: 1, lastModified: 1 }, 2);
  session.classificationCatalog.dimensions = [
    {
      id: "trade",
      name: "Trade",
      archived: false,
      values: [{ id: "old", name: "Old", archived: true }],
    },
  ];
  for (const page of Object.values(session.pages))
    page.calibrations = [
      {
        id: "scale",
        name: "Scale",
        mode: "uniform",
        start: { x: 0, y: 0 },
        end: { x: 10, y: 0 },
        referenceDistanceMm: 1000,
      },
    ];
  const measurement = (id: string, overrides: Partial<PathMeasurement> = {}): PathMeasurement =>
    ({
      id,
      name: id,
      type: "line",
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
      ],
      calibrationId: "scale",
      classificationValueIds: [],
      visible: true,
      ...overrides,
    }) as PathMeasurement;
  session.pages[1]!.measurements = [
    measurement("Visible", { classificationValueIds: ["old"] }),
    measurement("Missing", { calibrationId: "gone" }),
  ];
  session.pages[2]!.measurements = [
    measurement("Hidden", { visible: false, classificationValueIds: ["old"] }),
  ];
  return session;
}

function sourceRows() {
  return container.querySelectorAll('[aria-label="Source measurements"] li');
}

function button(label: string) {
  return container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
}

const PROJECT = '[aria-label="Project totals"]';
const DERIVED = '[aria-label="Derived and cost"]';

function rowsOf(selector: string) {
  return Array.from(container.querySelectorAll(`${selector} dl > div`), (row) => [
    row.querySelector("dt")!.textContent,
    row.querySelector("dd")!.textContent,
  ]);
}

function render(session = fixture(), blocked = false, onOpen = vi.fn(), onOpenStudio?: () => void) {
  act(() =>
    root.render(
      <TakeoffWorkspace
        pages={session.pages}
        catalog={session.classificationCatalog}
        displayUnit="m"
        decimalPlaces={2}
        areaDisplay="auto"
        pageLabelOverrides={{ 2: "Upper floor" }}
        sourcePageLabels={null}
        onOpenMeasurement={onOpen}
        onOpenStudio={onOpenStudio}
        navigationBlocked={blocked}
      />,
    ),
  );
  return onOpen;
}

beforeEach(() => {
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  resetAppPreferences();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("TakeoffWorkspace", () => {
  it("shows project totals immediately with measurement count and Count after physical quantities", () => {
    const session = fixture();
    session.pages[1]!.measurements = [
      {
        id: "line-1",
        name: "Wall",
        type: "line",
        points: [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
        ],
        calibrationId: "scale",
        classificationValueIds: [],
        visible: true,
      },
      {
        id: "count-1",
        name: "Outlets",
        type: "count",
        calibrationId: null,
        points: [
          { x: 1, y: 1 },
          { x: 2, y: 2 },
        ],
        classificationValueIds: [],
        visible: true,
      },
    ];
    session.pages[2]!.measurements = [];
    render(session);

    expect(container.querySelector(PROJECT)!.textContent).toContain("2 measurements");
    expect(rowsOf(PROJECT)).toEqual([
      ["Length", "1.00 m"],
      ["Count", "2"],
    ]);
  });

  it("groups Count digits with the app's thousands separator", () => {
    const session = fixture();
    session.pages[1]!.measurements = [
      {
        id: "count-1",
        name: "Sprinklers",
        type: "count",
        calibrationId: null,
        points: Array.from({ length: 1200 }, (_, index) => ({ x: index, y: 0 })),
        classificationValueIds: [],
        visible: true,
      },
    ];
    session.pages[2]!.measurements = [];
    render(session);
    expect(rowsOf(PROJECT)).toEqual([["Count", "1200"]]);

    act(() => setAppPreference("thousandsSeparator", "comma"));
    expect(rowsOf(PROJECT)).toEqual([["Count", "1,200"]]);
  });

  it("inspects excluded measurements, paginates large excluded lists, and removes notice after repair", () => {
    const session = fixture();
    const onOpen = render(session);
    expect(container.textContent).toContain(
      "1 measurement was excluded because it cannot be calculated.",
    );

    act(() => button("Inspect excluded measurements").click());
    expect(sourceRows()).toHaveLength(1);
    expect(container.textContent).toContain("Assigned scale is missing.");
    act(() => button("Open Missing on page 1").click());
    expect(onOpen).toHaveBeenCalledWith(1, "Missing");

    session.pages[1]!.measurements[1]!.calibrationId = "scale";
    render(session);
    expect(container.textContent).not.toContain("excluded");
  });

  it("bounds large excluded source lists to 50 rows per page and disables navigation while editing", () => {
    const session = fixture();
    session.pages[1]!.measurements = Array.from({ length: 65 }, (_, index) => ({
      id: `m-${index}`,
      name: `Missing ${index}`,
      type: "line" as const,
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
      ],
      calibrationId: "gone",
      classificationValueIds: [],
      visible: true,
    }));
    session.pages[2]!.measurements = [];
    const onOpen = render(session, true);

    act(() => button("Inspect excluded measurements").click());
    expect(sourceRows()).toHaveLength(50);
    expect(container.textContent).toContain("1–50 of 65");
    expect(container.textContent).toContain(
      "Finish or cancel the current edit to open a measurement.",
    );

    const firstRow = button("Open Missing 0 on page 1");
    expect(firstRow.disabled).toBe(true);
    act(() => firstRow.click());
    expect(onOpen).not.toHaveBeenCalled();

    act(() => button("Next source measurements").click());
    expect(sourceRows()).toHaveLength(15);
    expect(container.textContent).toContain("51–65 of 65");
  });

  it("shows Not calculable when a total overflows", () => {
    const session = fixture();
    const huge: PageCalibration = {
      id: "huge",
      name: "Huge",
      mode: "uniform",
      start: { x: 0, y: 0 },
      end: { x: 10, y: 0 },
      referenceDistanceMm: Number.MAX_VALUE / 10,
    };
    session.pages[1]!.calibrations = [huge];
    session.pages[1]!.measurements = [
      {
        id: "big-a",
        name: "Big A",
        type: "line",
        points: [
          { x: 0, y: 0 },
          { x: 60, y: 0 },
        ],
        calibrationId: "huge",
        classificationValueIds: [],
        visible: true,
      },
      {
        id: "big-b",
        name: "Big B",
        type: "line",
        points: [
          { x: 0, y: 0 },
          { x: 60, y: 0 },
        ],
        calibrationId: "huge",
        classificationValueIds: [],
        visible: true,
      },
    ];
    session.pages[2]!.measurements = [];
    render(session);
    expect(rowsOf(PROJECT)).toEqual([["Length", "Not calculable"]]);
  });

  it("shows Derived & cost openly when rates produce derived quantities or cost, and warns across dimensions", () => {
    const session = fixture();
    session.classificationCatalog.dimensions = [
      {
        id: "trade",
        name: "Trade",
        archived: false,
        values: [{ id: "wall", name: "Wall", archived: false }],
      },
      {
        id: "finish",
        name: "Finish",
        archived: false,
        values: [{ id: "paint", name: "Paint", archived: false }],
      },
    ];
    session.pages[1]!.measurements = [
      {
        id: "w-1",
        name: "Wall 1",
        type: "line",
        points: [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
        ],
        calibrationId: "scale",
        classificationValueIds: ["wall", "paint"],
        visible: true,
      },
    ];
    session.pages[2]!.measurements = [];

    const props: ComponentProps<typeof TakeoffWorkspace> = {
      pages: session.pages,
      catalog: session.classificationCatalog,
      classificationRates: [
        {
          valueId: "wall",
          derivation: { source: "length", factorMm: 2700 },
          price: { amount: 20, unit: "m²", basis: "derived" },
        },
        {
          valueId: "paint",
          derivation: null,
          price: { amount: 5, unit: "m", basis: "length" },
        },
      ],
      currency: "EUR",
      displayUnit: "m",
      decimalPlaces: 2,
      areaDisplay: "auto",
      pageLabelOverrides: {},
      sourcePageLabels: null,
    };

    act(() => root.render(<TakeoffWorkspace {...props} />));
    expect(rowsOf(DERIVED)).toEqual([
      ["Derived area", "27.00 m²"],
      ["Cost", "590.00 EUR"],
    ]);
    expect(container.querySelector(DERIVED)!.textContent).toContain(
      "Derived quantities and costs from several classification dimensions are added together.",
    );
  });

  it("shows only the empty state in an empty project and triggers Open full workspace", () => {
    const session = createEmptySession({ name: "Empty.pdf", size: 1, lastModified: 1 }, 1);
    const onOpenStudio = vi.fn();
    render(session, false, vi.fn(), onOpenStudio);

    expect(container.textContent).toContain("No measurements in this project.");
    expect(container.querySelector(DERIVED)).toBeNull();

    const trigger = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(
      (btn) => btn.textContent?.includes("Open full workspace"),
    )!;
    act(() => trigger.click());
    expect(onOpenStudio).toHaveBeenCalledWith("takeoff");
  });

  it("summarizes project classifications and jumps directly into the Classifications tab", () => {
    const session = fixture();
    const onOpenStudio = vi.fn();
    render(session, false, vi.fn(), onOpenStudio);

    const section = container.querySelector('[aria-label="Classifications"]')!;
    expect(section.textContent).toContain("Trade");
    expect(section.textContent).toContain("Old");

    const manageButton = Array.from(section.querySelectorAll<HTMLButtonElement>("button")).find(
      (btn) => btn.textContent?.trim() === "Manage",
    )!;
    act(() => manageButton.click());
    expect(onOpenStudio).toHaveBeenCalledWith("classifications");

    const dimButton = Array.from(section.querySelectorAll<HTMLButtonElement>("button")).find(
      (btn) => btn.textContent?.includes("Trade"),
    )!;
    act(() => dimButton.click());
    expect(onOpenStudio).toHaveBeenCalledWith("classifications", "trade");
  });

  it("aligns the studio trigger to the 4px header frame and separates summary blocks cleanly", () => {
    const takeoffCss = readFileSync(
      resolve(import.meta.dirname, "TakeoffWorkspace.module.css"),
      "utf8",
    );
    expect(takeoffCss).toMatch(/\.studioBar\s*\{[^}]*padding:\s*var\(--space-4\);/s);
    expect(takeoffCss).toMatch(
      /\.body\s*\{[^}]*gap:\s*var\(--space-8\);[^}]*background:\s*var\(--color-surface-viewer\);/s,
    );
    expect(takeoffCss).toMatch(
      /\.block\s*\{[^}]*border-block:\s*var\(--border-width\) solid var\(--color-divider\);[^}]*background:\s*var\(--color-surface-panel\);/s,
    );
  });
});
