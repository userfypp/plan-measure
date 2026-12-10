import { describe, expect, it } from "vitest";
import { createEmptySession, sessionReducer } from "../app/sessionState";
import { extractSnapTargets, resolveSnapCandidate } from "../features/viewer/snapping";
import { buildDataJson } from "../services/dataJson";
import type { PageCalibration, PathMeasurement, Point } from "../types/domain";
import {
  hasValidPolygonCutouts,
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

describe("polygon cutouts", () => {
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

  it("subtracts cutout areas and adds cutout perimeters", () => {
    // Outer: 100x100 units = 1000x1000 mm => area 1,000,000 mm², perimeter 4,000 mm
    // Hole A: 20x20 units = 200x200 mm => area 40,000 mm², perimeter 800 mm
    // Hole B: 30x20 units = 300x200 mm => area 60,000 mm², perimeter 1,000 mm
    const results = polygonResultsMm(
      { points: outerSquare, cutouts: [holeA, holeB] },
      uniformCalibration,
    );
    expect(results.areaMm2).toBeCloseTo(900_000, 6);
    expect(results.perimeterMm).toBeCloseTo(5_800, 6);

    const measured = measurementResultsMm(
      { type: "polygon", points: outerSquare, cutouts: [holeA] },
      uniformCalibration,
    );
    expect(measured.areaMm2).toBeCloseTo(960_000, 6);
    expect(measured.perimeterMm).toBeCloseTo(4_800, 6);
  });

  it("adds, removes, moves, and guards cutouts in sessionReducer", () => {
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
    base.pages[1]!.measurements = [polygon];

    // Add valid cutout
    const added = sessionReducer(
      { session: base, error: null },
      { type: "SET_POLYGON_CUTOUTS", pageNumber: 1, id: "poly-1", cutouts: [holeA] },
    );
    expect(added.error).toBeNull();
    const withCutout = added.session!.pages[1]!.measurements[0] as PathMeasurement;
    expect(withCutout.cutouts).toStrictEqual([holeA]);

    // Reject invalid cutout
    const rejected = sessionReducer(added, {
      type: "SET_POLYGON_CUTOUTS",
      pageNumber: 1,
      id: "poly-1",
      cutouts: [
        holeA,
        [
          { x: 20, y: 20 },
          { x: 120, y: 20 },
          { x: 120, y: 40 },
        ],
      ],
    });
    expect(rejected.error).toMatch(/Cutouts must stay inside the polygon/);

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
      cutouts: [holeA.map((p) => ({ x: p.x + 10, y: p.y + 5 }))],
    });
    const movedPoly = moved.session!.pages[1]!.measurements[0] as PathMeasurement;
    expect(movedPoly.cutouts![0]![0]).toStrictEqual({ x: 20, y: 15 });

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

  it("extracts snap targets from cutout vertices and edges", () => {
    const polygon: PathMeasurement = {
      id: "poly-1",
      name: "Slab",
      type: "polygon",
      calibrationId: uniformCalibration.id,
      points: outerSquare,
      cutouts: [holeA],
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
  });

  it("exports schemaVersion 9 JSON with cutouts and net area", () => {
    const session = createEmptySession({ name: "plan.pdf", size: 10, lastModified: 1 }, 1);
    session.pages[1]!.calibrations = [uniformCalibration];
    session.pages[1]!.activeCalibrationId = uniformCalibration.id;
    session.pages[1]!.measurements = [
      {
        id: "poly-1",
        name: "Slab",
        type: "polygon",
        calibrationId: uniformCalibration.id,
        points: outerSquare,
        cutouts: [holeA],
        classificationValueIds: [],
        visible: true,
      },
    ];
    const parsed = JSON.parse(buildDataJson(session));
    expect(parsed.schemaVersion).toBe(9);
    const exported = parsed.pages[0].measurements[0];
    expect(exported.cutouts).toStrictEqual([holeA]);
    expect(exported.areaMm2).toBeCloseTo(960_000, 6);
    expect(exported.perimeterMm).toBeCloseTo(4_800, 6);
  });
});
