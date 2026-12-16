// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Point } from "../../types/domain";
import { createScaleCheckStore } from "../calibration/scaleCheckState";
import { BoxDraftGuides } from "./BoxDraftGuides";
import { CalibrationReferenceMarkers } from "./CalibrationReferenceMarkers";
import { resolveCanvasVisualRoles } from "./canvasVisualRoles";
import { ScaleCheckLine } from "./ScaleCheckLine";
import { installManualAnimationFrames, konvaCapture, resetKonvaCapture } from "./viewerTestUtils";

vi.mock("react-konva", async () => (await import("./viewerTestUtils")).createReactKonvaMock());

let root: Root;
const calibration = {
  mode: "uniform" as const,
  id: "c",
  name: "Scale",
  start: { x: 0, y: 0 },
  end: { x: 100, y: 0 },
  referenceDistanceMm: 5000,
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  resetKonvaCapture();
  root = createRoot(document.createElement("div"));
});

afterEach(() => act(() => root.unmount()));

describe("BoxDraftGuides", () => {
  function box(width: number, zoom: number, scale = calibration) {
    act(() =>
      root.render(
        <BoxDraftGuides
          ring={[
            { x: 0, y: 0 },
            { x: width, y: 0 },
            { x: width, y: 15 },
            { x: 0, y: 15 },
          ]}
          type="rectangle"
          zoom={zoom}
          calibration={scale}
          roles={resolveCanvasVisualRoles("light")}
          displayUnit="m"
          decimalPlaces={2}
        />,
      ),
    );
  }
  it.each([
    [10, 4, ["0.50 m × 0.75 m"]],
    [10.5, 8, ["0.53 m × 0.75 m"]],
    [14, 8, ["0.70 m", "0.75 m"]],
  ] as const)(
    "chooses handles and dimensions by projected size (%i page units)",
    (width, handles, texts) => {
      box(width, 2);
      expect(konvaCapture.rects).toHaveLength(handles);
      expect(konvaCapture.rects.every((handle) => handle.width === 3.5 && !handle.listening)).toBe(
        true,
      );
      expect(konvaCapture.texts.map((label) => label.text)).toEqual(texts);
    },
  );

  it("shows a repair hint instead of throwing on a zero-length reference", () => {
    box(14, 2, { ...calibration, end: calibration.start });
    expect(konvaCapture.texts.map((label) => label.text)).toEqual([
      "Repair required",
      "Repair required",
    ]);
  });
});

it("shows ScaleCheckLine only on its page while a completed segment exists", () => {
  const store = createScaleCheckStore();
  function show(pageNumber: number) {
    act(() =>
      root.render(<ScaleCheckLine store={store} pageNumber={pageNumber} zoom={2} stroke="blue" />),
    );
  }
  show(2);
  act(() =>
    store.begin({ pageNumber: 1, activeCalibrationId: "c", workspaceVersion: 1, calibration }),
  );
  expect(konvaCapture.lines).toHaveLength(0);
  act(() =>
    store.select([
      { x: 1, y: 2 },
      { x: 5, y: 8 },
    ]),
  );
  expect(konvaCapture.lines).toHaveLength(0);
  show(1);
  expect(konvaCapture.lines).toMatchObject([
    {
      points: [1, 2, 5, 8],
      stroke: "blue",
      strokeWidth: 1,
      dash: [3, 2],
      listening: false,
    },
  ]);
  resetKonvaCapture();
  act(() => store.clear());
  show(1);
  expect(konvaCapture.lines).toHaveLength(0);
});

describe("CalibrationReferenceMarkers", () => {
  const points: [Point, Point] = [
    { x: 2, y: 3 },
    { x: 9, y: 11 },
  ];
  function startDrag() {
    const frames = installManualAnimationFrames();
    const update = vi.fn();
    const owner = vi.fn();
    const show = (available: boolean) =>
      act(() =>
        root.render(
          <CalibrationReferenceMarkers
            points={points}
            calibrationId="c"
            zoom={2}
            editable
            precisionAuthoringAvailable={available}
            interactionTargetScreenPx={24}
            stroke="blue"
            handleFill="white"
            transform={{ zoom: 2, panX: 10, panY: 20 }}
            bounds={{ width: 100, height: 80, rotation: 0 }}
            onPointsChange={update}
            onDragCancellationChange={owner}
          />,
        ),
      );
    show(true);
    const handle = konvaCapture.circles[0]!;
    expect(handle.draggable).toBe(true);
    let pointer = { x: 0, y: 0 };
    const node = {
      getStage: () => ({ getPointerPosition: () => pointer }),
      position: vi.fn(),
      isDragging: () => true,
      stopDrag: vi.fn(() => drag("onDragEnd")),
    };
    function drag(handler: string, next = pointer) {
      pointer = next;
      const event = { target: node, cancelBubble: false };
      act(() => (handle[handler] as (event: unknown) => void)(event));
      expect(event.cancelBubble).toBe(true);
    }
    drag("onDragStart");
    expect(owner).toHaveBeenCalledWith(expect.any(Object), expect.any(Function));
    return { drag, node, owner, frames, update, show };
  }

  it("coalesces moves, converts screen coordinates and clamps the final endpoint without a stale frame", () => {
    const { drag, frames, update, owner } = startDrag();
    drag("onDragMove", { x: 12, y: 14 });
    drag("onDragMove", { x: 36, y: 70 });
    expect(update).not.toHaveBeenCalled();
    act(() => frames.flush());
    expect(update).toHaveBeenCalledExactlyOnceWith([{ x: 13, y: 25 }, points[1]]);
    drag("onDragMove", { x: 50, y: 70 });
    drag("onDragEnd", { x: 230, y: 10 });
    act(() => frames.flush());
    expect(update).toHaveBeenCalledTimes(2);
    expect(update).toHaveBeenLastCalledWith([{ x: 100, y: 0 }, points[1]]);
    expect(owner).toHaveBeenLastCalledWith(owner.mock.calls[0]![0], null);
  });

  it("restores the original endpoint on capability loss, even with synchronous dragend", () => {
    const { drag, frames, update, node, show } = startDrag();
    drag("onDragMove", { x: 36, y: 70 });
    show(false);
    act(() => frames.flush());
    expect(node.stopDrag).toHaveBeenCalledOnce();
    expect(node.position).toHaveBeenLastCalledWith(points[0]);
    expect(update).toHaveBeenCalledExactlyOnceWith(points);
    expect(konvaCapture.circles.at(-2)).toMatchObject({ draggable: false, hitStrokeWidth: 0 });
  });
});
