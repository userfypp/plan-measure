import { describe, expect, it } from "vitest";
import type { Point } from "../types/domain";
import {
  CLOUD_ARC_ANGLE,
  cloudArcs,
  measurementOutlinePoints,
  traceMeasurementOutline,
  type OutlineContext,
} from "./quickShapesOutline";

const CCWSquare: Point[] = [
  { x: 0, y: 0 },
  { x: 100, y: 0 },
  { x: 100, y: 100 },
  { x: 0, y: 100 },
];

type RecordedCall =
  | { op: "beginPath" }
  | { op: "moveTo"; x: number; y: number }
  | { op: "lineTo"; x: number; y: number }
  | {
      op: "arc";
      x: number;
      y: number;
      radius: number;
      startAngle: number;
      endAngle: number;
      counterclockwise: boolean | undefined;
    }
  | {
      op: "ellipse";
      x: number;
      y: number;
      radiusX: number;
      radiusY: number;
      rotation: number;
      startAngle: number;
      endAngle: number;
    }
  | { op: "closePath" };

function recordingContext(): { ctx: OutlineContext; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  return {
    calls,
    ctx: {
      beginPath: () => calls.push({ op: "beginPath" }),
      moveTo: (x, y) => calls.push({ op: "moveTo", x, y }),
      lineTo: (x, y) => calls.push({ op: "lineTo", x, y }),
      arc: (x, y, radius, startAngle, endAngle, counterclockwise) =>
        calls.push({ op: "arc", x, y, radius, startAngle, endAngle, counterclockwise }),
      ellipse: (x, y, radiusX, radiusY, rotation, startAngle, endAngle) =>
        calls.push({
          op: "ellipse",
          x,
          y,
          radiusX,
          radiusY,
          rotation,
          startAngle,
          endAngle,
        }),
      closePath: () => calls.push({ op: "closePath" }),
    },
  };
}

describe("cloudArcs", () => {
  it("computes consistent radius, sweep magnitude, CW/CCW sweep sign, and contiguous endpoints", () => {
    const ccwArcs = cloudArcs(CCWSquare);
    const cwArcs = cloudArcs([...CCWSquare].reverse());

    expect(ccwArcs.length).toBeGreaterThan(0);
    expect(cwArcs).toHaveLength(ccwArcs.length);

    for (let index = 0; index < ccwArcs.length; index += 1) {
      const arc = ccwArcs[index]!;
      const nextArc = ccwArcs[(index + 1) % ccwArcs.length]!;
      const chord = Math.hypot(arc.end.x - arc.start.x, arc.end.y - arc.start.y);
      const expectedRadius = chord / (2 * Math.sin(CLOUD_ARC_ANGLE / 2));

      expect(arc.radius).toBeCloseTo(expectedRadius, 10);
      expect(Math.hypot(arc.start.x - arc.center.x, arc.start.y - arc.center.y)).toBeCloseTo(
        arc.radius,
        10,
      );
      expect(Math.hypot(arc.end.x - arc.center.x, arc.end.y - arc.center.y)).toBeCloseTo(
        arc.radius,
        10,
      );
      expect(Math.abs(arc.sweep)).toBeCloseTo(CLOUD_ARC_ANGLE, 10);
      expect(arc.sweep).toBeGreaterThan(0);
      expect(cwArcs[index]!.sweep).toBeLessThan(0);

      expect(arc.end.x).toBeCloseTo(nextArc.start.x, 10);
      expect(arc.end.y).toBeCloseTo(nextArc.start.y, 10);
    }
  });

  it("generates outward-bulging arcs on concave polygons", () => {
    const concaveL: Point[] = [
      { x: 0, y: 0 },
      { x: 120, y: 0 },
      { x: 120, y: 40 },
      { x: 40, y: 40 },
      { x: 40, y: 120 },
      { x: 0, y: 120 },
    ];
    const arcs = cloudArcs(concaveL);
    expect(arcs.length).toBeGreaterThan(0);

    // Every edge in a CCW ring has its outward normal to the right of (a -> b), so the center
    // sits on the inward side of each chord. Point-in-polygon check verifies non-zero interior
    // around the concave reflex corner too.
    const pointInConcaveL = (pt: Point): boolean => {
      let inside = false;
      for (let i = 0, j = concaveL.length - 1; i < concaveL.length; j = i++) {
        const xi = concaveL[i]!.x;
        const yi = concaveL[i]!.y;
        const xj = concaveL[j]!.x;
        const yj = concaveL[j]!.y;
        if (yi > pt.y !== yj > pt.y && pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi) + xi) {
          inside = !inside;
        }
      }
      return inside;
    };

    for (const arc of arcs) {
      const ux = arc.end.x - arc.start.x;
      const uy = arc.end.y - arc.start.y;
      const length = Math.hypot(ux, uy);
      const midX = (arc.start.x + arc.end.x) / 2;
      const midY = (arc.start.y + arc.end.y) / 2;
      const outwardPoint = { x: midX + (uy / length) * 1, y: midY - (ux / length) * 1 };
      expect(pointInConcaveL(outwardPoint)).toBe(false);
      // Center must sit opposite the outward direction from the chord midpoint.
      expect(
        (arc.center.x - midX) * (outwardPoint.x - midX) +
          (arc.center.y - midY) * (outwardPoint.y - midY),
      ).toBeLessThan(0);
    }
  });

  it("caches per WeakMap reference key and recomputes equal results on cloned arrays", () => {
    const arcs = cloudArcs(CCWSquare);
    expect(cloudArcs(CCWSquare)).toBe(arcs);

    const cloned = CCWSquare.map((pt) => ({ ...pt }));
    const clonedArcs = cloudArcs(cloned);
    expect(clonedArcs).toEqual(arcs);
    expect(clonedArcs).not.toBe(arcs);
  });
});

