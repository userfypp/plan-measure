import { describe, expect, it } from "vitest";
import { resetAppPreferences, SENSITIVITY_PX, setAppPreference } from "../../utils/appPreferences";
import type {
  Measurement,
  PathMeasurement,
  LogicalPageBounds,
  Point,
  ViewTransform,
} from "../../types/domain";
import { pageToScreen } from "../../utils/coordinates";
import { constrainOrthogonal } from "../../utils/geometry";
import { cloudArcs } from "../../utils/quickShapesOutline";
import { buildDraftPreviewPoints } from "./draftPreview";
import {
  clipSegmentToPage,
  combineSnapTargets,
  extractSnapTargets,
  isSnapPointPlacementActive,
  nearestPointOnSegment,
  resolveDrawingPoint,
  resolveDrawingPreview,
  resolveSnapCandidate,
  resolveSnapWithOrtho,
  resolveVertexDragPoint,
  vertexDragAnchor,
  type SnapTarget,
} from "./snapping";

// The Snap and polygon-close sensitivities default to "normal".
const SNAP_TOLERANCE_SCREEN_PX = SENSITIVITY_PX.normal;
const POLYGON_CLOSE_TOLERANCE_SCREEN_PX = SENSITIVITY_PX.normal;
const bounds: LogicalPageBounds = { width: 500, height: 400, rotation: 0 };

function measurement(
  id: string,
  type: PathMeasurement["type"],
  points: Point[],
  visible = true,
): PathMeasurement {
  return {
    id,
    type,
    name: id,
    calibrationId: "scale-1",
    points,
    classificationValueIds: [],
    visible,
  };
}

function transform(zoom = 1, panX = 0, panY = 0): ViewTransform {
  return { zoom, panX, panY };
}

function resolveAtPagePoint(
  rawPoint: Point,
  options: Partial<Parameters<typeof resolveDrawingPoint>[0]> = {},
) {
  const view = options.transform ?? transform();
  return resolveDrawingPoint({
    measurementType: "line",
    confirmedPoints: [],
    rawPointerScreen: pageToScreen(rawPoint, view),
    transform: view,
    bounds,
    snapEnabled: true,
    orthogonal: false,
    targets: [],
    ...options,
  });
}

describe("snap target extraction", () => {
  it("uses Count item positions as targets without inventing connecting segments", () => {
    const targets = extractSnapTargets(
      [
        {
          id: "count",
          name: "Plug",
          type: "count",
          calibrationId: null,
          points: [
            { x: 10, y: 20 },
            { x: 50, y: 60 },
          ],
          visible: true,
          classificationValueIds: [],
        },
      ],
      true,
    );
    expect(targets.map(({ kind }) => kind)).toEqual(["vertex", "vertex"]);
  });

  it("extracts Line vertices and its finite segment", () => {
    const targets = extractSnapTargets(
      [
        measurement("line", "line", [
          { x: 10, y: 20 },
          { x: 30, y: 40 },
        ]),
      ],
      true,
    );
    expect(targets.map((target) => [target.kind, target.primitiveIndex])).toEqual([
      ["vertex", 0],
      ["vertex", 1],
      ["segment", 0],
    ]);
    expect(targets.find((target) => target.kind === "segment")).toMatchObject({
      endVertexIndex: 1,
    });
  });

  it("extracts Polyline vertices and only consecutive segments", () => {
    const targets = extractSnapTargets(
      [
        measurement("polyline", "polyline", [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
          { x: 10, y: 10 },
        ]),
      ],
      true,
    );
    expect(targets.filter((target) => target.kind === "vertex")).toHaveLength(3);
    expect(
      targets.filter((target) => target.kind === "segment").map((target) => target.primitiveIndex),
    ).toEqual([0, 1]);
  });

  it("snaps a Cloud to its visible scalloped outline instead of its control polygon", () => {
    const points = [
      { x: 100, y: 100 },
      { x: 200, y: 100 },
      { x: 200, y: 200 },
      { x: 100, y: 200 },
    ];
    const targets = extractSnapTargets([measurement("cloud", "cloud", points)], true);
    const zoom = 4;
    const arc = cloudArcs(points)[0]!;
    const chordMiddle = { x: (arc.start.x + arc.end.x) / 2, y: (arc.start.y + arc.end.y) / 2 };
    const length = Math.hypot(chordMiddle.x - arc.center.x, chordMiddle.y - arc.center.y);
    const outward = {
      x: (chordMiddle.x - arc.center.x) / length,
      y: (chordMiddle.y - arc.center.y) / length,
    };
    const apex = {
      x: arc.center.x + outward.x * arc.radius,
      y: arc.center.y + outward.y * arc.radius,
    };
    // The bulge is wider than the 10 px tolerance at this zoom.
    expect((arc.radius - length) * zoom).toBeGreaterThan(SNAP_TOLERANCE_SCREEN_PX);

    const nearArc = resolveSnapCandidate(
      { x: apex.x + outward.x, y: apex.y + outward.y },
      zoom,
      targets,
    );
    expect(nearArc?.target.kind).toBe("segment");
    expect(Math.hypot(nearArc!.point.x - apex.x, nearArc!.point.y - apex.y)).toBeLessThan(0.5);
    expect(resolveSnapCandidate(chordMiddle, zoom, targets)).toBeNull();

    const nearVertex = resolveSnapCandidate({ x: 101, y: 101 }, 1, targets);
    expect(nearVertex).toMatchObject({ point: { x: 100, y: 100 }, target: { kind: "vertex" } });
  });

  it("snaps an Ellipse to its centre, quadrants and true contour instead of the bbox corners", () => {
    const targets = extractSnapTargets(
      [
        measurement("ellipse", "ellipse", [
          { x: 100, y: 100 },
          { x: 200, y: 100 },
          { x: 200, y: 160 },
          { x: 100, y: 160 },
        ]),
      ],
      true,
    );
    const vertices = targets.filter((target) => target.kind === "vertex");
    expect(vertices.map((target) => target.point)).toEqual([
      { x: 150, y: 130 },
      { x: 200, y: 130 },
      { x: 150, y: 160 },
      { x: 100, y: 130 },
      { x: 150, y: 100 },
    ]);
    const segments = targets.filter((target) => target.kind === "segment");
    expect(segments.length).toBeGreaterThanOrEqual(32);
    for (const segment of segments) {
      if (segment.kind !== "segment") continue;
      for (const point of [segment.start, segment.end]) {
        const normalized = ((point.x - 150) / 50) ** 2 + ((point.y - 130) / 30) ** 2;
        expect(normalized).toBeCloseTo(1, 6);
      }
    }
  });

  it("includes the Polygon closing edge as the last segment primitive", () => {
    const targets = extractSnapTargets(
      [
        measurement("polygon", "polygon", [
          { x: 5, y: 5 },
          { x: 25, y: 5 },
          { x: 20, y: 20 },
        ]),
      ],
      true,
    );
    const closing = targets.find(
      (target) => target.kind === "segment" && target.primitiveIndex === 2,
    );
    expect(closing).toMatchObject({
      kind: "segment",
      start: { x: 20, y: 20 },
      end: { x: 5, y: 5 },
      endVertexIndex: 0,
    });
  });

  it("does not create a segment target for a zero-length rendered edge", () => {
    const targets = extractSnapTargets(
      [
        measurement("repair", "polyline", [
          { x: 10, y: 10 },
          { x: 10, y: 10 },
        ]),
      ],
      true,
    );
    expect(targets.filter((target) => target.kind === "segment")).toEqual([]);
    expect(targets.filter((target) => target.kind === "vertex")).toHaveLength(2);
  });

  it("excludes hidden measurements and all measurements when global rendering is off", () => {
    const visible = measurement("visible", "line", [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
    ]);
    const hidden = measurement(
      "hidden",
      "line",
      [
        { x: 20, y: 0 },
        { x: 30, y: 0 },
      ],
      false,
    );
    expect(
      extractSnapTargets([visible, hidden], true).every(
        (target) => target.measurementId === "visible",
      ),
    ).toBe(true);
    expect(extractSnapTargets([visible, hidden], false)).toEqual([]);
  });

  it("clips partially visible segments to the rendered page rectangle", () => {
    const clipped = clipSegmentToPage(
      { x: -5, y: 0 },
      { x: 5, y: 100 },
      { width: 500, height: 400, rotation: 0 },
    );
    expect(clipped?.start.x).toBeCloseTo(0);
    expect(clipped?.start.y).toBeCloseTo(50);
    expect(clipped?.end).toEqual({ x: 5, y: 100 });

    const targets = extractSnapTargets(
      [
        measurement("clipped", "line", [
          { x: -5, y: 0 },
          { x: 5, y: 100 },
        ]),
      ],
      true,
      bounds,
    );
    const segment = targets.find((target) => target.kind === "segment");
    expect(segment).toMatchObject({ kind: "segment" });
    expect(resolveSnapCandidate({ x: 0, y: 45 }, 1, segment ? [segment] : [])?.point).toEqual({
      x: 0,
      y: 50,
    });
  });

  it("clips very large finite axis-aligned historical segments without cancellation", () => {
    const edgeBounds: LogicalPageBounds = { width: 500, height: 400, rotation: 0 };
    const horizontal = clipSegmentToPage({ x: -1e18, y: 200 }, { x: 1e18, y: 200 }, edgeBounds);
    expect(horizontal).toEqual({
      start: { x: 0, y: 200 },
      end: { x: 500, y: 200 },
    });

    const vertical = clipSegmentToPage({ x: 250, y: -1e18 }, { x: 250, y: 1e18 }, edgeBounds);
    expect(vertical).toEqual({
      start: { x: 250, y: 0 },
      end: { x: 250, y: 400 },
    });

    const targets = extractSnapTargets(
      [
        measurement("huge", "line", [
          { x: -1e18, y: 200 },
          { x: 1e18, y: 200 },
        ]),
      ],
      true,
      edgeBounds,
    );
    expect(resolveSnapCandidate({ x: 500, y: 200 }, 1, targets, edgeBounds)?.point).toEqual({
      x: 500,
      y: 200,
    });
  });

  it("preserves page-boundary extent for very large finite non-axis-aligned geometry", () => {
    const edgeBounds: LogicalPageBounds = { width: 500, height: 400, rotation: 0 };
    const clipped = clipSegmentToPage({ x: -1e18, y: 100 }, { x: 1e18, y: 300 }, edgeBounds);
    expect(clipped?.start.x).toBe(0);
    expect(clipped?.end.x).toBe(500);
    expect(clipped?.start.y).toBeCloseTo(200);
    expect(clipped?.end.y).toBeCloseTo(200);

    const targets = extractSnapTargets(
      [
        measurement("huge-diagonal", "line", [
          { x: -1e18, y: 100 },
          { x: 1e18, y: 300 },
        ]),
      ],
      true,
      edgeBounds,
    );
    expect(resolveSnapCandidate({ x: 500, y: 200 }, 1, targets, edgeBounds)?.point.x).toBe(500);
  });

  it("retains a page-sized diagonal offset at 1e18 coordinates", () => {
    const edgeBounds: LogicalPageBounds = { width: 500, height: 400, rotation: 0 };
    const clipped = clipSegmentToPage(
      { x: -1e18, y: -1e18 + 128 },
      { x: 1e18, y: 1e18 + 128 },
      edgeBounds,
    );

    expect(clipped).toEqual({
      start: { x: 0, y: 128 },
      end: { x: 272, y: 400 },
    });
    expect(
      Object.values(clipped!.start).concat(Object.values(clipped!.end)).every(Number.isFinite),
    ).toBe(true);
  });

  it("rejects a very large diagonal that remains outside the page", () => {
    expect(
      clipSegmentToPage(
        { x: -1e18, y: -1e18 + 1024 },
        { x: 1e18, y: 1e18 + 1024 },
        { width: 500, height: 400, rotation: 0 },
      ),
    ).toBeNull();
  });

  it("keeps a boundary-only intersection as a zero-length visible segment", () => {
    expect(
      clipSegmentToPage(
        { x: -10, y: 0 },
        { x: 0, y: 10 },
        { width: 500, height: 400, rotation: 0 },
      ),
    ).toEqual({
      start: { x: 0, y: 10 },
      end: { x: 0, y: 10 },
    });
  });

  it("clips a huge diagonal to the true page edge instead of creating phantom geometry", () => {
    const edgeBounds: LogicalPageBounds = { width: 500, height: 400, rotation: 0 };
    const clipped = clipSegmentToPage({ x: -1e18, y: -1e18 }, { x: 1e18, y: 1e18 }, edgeBounds);

    expect(clipped).toEqual({
      start: { x: 0, y: 0 },
      end: { x: 400, y: 400 },
    });

    const targets = extractSnapTargets(
      [
        measurement("huge-corner", "line", [
          { x: -1e18, y: -1e18 },
          { x: 1e18, y: 1e18 },
        ]),
      ],
      true,
      edgeBounds,
    );
    expect(resolveSnapCandidate({ x: 480, y: 369 }, 1, targets, edgeBounds)).toBeNull();
  });

  it("excludes geometry that is fully clipped outside the page", () => {
    const targets = extractSnapTargets(
      [
        measurement("outside", "line", [
          { x: -20, y: 10 },
          { x: -10, y: 30 },
        ]),
      ],
      true,
      bounds,
    );
    expect(targets).toEqual([]);
  });
});

