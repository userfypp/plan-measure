/* @vitest-environment jsdom */

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useDragCancellationRegistry } from "./useDragCancellationRegistry";

let root: Root;
let container: HTMLDivElement;

function mountHook(): ReturnType<typeof useDragCancellationRegistry> {
  let latest!: ReturnType<typeof useDragCancellationRegistry>;
  function Harness() {
    latest = useDragCancellationRegistry();
    return null;
  }
  act(() => {
    root.render(createElement(Harness));
  });
  return latest;
}

beforeEach(() => {
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("useDragCancellationRegistry", () => {
  it("registers and cancels whole-measurement drags", () => {
    const registry = mountHook();
    const cancel = vi.fn();

    registry.registerWholeMeasurementDragCancellation("m-1", cancel);
    registry.cancelActiveWholeMeasurementDrag();
    expect(cancel).toHaveBeenCalledOnce();

    // Unregistering prevents later invocations.
    cancel.mockClear();
    registry.registerWholeMeasurementDragCancellation("m-1", cancel);
    registry.registerWholeMeasurementDragCancellation("m-1", null);
    registry.cancelActiveWholeMeasurementDrag();
    expect(cancel).not.toHaveBeenCalled();
  });

  it("ignores stale owner unregistration for vertex drags when a newer owner took over", () => {
    const registry = mountHook();
    const ownerA = {};
    const ownerB = {};
    const cancelA = vi.fn();
    const cancelB = vi.fn();

    registry.registerVertexDragCancellation("m-1", ownerA, cancelA);
    registry.registerVertexDragCancellation("m-1", ownerB, cancelB);
    // Late cleanup from old owner must not remove new owner's active callback.
    registry.registerVertexDragCancellation("m-1", ownerA, null);

    registry.cancelActiveVertexDrag();
    expect(cancelA).not.toHaveBeenCalled();
    expect(cancelB).toHaveBeenCalledOnce();
  });

  it("ignores stale owner unregistration for calibration reference drags and clears after cancel", () => {
    const registry = mountHook();
    const ownerA = {};
    const ownerB = {};
    const cancelA = vi.fn();
    const cancelB = vi.fn();

    registry.registerCalibrationReferenceDragCancellation(ownerA, cancelA);
    registry.registerCalibrationReferenceDragCancellation(ownerB, cancelB);
    registry.registerCalibrationReferenceDragCancellation(ownerA, null);

    registry.cancelActiveCalibrationReferenceDrag();
    expect(cancelA).not.toHaveBeenCalled();
    expect(cancelB).toHaveBeenCalledOnce();

    // Subsequent cancel is a no-op once cleared.
    cancelB.mockClear();
    registry.cancelActiveCalibrationReferenceDrag();
    expect(cancelB).not.toHaveBeenCalled();
  });
});
