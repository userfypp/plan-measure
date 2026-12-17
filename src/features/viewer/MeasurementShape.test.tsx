// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CountMeasurement, PathMeasurement, Point } from "../../types/domain";
import { createLabelCollisionIndex } from "../../utils/labelLayout";
import { resetAppPreferences } from "../../utils/appPreferences";
import { resolveCanvasVisualRoles } from "./canvasVisualRoles";
import type { VertexPointRequest } from "./PdfAnnotationLayer";
import { MeasurementShape } from "./MeasurementShape";
import { installManualAnimationFrames } from "./viewerTestUtils";

type Props = Record<string, unknown>;
type Handler = (event: unknown) => void;

const captured = vi.hoisted(() => ({
  isolatedPreview: true,
  previewLineMissing: false,
  throwOnStageAdd: false,
  previewLayerDestroy: vi.fn(),
  previewLayerDraw: vi.fn(),
  previewSourceVisible: vi.fn(),
  previewLabelPosition: null as Point | null,
  previewGroupPosition: null as Point | null,
  lines: [] as Props[],
  labels: [] as Props[],
  circles: [] as Props[],
  texts: [] as Props[],
  updateMeasurement: vi.fn(() => true),
  updateMeasurements: vi.fn(() => true),
  setMeasurementLabelOffset: vi.fn(() => true),
}));

vi.mock("../../app/sessionState", () => ({
  useMeasurementCommands: () => ({
    updateMeasurement: captured.updateMeasurement,
    updateMeasurements: captured.updateMeasurements,
    setMeasurementLabelOffset: captured.setMeasurementLabelOffset,
  }),
}));

vi.mock("react-konva", () => ({
  Circle: (props: Props) => {
    captured.circles.push(props);
    return null;
  },
  Group: ({ children, ref }: { children?: React.ReactNode; ref?: { current: unknown } }) => {
    if (ref && captured.isolatedPreview) {
      const boundFn = vi.fn();
      const stage = {
        add: vi.fn(() => {
          if (captured.throwOnStageAdd) throw new Error("stage add failed");
        }),
      };
      ref.current = {
        getStage: () => stage,
        visible: captured.previewSourceVisible,
        clone: () => ({
          position: (pos?: Point) => {
            if (pos) captured.previewGroupPosition = pos;
            return captured.previewGroupPosition ?? { x: 0, y: 0 };
          },
          find: () => [],
          findOne: (selector: string) => {
            if (selector === ".measurement-preview-line" && !captured.previewLineMissing) {
              return { draggable: vi.fn(), fill: vi.fn(), points: vi.fn() };
            }
            if (selector === ".measurement-preview-label") {
              return {
                draggable: vi.fn(),
                position: (pos?: Point) => {
                  if (pos) captured.previewLabelPosition = pos;
                  return captured.previewLabelPosition ?? { x: 0, y: 0 };
                },
                findOne: (child: string) =>
                  child === "Text"
                    ? {
                        text: vi.fn(() => "1.00 m"),
                        width: () => 40,
                        height: () => 12,
                      }
                    : undefined,
              };
            }
            return undefined;
          },
        }),
        getAbsolutePosition: () => ({ x: 0, y: 0 }),
        getLayer: () => null,
        dragBoundFunc: () => boundFn,
      };
    } else if (ref) {
      ref.current = null;
    }
    return children ?? null;
  },
  Label: (props: Props & { children?: React.ReactNode }) => {
    captured.labels.push(props);
    return props.children ?? null;
  },
  Line: (props: Props) => {
    captured.lines.push(props);
    return null;
  },
  Tag: () => null,
  Text: (props: Props) => {
    captured.texts.push(props);
    return null;
  },
}));

vi.mock("konva/lib/Layer", () => ({
  Layer: class {
    add() {}
    destroy() {
      captured.previewLayerDestroy();
    }
    draw() {
      captured.previewLayerDraw();
    }
  },
}));

vi.mock("konva/lib/Group", () => ({
  Group: class {
    add() {}
  },
}));