describe("snap candidate geometry", () => {
  it("matches the linear resolver for indexed ordinary and Ortho geometry", () => {
    const measurements = Array.from({ length: 60 }, (_, index) => {
      const x = (index % 10) * 46 + 10;
      const y = Math.floor(index / 10) * 58 + 10;
      return measurement(`grid-${index}`, "polyline", [
        { x, y },
        { x: x + 22, y: y + 20 },
        { x: x + 35, y: y + 4 },
      ]);
    });
    const indexed = extractSnapTargets(measurements, true, bounds);
    const linear = [...indexed];

    for (const zoom of [0.135, 1, 5.052086315814703]) {
      for (let x = 0; x <= 500; x += 17) {
        for (let y = 0; y <= 400; y += 23) {
          const raw = { x: x + 0.375, y: y + 0.625 };
          const excluded = x % 2 === 0 ? { x: 10, y: 10 } : undefined;
          expect(resolveSnapCandidate(raw, zoom, indexed, bounds, excluded)).toEqual(
            resolveSnapCandidate(raw, zoom, linear, bounds, excluded),
          );
          for (const anchor of [
            { x: 20, y: 20 },
            { x: 250, y: 190 },
          ]) {
            expect(resolveSnapWithOrtho(anchor, raw, zoom, indexed, bounds, excluded)).toEqual(
              resolveSnapWithOrtho(anchor, raw, zoom, linear, bounds, excluded),
            );
          }
        }
      }
    }
  });

  it("preserves order and exact matches for repeated centers and an isolated outlier", () => {
    const lines = [
      ...Array.from({ length: 256 }, (_, i) =>
        measurement(`repeat-${i}`, "line", [
          { x: 4, y: 9 },
          { x: 16, y: 9 },
        ]),
      ),
      measurement("outlier", "line", [
        { x: 488, y: 366 },
        { x: 498, y: 397 },
      ]),
    ];
    const indexed = extractSnapTargets(lines, true, bounds);
    const linear = extractSnapTargets(lines, true, bounds, false);
    expect(indexed).toEqual(linear);
    expect(indexed).toHaveLength(771);
    for (const pt of [
      { x: 4, y: 10 },
      { x: 240, y: 188 },
      { x: 490, y: 380 },
    ]) {
      expect(resolveSnapCandidate(pt, 1, indexed, bounds)).toEqual(
        resolveSnapCandidate(pt, 1, linear, bounds),
      );
      const anchor = { x: 130, y: pt.y };
      expect(resolveSnapWithOrtho(anchor, pt, 1, indexed, bounds)).toEqual(
        resolveSnapWithOrtho(anchor, pt, 1, linear, bounds),
      );
    }
    expect(resolveSnapCandidate({ x: 4, y: 10 }, 1, indexed, bounds)?.target.measurementId).toBe(
      "repeat-0",
    );
    expect(resolveSnapCandidate({ x: 490, y: 380 }, 1, indexed, bounds)?.target.measurementId).toBe(
      "outlier",
    );
  });

  it("uses extraction order for otherwise identical ranks, even across index branches", () => {
    const target = (measurementId: string, x: number, measurementIndex = 0): SnapTarget => ({
      kind: "vertex",
      measurementId,
      measurementIndex,
      primitiveIndex: 0,
      point: { x, y: 100 },
    });
    const far = Array.from({ length: 80 }, (_, i) => target(`far-${i}`, i % 2 ? 0 : 500));
    for (const rank of [0, Number.NaN]) {
      const earlier = target("first:entry", 252, rank);
      const later = target("second:entry", 248, rank);
      const indexed = combineSnapTargets([earlier, ...far], [later]);
      const pt = { x: 250, y: 100 };
      expect(resolveSnapCandidate(pt, 1, indexed, bounds)?.target).toBe(earlier);
      expect(resolveSnapWithOrtho({ x: 20, y: 100 }, pt, 1, indexed, bounds)?.target).toBe(earlier);
    }
  });

  it("keeps incident vertex priorities local to the same measurement and source", () => {
    const vertex: SnapTarget = {
      kind: "vertex",
      measurementId: "2:3",
      measurementIndex: 1,
      primitiveIndex: 0,
      point: { x: 50, y: 52 },
    };
    const segment: SnapTarget = {
      kind: "segment",
      measurementId: "3",
      measurementIndex: 12,
      primitiveIndex: 0,
      endVertexIndex: 1,
      start: { x: 40, y: 50 },
      end: { x: 60, y: 50 },
    };
    const pt = { x: 50, y: 50 };
    expect(resolveSnapCandidate(pt, 1, [vertex, segment])?.target).toBe(segment);
    expect(
      resolveSnapCandidate(pt, 1, [vertex, { ...segment, measurementIndex: 1 }])?.target.kind,
    ).toBe("segment");
    expect(
      resolveSnapCandidate(pt, 1, [
        vertex,
        { ...segment, measurementIndex: 1, measurementId: "2:3" },
      ])?.target,
    ).toBe(vertex);
  });

  it("keeps an indexed Ortho crossing whose segment endpoints are far from the pointer", () => {
    const indexed = extractSnapTargets(
      [
        measurement("crossing", "line", [
          { x: 200, y: -10_000 },
          { x: 200, y: 10_000 },
        ]),
        ...Array.from({ length: 40 }, (_, index) =>
          measurement(`far-${index}`, "line", [
            { x: 350 + index, y: 250 },
            { x: 350 + index, y: 300 },
          ]),
        ),
      ],
      true,
    );
    const anchor = { x: 100, y: 100 };
    const raw = { x: 200, y: 103 };
    const match = resolveSnapWithOrtho(anchor, raw, 1, indexed, bounds);

    expect(match).toEqual(resolveSnapWithOrtho(anchor, raw, 1, [...indexed], bounds));
    expect(match?.target).toMatchObject({ kind: "segment", measurementId: "crossing" });
    expect(match?.point).toEqual({ x: 200, y: 100 });
    expect(
      resolveAtPagePoint(raw, {
        confirmedPoints: [anchor],
        orthogonal: true,
        targets: indexed,
      }),
    ).toEqual(
      resolveAtPagePoint(raw, {
        confirmedPoints: [anchor],
        orthogonal: true,
        targets: [...indexed],
      }),
    );
  });

  it("matches the linear resolver at indexed page edges and corrected screen boundaries", () => {
    const edgeBounds: LogicalPageBounds = { width: 1000, height: 1000, rotation: 0 };
    const view = transform(0.135, 973.722312071624, -1476.9260697145432);
    const rawPointerScreen = pageToScreen({ x: 380.65569593270095, y: 100 }, view);
    const exact = { x: (rawPointerScreen.x + 10 - view.panX) / view.zoom, y: 100 };
    const measurements = [
      measurement("boundary", "line", [exact, { x: exact.x + 100, y: 100 }]),
      measurement("clipped", "line", [
        { x: -100, y: 300 },
        { x: 100, y: 300 },
      ]),
      ...Array.from({ length: 40 }, (_, index) =>
        measurement(`far-${index}`, "line", [
          { x: 700 + index, y: 600 },
          { x: 700 + index, y: 800 },
        ]),
      ),
    ];
    const indexed = extractSnapTargets(measurements, true, edgeBounds);
    const linear = [...indexed];

    for (const point of [rawPointerScreen, pageToScreen({ x: 0, y: 300 }, view)]) {
      const args = {
        measurementType: "line" as const,
        confirmedPoints: [] as Point[],
        rawPointerScreen: point,
        transform: view,
        bounds: edgeBounds,
        snapEnabled: true,
        orthogonal: false,
      };
      expect(resolveDrawingPoint({ ...args, targets: indexed })).toEqual(
        resolveDrawingPoint({ ...args, targets: linear }),
      );
    }
    const orthoArgs = {
      measurementType: "line" as const,
      confirmedPoints: [{ x: 300, y: 100 }],
      rawPointerScreen,
      transform: view,
      bounds: edgeBounds,
      snapEnabled: true,
      orthogonal: true,
    };
    expect(resolveDrawingPoint({ ...orthoArgs, targets: indexed })).toEqual(
      resolveDrawingPoint({ ...orthoArgs, targets: linear }),
    );
    expect(
      resolveDrawingPoint({
        measurementType: "line",
        confirmedPoints: [],
        rawPointerScreen,
        transform: view,
        bounds: edgeBounds,
        snapEnabled: true,
        orthogonal: false,
        targets: indexed,
      })?.snapMatch?.target.measurementId,
    ).toBe("boundary");
  });

  it("projects to the nearest finite point on a segment, including endpoints", () => {
    expect(nearestPointOnSegment({ x: 5, y: 7 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toEqual({
      x: 5,
      y: 0,
    });
    expect(nearestPointOnSegment({ x: 20, y: 3 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toEqual({
      x: 10,
      y: 0,
    });
  });

  it("returns exact persisted endpoints instead of reconstructing them one ULP outside", () => {
    const rightEdge = 612.3456789012345;
    const start = { x: 74.38499526912864, y: 100 };
    const end = { x: rightEdge, y: 100 };
    expect(nearestPointOnSegment({ x: rightEdge, y: 101 }, start, end)).toEqual(end);

    const target: SnapTarget = {
      kind: "segment",
      measurementId: "fractional-edge",
      measurementIndex: 0,
      primitiveIndex: 0,
      endVertexIndex: 1,
      start,
      end,
    };
    expect(
      resolveSnapCandidate({ x: rightEdge, y: 101 }, 1, [target], {
        width: rightEdge,
        height: 400,
        rotation: 0,
      })?.point,
    ).toEqual(end);
  });

  it.each([
    ["low", 6],
    ["normal", 10],
    ["high", 16],
  ] as const)("scales the snap tolerance with the %s sensitivity", (level, px) => {
    setAppPreference("snapSensitivity", level);
    try {
      const raw = { x: 200, y: 100 };
      const target = (distance: number, id: string): SnapTarget => ({
        kind: "vertex",
        measurementId: id,
        measurementIndex: 0,
        primitiveIndex: 0,
        point: { x: raw.x + distance, y: raw.y },
      });
      expect(resolveSnapCandidate(raw, 1, [target(px, "in")])?.target.measurementId).toBe("in");
      expect(resolveSnapCandidate(raw, 1, [target(px + 0.01, "out")])).toBeNull();
    } finally {
      resetAppPreferences();
    }
  });

  it.each([
    ["low", 6],
    ["normal", 10],
    ["high", 16],
  ] as const)("closes a Polygon within the %s close sensitivity, in screen pixels", (level, px) => {
    setAppPreference("closeSensitivity", level);
    try {
      const confirmedPoints = [
        { x: 100, y: 100 },
        { x: 300, y: 100 },
        { x: 300, y: 300 },
      ];
      for (const zoom of [1, 2]) {
        const closes = (screenDistance: number) =>
          resolveAtPagePoint(
            { x: 100 - screenDistance / zoom, y: 100 },
            {
              measurementType: "polygon",
              confirmedPoints,
              snapEnabled: false,
              transform: transform(zoom),
            },
          )?.closesPolygon;
        expect(closes(px), `zoom ${zoom}`).toBe(true);
        expect(closes(px + 0.5), `zoom ${zoom}`).toBe(false);
      }
    } finally {
      resetAppPreferences();
    }
  });

  it.each([0.1, 1, 8])("uses an inclusive 10 CSS px tolerance at zoom %s", (zoom) => {
    const raw = { x: 200, y: 100 };
    const exact: SnapTarget = {
      kind: "vertex",
      measurementId: "exact",
      measurementIndex: 0,
      primitiveIndex: 0,
      point: { x: raw.x + SNAP_TOLERANCE_SCREEN_PX / zoom, y: raw.y },
    };
    const outside: SnapTarget = {
      ...exact,
      measurementId: "outside",
      point: { x: raw.x + (SNAP_TOLERANCE_SCREEN_PX + 0.001) / zoom, y: raw.y },
    };
    expect(resolveSnapCandidate(raw, zoom, [exact])?.target.measurementId).toBe("exact");
    expect(resolveSnapCandidate(raw, zoom, [outside])).toBeNull();
  });

  it("keeps the mathematically exact 10 px direct resolver boundary inclusive at fractional zoom", () => {
    const zoom = 0.135;
    const raw = { x: 200, y: 100 };
    const exact: SnapTarget = {
      kind: "vertex",
      measurementId: "fractional-exact",
      measurementIndex: 0,
      primitiveIndex: 0,
      point: { x: raw.x + SNAP_TOLERANCE_SCREEN_PX / zoom, y: raw.y },
    };
    expect(resolveSnapCandidate(raw, zoom, [exact])?.target.measurementId).toBe("fractional-exact");
  });

  it("chooses the nearest candidate before applying tie rules", () => {
    const raw = { x: 10, y: 10 };
    const farther: SnapTarget = {
      kind: "vertex",
      measurementId: "farther",
      measurementIndex: 0,
      primitiveIndex: 0,
      point: { x: 17, y: 10 },
    };
    const nearer: SnapTarget = {
      kind: "segment",
      measurementId: "nearer",
      measurementIndex: 1,
      primitiveIndex: 0,
      endVertexIndex: 1,
      start: { x: 14, y: 0 },
      end: { x: 14, y: 20 },
    };
    expect(resolveSnapCandidate(raw, 1, [farther, nearer])?.target.measurementId).toBe("nearer");
  });

  it("does not turn genuinely different nearby distances into a tie", () => {
    const raw = { x: 10, y: 10 };
    const exactFivePxSegment: SnapTarget = {
      kind: "segment",
      measurementId: "nearer-segment",
      measurementIndex: 1,
      primitiveIndex: 0,
      endVertexIndex: 1,
      start: { x: 15, y: 0 },
      end: { x: 15, y: 20 },
    };
    const slightlyFartherVertex: SnapTarget = {
      kind: "vertex",
      measurementId: "farther-vertex",
      measurementIndex: 0,
      primitiveIndex: 0,
      point: { x: 15.000000000000014, y: 10 },
    };

    expect(
      resolveSnapCandidate(raw, 1, [slightlyFartherVertex, exactFivePxSegment])?.target
        .measurementId,
    ).toBe("nearer-segment");
  });

  it("breaks equal-distance ties by vertex, measurement order, then primitive index", () => {
    const raw = { x: 10, y: 10 };
    const segment: SnapTarget = {
      kind: "segment",
      measurementId: "segment",
      measurementIndex: 0,
      primitiveIndex: 0,
      endVertexIndex: 1,
      start: { x: 5, y: 8 },
      end: { x: 15, y: 8 },
    };
    const vertexLaterMeasurement: SnapTarget = {
      kind: "vertex",
      measurementId: "vertex-later",
      measurementIndex: 2,
      primitiveIndex: 0,
      point: { x: 10, y: 12 },
    };
    expect(resolveSnapCandidate(raw, 1, [segment, vertexLaterMeasurement])?.target.kind).toBe(
      "vertex",
    );

    const measurementOne: SnapTarget = {
      ...vertexLaterMeasurement,
      measurementId: "measurement-one",
      measurementIndex: 1,
      primitiveIndex: 1,
      point: { x: 8, y: 10 },
    };
    const measurementZero: SnapTarget = {
      ...measurementOne,
      measurementId: "measurement-zero",
      measurementIndex: 0,
      primitiveIndex: 5,
      point: { x: 12, y: 10 },
    };
    expect(
      resolveSnapCandidate(raw, 1, [measurementOne, measurementZero])?.target.measurementId,
    ).toBe("measurement-zero");

    const primitiveOne: SnapTarget = {
      ...measurementZero,
      measurementId: "same",
      primitiveIndex: 1,
      point: { x: 8, y: 10 },
    };
    const primitiveZero: SnapTarget = {
      ...primitiveOne,
      primitiveIndex: 0,
      point: { x: 12, y: 10 },
    };
    expect(resolveSnapCandidate(raw, 1, [primitiveOne, primitiveZero])?.target.primitiveIndex).toBe(
      0,
    );
  });
});

describe("drawing point resolution", () => {
  it("snaps inward clicks near a Line endpoint to the endpoint instead of its own segment", () => {
    const line = measurement("existing-line", "line", [
      { x: 100, y: 100 },
      { x: 200, y: 100 },
    ]);
    const targets = extractSnapTargets([line], true, bounds);

    expect(resolveAtPagePoint({ x: 103, y: 100 }, { targets })?.point).toEqual({ x: 100, y: 100 });
  });

  it("keeps endpoint precedence at non-unit zoom and nonzero pan", () => {
    const view = transform(2.5, 137, -41);
    const line = measurement("transformed-line", "line", [
      { x: 100, y: 100 },
      { x: 200, y: 100 },
    ]);
    const targets = extractSnapTargets([line], true, bounds);
    const rawPoint = { x: 100 + 3 / view.zoom, y: 100 };

    const resolution = resolveAtPagePoint(rawPoint, { transform: view, targets });
    expect(resolution?.point).toEqual({ x: 100, y: 100 });
    expect(resolution?.snapMatch?.distanceScreenPx).toBeCloseTo(3, 12);

    const exactBoundary = { x: 100 + SNAP_TOLERANCE_SCREEN_PX / view.zoom, y: 100 };
    expect(resolveAtPagePoint(exactBoundary, { transform: view, targets })?.point).toEqual({
      x: 100,
      y: 100,
    });

    const justOutside = {
      x: 100 + (SNAP_TOLERANCE_SCREEN_PX + 0.001) / view.zoom,
      y: 100,
    };
    const outsideResolution = resolveAtPagePoint(justOutside, { transform: view, targets });
    expect(outsideResolution?.point.x).toBeCloseTo(justOutside.x, 12);
    expect(outsideResolution?.point.y).toBe(justOutside.y);
    expect(outsideResolution?.snapMatch?.target.kind).toBe("segment");
  });

  it("prefers the endpoint near its own segment even when the pointer is off the stroke", () => {
    const line = measurement("off-stroke-line", "line", [
      { x: 100, y: 100 },
      { x: 200, y: 100 },
    ]);
    const targets = extractSnapTargets([line], true, bounds);

    const resolution = resolveAtPagePoint({ x: 103, y: 104 }, { targets });
    expect(resolution?.point).toEqual({ x: 100, y: 100 });
    expect(resolution?.snapMatch?.target.kind).toBe("vertex");
  });

  it("keeps ordinary segment snapping away from endpoints", () => {
    const line = measurement("interior-line", "line", [
      { x: 100, y: 100 },
      { x: 200, y: 100 },
    ]);
    const targets = extractSnapTargets([line], true, bounds);

    const resolution = resolveAtPagePoint({ x: 150, y: 104 }, { targets });
    expect(resolution?.point).toEqual({ x: 150, y: 100 });
    expect(resolution?.snapMatch?.target).toMatchObject({
      kind: "segment",
      measurementId: "interior-line",
    });
  });

  it("still lets a genuinely closer unrelated segment beat a nearby vertex", () => {
    const related = measurement("related", "line", [
      { x: 100, y: 100 },
      { x: 200, y: 100 },
    ]);
    const unrelated = measurement("unrelated", "line", [
      { x: 102, y: 50 },
      { x: 102, y: 150 },
    ]);
    const targets = extractSnapTargets([unrelated, related], true, bounds);

    const resolution = resolveAtPagePoint({ x: 103, y: 100 }, { targets });
    expect(resolution?.point).toEqual({ x: 102, y: 100 });
    expect(resolution?.snapMatch?.target).toMatchObject({
      kind: "segment",
      measurementId: "unrelated",
    });
  });

  it.each([
    {
      name: "internal vertex from its preceding edge",
      raw: { x: 147, y: 100 },
      expected: { x: 150, y: 100 },
    },
    {
      name: "internal vertex from its following edge",
      raw: { x: 150, y: 103 },
      expected: { x: 150, y: 100 },
    },
    { name: "end vertex", raw: { x: 150, y: 147 }, expected: { x: 150, y: 150 } },
  ] as const)("snaps near a Polyline $name over its incident segment", ({ raw, expected }) => {
    const polyline = measurement("polyline-topology", "polyline", [
      { x: 100, y: 100 },
      { x: 150, y: 100 },
      { x: 150, y: 150 },
    ]);
    const targets = extractSnapTargets([polyline], true, bounds);

    expect(resolveAtPagePoint(raw, { targets })?.point).toEqual(expected);
  });

  it("snaps a Polygon vertex over its closing segment", () => {
    const polygon = measurement("polygon-topology", "polygon", [
      { x: 100, y: 100 },
      { x: 160, y: 100 },
      { x: 160, y: 160 },
    ]);
    const targets = extractSnapTargets([polygon], true, bounds);

    const resolution = resolveAtPagePoint({ x: 103, y: 103 }, { targets });
    expect(resolution?.point).toEqual({ x: 100, y: 100 });
    expect(resolution?.snapMatch?.target).toMatchObject({
      kind: "vertex",
      measurementId: "polygon-topology",
      primitiveIndex: 0,
    });
  });

  it("leaves free drawing unchanged when Snap is off", () => {
    const raw = { x: 42, y: 73 };
    expect(resolveAtPagePoint(raw, { snapEnabled: false })?.point).toEqual(raw);
  });

  it("preserves Ortho-only behavior exactly when Snap is off", () => {
    const anchor = { x: 10, y: 10 };
    const raw = { x: 35, y: 16 };
    expect(
      resolveAtPagePoint(raw, {
        confirmedPoints: [anchor],
        snapEnabled: false,
        orthogonal: true,
      })?.point,
    ).toEqual(constrainOrthogonal(anchor, raw));
  });

  it("snaps the first point and returns feedback before a draft exists", () => {
    const target: SnapTarget = {
      kind: "vertex",
      measurementId: "existing",
      measurementIndex: 0,
      primitiveIndex: 0,
      point: { x: 25, y: 25 },
    };
    const resolution = resolveAtPagePoint({ x: 29, y: 25 }, { targets: [target] });
    expect(resolution?.point).toEqual(target.point);
    expect(resolution?.snapMatch?.point).toEqual(target.point);
  });

  it("respects nonzero pan while keeping CSS-space tolerance constant", () => {
    const view = transform(2, 137, -41);
    const target: SnapTarget = {
      kind: "vertex",
      measurementId: "panned",
      measurementIndex: 0,
      primitiveIndex: 0,
      point: { x: 105, y: 100 },
    };
    const resolution = resolveAtPagePoint(
      { x: 100, y: 100 },
      { transform: view, targets: [target] },
    );
    expect(resolution?.snapMatch?.target.measurementId).toBe("panned");
    expect(resolution?.snapMatch?.distanceScreenPx).toBeCloseTo(10, 12);
  });

  it("uses the original screen pointer for the exact 10 px production boundary", () => {
    const view = transform(0.1, 973.722312071624, 0);
    const rawPage = { x: 380.65569593270095, y: 100 };
    const target: SnapTarget = {
      kind: "vertex",
      measurementId: "exact-screen-distance",
      measurementIndex: 0,
      primitiveIndex: 0,
      point: { x: 480.65569593270095, y: 100 },
    };
    const resolution = resolveAtPagePoint(rawPage, {
      transform: view,
      bounds: { width: 1000, height: 1000, rotation: 0 },
      targets: [target],
    });
    expect(resolution?.snapMatch?.target.measurementId).toBe("exact-screen-distance");
    expect(resolution?.snapMatch?.distanceScreenPx).toBeCloseTo(10, 12);
  });

  it("keeps a persisted screen-derived target at an exact intended 10 px inclusive", () => {
    const view = transform(0.135, 0, 0);
    const rawPointerScreen = { x: 30, y: 20 };
    const target: SnapTarget = {
      kind: "vertex",
      measurementId: "persisted-exact",
      measurementIndex: 0,
      primitiveIndex: 0,
      point: { x: 40 / view.zoom, y: 20 / view.zoom },
    };
    const resolution = resolveDrawingPoint({
      measurementType: "line",
      confirmedPoints: [],
      rawPointerScreen,
      transform: view,
      bounds: { width: 1000, height: 1000, rotation: 0 },
      snapEnabled: true,
      orthogonal: false,
      targets: [target],
    });
    expect(resolution?.snapMatch?.target.measurementId).toBe("persisted-exact");
  });

  it("keeps an exact 10 px production boundary inclusive under a cancellation-prone pan", () => {
    const view = transform(5.052086315814703, -1476.9260697145432, 0);
    const rawPointerScreen = { x: 185.28909544579975, y: 100 };
    const target: SnapTarget = {
      kind: "vertex",
      measurementId: "exact-cancellation-prone",
      measurementIndex: 0,
      primitiveIndex: 0,
      point: {
        x: (rawPointerScreen.x + SNAP_TOLERANCE_SCREEN_PX - view.panX) / view.zoom,
        y: (rawPointerScreen.y - view.panY) / view.zoom,
      },
    };
    const resolution = resolveDrawingPoint({
      measurementType: "line",
      confirmedPoints: [],
      rawPointerScreen,
      transform: view,
      bounds: { width: 1000, height: 1000, rotation: 0 },
      snapEnabled: true,
      orthogonal: false,
      targets: [target],
    });

    expect(resolution?.snapMatch?.target.measurementId).toBe("exact-cancellation-prone");
    expect(resolution?.snapMatch?.distanceScreenPx).toBeCloseTo(10, 12);
  });

  it("rejects a genuinely farther candidate instead of treating it as the 10 px boundary", () => {
    const target: SnapTarget = {
      kind: "vertex",
      measurementId: "strictly-outside",
      measurementIndex: 0,
      primitiveIndex: 0,
      point: { x: 110.00000000000006, y: 100 },
    };
    const resolution = resolveDrawingPoint({
      measurementType: "line",
      confirmedPoints: [],
      rawPointerScreen: { x: 100, y: 100 },
      transform: transform(),
      bounds,
      snapEnabled: true,
      orthogonal: false,
      targets: [target],
    });

    expect(resolution?.snapMatch).toBeNull();
    expect(resolution?.point).toEqual({ x: 100, y: 100 });
  });

  it("applies deterministic tie-breaking when rendered round-trip distances are numerically equal", () => {
    const view = transform(0.1, 973.722312071624, 0);
    const rawPage = { x: 380.65569593270095, y: 100 };
    const earlier: SnapTarget = {
      kind: "vertex",
      measurementId: "earlier",
      measurementIndex: 0,
      primitiveIndex: 0,
      point: { x: rawPage.x + 20, y: rawPage.y },
    };
    const later: SnapTarget = {
      ...earlier,
      measurementId: "later",
      measurementIndex: 1,
      point: { x: rawPage.x - 20, y: rawPage.y },
    };
    expect(
      resolveAtPagePoint(rawPage, {
        transform: view,
        bounds: { width: 1000, height: 1000, rotation: 0 },
        targets: [earlier, later],
      })?.snapMatch?.target.measurementId,
    ).toBe("earlier");
  });

  it("does not apply measurement-order tie-breaking to merely close screen distances", () => {
    const view = transform(0.135, 0, 0);
    const rawPointerScreen = { x: 40, y: 20 };
    const earlier: SnapTarget = {
      kind: "vertex",
      measurementId: "earlier-persisted",
      measurementIndex: 0,
      primitiveIndex: 0,
      point: { x: 47 / view.zoom, y: 20 / view.zoom },
    };
    const later: SnapTarget = {
      ...earlier,
      measurementId: "later-persisted",
      measurementIndex: 1,
      point: { x: 33 / view.zoom, y: 20 / view.zoom },
    };
    const resolution = resolveDrawingPoint({
      measurementType: "line",
      confirmedPoints: [],
      rawPointerScreen,
      transform: view,
      bounds: { width: 1000, height: 1000, rotation: 0 },
      snapEnabled: true,
      orthogonal: false,
      targets: [earlier, later],
    });
    expect(resolution?.snapMatch?.target.measurementId).toBe("later-persisted");
  });

  it("accepts an exact rendered page boundary without pulling an outside pointer inward", () => {
    const edgeBounds: LogicalPageBounds = {
      width: 612.3456789012345,
      height: 400,
      rotation: 0,
    };
    const view = transform(0.1, 953.3097783010155, 0);
    const rightEdgeScreen = pageToScreen({ x: edgeBounds.width, y: 200 }, view);
    const exactEdge = resolveDrawingPoint({
      measurementType: "line",
      confirmedPoints: [],
      rawPointerScreen: rightEdgeScreen,
      transform: view,
      bounds: edgeBounds,
      snapEnabled: false,
      orthogonal: false,
      targets: [],
    });
    expect(exactEdge?.point.x).toBe(edgeBounds.width);
    expect(
      resolveDrawingPoint({
        measurementType: "line",
        confirmedPoints: [],
        rawPointerScreen: { ...rightEdgeScreen, x: rightEdgeScreen.x + Number.EPSILON * 1024 },
        transform: view,
        bounds: edgeBounds,
        snapEnabled: false,
        orthogonal: false,
        targets: [],
      }),
    ).toBeNull();
  });

  it("does not pull an outside-page pointer back to a boundary target", () => {
    const edge: SnapTarget = {
      kind: "vertex",
      measurementId: "edge",
      measurementIndex: 0,
      primitiveIndex: 0,
      point: { x: 0, y: 100 },
    };
    expect(resolveAtPagePoint({ x: -0.1, y: 100 }, { targets: [edge] })).toBeNull();
    expect(resolveAtPagePoint({ x: 0, y: 100 }, { targets: [edge] })?.point).toEqual(edge.point);
  });

  it("does not resolve an out-of-page candidate that is not visibly placeable", () => {
    const outsideTarget: SnapTarget = {
      kind: "vertex",
      measurementId: "outside",
      measurementIndex: 0,
      primitiveIndex: 0,
      point: { x: -1, y: 100 },
    };
    const resolution = resolveAtPagePoint({ x: 0, y: 100 }, { targets: [outsideTarget] });
    expect(resolution?.snapMatch).toBeNull();
    expect(resolution?.point).toEqual({ x: 0, y: 100 });
  });

  it("gives Polygon close precedence over a nearer generic Snap target", () => {
    const polygonPoints = [
      { x: 10, y: 10 },
      { x: 60, y: 10 },
      { x: 60, y: 60 },
    ];
    const otherTarget: SnapTarget = {
      kind: "vertex",
      measurementId: "other",
      measurementIndex: 0,
      primitiveIndex: 0,
      point: { x: 12, y: 10 },
    };
    const resolution = resolveAtPagePoint(
      { x: 11, y: 10 },
      {
        measurementType: "polygon",
        confirmedPoints: polygonPoints,
        targets: [otherTarget],
      },
    );
    expect(resolution?.closesPolygon).toBe(true);
    expect(resolution?.point).toEqual(polygonPoints[0]);
    expect(resolution?.snapMatch).toBeNull();
  });

  it("adds a near-first Polygon point until enough vertices exist to close", () => {
    const resolution = resolveAtPagePoint(
      { x: 11, y: 10 },
      {
        measurementType: "polygon",
        confirmedPoints: [
          { x: 10, y: 10 },
          { x: 60, y: 10 },
        ],
      },
    );

    expect(resolution).toMatchObject({
      point: { x: 11, y: 10 },
      closesPolygon: false,
    });
  });

  it("keeps an exact 10 px Polygon-close gesture inclusive in screen space", () => {
    const view = transform(3.109945925352178, -1075.6588359675798, 0);
    const firstPointScreen = { x: 427.31804099756454, y: 200 };
    const firstPoint = {
      x: (firstPointScreen.x - view.panX) / view.zoom,
      y: (firstPointScreen.y - view.panY) / view.zoom,
    };
    const resolution = resolveDrawingPoint({
      measurementType: "polygon",
      confirmedPoints: [firstPoint, { x: 600, y: 200 }, { x: 600, y: 300 }],
      rawPointerScreen: { x: firstPointScreen.x + POLYGON_CLOSE_TOLERANCE_SCREEN_PX, y: 200 },
      transform: view,
      bounds: { width: 1000, height: 1000, rotation: 0 },
      snapEnabled: true,
      orthogonal: false,
      targets: [],
    });

    expect(resolution?.closesPolygon).toBe(true);
    expect(resolution?.point).toEqual(firstPoint);
    expect(resolution?.snapMatch).toBeNull();
  });

  it("uses the first Polygon vertex for both closing preview and committed closure", () => {
    const draft = {
      type: "path" as const,
      measurementType: "polygon" as const,
      points: [
        { x: 10, y: 10 },
        { x: 60, y: 10 },
        { x: 60, y: 60 },
      ],
    };
    const rawPointerScreen = pageToScreen({ x: 11, y: 10 }, transform());
    const previewResolution = resolveDrawingPreview({
      tool: "polygon",
      draft,
      rawPointerScreen,
      transform: transform(),
      bounds,
      snapEnabled: true,
      orthogonal: false,
      targets: [],
      spacePan: false,
      isPanning: false,
      calibrationReferenceEditActive: false,
      measurementEditActive: false,
    })!;
    const clickResolution = resolveDrawingPoint({
      measurementType: "polygon",
      confirmedPoints: draft.points,
      rawPointerScreen,
      transform: transform(),
      bounds,
      snapEnabled: true,
      orthogonal: false,
      targets: [],
    })!;
    const previewEndpoint = buildDraftPreviewPoints(draft, previewResolution.point).at(-1);

    expect(previewResolution).toEqual(clickResolution);
    expect(clickResolution.closesPolygon).toBe(true);
    expect(previewEndpoint).toEqual(draft.points[0]);
  });

  it("uses the same resolved point for preview geometry and click placement", () => {
    const draft = {
      type: "path" as const,
      measurementType: "polyline" as const,
      points: [{ x: 10, y: 10 }],
    };
    const target: SnapTarget = {
      kind: "vertex",
      measurementId: "existing",
      measurementIndex: 0,
      primitiveIndex: 0,
      point: { x: 30, y: 10 },
    };
    const rawPointerScreen = { x: 33, y: 13 };
    const hoverResolution = resolveDrawingPreview({
      tool: "polyline",
      draft,
      rawPointerScreen,
      transform: transform(),
      bounds,
      snapEnabled: true,
      orthogonal: true,
      targets: [target],
      spacePan: false,
      isPanning: false,
      calibrationReferenceEditActive: false,
      measurementEditActive: false,
    })!;
    const clickResolution = resolveDrawingPoint({
      measurementType: "polyline",
      confirmedPoints: draft.points,
      rawPointerScreen,
      transform: transform(),
      bounds,
      snapEnabled: true,
      orthogonal: true,
      targets: [target],
    })!;
    expect(clickResolution).toEqual(hoverResolution);
    expect(clickResolution.point).toEqual({ x: 30, y: 10 });
    expect(buildDraftPreviewPoints(draft, hoverResolution.point).at(-1)).toEqual(
      clickResolution.point,
    );
  });

  it("does not advertise snapping back to the current confirmed anchor", () => {
    const anchor = { x: 10, y: 10 };
    const anchorTarget: SnapTarget = {
      kind: "vertex",
      measurementId: "anchor",
      measurementIndex: 0,
      primitiveIndex: 0,
      point: anchor,
    };
    const nextTarget: SnapTarget = {
      kind: "vertex",
      measurementId: "next",
      measurementIndex: 1,
      primitiveIndex: 0,
      point: { x: 17, y: 10 },
    };
    const withAlternative = resolveAtPagePoint(
      { x: 12, y: 10 },
      { confirmedPoints: [anchor], targets: [anchorTarget, nextTarget] },
    );
    expect(withAlternative?.snapMatch?.target.measurementId).toBe("next");
    expect(withAlternative?.point).toEqual(nextTarget.point);

    const onlyAnchor = resolveAtPagePoint(
      { x: 12, y: 10 },
      { confirmedPoints: [anchor], targets: [anchorTarget] },
    );
    expect(onlyAnchor?.snapMatch).toBeNull();
    expect(onlyAnchor?.point).toEqual({ x: 12, y: 10 });
  });
});

describe("Snap + Ortho", () => {
  const anchor = { x: 10, y: 10 };

  it("lets an axis-compatible endpoint beat its own incident segment", () => {
    const orthoAnchor = { x: 50, y: 100 };
    const line = measurement("ortho-compatible", "line", [
      { x: 100, y: 100 },
      { x: 200, y: 100 },
    ]);
    const targets = extractSnapTargets([line], true, bounds);

    const resolution = resolveAtPagePoint(
      { x: 103, y: 103 },
      { confirmedPoints: [orthoAnchor], orthogonal: true, targets },
    );
    expect(resolution?.point).toEqual({ x: 100, y: 100 });
    expect(resolution?.snapMatch?.target.kind).toBe("vertex");
  });

  it("does not let an axis-incompatible endpoint suppress its incident segment", () => {
    const orthoAnchor = { x: 50, y: 100 };
    const line = measurement("ortho-incompatible", "line", [
      { x: 100, y: 102 },
      { x: 200, y: 80 },
    ]);
    const targets = extractSnapTargets([line], true, bounds);

    const resolution = resolveAtPagePoint(
      { x: 103, y: 103 },
      { confirmedPoints: [orthoAnchor], orthogonal: true, targets },
    );
    expect(resolution?.point.x).toBeCloseTo(109.0909090909, 10);
    expect(resolution?.point.y).toBe(100);
    expect(resolution?.snapMatch?.target.kind).toBe("segment");
  });

  it("snaps to an exactly axis-compatible vertex", () => {
    const target: SnapTarget = {
      kind: "vertex",
      measurementId: "vertex",
      measurementIndex: 0,
      primitiveIndex: 0,
      point: { x: 30, y: 10 },
    };
    expect(resolveSnapWithOrtho(anchor, { x: 32, y: 13 }, 1, [target])?.point).toEqual({
      x: 30,
      y: 10,
    });
  });

  it("snaps to the exact crossing of a segment and the selected axis", () => {
    const segment: SnapTarget = {
      kind: "segment",
      measurementId: "crossing",
      measurementIndex: 0,
      primitiveIndex: 0,
      endVertexIndex: 1,
      start: { x: 28, y: 0 },
      end: { x: 28, y: 20 },
    };
    expect(resolveSnapWithOrtho(anchor, { x: 30, y: 13 }, 1, [segment])?.point).toEqual({
      x: 28,
      y: 10,
    });
  });

  it("snaps on the vertical axis: to an aligned vertex and to a crossing segment", () => {
    const vertex: SnapTarget = {
      kind: "vertex",
      measurementId: "vertex",
      measurementIndex: 0,
      primitiveIndex: 0,
      point: { x: 10, y: 30 },
    };
    expect(resolveSnapWithOrtho(anchor, { x: 13, y: 32 }, 1, [vertex])?.point).toEqual({
      x: 10,
      y: 30,
    });
    const segment: SnapTarget = {
      kind: "segment",
      measurementId: "crossing",
      measurementIndex: 0,
      primitiveIndex: 0,
      endVertexIndex: 1,
      start: { x: 0, y: 28 },
      end: { x: 20, y: 28 },
    };
    expect(resolveSnapWithOrtho(anchor, { x: 13, y: 30 }, 1, [segment])?.point).toEqual({
      x: 10,
      y: 28,
    });
  });

  it("keeps the vertical axis with Ortho alone and the horizontal one at an exact 45° tie", () => {
    const ortho = (raw: Point, snapEnabled: boolean) =>
      resolveAtPagePoint(raw, { confirmedPoints: [anchor], orthogonal: true, snapEnabled })?.point;
    for (const snapEnabled of [false, true]) {
      expect(ortho({ x: 14, y: 40 }, snapEnabled)).toEqual({ x: 10, y: 40 });
      expect(ortho({ x: 6, y: 2 }, snapEnabled)).toEqual({ x: 10, y: 2 });
      expect(ortho({ x: 30, y: 30 }, snapEnabled)).toEqual({ x: 30, y: 10 });
      expect(ortho({ x: 0, y: 20 }, snapEnabled)).toEqual({ x: 0, y: 10 });
    }
  });

  it("does not constrain the first point of a segment, which has no anchor", () => {
    const raw = { x: 37, y: 52 };
    expect(resolveAtPagePoint(raw, { orthogonal: true, snapEnabled: false })?.point).toEqual(raw);
    expect(resolveAtPagePoint(raw, { orthogonal: true })?.point).toEqual(raw);
  });

  it("uses the nearest valid point on a collinear segment", () => {
    const segment: SnapTarget = {
      kind: "segment",
      measurementId: "collinear",
      measurementIndex: 0,
      primitiveIndex: 0,
      endVertexIndex: 1,
      start: { x: 20, y: 10 },
      end: { x: 40, y: 10 },
    };
    expect(resolveSnapWithOrtho(anchor, { x: 31, y: 13 }, 1, [segment])?.point).toEqual({
      x: 31,
      y: 10,
    });
  });

  it("keeps exact page-edge endpoints for Ortho collinear and crossing segments", () => {
    const rightEdge = 612.3456789012345;
    const edgeBounds: LogicalPageBounds = { width: rightEdge, height: 400, rotation: 0 };
    const edgeAnchor = { x: 500, y: 100 };
    const raw = { x: rightEdge, y: 101 };
    const collinear: SnapTarget = {
      kind: "segment",
      measurementId: "collinear-edge",
      measurementIndex: 0,
      primitiveIndex: 0,
      endVertexIndex: 1,
      start: { x: 550, y: 100 },
      end: { x: rightEdge, y: 100 },
    };
    expect(resolveSnapWithOrtho(edgeAnchor, raw, 1, [collinear], edgeBounds)?.point).toEqual({
      x: rightEdge,
      y: 100,
    });

    const crossing: SnapTarget = {
      kind: "segment",
      measurementId: "crossing-edge",
      measurementIndex: 0,
      primitiveIndex: 1,
      endVertexIndex: 2,
      start: { x: rightEdge - 20, y: 80 },
      end: { x: rightEdge, y: 100 },
    };
    expect(resolveSnapWithOrtho(edgeAnchor, raw, 1, [crossing], edgeBounds)?.point).toEqual({
      x: rightEdge,
      y: 100,
    });
  });

  it("ignores a nearer incompatible target and falls back to normal Ortho", () => {
    const incompatible: SnapTarget = {
      kind: "vertex",
      measurementId: "incompatible",
      measurementIndex: 0,
      primitiveIndex: 0,
      point: { x: 30, y: 12 },
    };
    const raw = { x: 30, y: 13 };
    const resolution = resolveAtPagePoint(raw, {
      confirmedPoints: [anchor],
      orthogonal: true,
      targets: [incompatible],
    });
    expect(resolution?.snapMatch).toBeNull();
    expect(resolution?.point).toEqual({ x: 30, y: 10 });
  });

  it("ranks compatible candidates by distance from the raw pointer", () => {
    const raw = { x: 30, y: 18 };
    const fartherIntersection: SnapTarget = {
      kind: "segment",
      measurementId: "far-from-raw",
      measurementIndex: 0,
      primitiveIndex: 0,
      endVertexIndex: 1,
      start: { x: 25, y: 0 },
      end: { x: 25, y: 20 },
    };
    const rawNearVertex: SnapTarget = {
      kind: "vertex",
      measurementId: "raw-near",
      measurementIndex: 1,
      primitiveIndex: 0,
      point: { x: 29, y: 10 },
    };
    expect(
      resolveSnapWithOrtho(anchor, raw, 1, [fartherIntersection, rawNearVertex])?.target
        .measurementId,
    ).toBe("raw-near");
  });

  it("rejects a candidate outside the raw-pointer tolerance even when near the Ortho point", () => {
    const raw = { x: 30, y: 21 };
    const segment: SnapTarget = {
      kind: "segment",
      measurementId: "axis-near-only",
      measurementIndex: 0,
      primitiveIndex: 0,
      endVertexIndex: 1,
      start: { x: 30, y: 0 },
      end: { x: 30, y: 20 },
    };
    expect(resolveSnapWithOrtho(anchor, raw, 1, [segment])).toBeNull();
  });
});

describe("Snap interaction scope", () => {
  it("is active only for new measurement point placement", () => {
    expect(isSnapPointPlacementActive("line", false, false, false, false)).toBe(true);
    expect(isSnapPointPlacementActive("polyline", false, false, false, false)).toBe(true);
    expect(isSnapPointPlacementActive("polygon", false, false, false, false)).toBe(true);
    expect(isSnapPointPlacementActive("count", false, false, false, false)).toBe(false);
    expect(isSnapPointPlacementActive("calibrate", false, false, false, false)).toBe(false);
    expect(isSnapPointPlacementActive("select", false, false, false, false)).toBe(false);
    expect(isSnapPointPlacementActive("hand", false, false, false, false)).toBe(false);
    expect(isSnapPointPlacementActive("line", true, false, false, false)).toBe(false);
    expect(isSnapPointPlacementActive("line", false, true, false, false)).toBe(false);
    expect(isSnapPointPlacementActive("line", false, false, true, false)).toBe(false);
    expect(isSnapPointPlacementActive("line", false, false, false, true)).toBe(false);
  });

  it("keeps Select-only vertex editing, whole dragging, and duplicate placement outside Snap", () => {
    expect(isSnapPointPlacementActive("select", false, false, false, false)).toBe(false);
  });

  it("drives first-point preview feedback from the production preview policy", () => {
    const view = transform();
    const target: SnapTarget = {
      kind: "vertex",
      measurementId: "existing",
      measurementIndex: 0,
      primitiveIndex: 0,
      point: { x: 25, y: 25 },
    };
    const preview = resolveDrawingPreview({
      tool: "line",
      draft: null,
      rawPointerScreen: pageToScreen({ x: 29, y: 25 }, view),
      transform: view,
      bounds,
      snapEnabled: true,
      orthogonal: false,
      targets: [target],
      spacePan: false,
      isPanning: false,
      calibrationReferenceEditActive: false,
      measurementEditActive: false,
    });
    expect(preview?.snapMatch?.point).toEqual(target.point);
    expect(preview?.point).toEqual(target.point);
  });

  it("keeps preview and committed placement identical for endpoint-over-segment snapping", () => {
    const view = transform();
    const line = measurement("preview-line", "line", [
      { x: 100, y: 100 },
      { x: 200, y: 100 },
    ]);
    const targets = extractSnapTargets([line], true, bounds);
    const rawPointerScreen = pageToScreen({ x: 103, y: 100 }, view);
    const common = {
      rawPointerScreen,
      transform: view,
      bounds,
      snapEnabled: true,
      orthogonal: false,
      targets,
    };
    const preview = resolveDrawingPreview({
      tool: "line",
      draft: null,
      ...common,
      spacePan: false,
      isPanning: false,
      calibrationReferenceEditActive: false,
      measurementEditActive: false,
    });
    const committed = resolveDrawingPoint({
      measurementType: "line",
      confirmedPoints: [],
      ...common,
    });

    expect(preview?.point).toEqual({ x: 100, y: 100 });
    expect(committed).toEqual(preview);
  });

  it("re-resolves a stationary raw pointer when Snap or Ortho changes", () => {
    const view = transform();
    const rawPage = { x: 33, y: 13 };
    const rawPointerScreen = pageToScreen(rawPage, view);
    const draft = {
      type: "path" as const,
      measurementType: "polyline" as const,
      points: [{ x: 10, y: 10 }],
    };
    const target: SnapTarget = {
      kind: "vertex",
      measurementId: "existing",
      measurementIndex: 0,
      primitiveIndex: 0,
      point: { x: 30, y: 10 },
    };
    const base = {
      tool: "polyline" as const,
      draft,
      rawPointerScreen,
      transform: view,
      bounds,
      targets: [target],
      spacePan: false,
      isPanning: false,
      calibrationReferenceEditActive: false,
      measurementEditActive: false,
    };

    expect(
      resolveDrawingPreview({ ...base, snapEnabled: false, orthogonal: false })?.point,
    ).toEqual(rawPage);
    expect(resolveDrawingPreview({ ...base, snapEnabled: true, orthogonal: false })?.point).toEqual(
      target.point,
    );
    expect(resolveDrawingPreview({ ...base, snapEnabled: false, orthogonal: true })?.point).toEqual(
      {
        x: 33,
        y: 10,
      },
    );
    expect(resolveDrawingPreview({ ...base, snapEnabled: true, orthogonal: true })?.point).toEqual(
      target.point,
    );
  });

  it("suppresses production preview while placement is inactive", () => {
    const base = {
      tool: "line" as const,
      draft: null,
      rawPointerScreen: { x: 20, y: 20 },
      transform: transform(),
      bounds,
      snapEnabled: true,
      orthogonal: false,
      targets: [] as SnapTarget[],
      spacePan: false,
      isPanning: false,
      calibrationReferenceEditActive: false,
      measurementEditActive: false,
    };
    expect(resolveDrawingPreview({ ...base, spacePan: true })).toBeNull();
    expect(resolveDrawingPreview({ ...base, isPanning: true })).toBeNull();
    expect(resolveDrawingPreview({ ...base, calibrationReferenceEditActive: true })).toBeNull();
    expect(resolveDrawingPreview({ ...base, measurementEditActive: true })).toBeNull();
    expect(resolveDrawingPreview({ ...base, tool: "calibrate" })).toBeNull();
    expect(resolveDrawingPreview({ ...base, tool: "select" })).toBeNull();
  });

  it("picks the neighbouring Ortho anchor for each measurement type during vertex drag", () => {
    const linePts = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ];
    expect(vertexDragAnchor("line", linePts, 0)).toEqual({ x: 100, y: 0 });
    expect(vertexDragAnchor("line", linePts, 1)).toEqual({ x: 0, y: 0 });

    const polyPts = [
      { x: 0, y: 0 },
      { x: 50, y: 0 },
      { x: 50, y: 50 },
    ];
    expect(vertexDragAnchor("polyline", polyPts, 0)).toEqual({ x: 50, y: 0 });
    expect(vertexDragAnchor("polyline", polyPts, 2)).toEqual({ x: 50, y: 0 });
    expect(vertexDragAnchor("polygon", polyPts, 0)).toEqual({ x: 50, y: 50 });
    expect(vertexDragAnchor("cloud", polyPts, 0)).toEqual({ x: 50, y: 50 });

    expect(vertexDragAnchor("rectangle", polyPts, 0)).toBeNull();
    expect(vertexDragAnchor("ellipse", polyPts, 0)).toBeNull();
    expect(vertexDragAnchor("count", polyPts, 0)).toBeNull();
  });

  it("snaps and constrains dragged vertices to Ortho while keeping out-of-page drags clamped", () => {
    const other: Measurement = {
      id: "other",
      name: "Other",
      type: "line",
      points: [
        { x: 80, y: 40 },
        { x: 180, y: 40 },
      ],
      calibrationId: "scale-1",
      classificationValueIds: [],
      visible: true,
    };
    const targets = extractSnapTargets([other], true, bounds);
    const view = transform(1);

    expect(
      resolveVertexDragPoint({
        measurementType: "line",
        anchor: { x: 10, y: 10 },
        rawPoint: { x: 83, y: 42 },
        rawPointerScreen: { x: 83, y: 42 },
        transform: view,
        bounds,
        snapEnabled: true,
        orthogonal: false,
        targets,
      }),
    ).toEqual({ x: 80, y: 40 });

    expect(
      resolveVertexDragPoint({
        measurementType: "line",
        anchor: { x: 10, y: 10 },
        rawPoint: { x: 120, y: 24 },
        rawPointerScreen: { x: 120, y: 24 },
        transform: view,
        bounds,
        snapEnabled: false,
        orthogonal: true,
        targets: [],
      }),
    ).toEqual({ x: 120, y: 10 });

    expect(
      resolveVertexDragPoint({
        measurementType: "line",
        anchor: { x: 10, y: 50 },
        rawPoint: { x: 999, y: 60 },
        rawPointerScreen: { x: 999, y: 60 },
        transform: view,
        bounds,
        snapEnabled: false,
        orthogonal: true,
        targets: [],
      }),
    ).toEqual({ x: bounds.width, y: 50 });
  });

  it("ignores the excluded measurement without rebuilding the snap index", () => {
    const self = measurement("self", "line", [
      { x: 10, y: 10 },
      { x: 80, y: 40 },
    ]);
    const other = measurement("other", "line", [
      { x: 120, y: 40 },
      { x: 180, y: 40 },
    ]);
    const targets = extractSnapTargets([self, other], true, bounds);
    const view = transform(1);

    // Near self's endpoint: ignored when excluded.
    expect(
      resolveVertexDragPoint({
        measurementType: "line",
        anchor: { x: 10, y: 10 },
        rawPoint: { x: 82, y: 41 },
        rawPointerScreen: { x: 82, y: 41 },
        transform: view,
        bounds,
        snapEnabled: true,
        orthogonal: false,
        targets,
        excludeMeasurementId: "self",
      }),
    ).toEqual({ x: 82, y: 41 });

    // Near other's endpoint: still snaps.
    expect(
      resolveVertexDragPoint({
        measurementType: "line",
        anchor: { x: 10, y: 10 },
        rawPoint: { x: 122, y: 41 },
        rawPointerScreen: { x: 122, y: 41 },
        transform: view,
        bounds,
        snapEnabled: true,
        orthogonal: false,
        targets,
        excludeMeasurementId: "self",
      }),
    ).toEqual({ x: 120, y: 40 });
  });

  it("handles rectangle/ellipse without Ortho forcing, cloud closure, and clipped cloud arcs", () => {
    for (const type of ["rectangle", "ellipse"] as const) {
      const resolution = resolveAtPagePoint(
        { x: 80, y: 45 },
        {
          measurementType: type,
          confirmedPoints: [{ x: 20, y: 20 }],
          snapEnabled: false,
          orthogonal: true,
        },
      );
      expect(resolution).toEqual({
        point: { x: 80, y: 45 },
        snapMatch: null,
        closesPolygon: false,
      });
    }

    const cloudPoints = [
      { x: 10, y: 10 },
      { x: 80, y: 10 },
      { x: 80, y: 60 },
    ];
    const cloudClose = resolveAtPagePoint(
      { x: 12, y: 12 },
      { measurementType: "cloud", confirmedPoints: cloudPoints, snapEnabled: true },
    );
    expect(cloudClose).toEqual({
      point: cloudPoints[0],
      snapMatch: null,
      closesPolygon: true,
    });

    const edgeCloud = measurement("edge-cloud", "cloud", [
      { x: 2, y: 2 },
      { x: 40, y: 2 },
      { x: 40, y: 40 },
      { x: 2, y: 40 },
    ]);
    const cloudArcGeometry = cloudArcs(edgeCloud.points);
    expect(cloudArcGeometry.length).toBeGreaterThan(0);
    const cloudTargets = extractSnapTargets([edgeCloud], true, bounds);
    expect(cloudTargets.some((t) => t.kind === "vertex")).toBe(true);
  });

  it("handles clipSegmentToPage and nearestPointOnSegment boundaries including numeric overflow", () => {
    expect(clipSegmentToPage({ x: -20, y: -5 }, { x: -5, y: -5 }, bounds)).toBeNull();
    expect(
      clipSegmentToPage({ x: 10, y: bounds.height + 5 }, { x: 50, y: bounds.height + 5 }, bounds),
    ).toBeNull();
    expect(clipSegmentToPage({ x: Number.NaN, y: 0 }, { x: 10, y: 10 }, bounds)).toBeNull();
    expect(clipSegmentToPage({ x: -50, y: 100 }, { x: 150, y: 100 }, bounds)).toEqual({
      start: { x: 0, y: 100 },
      end: { x: 150, y: 100 },
    });
    expect(clipSegmentToPage({ x: -50, y: -50 }, { x: 600, y: 600 }, bounds)).toEqual({
      start: { x: 0, y: 0 },
      end: { x: 400, y: 400 },
    });

    expect(nearestPointOnSegment({ x: 45, y: 60 }, { x: 10, y: 20 }, { x: 10, y: 20 })).toEqual({
      x: 10,
      y: 20,
    });
    expect(nearestPointOnSegment({ x: -5, y: 10 }, { x: 10, y: 10 }, { x: 50, y: 10 })).toEqual({
      x: 10,
      y: 10,
    });
    expect(nearestPointOnSegment({ x: 99, y: 10 }, { x: 10, y: 10 }, { x: 50, y: 10 })).toEqual({
      x: 50,
      y: 10,
    });

    const largeStart = { x: 0, y: 0 };
    const largeEnd = { x: 1e200, y: 0 };
    expect(nearestPointOnSegment({ x: 1e200, y: 0 }, largeStart, largeEnd)).toEqual(largeEnd);
    const midpoint = nearestPointOnSegment({ x: 5e199, y: 1e199 }, largeStart, largeEnd);
    expect(Number.isFinite(midpoint.x) && Number.isFinite(midpoint.y)).toBe(true);
    expect(midpoint).toEqual({ x: 5e199, y: 0 });
  });

  it("matches a brute-force linear scan oracle across 200 deterministic seeded targets", () => {
    let seed = 0x12345678;
    const nextRand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 0x100000000;
    };

    const items = Array.from({ length: 200 }, (_, i) => {
      const x = 10 + nextRand() * 480;
      const y = 10 + nextRand() * 380;
      return measurement(`m-${i}`, "line", [
        { x, y },
        { x: Math.min(bounds.width - 5, x + 5), y },
      ]);
    });

    // Compare indexed targets from combineSnapTargets against an unindexed shallow copy and independent vertex oracle.
    const halfA = extractSnapTargets(items.slice(0, 100), true, bounds, false);
    const halfB = extractSnapTargets(items.slice(100), true, bounds, false);
    const indexed = combineSnapTargets(halfA, halfB, true);
    const vertexTargets = indexed.filter((target) => target.kind === "vertex");
    expect(indexed).toHaveLength(600);
    expect(vertexTargets).toHaveLength(400);
    const indexedVertices = combineSnapTargets(
      vertexTargets.slice(0, 100),
      vertexTargets.slice(100),
      true,
    );

    for (let q = 0; q < 50; q += 1) {
      const query = { x: nextRand() * bounds.width, y: nextRand() * bounds.height };
      expect(resolveSnapCandidate(query, 1, indexed, bounds)).toEqual(
        resolveSnapCandidate(query, 1, [...indexed], bounds),
      );
      const actual = resolveSnapCandidate(query, 1, indexedVertices, bounds);

      let oracleBest: { point: Point; distSq: number } | null = null;
      for (const candidate of vertexTargets) {
        const dx = candidate.point.x - query.x;
        const dy = candidate.point.y - query.y;
        const distSq = dx * dx + dy * dy;
        if (Math.hypot(dx, dy) > SNAP_TOLERANCE_SCREEN_PX) continue;
        if (!oracleBest || distSq < oracleBest.distSq) {
          oracleBest = { point: candidate.point, distSq };
        }
      }

      if (oracleBest === null) {
        expect(actual).toBeNull();
      } else {
        expect(actual?.point).toEqual(oracleBest.point);
        expect(actual?.distanceScreenPx).toBeCloseTo(Math.sqrt(oracleBest.distSq), 12);
      }
    }
  });
});
