import { describe, expect, it } from "vitest";
import { pageToScreen, screenToPage } from "../../utils/coordinates";
import { beginCalibrationFlow, selectCalibrationReference } from "../../app/calibrationFlow";
import {
  isPrimaryViewerClick,
  normalizeWheelDelta,
  pinchZoomTransform,
  startsViewerPan,
  touchPointsMetrics,
} from "./navigation";

describe("viewer navigation gestures", () => {
  it.each(["select", "line", "polyline", "polygon", "calibrate"] as const)(
    "starts a middle-button pan while %s is active",
    (tool) => {
      expect(startsViewerPan(tool, false, 1)).toBe(true);
    },
  );

  it("keeps Hand and Space on the existing primary-button pan path", () => {
    expect(startsViewerPan("hand", false, 0)).toBe(true);
    expect(startsViewerPan("line", true, 0)).toBe(true);
    expect(startsViewerPan("line", false, 0)).toBe(false);
    expect(startsViewerPan("line", false, 2)).toBe(false);
  });

  it("accepts only primary clicks as drawing input", () => {
    expect(isPrimaryViewerClick(0)).toBe(true);
    expect(isPrimaryViewerClick(1)).toBe(false);
    expect(isPrimaryViewerClick(2)).toBe(false);
  });

  it("normalizes pixel, line and page wheel deltas", () => {
    expect(normalizeWheelDelta({ deltaX: 12, deltaY: -100, deltaMode: 0 }, 720)).toEqual({
      deltaX: 12,
      deltaY: -100,
    });
    expect(normalizeWheelDelta({ deltaX: 2, deltaY: -3, deltaMode: 1 }, 720)).toEqual({
      deltaX: 64,
      deltaY: -96,
    });
    expect(normalizeWheelDelta({ deltaX: 0, deltaY: 1, deltaMode: 2 }, 720)).toEqual({
      deltaX: 0,
      deltaY: 720,
    });
    expect(normalizeWheelDelta({ deltaX: 0, deltaY: 1, deltaMode: 2 }, 0)).toEqual({
      deltaX: 0,
      deltaY: 800,
    });
  });

  it("computes two-finger pinch midpoint, distance and zoom/pan transform", () => {
    const start = touchPointsMetrics({ x: 100, y: 100 }, { x: 200, y: 100 });
    expect(start).toEqual({ midpoint: { x: 150, y: 100 }, distance: 100 });

    const before = { zoom: 1, panX: 50, panY: 20 };
    const anchor = screenToPage(start.midpoint, before);
    const current = touchPointsMetrics({ x: 120, y: 140 }, { x: 320, y: 140 });
    const after = pinchZoomTransform(
      before,
      start.midpoint,
      start.distance,
      current.midpoint,
      current.distance,
    );
    expect(after.zoom).toBeCloseTo(2, 6);
    const movedAnchor = pageToScreen(anchor, after);
    expect(movedAnchor.x).toBeCloseTo(current.midpoint.x, 6);
    expect(movedAnchor.y).toBeCloseTo(current.midpoint.y, 6);
  });

  it("keeps calibration document points and phase correct after a pan", () => {
    const first = { x: 24, y: 30 };
    const second = { x: 160, y: 210 };
    const transformBeforePan = { zoom: 1.75, panX: 40, panY: -25 };
    const transformAfterPan = { ...transformBeforePan, panX: -120, panY: 95 };

    const secondScreenPoint = pageToScreen(second, transformAfterPan);
    const secondDocumentPoint = screenToPage(secondScreenPoint, transformAfterPan);
    expect(secondDocumentPoint).toEqual(second);

    const uniform = beginCalibrationFlow(1, null, "uniform");
    expect(selectCalibrationReference(uniform, [first, secondDocumentPoint])).toMatchObject({
      phase: "uniform",
      points: [first, second],
    });

    const xy = beginCalibrationFlow(1, null, "xy");
    expect(selectCalibrationReference(xy, [first, secondDocumentPoint])).toMatchObject({
      phase: "x",
      points: [first, second],
    });
  });
});
