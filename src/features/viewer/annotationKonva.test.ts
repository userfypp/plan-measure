import { Konva } from "konva/lib/Global";
import type { Context as KonvaContext } from "konva/lib/Context";
import type { Shape as KonvaShape } from "konva/lib/Shape";
import type { Line as KonvaLineNode } from "konva/lib/shapes/Line";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  drawMeasurementHit,
  drawMeasurementOutlineScene,
  withoutKonvaAutoDraw,
} from "./annotationKonva";

type ContextCall =
  | { op: "beginPath" }
  | { op: "moveTo"; x: number; y: number }
  | { op: "lineTo"; x: number; y: number }
  | { op: "arc"; args: number[]; counterclockwise?: boolean }
  | { op: "ellipse"; args: number[] }
  | { op: "closePath" }
  | { op: "save" }
  | { op: "restore" }
  | { op: "setAttr"; name: string; value: unknown }
  | { op: "stroke" }
  | { op: "fillShape" }
  | { op: "fillStrokeShape" };

function createMockContext() {
  const calls: ContextCall[] = [];
  const context = {
    beginPath: () => calls.push({ op: "beginPath" }),
    moveTo: (x: number, y: number) => calls.push({ op: "moveTo", x, y }),
    lineTo: (x: number, y: number) => calls.push({ op: "lineTo", x, y }),
    arc: (
      x: number,
      y: number,
      r: number,
      start: number,
      end: number,
      counterclockwise?: boolean,
    ) => calls.push({ op: "arc", args: [x, y, r, start, end], counterclockwise }),
    ellipse: (
      cx: number,
      cy: number,
      rx: number,
      ry: number,
      rot: number,
      start: number,
      end: number,
    ) => calls.push({ op: "ellipse", args: [cx, cy, rx, ry, rot, start, end] }),
    closePath: () => calls.push({ op: "closePath" }),
    save: () => calls.push({ op: "save" }),
    restore: () => calls.push({ op: "restore" }),
    setAttr: (name: string, value: unknown) => calls.push({ op: "setAttr", name, value }),
    stroke: () => calls.push({ op: "stroke" }),
    fillShape: vi.fn(() => calls.push({ op: "fillShape" })),
    fillStrokeShape: vi.fn(() => calls.push({ op: "fillStrokeShape" })),
  };
  return { context: context as unknown as KonvaContext, calls };
}

function createMockLineShape({
  points,
  closed = false,
  attrs = {},
  hasHitStroke = true,
  hitStrokeWidth = 12 as number | "auto",
  strokeWidth = 2,
}: {
  points: number[];
  closed?: boolean;
  attrs?: Record<string, unknown>;
  hasHitStroke?: boolean;
  hitStrokeWidth?: number | "auto";
  strokeWidth?: number;
}) {
  return {
    points: () => points,
    closed: () => closed,
    getAttr: (key: string) => attrs[key],
    hasHitStroke: () => hasHitStroke,
    hitStrokeWidth: () => hitStrokeWidth,
    strokeWidth: () => strokeWidth,
    colorKey: "#123456",
  } as unknown as KonvaShape & KonvaLineNode;
}

const boxFlat = [0, 0, 100, 0, 100, 80, 0, 80];

describe("drawMeasurementOutlineScene", () => {
  it("draws ellipse and cloud outlines and calls fillStrokeShape", () => {
    const { context: ellipseCtx, calls: ellipseCalls } = createMockContext();
    const ellipse = createMockLineShape({
      points: boxFlat,
      closed: true,
      attrs: { measurementType: "ellipse" },
    });
    drawMeasurementOutlineScene(ellipseCtx, ellipse);
    expect(ellipseCalls.some((c) => c.op === "ellipse")).toBe(true);
    expect(ellipseCalls.at(-1)).toEqual({ op: "fillStrokeShape" });

    const { context: cloudCtx, calls: cloudCalls } = createMockContext();
    const cloud = createMockLineShape({
      points: boxFlat,
      closed: true,
      attrs: { measurementType: "cloud" },
    });
    drawMeasurementOutlineScene(cloudCtx, cloud);
    expect(cloudCalls.some((c) => c.op === "arc")).toBe(true);
    expect(cloudCalls.at(-1)).toEqual({ op: "fillStrokeShape" });
  });

  it("traces outer ring and polygon/ellipse cutouts before calling fillStrokeShape", () => {
    const { context, calls } = createMockContext();
    const shape = createMockLineShape({
      points: boxFlat,
      closed: true,
      attrs: {
        measurementType: "ellipse",
        cutouts: [
          {
            type: "polygon",
            points: [
              { x: 20, y: 20 },
              { x: 40, y: 20 },
              { x: 40, y: 40 },
            ],
          },
          {
            type: "ellipse",
            points: [
              { x: 50, y: 30 },
              { x: 80, y: 30 },
              { x: 80, y: 60 },
              { x: 50, y: 60 },
            ],
          },
        ],
      },
    });

    drawMeasurementOutlineScene(context, shape);
    // Outer ellipse + ellipse cutout + polygon cutout lines.
    expect(calls.filter((c) => c.op === "ellipse")).toHaveLength(2);
    expect(calls.filter((c) => c.op === "lineTo")).toHaveLength(2);
    expect(calls.filter((c) => c.op === "closePath")).toHaveLength(3);
    expect(calls.at(-1)).toEqual({ op: "fillStrokeShape" });
  });

  it("returns early without drawing for unsupported or degenerate shapes", () => {
    const { context, calls } = createMockContext();
    drawMeasurementOutlineScene(
      context,
      createMockLineShape({ points: [0, 0, 10, 10], attrs: { measurementType: "ellipse" } }),
    );
    drawMeasurementOutlineScene(
      context,
      createMockLineShape({ points: boxFlat, attrs: { measurementType: "polygon" } }),
    );
    expect(calls).toEqual([]);
  });
});

