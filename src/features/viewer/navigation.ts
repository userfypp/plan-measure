import type { Tool } from "../../types/domain";

/**
 * Hand and Space use the primary button; the middle button always invokes the
 * same transient-pan path, whatever drawing tool is currently active.
 */
export function startsViewerPan(tool: Tool, spacePan: boolean, button: number): boolean {
  return button === 1 || (button === 0 && (tool === "hand" || spacePan));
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
