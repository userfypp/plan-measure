import type { Point, Tool, ViewTransform } from "../../types/domain";
import { pinchZoomTransform, touchPointsMetrics } from "./navigation";

export interface TouchGestureContext {
  getActiveTool: () => Tool;
  getSpacePan: () => boolean;
  getTransform: () => ViewTransform;
  getViewerSize: () => { width: number; height: number };
  cancelDrags: () => void;
  clearFitMode: () => void;
  setIsPanning: (panning: boolean) => void;
  applyTransientPan: (transform: ViewTransform) => void;
  commitTransform: (transform: ViewTransform) => void;
  zoomAround: (screenPoint: Point, factor: number) => void;
}

const ACTIVE_EVENTS = ["touchstart", "touchmove", "gesturestart", "gesturechange"] as const;
const PASSIVE_EVENTS = ["touchend", "touchcancel", "gestureend"] as const;

/**
 * Installs one-finger Hand/Space pan, two-finger pinch-zoom, and Safari
 * trackpad gesture* zoom on the viewer viewport.
 */
export function installViewerTouchGestures(
  element: HTMLElement,
  getContext: () => TouchGestureContext,
): () => void {
  let touchPan: { id: number; pointer: Point; transform: ViewTransform } | null = null;
  let touchPinch: { midpoint: Point; distance: number; transform: ViewTransform } | null = null;
  let safariGestureScale: number | null = null;

  const toPoint = (x: number, y: number): Point => {
    const rect = element.getBoundingClientRect();
    return { x: x - rect.left, y: y - rect.top };
  };

  const handleEvent = (rawEvent: Event) => {
    const context = getContext();
    if (rawEvent.type.startsWith("gesture")) {
      // Safari fires proprietary gesture* events for trackpad pinch instead of Ctrl+wheel.
      if (touchPinch) return;
      const event = rawEvent as Event & { scale?: number; clientX?: number; clientY?: number };
      const scale = typeof event.scale === "number" && event.scale > 0 ? event.scale : null;
      if (event.type === "gesturestart") {
        event.preventDefault();
        safariGestureScale = scale ?? 1;
      } else if (event.type === "gestureend") {
        if (safariGestureScale !== null) {
          event.preventDefault();
          safariGestureScale = null;
        }
      } else if (scale !== null && safariGestureScale) {
        event.preventDefault();
        const factor = scale / safariGestureScale;
        safariGestureScale = scale;
        const size = context.getViewerSize();
        const point =
          typeof event.clientX === "number" && typeof event.clientY === "number"
            ? toPoint(event.clientX, event.clientY)
            : { x: size.width / 2, y: size.height / 2 };
        context.zoomAround(point, factor);
      }
      return;
    }

    const event = rawEvent as TouchEvent;
    const touches = event.touches;
    if (event.type === "touchstart") {
      if (
        event.target instanceof Element &&
        event.target.closest("button, input, select, textarea, a, [role='dialog']")
      ) {
        return;
      }
      if (touches.length >= 2) {
        event.preventDefault();
        if (touchPan) {
          touchPan = null;
          context.setIsPanning(false);
        }
        context.cancelDrags();
        const { midpoint, distance } = touchPointsMetrics(
          toPoint(touches[0]!.clientX, touches[0]!.clientY),
          toPoint(touches[1]!.clientX, touches[1]!.clientY),
        );
        if (distance > 0) {
          context.clearFitMode();
          touchPinch = { midpoint, distance, transform: context.getTransform() };
        }
      } else if (
        touches.length === 1 &&
        (context.getActiveTool() === "hand" || context.getSpacePan()) &&
        !touchPinch
      ) {
        event.preventDefault();
        context.cancelDrags();
        const touch = touches[0]!;
        touchPan = {
          id: touch.identifier,
          pointer: toPoint(touch.clientX, touch.clientY),
          transform: context.getTransform(),
        };
        context.clearFitMode();
        context.setIsPanning(true);
      }
      return;
    }

    if (event.type === "touchmove") {
      if (touchPinch && touches.length >= 2) {
        event.preventDefault();
        const { midpoint, distance } = touchPointsMetrics(
          toPoint(touches[0]!.clientX, touches[0]!.clientY),
          toPoint(touches[1]!.clientX, touches[1]!.clientY),
        );
        if (distance > 0) {
          context.commitTransform(
            pinchZoomTransform(
              touchPinch.transform,
              touchPinch.midpoint,
              touchPinch.distance,
              midpoint,
              distance,
            ),
          );
        }
        return;
      }
      const touch =
        touchPan && Array.from(touches).find((item) => item.identifier === touchPan!.id);
      if (touchPan && touch) {
        event.preventDefault();
        const pointer = toPoint(touch.clientX, touch.clientY);
        context.applyTransientPan({
          ...touchPan.transform,
          panX: touchPan.transform.panX + pointer.x - touchPan.pointer.x,
          panY: touchPan.transform.panY + pointer.y - touchPan.pointer.y,
        });
      }
      return;
    }

    if (touchPinch && touches.length < 2) touchPinch = null;
    if (touchPan && !Array.from(touches).some((item) => item.identifier === touchPan!.id)) {
      touchPan = null;
      context.commitTransform(context.getTransform());
      context.setIsPanning(false);
    }
  };

  for (const type of ACTIVE_EVENTS) element.addEventListener(type, handleEvent, { passive: false });
  for (const type of PASSIVE_EVENTS) element.addEventListener(type, handleEvent);
  return () => {
    for (const type of ACTIVE_EVENTS) element.removeEventListener(type, handleEvent);
    for (const type of PASSIVE_EVENTS) element.removeEventListener(type, handleEvent);
  };
}
