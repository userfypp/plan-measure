import { useEffect, useCallback, useRef } from "react";
import type { PointerEvent as ReactPointerEvent, RefObject } from "react";
import type { Point } from "../../types/domain";
import { needsSoftwareCursor } from "./softwareCursor";

function isOverlayHit(element: Element): boolean {
  return Boolean(
    element.closest(
      "[data-keyboard-controls], dialog, [role='dialog'], [role='menu'], [role='listbox']",
    ),
  );
}

export function useSoftwareCursor({
  viewerRef,
  cursor,
}: {
  viewerRef: RefObject<HTMLDivElement | null>;
  cursor?: string;
}) {
  const softwareCursorRef = useRef<HTMLDivElement>(null);
  const softwarePointerRef = useRef<Point | null>(null);
  const windowBlurredRef = useRef(false);
  const softwareCursor = needsSoftwareCursor();
  const updateSoftwareCursor = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const cursorElement = softwareCursorRef.current;
    if (!cursorElement) return;
    if (
      event.pointerType === "touch" ||
      (event.target instanceof Element && isOverlayHit(event.target))
    ) {
      softwarePointerRef.current = null;
      cursorElement.style.visibility = "hidden";
      return;
    }
    const bounds = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - bounds.left;
    const y = event.clientY - bounds.top;
    if (x < 0 || y < 0 || x >= bounds.width || y >= bounds.height) {
      softwarePointerRef.current = null;
      cursorElement.style.visibility = "hidden";
      return;
    }
    softwarePointerRef.current = { x: event.clientX, y: event.clientY };
    cursorElement.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    cursorElement.style.visibility = "visible";
  }, []);

  const hideSoftwareCursor = useCallback(() => {
    if (softwareCursorRef.current) softwareCursorRef.current.style.visibility = "hidden";
  }, []);

  const leaveSoftwareCursor = useCallback(() => {
    softwarePointerRef.current = null;
    hideSoftwareCursor();
  }, [hideSoftwareCursor]);

  const restoreSoftwareCursor = useCallback(() => {
    const viewer = viewerRef.current;
    const cursorElement = softwareCursorRef.current;
    const point = softwarePointerRef.current;
    if (
      !viewer ||
      !cursorElement ||
      !point ||
      windowBlurredRef.current ||
      window.document.visibilityState === "hidden"
    ) {
      hideSoftwareCursor();
      return;
    }
    // A remembered position must still hit this viewer, not a dialog, menu, or toolbar.
    const hit = window.document.elementFromPoint(point.x, point.y);
    if (!hit || !viewer.contains(hit) || isOverlayHit(hit) || !viewer.matches(":hover")) {
      hideSoftwareCursor();
      return;
    }
    const bounds = viewer.getBoundingClientRect();
    cursorElement.style.transform = `translate3d(${point.x - bounds.left}px, ${point.y - bounds.top}px, 0)`;
    cursorElement.style.visibility = "visible";
  }, [hideSoftwareCursor, viewerRef]);

  useEffect(() => {
    if (!softwareCursor) return;
    const onBlur = () => {
      windowBlurredRef.current = true;
      hideSoftwareCursor();
    };
    const onFocus = () => {
      windowBlurredRef.current = false;
      restoreSoftwareCursor();
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      const viewer = viewerRef.current;
      if (
        !(target instanceof Element) ||
        !viewer ||
        !viewer.contains(target) ||
        isOverlayHit(target)
      ) {
        softwarePointerRef.current = null;
        hideSoftwareCursor();
      }
    };
    window.addEventListener("blur", onBlur);
    window.addEventListener("focus", onFocus);
    window.addEventListener("pointerdown", onPointerDown, true);
    window.document.addEventListener("focusin", restoreSoftwareCursor);
    const onVisibilityChange = () => {
      if (window.document.visibilityState === "hidden") hideSoftwareCursor();
      else restoreSoftwareCursor();
    };
    window.document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.document.removeEventListener("focusin", restoreSoftwareCursor);
      window.document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [hideSoftwareCursor, restoreSoftwareCursor, softwareCursor, viewerRef]);

  useEffect(() => {
    if (!softwareCursor || !softwarePointerRef.current) return;
    restoreSoftwareCursor();
  }, [cursor, restoreSoftwareCursor, softwareCursor]);

  return { softwareCursor, softwareCursorRef, updateSoftwareCursor, leaveSoftwareCursor };
}
