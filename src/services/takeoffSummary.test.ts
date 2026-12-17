import { describe, expect, it, vi } from "vitest";
import * as geometry from "../utils/geometry";
import { createEmptySession } from "../app/sessionState";
import type {
  ClassificationCatalog,
  CurrentSession,
  Measurement,
  PageCalibration,
  Point,
} from "../types/domain";
import { buildTakeoffSummary } from "./takeoffSummary";

// Page 1: 10 page units are 1 m, so one unit is 100 mm. Page 2: X/Y scale with 100 mm per unit
// across and 200 mm per unit down.
const UNIFORM: PageCalibration = {
  id: "uniform",
  name: "Uniform",
  mode: "uniform",
  start: { x: 0, y: 0 },
  end: { x: 10, y: 0 },
  referenceDistanceMm: 1000,
};
const XY: PageCalibration = {
  id: "xy",
  name: "X/Y",
  mode: "xy",
  xReference: { start: { x: 0, y: 0 }, end: { x: 10, y: 0 }, referenceDistanceMm: 1000 },
  yReference: { start: { x: 0, y: 0 }, end: { x: 0, y: 10 }, referenceDistanceMm: 2000 },
};

const catalog: ClassificationCatalog = {
  dimensions: [
    {
      id: "trade",
      name: "Trade",
      archived: false,
      values: [
        { id: "electrical", name: "Electrical", archived: false },
        { id: "plumbing", name: "Plumbing", archived: true },
      ],
    },
    {
      id: "phase",
      name: "Phase",
      archived: true,
      values: [{ id: "planned", name: "Planned", archived: false }],
    },
  ],
};

function box(width: number, height: number): Point[] {
  return [
    { x: 0, y: 0 },
    { x: width, y: 0 },
    { x: width, y: height },
    { x: 0, y: height },
  ];
}

function path(
  id: string,
  type: Exclude<Measurement["type"], "count">,
  points: Point[],
  calibrationId: string,
  overrides: Partial<Measurement> = {},
): Measurement {
  return {
    id,
    name: id,
    type,
    points,
    calibrationId,
    classificationValueIds: [],
    visible: true,
    ...overrides,
  } as Measurement;
}

function project(): CurrentSession {
  const session = createEmptySession({ name: "plan.pdf", size: 1, lastModified: 1 }, 2);
  session.classificationCatalog = catalog;
  session.pageLabelOverrides = { 2: "A-201" };
  session.pages[1] = {
    ...session.pages[1]!,
    calibrations: [UNIFORM],
    activeCalibrationId: "uniform",
    measurements: [
      // 66 m square: 4356 m² and 264 m.
      path("square", "polygon", box(660, 660), "uniform", {
        classificationValueIds: ["electrical", "planned"],
      }),
      // 3 m × 4 m: 12 m² and 14 m.
      path("rectangle", "rectangle", box(30, 40), "uniform", {
        classificationValueIds: ["plumbing"],
      }),
      // 5 m diagonal.
      path(
        "line",
        "line",
        [
          { x: 0, y: 0 },
          { x: 30, y: 40 },
        ],
        "uniform",
        { classificationValueIds: ["electrical"] },
      ),
      // Hidden, still counted: 2 m.
      path(
        "hidden",
        "polyline",
        [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
          { x: 10, y: 10 },
        ],
        "uniform",
        { visible: false },
      ),
      {
        id: "count",
        name: "count",
        type: "count",
        points: [
          { x: 1, y: 1 },
          { x: 2, y: 2 },
          { x: 3, y: 3 },
        ],
        calibrationId: null,
        classificationValueIds: ["electrical"],
        visible: true,
      },
    ],
  };
  session.pages[2] = {
    ...session.pages[2]!,
    calibrations: [XY],
    activeCalibrationId: "xy",
    measurements: [
      // Bounding box 20 × 10 units: semi-axes 10 × 100 mm and 5 × 200 mm, a 1 m radius circle.
      path("ellipse", "ellipse", box(20, 10), "xy"),
      // 10 units down at 200 mm per unit: 2 m.
      path(
        "vertical",
        "line",
        [
          { x: 0, y: 0 },
          { x: 0, y: 10 },
        ],
        "xy",
      ),
      // Its scale was deleted: excluded, not zero.
      path(
        "orphan",
        "line",
        [
          { x: 0, y: 0 },
          { x: 5, y: 0 },
        ],
        "deleted",
      ),
    ],
  };
  return session;
}

const value = (amount: number) => ({ kind: "value", value: amount });
const absent = { kind: "absent" };

