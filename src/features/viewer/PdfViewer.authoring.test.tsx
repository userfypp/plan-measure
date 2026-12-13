// @vitest-environment jsdom
import {
  konvaCapture,
  PAGE_HEIGHT,
  VIEWER_WIDTH,
  VIEWER_HEIGHT,
  sessionProbe,
  workspaceProbe,
  interactionProbe,
  createPdfPage,
  createPdfDocument,
  ViewerHarness,
  container,
  root,
  canvas,
  mountViewer,
} from "./viewerRenderHarness";
import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import { createEmptySession } from "../../app/sessionState";
import type { Point, ViewTransform } from "../../types/domain";
import { pageToScreen } from "../../utils/coordinates";
import { resetAppPreferences, setAppPreference } from "../../utils/appPreferences";
import { createScaleCheckStore } from "../calibration/scaleCheckState";
import { computeAuthoringCapability } from "./AuthoringCapability";
import { stubMatchMedia } from "../../test/domTestUtils";
describe("PdfViewer authoring", () => {
  it.each([false, true])(
    "cancels registered whole and vertex gestures with Escape (keyboard mode %s)",
    async (keyboardAuthoringEnabled) => {
      const session = createEmptySession({ name: "plan.pdf", size: 10, lastModified: 1 }, 1);
      session.pages[1]!.measurements = [
        {
          id: "line",
          name: "Line",
          type: "line",
          points: [
            { x: 100, y: 100 },
            { x: 200, y: 100 },
          ],
          visible: true,
          calibrationId: "scale",
          classificationValueIds: [],
        },
      ];
      await mountViewer(createPdfDocument({ 1: createPdfPage().page }).document, {
        page: session.pages[1],
        keyboardAuthoringEnabled,
      });
      await act(async () => sessionProbe!.loadSession(session));
      await act(async () => {
        sessionProbe!.renameMeasurement(1, "line", "Renamed");
      });
      await act(async () => sessionProbe!.undo());
      const original = sessionProbe!.session;
      const viewer = container.querySelector<HTMLElement>("[data-dialog-focus-fallback]")!;
      const props = konvaCapture.annotationLayers.at(-1)!;
      const registerWhole = props.onWholeMeasurementDragCancellationChange as (
        id: string,
        cancel: (() => void) | null,
      ) => void;
      const registerVertex = props.onVertexDragCancellationChange as (
        id: string,
        owner: object,
        cancel: (() => void) | null,
      ) => void;
      for (const kind of ["whole", "vertex"] as const) {
        const cancel = vi.fn();
        if (kind === "whole") registerWhole("line", cancel);
        else registerVertex("line", {}, cancel);
        const escape = new KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          cancelable: true,
        });
        await act(async () => {
          viewer.focus();
          viewer.dispatchEvent(escape);
        });
        expect(escape.defaultPrevented).toBe(true);
        expect(cancel).toHaveBeenCalledOnce();
        expect(sessionProbe!.session).toBe(original);
        expect(sessionProbe!.canUndo).toBe(false);
        expect(sessionProbe!.canRedo).toBe(true);
        await act(async () =>
          viewer.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })),
        );
        expect(cancel).toHaveBeenCalledOnce();
      }
      await act(async () => sessionProbe!.redo());
      expect(sessionProbe!.session!.pages[1]!.measurements[0]!.name).toBe("Renamed");
    },
  );

  it("leaves Escape to inputs and blocking dialogs before cancelling a drag", async () => {
    await mountViewer(createPdfDocument({ 1: createPdfPage().page }).document);
    const viewer = container.querySelector<HTMLElement>("[data-dialog-focus-fallback]")!;
    const register = konvaCapture.annotationLayers.at(-1)!
      .onWholeMeasurementDragCancellationChange as (id: string, cancel: () => void) => void;
    const cancel = vi.fn();
    register("line", cancel);
    const input = document.createElement("input");
    document.body.append(input);
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    try {
      await act(async () =>
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })),
      );
      expect(cancel).not.toHaveBeenCalled();
      document.body.append(dialog);
      await act(async () =>
        viewer.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })),
      );
      expect(cancel).not.toHaveBeenCalled();
      dialog.remove();
      await act(async () =>
        viewer.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })),
      );
      expect(cancel).toHaveBeenCalledOnce();
    } finally {
      input.remove();
      dialog.remove();
    }
  });

  it("cancels measurement drags with Escape while a scale check result card is visible", async () => {
    const session = createEmptySession({ name: "check.pdf", size: 10, lastModified: 1 }, 1);
    const calibration = {
      id: "scale",
      name: "Scale",
      mode: "uniform" as const,
      start: { x: 0, y: 0 },
      end: { x: 100, y: 0 },
      referenceDistanceMm: 1000,
    };
    session.pages[1]!.calibrations = [calibration];
    session.pages[1]!.activeCalibrationId = calibration.id;
    session.pages[1]!.measurements = [
      {
        id: "line",
        name: "Line",
        type: "line",
        points: [
          { x: 100, y: 100 },
          { x: 200, y: 100 },
        ],
        visible: true,
        calibrationId: calibration.id,
        classificationValueIds: [],
      },
    ];
    const store = createScaleCheckStore();
    await mountViewer(createPdfDocument({ 1: createPdfPage().page }).document, {
      page: session.pages[1],
      scaleCheckStore: store,
      showScaleCheckPanel: true,
    });
    await act(async () => sessionProbe!.loadSession(session));
    const original = sessionProbe!.session!;
    await act(async () => {
      store.begin({
        pageNumber: 1,
        workspaceVersion: workspaceProbe!.workspaceVersion,
        activeCalibrationId: calibration.id,
        calibration: original.pages[1]!.calibrations[0]!,
      });
      store.select([
        { x: 10, y: 10 },
        { x: 110, y: 10 },
      ]);
      store.complete(1000);
    });
    expect(
      container.querySelector('[role="group"][aria-label="Scale check: Scale"]'),
    ).not.toBeNull();
    expect(container.querySelector("dialog")).toBeNull();
    const props = konvaCapture.annotationLayers.at(-1)!;
    const cancelWhole = vi.fn();
    const cancelVertex = vi.fn();
    (props.onWholeMeasurementDragCancellationChange as (id: string, cancel: () => void) => void)(
      "line",
      cancelWhole,
    );
    (
      props.onVertexDragCancellationChange as (
        id: string,
        owner: object,
        cancel: () => void,
      ) => void
    )("line", {}, cancelVertex);
    const viewer = container.querySelector<HTMLElement>("[data-dialog-focus-fallback]")!;
    await act(async () => {
      viewer.focus();
      viewer.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
    });
    expect(cancelWhole).toHaveBeenCalledOnce();
    expect(cancelVertex).toHaveBeenCalledOnce();
    expect(sessionProbe!.session).toBe(original);
    expect(sessionProbe!.canUndo).toBe(false);
    expect(sessionProbe!.canRedo).toBe(false);
  });

  describe("polygon draft repeated vertices", () => {
    const first = { x: 300, y: 400 };
    const second = { x: 400, y: 400 };
    const third = { x: 400, y: 500 };
    const fourth = { x: 300, y: 500 };

    async function prepare(snap: boolean, tool: "polygon" | "polyline" = "polygon") {
      const session = createEmptySession({ name: "plan.pdf", size: 10, lastModified: 1 }, 1);
      const page = session.pages[1]!;
      page.calibrations = [
        {
          id: "scale",
          name: "Scale",
          mode: "uniform",
          start: { x: 0, y: 0 },
          end: { x: 10, y: 0 },
          referenceDistanceMm: 1000,
        },
      ];
      page.activeCalibrationId = "scale";
      page.measurements = [
        {
          id: "snap-source",
          name: "Snap source",
          type: "line",
          points: [first, second],
          visible: true,
          calibrationId: "scale",
          classificationValueIds: [],
        },
      ];
      await mountViewer(createPdfDocument({ 1: createPdfPage().page }).document, { page });
      await act(async () => sessionProbe!.loadSession(session));
      await act(async () => {
        workspaceProbe!.chooseTool(tool);
        workspaceProbe!.setSnap(snap);
        workspaceProbe!.startDraft({
          type: "path",
          measurementType: tool,
          points: [first, second],
        });
      });
    }

    async function place(point: Point) {
      const transform = {
        zoom: parseFloat(canvas().style.height) / PAGE_HEIGHT,
        panX: parseFloat(canvas().style.left),
        panY: parseFloat(canvas().style.top),
      };
      const pointer = pageToScreen(point, transform);
      const onClick = konvaCapture.stages.at(-1)!.onClick as (event: unknown) => void;
      await act(async () =>
        onClick({
          target: { getStage: () => ({ getPointerPosition: () => pointer }) },
          evt: { button: 0 },
        }),
      );
    }

    it.each([false, true])(
      "rejects an early return to the first point and still finishes (Snap %s)",
      async (snap) => {
        await prepare(snap);
        const originalDraft = workspaceProbe!.draft;
        // With Snap, a nearby click resolves to the existing measurement's first endpoint.
        await place(snap ? { x: first.x + 2, y: first.y + 2 } : first);
        expect(workspaceProbe!.draft).toBe(originalDraft);
        expect(sessionProbe!.canUndo).toBe(false);
        await place(third);
        const validDraft = workspaceProbe!.draft;
        await place(second);
        expect(workspaceProbe!.draft).toBe(validDraft);
        await place(fourth);
        const completedPoints = workspaceProbe!.draft!.points;
        expect(completedPoints).toHaveLength(4);
        expect(completedPoints[2]!.x).toBeCloseTo(third.x, 10);
        expect(completedPoints[2]!.y).toBeCloseTo(third.y, 10);
        expect(completedPoints[3]!.x).toBeCloseTo(fourth.x, 10);
        expect(completedPoints[3]!.y).toBeCloseTo(fourth.y, 10);
        await act(async () => interactionProbe!.completeCurrentDraft());
        expect(workspaceProbe!.draft).toBeNull();
        expect(sessionProbe!.session!.pages[1]!.measurements.at(-1)!.points).toEqual(
          completedPoints,
        );
        await act(async () => sessionProbe!.undo());
        expect(sessionProbe!.session!.pages[1]!.measurements).toHaveLength(1);
        expect(sessionProbe!.canUndo).toBe(false);
      },
    );

    it.each([false, true])(
      "rejects middle and last vertices while preserving valid closing (Snap %s)",
      async (snap) => {
        await prepare(snap);
        await place(third);
        const validDraft = workspaceProbe!.draft;
        const completedPoints = workspaceProbe!.draft!.points;
        expect(completedPoints).toHaveLength(3);
        await place(second);
        expect(workspaceProbe!.draft).toBe(validDraft);
        await place(third);
        expect(workspaceProbe!.draft).toBe(validDraft);
        await place(first);
        expect(workspaceProbe!.draft).toBeNull();
        expect(sessionProbe!.session!.pages[1]!.measurements.at(-1)!.points).toEqual(
          completedPoints,
        );
      },
    );

    it("still allows a polyline to revisit a nonconsecutive vertex", async () => {
      await prepare(true, "polyline");
      await place(first);
      expect(workspaceProbe!.draft!.points).toEqual([first, second, first]);
      await act(async () => interactionProbe!.completeCurrentDraft());
      expect(workspaceProbe!.draft).toBeNull();
      expect(sessionProbe!.session!.pages[1]!.measurements.at(-1)!.type).toBe("polyline");
      expect(sessionProbe!.session!.pages[1]!.measurements.at(-1)!.points).toEqual([
        first,
        second,
        first,
      ]);
    });

    it("rejects the repeated Snap vertex through keyboard placement and permits continuing", async () => {
      await prepare(true);
      const originalDraft = workspaceProbe!.draft;
      const viewer = container.querySelector<HTMLElement>("[data-dialog-focus-fallback]")!;
      const press = async (key: string, shiftKey = false) =>
        act(async () => {
          viewer.focus();
          viewer.dispatchEvent(
            new KeyboardEvent("keydown", { key, shiftKey, bubbles: true, cancelable: true }),
          );
        });
      await press("ArrowRight");
      await press(" ");
      expect(workspaceProbe!.draft).toBe(originalDraft);
      await press("ArrowDown", true);
      await press(" ");
      expect(workspaceProbe!.draft!.points).toHaveLength(3);
      await press("Enter");
      expect(workspaceProbe!.draft).toBeNull();
      expect(sessionProbe!.session!.pages[1]!.measurements.at(-1)!.type).toBe("polygon");
    });
  });

  it("finishes a valid path through the canonical viewer command exactly once and ignores incomplete drafts", async () => {
    const pdfPage = createPdfPage();
    const runtime = createPdfDocument({ 1: pdfPage.page });
    const session = createEmptySession({ name: "plan.pdf", size: 10, lastModified: 1 }, 1);
    session.pages[1] = {
      ...session.pages[1]!,
      calibrations: [
        {
          id: "scale-1",
          name: "Scale 1",
          mode: "uniform",
          start: { x: 0, y: 0 },
          end: { x: 10, y: 0 },
          referenceDistanceMm: 1000,
        },
      ],
      activeCalibrationId: "scale-1",
      nextCalibrationNumber: 2,
    };

    await mountViewer(runtime.document, { page: session.pages[1] });
    await act(async () => sessionProbe!.loadSession(session));
    await act(async () => {
      workspaceProbe!.chooseTool("polyline");
      workspaceProbe!.startDraft({
        type: "path",
        measurementType: "polyline",
        points: [
          { x: 1, y: 1 },
          { x: 10, y: 1 },
        ],
      });
    });

    await act(async () => interactionProbe!.completeCurrentDraft());
    expect(sessionProbe?.session?.pages[1]?.measurements).toHaveLength(1);
    expect(workspaceProbe?.draft).toBeNull();
    const polyline = sessionProbe?.session?.pages[1]?.measurements[0];
    expect(polyline?.name).toBe("Polyline 1");
    expect(workspaceProbe?.selectedMeasurementId).toBe(polyline?.id);
    await act(async () => interactionProbe!.completeCurrentDraft());
    expect(sessionProbe?.session?.pages[1]?.measurements).toHaveLength(1);

    await act(async () => {
      workspaceProbe!.chooseTool("polygon");
      workspaceProbe!.startDraft({
        type: "path",
        measurementType: "polygon",
        points: [
          { x: 1, y: 1 },
          { x: 10, y: 1 },
        ],
      });
    });
    await act(async () => interactionProbe!.completeCurrentDraft());
    expect(sessionProbe?.session?.pages[1]?.measurements).toHaveLength(1);
    expect(workspaceProbe?.draft).not.toBeNull();

    await act(async () =>
      workspaceProbe!.updateDraft({
        type: "path",
        measurementType: "polygon",
        points: [
          { x: 1, y: 1 },
          { x: 10, y: 1 },
          { x: 10, y: 10 },
        ],
      }),
    );
    await act(async () => interactionProbe!.completeCurrentDraft());
    expect(sessionProbe?.session?.pages[1]?.measurements).toHaveLength(2);
    const polygon = sessionProbe?.session?.pages[1]?.measurements[1];
    expect(polygon?.name).toBe("Polygon 1");
    expect(workspaceProbe?.selectedMeasurementId).toBe(polygon?.id);
  });

  it("places Count markers by pointer and keyboard without a scale, keeps the tool active, and supports undo", async () => {
    const runtime = createPdfDocument({ 1: createPdfPage().page });
    const session = createEmptySession({ name: "Count.pdf", size: 10, lastModified: 1 }, 1);
    await mountViewer(runtime.document, { page: session.pages[1] });
    await act(async () => sessionProbe!.loadSession(session));
    await act(async () => workspaceProbe!.chooseTool("count"));
    const point = { x: 20, y: 30 };
    const transform = konvaCapture.annotationLayers.at(-1)!.transform as ViewTransform;
    const onClick = konvaCapture.stages.at(-1)!.onClick as (event: unknown) => void;
    await act(async () =>
      onClick({
        target: { getStage: () => ({ getPointerPosition: () => pageToScreen(point, transform) }) },
        evt: { button: 0 },
      }),
    );
    const first = sessionProbe!.session!.pages[1]!.measurements[0]!;
    expect(first).toMatchObject({ name: "Count 1", type: "count", calibrationId: null });
    expect(first.points).toHaveLength(1);
    expect(first.points[0]!.x).toBeCloseTo(point.x, 12);
    expect(first.points[0]!.y).toBeCloseTo(point.y, 12);
    expect(workspaceProbe!.activeTool).toBe("count");
    expect(workspaceProbe!.selectedMeasurementId).toBe(first.id);
    expect(workspaceProbe!.draft).toBeNull();
    const viewer = container.querySelector<HTMLElement>('[role="region"][tabindex="0"]')!;
    await act(async () => viewer.focus());
    for (const key of ["ArrowRight", " "]) {
      await act(async () =>
        viewer.dispatchEvent(
          new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
        ),
      );
    }
    expect(sessionProbe!.session!.pages[1]!.measurements).toHaveLength(1);
    expect(sessionProbe!.session!.pages[1]!.measurements[0]!.points).toHaveLength(2);
    await act(async () => sessionProbe!.undo());
    expect(sessionProbe!.session!.pages[1]!.measurements).toEqual([first]);
    await act(async () => sessionProbe!.redo());
    expect(sessionProbe!.session!.pages[1]!.measurements).toHaveLength(1);
    expect(sessionProbe!.session!.pages[1]!.measurements[0]!.points).toHaveLength(2);
    await act(async () => workspaceProbe!.clearSelection());
    const click = konvaCapture.stages.at(-1)!.onClick as (event: unknown) => void;
    await act(async () =>
      click({
        target: {
          getStage: () => ({
            getPointerPosition: () => pageToScreen({ x: 100, y: 100 }, transform),
          }),
        },
        evt: { button: 0 },
      }),
    );
    expect(sessionProbe!.session!.pages[1]!.measurements).toHaveLength(2);
    expect(sessionProbe!.session!.pages[1]!.measurements[1]!.name).toBe("Count 2");
    await act(async () => workspaceProbe!.chooseTool("select"));
    await act(async () => workspaceProbe!.selectMeasurement(first.id));
    // The app wrapper keeps a selected Count when the Count tool is chosen, to resume it.
    await act(async () => workspaceProbe!.chooseTool("count", { keepSelection: true }));
    const resume = konvaCapture.stages.at(-1)!.onClick as (event: unknown) => void;
    await act(async () =>
      resume({
        target: {
          getStage: () => ({
            getPointerPosition: () => pageToScreen({ x: 120, y: 100 }, transform),
          }),
        },
        evt: { button: 0 },
      }),
    );
    expect(sessionProbe!.session!.pages[1]!.measurements).toHaveLength(2);
    expect(sessionProbe!.session!.pages[1]!.measurements[0]!.points).toHaveLength(3);
  });

  it("selects a newly completed Line while keeping the Line tool armed", async () => {
    const pdfPage = createPdfPage();
    const runtime = createPdfDocument({ 1: pdfPage.page });
    const session = createEmptySession({ name: "plan.pdf", size: 10, lastModified: 1 }, 1);
    session.pages[1] = {
      ...session.pages[1]!,
      calibrations: [
        {
          id: "scale-1",
          name: "Scale 1",
          mode: "uniform",
          start: { x: 0, y: 0 },
          end: { x: 10, y: 0 },
          referenceDistanceMm: 1000,
        },
      ],
      activeCalibrationId: "scale-1",
      nextCalibrationNumber: 2,
    };

    await mountViewer(runtime.document, { page: session.pages[1] });
    await act(async () => sessionProbe!.loadSession(session));
    await act(async () => workspaceProbe!.chooseTool("line"));

    const clickPagePoint = async (point: Point) => {
      const onClick = konvaCapture.stages.at(-1)?.onClick as ((event: unknown) => void) | undefined;
      const transform = konvaCapture.annotationLayers.at(-1)?.transform as ViewTransform;
      if (!onClick || !transform) throw new Error("Drawing stage was not ready.");
      await act(async () =>
        onClick({
          target: {
            getStage: () => ({ getPointerPosition: () => pageToScreen(point, transform) }),
          },
          evt: { button: 0 },
        }),
      );
    };

    await clickPagePoint({ x: 20, y: 20 });
    await clickPagePoint({ x: 80, y: 20 });

    const line = sessionProbe?.session?.pages[1]?.measurements[0];
    expect(line?.name).toBe("Line 1");
    expect(workspaceProbe?.selectedMeasurementId).toBe(line?.id);
    expect(workspaceProbe?.activeTool).toBe("line");
    expect(workspaceProbe?.draft).toBeNull();
  });

  it("keeps the selection when a Space pan leaves the viewer and its button is released back over it", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const runtime = createPdfDocument({ 1: createPdfPage().page });
    await mountViewer(runtime.document);
    await act(async () => workspaceProbe!.selectMeasurement("line"));

    const stageHandler = (name: string) => {
      const handler = konvaCapture.stages.at(-1)?.[name] as ((event?: unknown) => void) | undefined;
      if (!handler) throw new Error(`Stage ${name} handler was not captured.`);
      return handler;
    };
    const stageEvent = (x: number, y: number) => {
      const stage = { getPointerPosition: () => ({ x, y }), getStage: () => stage, name: () => "" };
      return { target: stage, evt: { button: 0, preventDefault: vi.fn() } };
    };
    const viewer = container.querySelector<HTMLElement>("[data-dialog-focus-fallback]");
    if (!viewer) throw new Error("Viewer focus surface was not mounted.");
    viewer.focus();

    await act(async () => {
      viewer.dispatchEvent(
        new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }),
      );
    });
    await act(async () => stageHandler("onMouseDown")(stageEvent(100, 100)));
    await act(async () => stageHandler("onMouseMove")(stageEvent(130, 120)));
    await act(async () => stageHandler("onMouseLeave")());
    // Time passes outside the viewer before the pointer returns.
    await act(async () => vi.advanceTimersByTimeAsync(0));
    await act(async () => window.dispatchEvent(new KeyboardEvent("keyup", { key: " " })));
    await act(async () => stageHandler("onMouseUp")());
    await act(async () => stageHandler("onClick")(stageEvent(110, 110)));
    expect(workspaceProbe!.selectedMeasurementId).toBe("line");

    // The next click on the empty page clears the selection as usual.
    await act(async () => stageHandler("onMouseDown")(stageEvent(110, 110)));
    await act(async () => stageHandler("onMouseUp")());
    await act(async () => stageHandler("onClick")(stageEvent(110, 110)));
    expect(workspaceProbe!.selectedMeasurementId).toBeNull();
  });

  it("completes a short Line and still finishes a Polyline when Finish on double-click is on", async () => {
    setAppPreference("finishOnDoubleClick", true);
    try {
      const runtime = createPdfDocument({ 1: createPdfPage().page });
      const session = createEmptySession({ name: "plan.pdf", size: 10, lastModified: 1 }, 1);
      session.pages[1] = {
        ...session.pages[1]!,
        calibrations: [
          {
            id: "scale-1",
            name: "Scale 1",
            mode: "uniform",
            start: { x: 0, y: 0 },
            end: { x: 10, y: 0 },
            referenceDistanceMm: 1000,
          },
        ],
        activeCalibrationId: "scale-1",
        nextCalibrationNumber: 2,
      };
      await mountViewer(runtime.document, { page: session.pages[1] });
      await act(async () => sessionProbe!.loadSession(session));

      const clickPagePoint = async (point: Point, detail: number) => {
        const onClick = konvaCapture.stages.at(-1)?.onClick as
          ((event: unknown) => void) | undefined;
        const transform = konvaCapture.annotationLayers.at(-1)?.transform as ViewTransform;
        if (!onClick || !transform) throw new Error("Drawing stage was not ready.");
        await act(async () =>
          onClick({
            target: {
              getStage: () => ({ getPointerPosition: () => pageToScreen(point, transform) }),
            },
            evt: { button: 0, detail },
          }),
        );
      };
      const measurements = () => sessionProbe!.session!.pages[1]!.measurements;

      // Two nearby clicks that the browser reports as a double click.
      await act(async () => workspaceProbe!.chooseTool("line"));
      await clickPagePoint({ x: 20, y: 20 }, 1);
      await clickPagePoint({ x: 24, y: 20 }, 2);
      expect(measurements()).toHaveLength(1);
      expect(measurements()[0]).toMatchObject({ type: "line" });
      expect(measurements()[0]!.points[1]!.x).toBeCloseTo(24, 12);
      expect(workspaceProbe!.draft).toBeNull();

      // The second click of a double click on a Polyline only finishes it.
      await act(async () => workspaceProbe!.chooseTool("polyline"));
      await clickPagePoint({ x: 20, y: 60 }, 1);
      await clickPagePoint({ x: 80, y: 60 }, 1);
      await clickPagePoint({ x: 81, y: 60 }, 2);
      expect(measurements()).toHaveLength(2);
      expect(measurements()[1]).toMatchObject({ type: "polyline" });
      expect(measurements()[1]!.points).toHaveLength(2);
      expect(workspaceProbe!.draft).toBeNull();
    } finally {
      resetAppPreferences();
    }
  });

  it("cancels an in-progress Line when Escape reaches the window after canvas drawing", async () => {
    const pdfPage = createPdfPage();
    const runtime = createPdfDocument({ 1: pdfPage.page });

    await mountViewer(runtime.document);
    await act(async () => workspaceProbe!.chooseTool("line"));

    const onClick = konvaCapture.stages.at(-1)?.onClick as ((event: unknown) => void) | undefined;
    if (!onClick) throw new Error("Stage click handler was not captured.");
    const transform = konvaCapture.annotationLayers.at(-1)?.transform as ViewTransform;
    await act(async () =>
      onClick({
        target: {
          getStage: () => ({
            getPointerPosition: () => pageToScreen({ x: 100, y: 100 }, transform),
          }),
        },
        evt: { button: 0 },
      }),
    );
    expect(workspaceProbe?.draft).toMatchObject({
      type: "path",
      measurementType: "line",
    });
    expect(workspaceProbe?.draft?.type === "path" && workspaceProbe.draft.points).toHaveLength(1);

    const viewer = container.querySelector<HTMLElement>("[data-dialog-focus-fallback]");
    if (!viewer) throw new Error("Viewer focus surface was not mounted.");
    await act(async () =>
      viewer.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })),
    );

    expect(workspaceProbe?.activeTool).toBe("line");
    expect(workspaceProbe?.draft).toBeNull();
  });

  it("preserves an existing draft across capability loss, blocks new precision shortcuts, and still allows safe Finish", async () => {
    const pdfPage = createPdfPage();
    const runtime = createPdfDocument({ 1: pdfPage.page });
    const session = createEmptySession({ name: "plan.pdf", size: 10, lastModified: 1 }, 1);
    session.pages[1] = {
      ...session.pages[1]!,
      calibrations: [
        {
          id: "scale-1",
          name: "Scale 1",
          mode: "uniform",
          start: { x: 0, y: 0 },
          end: { x: 10, y: 0 },
          referenceDistanceMm: 1000,
        },
      ],
      activeCalibrationId: "scale-1",
      nextCalibrationNumber: 2,
    };
    const onChooseTool = vi.fn();
    const available = computeAuthoringCapability({
      viewerSize: { width: 800, height: 600 },
      rightObstruction: 0,
      bottomExclusion: 0,
      finePointer: true,
    });
    const gated = computeAuthoringCapability({
      viewerSize: { width: 768, height: 600 },
      rightObstruction: 304,
      bottomExclusion: 0,
      finePointer: true,
    });

    await mountViewer(runtime.document, {
      page: session.pages[1],
      authoringCapability: available,
      onChooseTool,
    });
    await act(async () => sessionProbe!.loadSession(session));
    await act(async () => {
      workspaceProbe!.chooseTool("polyline");
      workspaceProbe!.startDraft({
        type: "path",
        measurementType: "polyline",
        points: [
          { x: 1, y: 1 },
          { x: 10, y: 1 },
        ],
      });
    });

    await act(async () => {
      root.render(
        <ViewerHarness
          document={runtime.document}
          page={session.pages[1]}
          authoringCapability={gated}
          onChooseTool={onChooseTool}
        />,
      );
    });
    expect(workspaceProbe?.activeTool).toBe("polyline");
    expect(workspaceProbe?.draft).toMatchObject({
      measurementType: "polyline",
      points: [
        { x: 1, y: 1 },
        { x: 10, y: 1 },
      ],
    });

    const viewer = container.querySelector<HTMLElement>('[aria-label^="PDF viewer, page"]')!;
    await act(async () =>
      viewer.dispatchEvent(new KeyboardEvent("keydown", { key: "l", bubbles: true })),
    );
    expect(onChooseTool).not.toHaveBeenCalled();
    await act(async () =>
      viewer.dispatchEvent(new KeyboardEvent("keydown", { key: "h", bubbles: true })),
    );
    expect(onChooseTool).toHaveBeenCalledWith("hand");

    await act(async () => interactionProbe!.completeCurrentDraft());
    expect(sessionProbe?.session?.pages[1]?.measurements).toHaveLength(1);
    expect(workspaceProbe?.draft).toBeNull();
  });

  it("renders V2 draft/Snap semantics and uses coarse hit targets on a hybrid pointer", async () => {
    stubMatchMedia((query) => query === "(any-pointer: coarse)");
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      callback(0);
      return 1;
    });
    vi.stubGlobal("cancelAnimationFrame", vi.fn());

    const pdfPage = createPdfPage();
    const runtime = createPdfDocument({ 1: pdfPage.page });
    const session = createEmptySession({ name: "plan.pdf", size: 10, lastModified: 1 }, 1);
    session.settings.showMeasurements = true;
    session.pages[1] = {
      ...session.pages[1]!,
      calibrations: [
        {
          id: "scale-1",
          name: "Scale 1",
          mode: "uniform",
          start: { x: 0, y: 0 },
          end: { x: 10, y: 0 },
          referenceDistanceMm: 1000,
        },
      ],
      activeCalibrationId: "scale-1",
      measurements: [
        {
          id: "snap-line",
          name: "Snap line",
          type: "line",
          calibrationId: "scale-1",
          classificationValueIds: [],
          visible: true,
          points: [
            { x: 100, y: 100 },
            { x: 140, y: 100 },
          ],
        },
      ],
    };
    const hybridCapability = computeAuthoringCapability({
      viewerSize: { width: VIEWER_WIDTH, height: VIEWER_HEIGHT },
      rightObstruction: 0,
      bottomExclusion: 0,
      finePointer: true,
    });

    await mountViewer(runtime.document, {
      page: session.pages[1],
      authoringCapability: hybridCapability,
    });
    await act(async () => sessionProbe!.loadSession(session));
    await act(async () => {
      workspaceProbe!.chooseTool("polygon");
      workspaceProbe!.setSnap(true);
      workspaceProbe!.startDraft({
        type: "path",
        measurementType: "polygon",
        points: [
          { x: 200, y: 200 },
          { x: 250, y: 200 },
          { x: 250, y: 250 },
        ],
      });
    });

    const stage = konvaCapture.stages.at(-1);
    const onMouseMove = stage?.onMouseMove as ((event: unknown) => void) | undefined;
    if (!onMouseMove) throw new Error("Stage mouse-move handler was not captured.");
    konvaCapture.lines.length = 0;
    konvaCapture.rects.length = 0;
    konvaCapture.annotationLayers.length = 0;

    await act(async () => {
      onMouseMove({
        target: {
          getStage: () => ({
            getPointerPosition: () => ({ x: 337, y: 105.5 }),
          }),
        },
      });
    });

    expect(hybridCapability.available).toBe(true);
    expect(konvaCapture.annotationLayers.at(-1)?.interactionTargetScreenPx).toBe(44);
    expect(konvaCapture.layers.slice(-2).map((layer) => layer.listening)).toEqual([true, false]);

    const pageHit = konvaCapture.rects.find((props) => props.name === "page-background");
    expect(pageHit?.fill).toBe("rgba(255,255,255,0.001)");

    const draftFill = konvaCapture.lines.find(
      (props) => props.closed === true && props.strokeEnabled === false,
    );
    expect(draftFill).toMatchObject({ fill: "#2465c718", listening: false });

    const confirmed = konvaCapture.lines.find(
      (props) =>
        Array.isArray(props.points) && props.points.length === 6 && props.dash === undefined,
    );
    expect(confirmed).toMatchObject({
      stroke: "#2465c7",
      lineCap: "round",
      lineJoin: "round",
      listening: false,
    });

    const dashedPreview = konvaCapture.lines.filter((props) => Array.isArray(props.dash));
    expect(dashedPreview).toHaveLength(2);
    for (const preview of dashedPreview) {
      expect(preview).toMatchObject({
        stroke: "#2465c7",
        dash: [5 / 0.815, 4 / 0.815],
        listening: false,
      });
    }

    const draftCircles = [
      ...new Map(
        konvaCapture.circles.map((point) => [`${point.x}:${point.y}`, point] as const),
      ).values(),
    ];
    expect(draftCircles).toHaveLength(3);
    for (const point of draftCircles) {
      expect(point).toMatchObject({
        radius: 3 / 0.815,
        fill: "#ffffff",
        stroke: "#2465c7",
      });
    }

    const snapMarker = konvaCapture.rects.find(
      (props) => props.rotation === 45 && props.listening === false,
    );
    expect(snapMarker).toMatchObject({
      width: 6 / 0.815,
      height: 6 / 0.815,
      fill: "#ffffff",
      stroke: "#2465c7",
      rotation: 45,
      listening: false,
    });

    const onClick = konvaCapture.stages.at(-1)?.onClick as ((event: unknown) => void) | undefined;
    if (!onClick) throw new Error("Stage click handler was not captured.");
    konvaCapture.lines.length = 0;
    await act(async () => {
      onClick({
        evt: { button: 0 },
        target: {
          name: () => "",
          getStage: () => ({
            getPointerPosition: () => ({ x: 370, y: 140 }),
          }),
        },
      });
    });

    expect(workspaceProbe?.draft).toMatchObject({
      type: "path",
      measurementType: "polygon",
      points: expect.arrayContaining([expect.any(Object)]),
    });
    expect((workspaceProbe?.draft as { points: unknown[] } | null)?.points).toHaveLength(4);
    expect(konvaCapture.lines.filter((props) => Array.isArray(props.dash))).toHaveLength(2);
  });
});