describe("drawMeasurementHit", () => {
  it("traces open lines without closePath/fillShape and forces butt lineCap on hit stroke", () => {
    const { context, calls } = createMockContext();
    const line = createMockLineShape({
      points: [10, 20, 110, 20, 110, 80],
      closed: false,
      attrs: { measurementType: "polyline" },
      hitStrokeWidth: "auto",
      strokeWidth: 4,
    });

    drawMeasurementHit(context, line);
    expect(calls.some((c) => c.op === "closePath")).toBe(false);
    expect(calls.some((c) => c.op === "fillShape")).toBe(false);
    expect(calls).toContainEqual({ op: "moveTo", x: 10, y: 20 });
    expect(calls).toContainEqual({ op: "lineTo", x: 110, y: 80 });
    expect(calls).toContainEqual({ op: "setAttr", name: "lineCap", value: "butt" });
    expect(calls).toContainEqual({ op: "setAttr", name: "lineWidth", value: 4 });
    expect(calls).toContainEqual({ op: "stroke" });
  });

  it("closes and fills closed polygons, ellipses, clouds, and cutouts for hit testing", () => {
    const { context: polyCtx, calls: polyCalls } = createMockContext();
    drawMeasurementHit(
      polyCtx,
      createMockLineShape({
        points: [0, 0, 50, 0, 50, 50],
        closed: true,
        attrs: { measurementType: "polygon" },
      }),
    );
    expect(polyCalls).toContainEqual({ op: "closePath" });
    expect(polyCalls).toContainEqual({ op: "fillShape" });
    expect(polyCalls).toContainEqual({ op: "stroke" });

    const { context: outlineCtx, calls: outlineCalls } = createMockContext();
    drawMeasurementHit(
      outlineCtx,
      createMockLineShape({
        points: boxFlat,
        closed: true,
        attrs: { measurementType: "cloud" },
        hasHitStroke: false,
      }),
    );
    expect(outlineCalls.some((c) => c.op === "arc")).toBe(true);
    expect(outlineCalls).toContainEqual({ op: "fillShape" });
    expect(outlineCalls.some((c) => c.op === "stroke")).toBe(false);

    const { context: cutoutCtx, calls: cutoutCalls } = createMockContext();
    drawMeasurementHit(
      cutoutCtx,
      createMockLineShape({
        points: boxFlat,
        closed: true,
        attrs: {
          measurementType: "rectangle",
          cutouts: [
            {
              type: "rectangle",
              points: [
                { x: 20, y: 20 },
                { x: 40, y: 20 },
                { x: 40, y: 40 },
                { x: 20, y: 40 },
              ],
            },
          ],
        },
      }),
    );
    expect(cutoutCalls.filter((c) => c.op === "closePath")).toHaveLength(2);
    expect(cutoutCalls).toContainEqual({ op: "fillShape" });
  });

  it("ignores degenerate shapes with fewer than two coordinates", () => {
    const { context, calls } = createMockContext();
    drawMeasurementHit(context, createMockLineShape({ points: [10] }));
    expect(calls).toEqual([]);
  });
});

describe("withoutKonvaAutoDraw", () => {
  const initialAutoDraw = Konva.autoDrawEnabled;
  afterEach(() => {
    Konva.autoDrawEnabled = initialAutoDraw;
  });

  it("disables Konva.autoDrawEnabled inside the action and restores previous value even on throw", () => {
    Konva.autoDrawEnabled = true;
    const value = withoutKonvaAutoDraw(() => {
      expect(Konva.autoDrawEnabled).toBe(false);
      return 42;
    });
    expect(value).toBe(42);
    expect(Konva.autoDrawEnabled).toBe(true);

    expect(() =>
      withoutKonvaAutoDraw(() => {
        expect(Konva.autoDrawEnabled).toBe(false);
        throw new Error("boom");
      }),
    ).toThrow("boom");
    expect(Konva.autoDrawEnabled).toBe(true);

    Konva.autoDrawEnabled = false;
    withoutKonvaAutoDraw(() => {
      expect(Konva.autoDrawEnabled).toBe(false);
    });
    expect(Konva.autoDrawEnabled).toBe(false);
  });
});