describe("buildTakeoffSummary", () => {
  it("totals every page in millimetres, hidden measurements included, with hand-computed values", () => {
    const summary = buildTakeoffSummary(project(), {
      breakdowns: [],
      classificationDimensionIds: [],
    });

    expect(summary).toMatchObject({
      linearUnit: "mm",
      areaUnit: "mm²",
      allPages: true,
      includesHidden: true,
      breakdowns: [],
    });
    const totals = summary.projectTotals;
    expect(totals).toMatchObject({
      measurementCount: 8,
      excludedCount: 1,
      length: value(9000),
      count: value(3),
    });
    expect(totals.perimeter.kind).toBe("value");
    expect(totals.area.kind).toBe("value");
    if (totals.perimeter.kind !== "value" || totals.area.kind !== "value") return;
    expect(totals.perimeter.value).toBeCloseTo(264_000 + 14_000 + 2000 * Math.PI, 6);
    expect(totals.area.value).toBeCloseTo(4_356_000_000 + 12_000_000 + 1_000_000 * Math.PI, 3);
  });

  it("breaks totals down by page and by type with exact per-group quantities", () => {
    const summary = buildTakeoffSummary(project(), {
      breakdowns: ["type", "page"],
      classificationDimensionIds: [],
    });

    // Page before type, whatever the selection order.
    expect(summary.breakdowns.map((breakdown) => breakdown.type)).toEqual(["page", "type"]);
    const [pages, types] = summary.breakdowns;
    expect(pages!.dimension).toBeNull();
    expect(pages!.groups.map(({ key, label }) => [key, label])).toEqual([
      ["page:1", "Page 1"],
      ["page:2", "A-201"],
    ]);
    expect(pages!.groups[0]).toMatchObject({
      measurementCount: 5,
      excludedCount: 0,
      length: value(7000),
      perimeter: value(278_000),
      area: value(4_368_000_000),
      count: value(3),
    });
    expect(pages!.groups[1]).toMatchObject({
      measurementCount: 3,
      excludedCount: 1,
      length: value(2000),
      count: absent,
    });

    expect(types!.groups.map(({ label }) => label)).toEqual([
      "Line",
      "Polyline",
      "Polygon",
      "Rectangle",
      "Ellipse",
      "Count",
    ]);
    const byLabel = new Map(types!.groups.map((group) => [group.label, group]));
    expect(byLabel.get("Line")).toMatchObject({
      measurementCount: 3,
      excludedCount: 1,
      length: value(7000),
      perimeter: absent,
      area: absent,
    });
    expect(byLabel.get("Polyline")).toMatchObject({ length: value(2000) });
    expect(byLabel.get("Polygon")).toMatchObject({
      length: absent,
      perimeter: value(264_000),
      area: value(4_356_000_000),
    });
    expect(byLabel.get("Rectangle")).toMatchObject({
      perimeter: value(14_000),
      area: value(12_000_000),
    });
    const ellipse = byLabel.get("Ellipse")!;
    expect(ellipse.perimeter.kind === "value" && ellipse.perimeter.value).toBeCloseTo(
      2000 * Math.PI,
      9,
    );
    expect(ellipse.area.kind === "value" && ellipse.area.value).toBeCloseTo(1_000_000 * Math.PI, 6);
    expect(byLabel.get("Count")).toMatchObject({
      count: value(3),
      length: absent,
      perimeter: absent,
      area: absent,
    });
  });

  it("lists classification breakdowns once each, in catalog order, with archived flags", () => {
    const summary = buildTakeoffSummary(project(), {
      breakdowns: [],
      classificationDimensionIds: ["phase", "trade", "phase"],
    });

    expect(summary.breakdowns.map((breakdown) => breakdown.dimension)).toEqual([
      { id: "trade", name: "Trade", archived: false },
      { id: "phase", name: "Phase", archived: true },
    ]);
    const [trade, phase] = summary.breakdowns;
    expect(
      trade!.groups.map(({ label, archived, measurementCount }) => [
        label,
        archived,
        measurementCount,
      ]),
    ).toEqual([
      ["Electrical", false, 3],
      ["Plumbing", true, 1],
      ["Unclassified", false, 4],
    ]);
    expect(trade!.groups[0]).toMatchObject({
      length: value(5000),
      perimeter: value(264_000),
      area: value(4_356_000_000),
      count: value(3),
    });
    expect(phase!.groups.map(({ label, archived }) => [label, archived])).toEqual([
      ["Planned", true],
      ["Unclassified", false],
    ]);
  });

  it("rejects a classification dimension that is not in the catalog", () => {
    expect(() =>
      buildTakeoffSummary(project(), {
        breakdowns: ["page"],
        classificationDimensionIds: ["gone"],
      }),
    ).toThrow("Choose available classification dimensions before exporting the summary.");
  });

  it("returns absent project totals and empty breakdowns for a project without measurements", () => {
    const session = createEmptySession({ name: "empty.pdf", size: 1, lastModified: 1 }, 3);
    session.classificationCatalog = catalog;

    const summary = buildTakeoffSummary(session, {
      breakdowns: ["page", "type"],
      classificationDimensionIds: ["trade"],
    });

    expect(summary.projectTotals).toEqual({
      key: "overall",
      label: "All measurements",
      archived: false,
      measurementCount: 0,
      excludedCount: 0,
      length: absent,
      perimeter: absent,
      area: absent,
      count: absent,
      derivedArea: absent,
      derivedVolume: absent,
      cost: absent,
    });
    expect(summary.breakdowns).toEqual([
      { type: "page", dimension: null, groups: [] },
      { type: "type", dimension: null, groups: [] },
      {
        type: "classification",
        dimension: { id: "trade", name: "Trade", archived: false },
        groups: [],
      },
    ]);
  });

  it("passes the session's classification rates to the totals, hidden and archived values included", () => {
    const session = project();
    session.classificationRates = [
      // Only the 5000 mm electrical line has a length: 5000 × 2700 = 13 500 000 mm² = 13.5 m²,
      // priced at 25 per m².
      {
        valueId: "electrical",
        derivation: { source: "length", factorMm: 2700 },
        price: { amount: 25, basis: "derived", unit: "m²" },
      },
      // The archived Plumbing rectangle is 3000 × 4000 mm = 12 000 000 mm²; × 150 = 1 800 000 000 mm³.
      { valueId: "plumbing", derivation: { source: "area", factorMm: 150 }, price: null },
    ];

    const summary = buildTakeoffSummary(session, {
      breakdowns: ["page"],
      classificationDimensionIds: ["trade"],
    });

    expect(summary.projectTotals).toMatchObject({
      derivedArea: value(13_500_000),
      derivedVolume: value(1_800_000_000),
      cost: value(337.5),
    });
    const [page, trade] = summary.breakdowns;
    expect(page!.groups.map((group) => group.derivedArea)).toEqual([value(13_500_000), absent]);
    expect(
      trade!.groups.map((group) => [group.label, group.derivedArea, group.derivedVolume]),
    ).toEqual([
      ["Electrical", value(13_500_000), absent],
      ["Plumbing", absent, value(1_800_000_000)],
      ["Unclassified", absent, absent],
    ]);
    expect(trade!.groups.map((group) => group.cost)).toEqual([value(337.5), absent, absent]);
  });

  it("calculates geometry once across breakdowns and refreshes it on the next export", () => {
    const session = project();
    const selection = {
      breakdowns: ["page", "type"] as const,
      classificationDimensionIds: ["trade", "phase"],
    };
    const results = vi.spyOn(geometry, "measurementResultsMm");
    const first = buildTakeoffSummary(session, selection);
    // Eight measurements: the Count and missing-scale line need no geometry computation.
    expect(results).toHaveBeenCalledTimes(6);
    expect(first.breakdowns).toHaveLength(4);
    expect(first.projectTotals.length).toEqual(value(9000));
    session.pages[1]!.calibrations = [{ ...UNIFORM, referenceDistanceMm: 2000 }];
    const next = buildTakeoffSummary(session, selection);
    expect(next.projectTotals.length).toEqual(value(16_000));
    expect(next.breakdowns[2]!.groups[0]!.length).toEqual(value(10_000));
  });

  it("sums sparse prices in rates order even if measurements encounter them in reverse", () => {
    const session = project();
    const ids = ["minor-a", "minor-b", "major"];
    session.classificationCatalog = {
      dimensions: [
        {
          id: "type",
          name: "Type",
          archived: false,
          values: ids.map((id) => ({ id, name: id, archived: false })),
        },
        catalog.dimensions[1]!,
      ],
    };
    session.classificationRates = ids.map((valueId) => ({
      valueId,
      derivation: null,
      price: { amount: valueId === "major" ? 1e16 : 1, basis: "count", unit: "each" },
    }));
    session.pages[1]!.measurements = [...ids].reverse().map((id) => ({
      id,
      name: id,
      type: "count",
      points: [{ x: 1, y: 1 }],
      visible: true,
      calibrationId: null,
      classificationValueIds: [id, "planned"],
    }));
    session.pages[2]!.measurements = [];
    const result = buildTakeoffSummary(session, {
      breakdowns: ["page", "type"],
      classificationDimensionIds: ["type", "phase"],
    });
    // 1 + 1 + 1e16, not 1e16 + 1 + 1, which loses both units.
    expect(result.projectTotals.cost).toEqual(value(1e16 + 2));
    expect(result.breakdowns[2]!.groups.map((group) => group.cost)).toEqual([
      value(1),
      value(1),
      value(1e16),
    ]);
    expect(result.breakdowns[3]!.groups[0]!.cost).toEqual(value(1e16 + 2));
  });

  it("uses source page labels when no override names the page", () => {
    const summary = buildTakeoffSummary(
      project(),
      { breakdowns: ["page"], classificationDimensionIds: [] },
      ["Cover", "Plans"],
    );

    expect(summary.breakdowns[0]!.groups.map(({ label }) => label)).toEqual(["Cover", "A-201"]);
  });
});
