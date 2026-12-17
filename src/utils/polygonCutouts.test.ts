import { describe, expect, it } from "vitest";
import { createEmptySession, sessionReducer } from "../app/sessionState";
import { createMeasurementTotals } from "../features/measurements/measurementTotals";
import { extractSnapTargets, resolveSnapCandidate } from "../features/viewer/snapping";
import { buildDataJson } from "../services/dataJson";
import { deserializeSession, serializeSession } from "../services/persistenceCodec";
import type {
  AreaCutout,
  AreaMeasurementType,
  PageCalibration,
  AreaPathMeasurement,
  PathMeasurement,
  Point,
} from "../types/domain";
import {
  cutoutResultsMm,
  hasValidAreaCutouts,
  hasValidPolygonCutouts,
  isValidAreaCutout,
  isValidPolygonCutout,
  measurementResultsMm,
  polygonResultsMm,
} from "./geometry";

const uniformCalibration: PageCalibration = {
  id: "cal-1",
  name: "1:1",
  mode: "uniform",
  start: { x: 0, y: 0 },
  end: { x: 100, y: 0 },
  referenceDistanceMm: 1000, // 10 mm per page unit
};

const outerSquare: Point[] = [
  { x: 0, y: 0 },
  { x: 100, y: 0 },
  { x: 100, y: 100 },
  { x: 0, y: 100 },
];

const holeA: Point[] = [
  { x: 10, y: 10 },
  { x: 30, y: 10 },
  { x: 30, y: 30 },
  { x: 10, y: 30 },
];

const holeB: Point[] = [
  { x: 50, y: 50 },
  { x: 80, y: 50 },
  { x: 80, y: 70 },
  { x: 50, y: 70 },
];

const centeredHoleBox: Point[] = [
  { x: 35, y: 35 },
  { x: 65, y: 35 },
  { x: 65, y: 65 },
  { x: 35, y: 65 },
];

const centeredTriangle: Point[] = [
  { x: 50, y: 35 },
  { x: 65, y: 62 },
  { x: 35, y: 62 },
];

const cutoutA: AreaCutout = { type: "polygon", points: holeA };
const cutoutB: AreaCutout = { type: "rectangle", points: holeB };
const ellipseCutout: AreaCutout = { type: "ellipse", points: centeredHoleBox };