vi.mock("konva/lib/shapes/Text", () => ({
  Text: class MockKonvaText {
    constructor(readonly props: { text?: string; fontSize?: number; padding?: number }) {}
    destroy() {}
    width() {
      return (
        (this.props.text?.length ?? 0) * (this.props.fontSize ?? 12) * 0.6 +
        (this.props.padding ?? 0) * 2
      );
    }
    height() {
      return (this.props.fontSize ?? 12) + (this.props.padding ?? 0) * 2;
    }
  },
}));

let root: Root;
let container: HTMLDivElement;

function konvaMouseEvent(
  screen: Point,
  targetOverrides: Record<string, unknown> = {},
  evtOverrides: Record<string, unknown> = {},
) {
  const stage = { getPointerPosition: () => ({ ...screen }) };
  const target = {
    getStage: () => stage,
    x: () => 0,
    y: () => 0,
    position: vi.fn(),
    getAbsolutePosition: () => ({ x: 0, y: 0 }),
    getLayer: () => null,
    dragBoundFunc: vi.fn(() => vi.fn()),
    setAttr: vi.fn(),
    isDragging: vi.fn(() => false),
    stopDrag: vi.fn(),
    ...targetOverrides,
  };
  return {
    cancelBubble: false,
    target,
    evt: { button: 0, preventDefault: vi.fn(), ...evtOverrides },
  };
}

function lineMeasurement(overrides: Partial<PathMeasurement> = {}): PathMeasurement {
  return {
    id: "line-1",
    name: "Line 1",
    type: "line",
    calibrationId: "cal-1",
    classificationValueIds: [],
    visible: true,
    points: [
      { x: 100, y: 100 },
      { x: 200, y: 100 },
    ],
    ...overrides,
  } as PathMeasurement;
}

function renderShape(
  measurement: PathMeasurement | CountMeasurement = lineMeasurement(),
  extra: Record<string, unknown> = {},
) {
  const handlers = {
    onSelectMeasurement: vi.fn(),
    onGroupDragPreview: vi.fn(),
    onMeasurementEditActiveChange: vi.fn(),
    onWholeMeasurementDragCancellationChange: vi.fn(),
    onVertexDragCancellationChange: vi.fn(),
    resolveVertexPoint: vi.fn((request: VertexPointRequest) => request.rawPoint),
  };
  act(() => {
    root.render(
      <MeasurementShape
        measurement={measurement}
        pageNumber={1}
        calibration={{
          id: "cal-1",
          name: "Scale",
          mode: "uniform",
          start: { x: 0, y: 0 },
          end: { x: 100, y: 0 },
          referenceDistanceMm: 1000,
        }}
        displayUnit="m"
        areaDisplay="auto"
        classificationLabel=""
        measurementDecimalPlaces={2}
        visualRoles={resolveCanvasVisualRoles("light")}
        interactionTargetScreenPx={24}
        bounds={{ width: 600, height: 800, rotation: 0 }}
        zoom={1}
        transform={{ zoom: 1, panX: 0, panY: 0 }}
        selected={true}
        isSelectable={() => true}
        editable={true}
        wholeDragEditable={true}
        groupMeasurements={[measurement]}
        groupPreviewPoints={null}
        onGroupDragPreview={handlers.onGroupDragPreview}
        showLabel={true}
        onSelectMeasurement={handlers.onSelectMeasurement}
        onMeasurementEditActiveChange={handlers.onMeasurementEditActiveChange}
        onWholeMeasurementDragCancellationChange={handlers.onWholeMeasurementDragCancellationChange}
        onVertexDragCancellationChange={handlers.onVertexDragCancellationChange}
        resolveVertexPoint={handlers.resolveVertexPoint}
        plannedLabelPlacement={null}
        plannedOccupiedLabelRect={null}
        labelCollisionIndex={createLabelCollisionIndex()}
        {...extra}
      />,
    );
  });
  return handlers;
}

