import type { Point, Tool, ViewTransform } from "../../types/domain";
import { zoomViewAtPoint } from "../../utils/coordinates";

/**
 * Hand and Space use the primary button; the middle button always invokes the
 * same transient-pan path, whatever drawing tool is currently active.
 */
export function startsViewerPan(tool: Tool, spacePan: boolean, button: number): boolean {
  return button === 1 || (button === 0 && (tool === "hand" || spacePan));
}

export function touchPointsMetrics(
  first: Point,
  second: Point,
): { midpoint: Point; distance: number } {
  return {
    midpoint: { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 },
    distance: Math.hypot(second.x - first.x, second.y - first.y),
  };
}

/**
 * Computes the view transform for a two-finger pinch: zooms around the initial
 * midpoint by the finger-distance ratio and follows midpoint translation.
 */
export function pinchZoomTransform(
  startTransform: ViewTransform,
  startMidpoint: Point,
  startDistance: number,
  currentMidpoint: Point,
  currentDistance: number,
): ViewTransform {
  const ratio = startDistance > 0 && currentDistance > 0 ? currentDistance / startDistance : 1;
  const zoomed = zoomViewAtPoint(startTransform, startMidpoint, startTransform.zoom * ratio);
  return {
    ...zoomed,
    panX: zoomed.panX + (currentMidpoint.x - startMidpoint.x),
    panY: zoomed.panY + (currentMidpoint.y - startMidpoint.y),
  };
}

const WHEEL_LINE_PX = 32;
const WHEEL_FALLBACK_PAGE_PX = 800;

/**
 * Converts wheel deltas from lines or pages into pixels so both pan and zoom
 * feel consistent across browsers and mouse wheels.
 */
export function normalizeWheelDelta(
  event: Pick<WheelEvent, "deltaX" | "deltaY" | "deltaMode">,
  pageHeightPx: number,
): { deltaX: number; deltaY: number } {
  const unit =
    event.deltaMode === 1
      ? WHEEL_LINE_PX
      : event.deltaMode === 2
        ? pageHeightPx > 0
          ? pageHeightPx
          : WHEEL_FALLBACK_PAGE_PX
        : 1;
  return {
    deltaX: event.deltaX * unit,
    deltaY: event.deltaY * unit,
  };
}

/**
 * Geometry and selection use primary-button clicks only. This keeps auxiliary
 * mouse buttons from becoming drawing input after a navigation gesture.
 */
export function isPrimaryViewerClick(button: number): boolean {
  return button === 0;
}