describe("measurementOutlinePoints", () => {
  it("computes exact flattened segment counts for ellipse across tolerance bounds", () => {
    const ellipseBox: Point[] = [
      { x: 0, y: 0 },
      { x: 200, y: 0 },
      { x: 200, y: 100 },
      { x: 0, y: 100 },
    ];
    // Minimum clamp (32) when tolerance is large.
    expect(measurementOutlinePoints("ellipse", ellipseBox, 100)).toHaveLength(32);
    // Intermediate exact formula: radius = 100, step = acos(1 - tolerance / 100).
    const intermediateTol = 0.25;
    const expectedCount = Math.ceil((2 * Math.PI) / Math.acos(1 - intermediateTol / 100));
    expect(expectedCount).toBeGreaterThan(32);
    expect(expectedCount).toBeLessThan(2048);
    expect(measurementOutlinePoints("ellipse", ellipseBox, intermediateTol)).toHaveLength(
      expectedCount,
    );
    // Maximum clamp (2048) when tolerance is tiny.
    expect(measurementOutlinePoints("ellipse", ellipseBox, 1e-12)).toHaveLength(2048);
  });

  it("computes exact flattened point count per cloud arc and passes polygonal/open types through", () => {
    const tolerance = 0.25;
    const arcs = cloudArcs(CCWSquare);
    const expectedPoints = arcs.reduce((total, arc) => {
      const step = arc.radius > tolerance ? Math.acos(1 - tolerance / arc.radius) : Math.PI / 2;
      const segments = Math.min(128, Math.max(4, Math.ceil(Math.abs(arc.sweep) / step)));
      return total + segments;
    }, 0);
    expect(measurementOutlinePoints("cloud", CCWSquare, tolerance)).toHaveLength(expectedPoints);

    for (const type of ["line", "polyline", "polygon", "rectangle"] as const) {
      expect(measurementOutlinePoints(type, CCWSquare)).toBe(CCWSquare);
    }
  });
});

describe("traceMeasurementOutline", () => {
  it("emits exact arc parameters for clouds, ellipse parameters for ellipses, and moveTo/lineTo for polygons", () => {
    const { ctx, calls } = recordingContext();
    const arcs = cloudArcs(CCWSquare);

    traceMeasurementOutline(ctx, "cloud", CCWSquare);
    expect(calls[0]).toEqual({ op: "beginPath" });
    expect(calls[1]).toEqual({ op: "moveTo", x: arcs[0]!.start.x, y: arcs[0]!.start.y });
    const arcCalls = calls.filter((call) => call.op === "arc");
    expect(arcCalls).toHaveLength(arcs.length);
    arcs.forEach((arc, index) => {
      const call = arcCalls[index]!;
      expect(call).toEqual({
        op: "arc",
        x: arc.center.x,
        y: arc.center.y,
        radius: arc.radius,
        startAngle: Math.atan2(arc.start.y - arc.center.y, arc.start.x - arc.center.x),
        endAngle: Math.atan2(arc.end.y - arc.center.y, arc.end.x - arc.center.x),
        counterclockwise: arc.sweep < 0,
      });
    });
    expect(calls.at(-1)).toEqual({ op: "closePath" });

    calls.length = 0;
    traceMeasurementOutline(ctx, "ellipse", CCWSquare);
    expect(calls).toEqual([
      { op: "beginPath" },
      {
        op: "ellipse",
        x: 50,
        y: 50,
        radiusX: 50,
        radiusY: 50,
        rotation: 0,
        startAngle: 0,
        endAngle: 2 * Math.PI,
      },
      { op: "closePath" },
    ]);

    calls.length = 0;
    traceMeasurementOutline(ctx, "polygon", CCWSquare.slice(0, 3));
    expect(calls).toEqual([
      { op: "beginPath" },
      { op: "moveTo", x: 0, y: 0 },
      { op: "lineTo", x: 100, y: 0 },
      { op: "lineTo", x: 100, y: 100 },
      { op: "closePath" },
    ]);

    // Oversized cloud falls back to control polygon lines.
    calls.length = 0;
    const huge = CCWSquare.map((pt) => ({ x: pt.x * 1e12, y: pt.y * 1e12 }));
    traceMeasurementOutline(ctx, "cloud", huge);
    expect(calls).toEqual([
      { op: "beginPath" },
      { op: "moveTo", x: 0, y: 0 },
      { op: "lineTo", x: 1e14, y: 0 },
      { op: "lineTo", x: 1e14, y: 1e14 },
      { op: "lineTo", x: 0, y: 1e14 },
      { op: "closePath" },
    ]);
  });
});