beforeEach(() => {
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  captured.isolatedPreview = true;
  captured.previewLineMissing = false;
  captured.throwOnStageAdd = false;
  captured.previewLayerDestroy.mockReset();
  captured.previewLayerDraw.mockReset();
  captured.previewSourceVisible.mockReset();
  captured.previewLabelPosition = null;
  captured.previewGroupPosition = null;
  captured.lines.length = 0;
  captured.labels.length = 0;
  captured.circles.length = 0;
  captured.texts.length = 0;
  captured.updateMeasurement.mockReset().mockReturnValue(true);
  captured.updateMeasurements.mockReset().mockReturnValue(true);
  captured.setMeasurementLabelOffset.mockReset().mockReturnValue(true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  resetAppPreferences();
  vi.restoreAllMocks();
});

describe("MeasurementShape drag previews and touch interactions", () => {
  it("applies labelOffset relative to drag delta on the isolated whole-shape preview", () => {
    const measurement = lineMeasurement({ labelOffset: { x: 25, y: -15 } });
    renderShape(measurement);

    const line = captured.lines.at(-1)!;
    const pointerTarget = {
      getStage: () => ({ getPointerPosition: () => ({ x: 150, y: 100 }) }),
      x: () => 0,
      y: () => 0,
      position: vi.fn(),
      getAbsolutePosition: () => ({ x: 0, y: 0 }),
      getLayer: () => null,
      dragBoundFunc: () => vi.fn(),
      setAttr: vi.fn(),
    };
    act(() => {
      (line.onMouseDown as Handler)({ target: pointerTarget, evt: { button: 0 } });
      (line.onDragStart as Handler)({
        target: pointerTarget,
        evt: { button: 0 },
        cancelBubble: false,
      });
    });

    const moveTarget = {
      ...pointerTarget,
      getStage: () => ({ getPointerPosition: () => ({ x: 170, y: 130 }) }),
    };
    const frames = installManualAnimationFrames();
    act(() => {
      (line.onDragMove as Handler)({ target: moveTarget, evt: { button: 0 }, cancelBubble: false });
      frames.flush();
    });

    expect(captured.previewGroupPosition).toEqual({ x: 20, y: 30 });
    expect(captured.previewLabelPosition).toEqual({
      x: expect.any(Number),
      y: expect.any(Number),
    });
    // Placed label follows delta + offset, compensated by -delta inside the translated group.
    const pos = captured.previewLabelPosition!;
    const measurementWithOffset = { ...measurement, labelOffset: undefined };
    renderShape(measurementWithOffset);
    const baseLine = captured.lines.at(-1)!;
    act(() => {
      (baseLine.onMouseDown as Handler)({ target: pointerTarget, evt: { button: 0 } });
      (baseLine.onDragStart as Handler)({
        target: pointerTarget,
        evt: { button: 0 },
        cancelBubble: false,
      });
      (baseLine.onDragMove as Handler)({
        target: moveTarget,
        evt: { button: 0 },
        cancelBubble: false,
      });
      frames.flush();
    });
    const basePos = captured.previewLabelPosition!;
    expect(pos.x - basePos.x).toBeCloseTo(25, 6);
    expect(pos.y - basePos.y).toBeCloseTo(-15, 6);
  });

  it("falls back to React state preview when preview line is missing and cleans up layer when stage.add throws", () => {
    captured.previewLineMissing = true;
    const frames = installManualAnimationFrames();
    renderShape();
    const initialPointsCount = captured.lines.length;
    const line = captured.lines.at(-1)!;
    const startEvent = konvaMouseEvent({ x: 150, y: 100 });
    act(() => {
      (line.onMouseDown as Handler)(startEvent);
      (line.onDragStart as Handler)(startEvent);
    });
    // Layer created without .measurement-preview-line gets destroyed immediately.
    expect(captured.previewLayerDestroy).toHaveBeenCalledOnce();
    expect(captured.previewSourceVisible).not.toHaveBeenCalledWith(false);

    const moveEvent = konvaMouseEvent({ x: 180, y: 120 });
    act(() => {
      (line.onDragMove as Handler)(moveEvent);
      frames.flush();
    });
    expect(captured.lines.length).toBeGreaterThan(initialPointsCount);
    expect(captured.lines.at(-1)!.points).toEqual([130, 120, 230, 120]);

    // When stage.add throws, the newly allocated layer is destroyed before propagating.
    captured.previewLayerDestroy.mockClear();
    captured.previewLineMissing = false;
    captured.throwOnStageAdd = true;
    renderShape(lineMeasurement({ id: "line-throw" }));
    const throwLine = captured.lines.at(-1)!;
    const throwStart = konvaMouseEvent({ x: 150, y: 100 });
    expect(() => {
      act(() => {
        (throwLine.onMouseDown as Handler)(throwStart);
        (throwLine.onDragStart as Handler)(throwStart);
      });
    }).toThrow("stage add failed");
    expect(captured.previewLayerDestroy).toHaveBeenCalledOnce();
  });

  it("reconciles finalDragPoints when props catch up, reverts on rejected commit, and ignores zero-delta drags", () => {
    captured.isolatedPreview = false;
    renderShape();
    const line = captured.lines.at(-1)!;

    // 1) Accepted commit holds finalDragPoints until measurement.points catches up.
    act(() => {
      (line.onMouseDown as Handler)(konvaMouseEvent({ x: 150, y: 100 }));
      (line.onDragStart as Handler)(konvaMouseEvent({ x: 150, y: 100 }));
      (line.onDragEnd as Handler)(konvaMouseEvent({ x: 170, y: 115 }));
    });
    expect(captured.updateMeasurement).toHaveBeenCalledWith({
      pageNumber: 1,
      id: "line-1",
      points: [
        { x: 120, y: 115 },
        { x: 220, y: 115 },
      ],
    });
    expect(captured.lines.at(-1)!.points).toEqual([120, 115, 220, 115]);

    renderShape(
      lineMeasurement({
        points: [
          { x: 120, y: 115 },
          { x: 220, y: 115 },
        ],
      }),
    );
    expect(captured.lines.at(-1)!.points).toEqual([120, 115, 220, 115]);

    // 2) Zero-delta drag commits nothing and keeps original points.
    captured.updateMeasurement.mockClear();
    const settledLine = captured.lines.at(-1)!;
    act(() => {
      (settledLine.onMouseDown as Handler)(konvaMouseEvent({ x: 150, y: 115 }));
      (settledLine.onDragStart as Handler)(konvaMouseEvent({ x: 150, y: 115 }));
      (settledLine.onDragEnd as Handler)(konvaMouseEvent({ x: 150, y: 115 }));
    });
    expect(captured.updateMeasurement).not.toHaveBeenCalled();

    // 3) Rejected commit reverts points back to source geometry.
    captured.updateMeasurement.mockReturnValueOnce(false);
    act(() => {
      (settledLine.onMouseDown as Handler)(konvaMouseEvent({ x: 150, y: 115 }));
      (settledLine.onDragStart as Handler)(konvaMouseEvent({ x: 150, y: 115 }));
      (settledLine.onDragEnd as Handler)(konvaMouseEvent({ x: 180, y: 145 }));
    });
    expect(captured.updateMeasurement).toHaveBeenCalledTimes(1);
    expect(captured.lines.at(-1)!.points).toEqual([120, 115, 220, 115]);
  });

  it("handles touchstart on vertex handles and Count markers without mouse down", () => {
    captured.isolatedPreview = false;
    const rectMeasurement: PathMeasurement = {
      id: "rect-1",
      name: "Box",
      type: "rectangle",
      calibrationId: "cal-1",
      classificationValueIds: [],
      visible: true,
      points: [
        { x: 50, y: 50 },
        { x: 250, y: 50 },
        { x: 250, y: 200 },
        { x: 50, y: 200 },
      ],
    };
    renderShape(rectMeasurement);

    // Corner vertex touchstart prepares and finishes vertex edit on the same target node.
    const vertexCircle = captured.circles.find((c) => c.name === "measurement-preview-handle")!;
    let pointerPos = { x: 50, y: 50 };
    const sharedTarget = {
      getStage: () => ({ getPointerPosition: () => pointerPos }),
      x: () => 0,
      y: () => 0,
      position: vi.fn(),
      getAbsolutePosition: () => ({ x: 0, y: 0 }),
      getLayer: () => null,
      dragBoundFunc: vi.fn(() => vi.fn()),
      setAttr: vi.fn(),
      isDragging: vi.fn(() => false),
      stopDrag: vi.fn(),
    };
    act(() => {
      (vertexCircle.onTouchStart as Handler)({
        cancelBubble: false,
        target: sharedTarget,
        evt: { preventDefault: vi.fn() },
      });
      (vertexCircle.onDragStart as Handler)({
        cancelBubble: false,
        target: sharedTarget,
        evt: { button: 0, preventDefault: vi.fn() },
      });
      pointerPos = { x: 70, y: 65 };
      (vertexCircle.onDragEnd as Handler)({
        cancelBubble: false,
        target: sharedTarget,
        evt: { button: 0, preventDefault: vi.fn() },
      });
    });
    expect(captured.updateMeasurement).toHaveBeenCalledWith({
      pageNumber: 1,
      id: "rect-1",
      points: [
        { x: 70, y: 65 },
        { x: 250, y: 65 },
        { x: 250, y: 200 },
        { x: 70, y: 200 },
      ],
    });

    // Count marker touchstart under whole-drag mode moves the whole count.
    captured.updateMeasurement.mockClear();
    captured.circles.length = 0;
    const count: CountMeasurement = {
      id: "cnt-1",
      name: "Count",
      type: "count",
      calibrationId: null,
      classificationValueIds: [],
      visible: true,
      points: [{ x: 100, y: 120 }],
    };
    renderShape(count, { editable: false, wholeDragEditable: true });
    const countCircle = captured.circles.find((c) => c.name === "measurement-preview-handle")!;
    let countPos = { x: 100, y: 120 };
    const countTarget = {
      getStage: () => ({ getPointerPosition: () => countPos }),
      x: () => 0,
      y: () => 0,
      position: vi.fn(),
      getAbsolutePosition: () => ({ x: 0, y: 0 }),
      getLayer: () => null,
      dragBoundFunc: vi.fn(() => vi.fn()),
      setAttr: vi.fn(),
      isDragging: vi.fn(() => false),
      stopDrag: vi.fn(),
    };
    act(() => {
      (countCircle.onTouchStart as Handler)({
        cancelBubble: false,
        target: countTarget,
        evt: { preventDefault: vi.fn() },
      });
      (countCircle.onDragStart as Handler)({
        cancelBubble: false,
        target: countTarget,
        evt: { button: 0, preventDefault: vi.fn() },
      });
      countPos = { x: 125, y: 140 };
      (countCircle.onDragEnd as Handler)({
        cancelBubble: false,
        target: countTarget,
        evt: { button: 0, preventDefault: vi.fn() },
      });
    });
    expect(captured.updateMeasurement).toHaveBeenCalledWith({
      pageNumber: 1,
      id: "cnt-1",
      points: [{ x: 125, y: 140 }],
    });
  });

  it("cleans up preview layer, pending rAF, and cancellation registration when unmounted mid-drag", () => {
    const cancelRafSpy = vi.spyOn(window, "cancelAnimationFrame");
    installManualAnimationFrames();
    const handlers = renderShape();
    const line = captured.lines.at(-1)!;
    const startEvent = konvaMouseEvent({ x: 150, y: 100 });

    act(() => {
      (line.onMouseDown as Handler)(startEvent);
      (line.onDragStart as Handler)(startEvent);
      (line.onDragMove as Handler)(konvaMouseEvent({ x: 170, y: 120 }));
    });

    expect(handlers.onWholeMeasurementDragCancellationChange).toHaveBeenCalledWith(
      "line-1",
      expect.any(Function),
    );

    act(() => root.unmount());
    expect(cancelRafSpy).toHaveBeenCalled();
    expect(captured.previewLayerDestroy).toHaveBeenCalledOnce();
    expect(captured.previewSourceVisible).toHaveBeenCalledWith(true);
    expect(handlers.onWholeMeasurementDragCancellationChange).toHaveBeenLastCalledWith(
      "line-1",
      null,
    );
    expect(handlers.onMeasurementEditActiveChange).toHaveBeenLastCalledWith("line-1", false);
    root = createRoot(container);
  });
});