describe("area cutouts (polygon, rectangle, ellipse)", () => {
  it("validates strictly interior non-overlapping cutouts and rejects invalid rings", () => {
    expect(isValidPolygonCutout(outerSquare, holeA)).toBe(true);
    expect(isValidPolygonCutout(outerSquare, holeB, [holeA])).toBe(true);
    expect(hasValidPolygonCutouts(outerSquare, [holeA, holeB])).toBe(true);
    expect(hasValidPolygonCutouts(outerSquare, undefined)).toBe(true);
    expect(hasValidPolygonCutouts(outerSquare, [])).toBe(false);

    // Touching outer edge
    expect(
      isValidPolygonCutout(outerSquare, [
        { x: 0, y: 10 },
        { x: 20, y: 10 },
        { x: 20, y: 30 },
      ]),
    ).toBe(false);

    // Extending outside outer polygon
    expect(
      isValidPolygonCutout(outerSquare, [
        { x: 80, y: 80 },
        { x: 120, y: 80 },
        { x: 120, y: 120 },
      ]),
    ).toBe(false);

    // Overlapping existing cutout
    expect(
      isValidPolygonCutout(
        outerSquare,
        [
          { x: 20, y: 20 },
          { x: 40, y: 20 },
          { x: 40, y: 40 },
          { x: 20, y: 40 },
        ],
        [holeA],
      ),
    ).toBe(false);

    // Nested inside existing cutout
    expect(
      isValidPolygonCutout(
        outerSquare,
        [
          { x: 15, y: 15 },
          { x: 25, y: 15 },
          { x: 25, y: 25 },
          { x: 15, y: 25 },
        ],
        [holeA],
      ),
    ).toBe(false);
  });

  it("validates all 9 outer × cutout combinations across polygon, rectangle, and ellipse", () => {
    const outerShapes: Record<AreaMeasurementType, Point[]> = {
      polygon: outerSquare,
      rectangle: outerSquare,
      ellipse: outerSquare, // center (50,50), rx=50, ry=50
    };
    const innerShapes: Record<AreaMeasurementType, Point[]> = {
      polygon: centeredTriangle,
      rectangle: centeredHoleBox,
      ellipse: centeredHoleBox,
    };

    for (const outerType of ["polygon", "rectangle", "ellipse"] as const) {
      for (const cutoutType of ["polygon", "rectangle", "ellipse"] as const) {
        expect(
          isValidAreaCutout(outerType, outerShapes[outerType], {
            type: cutoutType,
            points: innerShapes[cutoutType],
          }),
        ).toBe(true);
      }
    }

    // Corner box inside square bbox but outside inscribed ellipse (distance from (50,50) to (10,10) is ~56.6 > 50)
    expect(isValidAreaCutout("ellipse", outerSquare, { type: "rectangle", points: holeA })).toBe(
      false,
    );
    expect(isValidAreaCutout("ellipse", outerSquare, { type: "ellipse", points: holeA })).toBe(
      false,
    );
    // Ellipse tangent to outer rectangle edge (x = 0) must be rejected
    expect(
      isValidAreaCutout("rectangle", outerSquare, {
        type: "ellipse",
        points: [
          { x: 0, y: 20 },
          { x: 40, y: 20 },
          { x: 40, y: 60 },
          { x: 0, y: 60 },
        ],
      }),
    ).toBe(false);
    // Ellipse whose chord cuts through a rectangle edge even with vertices outside
    expect(
      isValidAreaCutout(
        "rectangle",
        outerSquare,
        {
          type: "ellipse",
          points: [
            { x: 25, y: 25 },
            { x: 55, y: 25 },
            { x: 55, y: 55 },
            { x: 25, y: 55 },
          ],
        },
        [ellipseCutout],
      ),
    ).toBe(false);
    // Disjoint ellipse + rectangle inside an outer ellipse
    expect(
      hasValidAreaCutouts("ellipse", outerSquare, [
        {
          type: "ellipse",
          points: [
            { x: 24, y: 40 },
            { x: 44, y: 40 },
            { x: 44, y: 60 },
            { x: 24, y: 60 },
          ],
        },
        {
          type: "rectangle",
          points: [
            { x: 56, y: 40 },
            { x: 74, y: 40 },
            { x: 74, y: 60 },
            { x: 56, y: 60 },
          ],
        },
      ]),
    ).toBe(true);
  });

  // Both shapes share a centre, but each corner of the 30×30 square is only
  // 15√2 from it. A radius-50 circle contains the whole square, not vice versa.
  const enclosingCircle: AreaCutout = { type: "ellipse", points: outerSquare };

  it.each(["rectangle", "polygon"] as const)(
    "rejects an ellipse surrounding its %s even though their boundaries never meet",
    (type) => {
      expect(isValidAreaCutout(type, centeredHoleBox, enclosingCircle)).toBe(false);
      expect(isValidAreaCutout(type, outerSquare, ellipseCutout)).toBe(true);
    },
  );

  it("rejects an enclosing cutout on edit and lets an old project remove it without pricing it", () => {
    const base = createEmptySession({ name: "plan.pdf", size: 10, lastModified: 1 }, 1);
    const page = base.pages[1]!;
    page.calibrations = [uniformCalibration];
    page.activeCalibrationId = uniformCalibration.id;
    base.classificationCatalog.dimensions = [
      {
        id: "finish",
        name: "Finish",
        archived: false,
        values: [{ id: "trim", name: "Trim", archived: false }],
      },
    ];
    base.classificationRates = [
      {
        valueId: "trim",
        derivation: null,
        price: { basis: "perimeter", amount: 5, unit: "m" },
      },
    ];
    const slab: AreaPathMeasurement = {
      id: "slab",
      type: "rectangle",
      name: "Slab",
      points: centeredHoleBox,
      calibrationId: uniformCalibration.id,
      classificationValueIds: ["trim"],
      visible: true,
    };
    page.measurements = [slab];
    const command = { type: "SET_POLYGON_CUTOUTS", pageNumber: 1, id: slab.id } as const;
    const rejected = sessionReducer(
      { session: base, error: null },
      { ...command, cutouts: [enclosingCircle] },
    );
    expect(rejected.error).toMatch(/Cutouts must stay inside/);
    expect(rejected.session).toBe(base);

    page.measurements = [{ ...slab, cutouts: [enclosingCircle] }];
    const session = deserializeSession(serializeSession(base));
    expect(session.pages[1]!.measurements).toEqual(page.measurements);
    const takeoff = (pages: typeof session.pages) =>
      createMeasurementTotals({
        pages,
        catalog: session.classificationCatalog,
        rates: session.classificationRates,
        grouping: "overall",
        classificationDimensionId: null,
        pageLabelOverrides: {},
        sourcePageLabels: null,
      });
    const totals = takeoff(session.pages);
    expect(totals.excludedMeasurements[0]?.exclusionReason).toBe("invalid-geometry");
    expect(totals.groups[0]?.area).toEqual({ kind: "absent" });
    expect(totals.groups[0]?.perimeter).toEqual({ kind: "absent" });
    expect(totals.groups[0]?.cost).toEqual({ kind: "absent" });
    expect(() => buildDataJson(session)).toThrow(/invalid geometry/);

    const repaired = sessionReducer({ session, error: null }, { ...command, cutouts: [] });
    expect(repaired.error).toBeNull();
    expect(repaired.session!.pages[1]!.measurements).toEqual([slab]);
    expect(takeoff(repaired.session!.pages).groups[0]).toMatchObject({
      area: { kind: "value", value: 90_000 },
      perimeter: { kind: "value", value: 1_200 },
      cost: { kind: "value", value: 6 }, // 1.2 m of trim at 5 per m
    });
  });

  it("subtracts cutout areas and adds cutout perimeters for polygon, rectangle, and ellipse", () => {
    // Outer: 100x100 units = 1000x1000 mm => area 1,000,000 mm², perimeter 4,000 mm
    // Hole A: 20x20 units = 200x200 mm => area 40,000 mm², perimeter 800 mm
    // Hole B: 30x20 units = 300x200 mm => area 60,000 mm², perimeter 1,000 mm
    const results = polygonResultsMm(
      { points: outerSquare, cutouts: [cutoutA, cutoutB] },
      uniformCalibration,
    );
    expect(results.areaMm2).toBeCloseTo(900_000, 6);
    expect(results.perimeterMm).toBeCloseTo(5_800, 6);

    const measuredPoly = measurementResultsMm(
      { type: "polygon", points: outerSquare, cutouts: [cutoutA] },
      uniformCalibration,
    );
    expect(measuredPoly.areaMm2).toBeCloseTo(960_000, 6);
    expect(measuredPoly.perimeterMm).toBeCloseTo(4_800, 6);

    // Outer rectangle minus ellipse cutout (rx = ry = 150 mm => area = π*150², perimeter = 2π*150)
    const holeEllipse = cutoutResultsMm(ellipseCutout, uniformCalibration);
    const measuredRect = measurementResultsMm(
      { type: "rectangle", points: outerSquare, cutouts: [ellipseCutout] },
      uniformCalibration,
    );
    expect(measuredRect.areaMm2).toBeCloseTo(1_000_000 - Math.PI * 150 * 150, 3);
    expect(measuredRect.perimeterMm).toBeCloseTo(4_000 + holeEllipse.perimeterMm, 3);

    // Outer ellipse (rx = ry = 500 mm) minus centered 300x300 mm rectangle cutout
    const measuredEllipse = measurementResultsMm(
      {
        type: "ellipse",
        points: outerSquare,
        cutouts: [{ type: "rectangle", points: centeredHoleBox }],
      },
      uniformCalibration,
    );
    expect(measuredEllipse.areaMm2).toBeCloseTo(Math.PI * 500 * 500 - 90_000, 3);
    expect(measuredEllipse.perimeterMm).toBeCloseTo(2 * Math.PI * 500 + 1_200, 2);
  });

  it("adds, removes, moves, and guards cutouts on polygon, rectangle, and ellipse in sessionReducer", () => {
    const base = createEmptySession({ name: "plan.pdf", size: 10, lastModified: 1 }, 1);
    base.pages[1]!.calibrations = [uniformCalibration];
    base.pages[1]!.activeCalibrationId = uniformCalibration.id;
    const polygon: PathMeasurement = {
      id: "poly-1",
      name: "Slab",
      type: "polygon",
      calibrationId: uniformCalibration.id,
      points: outerSquare,
      classificationValueIds: [],
      visible: true,
    };
    const ellipse: PathMeasurement = {
      id: "ellipse-1",
      name: "Basin",
      type: "ellipse",
      calibrationId: uniformCalibration.id,
      points: outerSquare,
      classificationValueIds: [],
      visible: true,
    };
    base.pages[1]!.measurements = [polygon, ellipse];

    // Add valid cutout to polygon
    const added = sessionReducer(
      { session: base, error: null },
      { type: "SET_POLYGON_CUTOUTS", pageNumber: 1, id: "poly-1", cutouts: [cutoutA] },
    );
    expect(added.error).toBeNull();
    const withCutout = added.session!.pages[1]!.measurements[0] as AreaPathMeasurement;
    expect(withCutout.cutouts).toStrictEqual([cutoutA]);

    // Add valid rectangle cutout to ellipse
    const addedEllipse = sessionReducer(added, {
      type: "SET_POLYGON_CUTOUTS",
      pageNumber: 1,
      id: "ellipse-1",
      cutouts: [{ type: "rectangle", points: centeredHoleBox }],
    });
    expect(addedEllipse.error).toBeNull();
    const ellipseWithCutout = addedEllipse.session!.pages[1]!
      .measurements[1] as AreaPathMeasurement;
    expect(ellipseWithCutout.cutouts).toStrictEqual([
      { type: "rectangle", points: centeredHoleBox },
    ]);

    // Reject invalid cutout
    const rejected = sessionReducer(added, {
      type: "SET_POLYGON_CUTOUTS",
      pageNumber: 1,
      id: "poly-1",
      cutouts: [
        cutoutA,
        {
          type: "polygon",
          points: [
            { x: 20, y: 20 },
            { x: 120, y: 20 },
            { x: 120, y: 40 },
          ],
        },
      ],
    });
    expect(rejected.error).toMatch(/Cutouts must stay inside the area/);

    // Reject outer vertex drag that excludes the cutout
    const badVertexEdit = sessionReducer(added, {
      type: "UPDATE_MEASUREMENT",
      pageNumber: 1,
      id: "poly-1",
      points: [
        { x: 50, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 100 },
        { x: 50, y: 100 },
      ],
    });
    expect(badVertexEdit.session).toBe(added.session);

    // Accept whole-polygon translation with translated cutouts
    const moved = sessionReducer(added, {
      type: "UPDATE_MEASUREMENT",
      pageNumber: 1,
      id: "poly-1",
      points: outerSquare.map((p) => ({ x: p.x + 10, y: p.y + 5 })),
      cutouts: [{ type: "polygon", points: holeA.map((p) => ({ x: p.x + 10, y: p.y + 5 })) }],
    });
    const movedPoly = moved.session!.pages[1]!.measurements[0] as AreaPathMeasurement;
    expect(movedPoly.cutouts![0]!.points[0]).toStrictEqual({ x: 20, y: 15 });

    // Removing the last cutout removes the property cleanly
    const cleared = sessionReducer(added, {
      type: "SET_POLYGON_CUTOUTS",
      pageNumber: 1,
      id: "poly-1",
      cutouts: [],
    });
    expect(cleared.error).toBeNull();
    expect("cutouts" in cleared.session!.pages[1]!.measurements[0]!).toBe(false);
  });

  it("extracts snap targets from polygon, rectangle, and ellipse cutouts", () => {
    const polygon: PathMeasurement = {
      id: "poly-1",
      name: "Slab",
      type: "polygon",
      calibrationId: uniformCalibration.id,
      points: outerSquare,
      cutouts: [cutoutA, ellipseCutout],
      classificationValueIds: [],
      visible: true,
    };
    const targets = extractSnapTargets([polygon], true);
    const vertexMatch = resolveSnapCandidate({ x: 10.5, y: 10.5 }, 1, targets);
    expect(vertexMatch?.target.kind).toBe("vertex");
    expect(vertexMatch?.point).toStrictEqual({ x: 10, y: 10 });

    const edgeMatch = resolveSnapCandidate({ x: 20, y: 10.5 }, 1, targets);
    expect(edgeMatch?.target.kind).toBe("segment");
    expect(edgeMatch?.point).toStrictEqual({ x: 20, y: 10 });

    // Ellipse cutout snaps to its center (50, 50), east quadrant (65, 50), and curved outline
    const ellipseCenterMatch = resolveSnapCandidate({ x: 50.4, y: 50.3 }, 1, targets);
    expect(ellipseCenterMatch?.target.kind).toBe("vertex");
    expect(ellipseCenterMatch?.point).toStrictEqual({ x: 50, y: 50 });

    const ellipseQuadrantMatch = resolveSnapCandidate({ x: 65.3, y: 50 }, 1, targets);
    expect(ellipseQuadrantMatch?.target.kind).toBe("vertex");
    expect(ellipseQuadrantMatch?.point).toStrictEqual({ x: 65, y: 50 });

    const ellipseOutlineMatch = resolveSnapCandidate({ x: 60.8, y: 60.8 }, 1, targets);
    expect(ellipseOutlineMatch?.target.kind).toBe("segment");
  });

  it("exports schemaVersion 9 JSON for polygon-only cutouts and schemaVersion 10 for typed area cutouts", () => {
    const v9Session = createEmptySession({ name: "plan.pdf", size: 10, lastModified: 1 }, 1);
    v9Session.pages[1]!.calibrations = [uniformCalibration];
    v9Session.pages[1]!.activeCalibrationId = uniformCalibration.id;
    v9Session.pages[1]!.measurements = [
      {
        id: "poly-1",
        name: "Slab",
        type: "polygon",
        calibrationId: uniformCalibration.id,
        points: outerSquare,
        cutouts: [cutoutA],
        classificationValueIds: [],
        visible: true,
      },
    ];
    const parsedV9 = JSON.parse(buildDataJson(v9Session));
    expect(parsedV9.schemaVersion).toBe(9);
    const exportedV9 = parsedV9.pages[0].measurements[0];
    expect(exportedV9.cutouts).toStrictEqual([holeA]);
    expect(exportedV9.areaMm2).toBeCloseTo(960_000, 6);
    expect(exportedV9.perimeterMm).toBeCloseTo(4_800, 6);

    const v10Session = createEmptySession({ name: "plan.pdf", size: 10, lastModified: 1 }, 1);
    v10Session.pages[1]!.calibrations = [uniformCalibration];
    v10Session.pages[1]!.activeCalibrationId = uniformCalibration.id;
    v10Session.pages[1]!.measurements = [
      {
        id: "rect-1",
        name: "Deck",
        type: "rectangle",
        calibrationId: uniformCalibration.id,
        points: outerSquare,
        cutouts: [ellipseCutout],
        classificationValueIds: [],
        visible: true,
      },
    ];
    const parsedV10 = JSON.parse(buildDataJson(v10Session));
    expect(parsedV10.schemaVersion).toBe(10);
    const exportedV10 = parsedV10.pages[0].measurements[0];
    expect(exportedV10.cutouts).toStrictEqual([ellipseCutout]);
    expect(exportedV10.areaMm2).toBeCloseTo(1_000_000 - Math.PI * 150 * 150, 3);
  });
});
