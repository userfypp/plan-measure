// @vitest-environment jsdom
import {
  konvaCapture,
  PAGE_WIDTH,
  PAGE_HEIGHT,
  workspaceProbe,
  resolvedRenderTask,
  createPdfPage,
  createPdfDocument,
  rect,
  container,
  canvas,
  canvasTranslation,
  pageGroupNode,
  stageContent,
  stageCursor,
  mountViewer,
  resizeViewer,
} from "./viewerRenderHarness";
import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import type { Point, ViewTransform } from "../../types/domain";
import { pageToScreen, screenToPage } from "../../utils/coordinates";
import { type ViewerNavigationModel, type ViewerNavigationRegistration } from "./ViewerNavigation";
describe("PdfViewer navigation", () => {
  it.each([true, false])(
    "gates Hand arrow pan on keyboard authoring (%s)",
    async (keyboardAuthoringEnabled) => {
      const pdf = createPdfPage();
      await mountViewer(createPdfDocument({ 1: pdf.page }).document, { keyboardAuthoringEnabled });
      await act(async () => workspaceProbe!.chooseTool("hand"));
      const viewer = container.querySelector<HTMLElement>("[data-dialog-focus-fallback]")!;
      viewer.focus();
      const position = () => konvaCapture.annotationLayers.at(-1)!.transform as ViewTransform;
      const before = position();
      for (const [key, shiftKey] of [
        ["ArrowRight", false],
        ["ArrowDown", true],
      ] as const) {
        const event = new KeyboardEvent("keydown", {
          key,
          shiftKey,
          cancelable: true,
          bubbles: true,
        });
        await act(async () => viewer.dispatchEvent(event));
        expect(event.defaultPrevented).toBe(keyboardAuthoringEnabled);
      }
      expect(position().panX).toBeCloseTo(before.panX - (keyboardAuthoringEnabled ? 20 : 0));
      expect(position().panY).toBeCloseTo(before.panY - (keyboardAuthoringEnabled ? 100 : 0));
    },
  );

  it("caches annotations only during pan and refreshes the cache after zoom", async () => {
    const pdfPage = createPdfPage();
    const runtime = createPdfDocument({ 1: pdfPage.page });
    let navigation: ViewerNavigationModel | null = null;
    await mountViewer(runtime.document, { registerNavigation: (next) => (navigation = next) });

    const group = pageGroupNode();
    const stage = konvaCapture.stages.at(-1);
    const onMouseDown = stage?.onMouseDown as ((event: unknown) => void) | undefined;
    const onMouseMove = stage?.onMouseMove as ((event: unknown) => void) | undefined;
    if (!onMouseDown || !onMouseMove) throw new Error("Stage pan handlers were not captured.");
    const panEvent = (x: number, y: number) => ({
      target: { getStage: () => ({ getPointerPosition: () => ({ x, y }) }) },
      evt: { button: 1, preventDefault: vi.fn() },
    });

    await act(async () => onMouseDown(panEvent(100, 100)));
    expect(group.cache).toHaveBeenCalledTimes(1);
    expect(konvaCapture.cachePanStates).toEqual([true]);
    expect(konvaCapture.annotationLayers.at(-1)?.isPanning).toBe(true);
    expect(konvaCapture.layers.at(-2)?.listening).toBe(false);
    expect(group.cache).toHaveBeenCalledWith({
      x: 0,
      y: 0,
      width: PAGE_WIDTH,
      height: PAGE_HEIGHT,
      pixelRatio: expect.any(Number),
    });

    await act(async () => onMouseMove(panEvent(130, 120)));
    expect(group.cache).toHaveBeenCalledTimes(1);

    await act(async () => navigation?.onZoomIn());
    expect(group.clearCache).toHaveBeenCalled();
    expect(group.cache).toHaveBeenCalledTimes(2);
    expect(group.cache.mock.calls[1]?.[0].pixelRatio).toBeGreaterThan(
      group.cache.mock.calls[0]?.[0].pixelRatio,
    );

    await act(async () => workspaceProbe!.selectMeasurement("selection-during-pan"));
    expect(group.cache).toHaveBeenCalledTimes(3);

    const onMouseUp = konvaCapture.stages.at(-1)?.onMouseUp as (() => void) | undefined;
    if (!onMouseUp) throw new Error("Stage pan release handler was not captured.");
    const clearsBeforeFinish = group.clearCache.mock.calls.length;
    await act(async () => onMouseUp());
    expect(group.clearCache.mock.calls.length).toBeGreaterThan(clearsBeforeFinish);
    expect(group.cache).toHaveBeenCalledTimes(3);
    expect(konvaCapture.layers.at(-2)?.listening).toBe(true);
    expect(
      (konvaCapture.layers.at(-2)?.node as { draw: ReturnType<typeof vi.fn> }).draw,
    ).toHaveBeenCalled();
  });

  it("caps pan cache resolution and falls back if the browser rejects its canvas", async () => {
    const pdfPage = createPdfPage();
    const runtime = createPdfDocument({ 1: pdfPage.page });
    let navigation: ViewerNavigationModel | null = null;
    await mountViewer(runtime.document, { registerNavigation: (next) => (navigation = next) });

    for (let step = 0; step < 12; step += 1) {
      await act(async () => navigation?.onZoomIn());
    }
    const group = pageGroupNode();
    const zoom = (navigation as ViewerNavigationModel | null)?.zoom;
    if (zoom === undefined) throw new Error("Viewer navigation was not registered.");
    const stage = konvaCapture.stages.at(-1);
    const onMouseDown = stage?.onMouseDown as ((event: unknown) => void) | undefined;
    const onMouseMove = stage?.onMouseMove as ((event: unknown) => void) | undefined;
    if (!onMouseDown || !onMouseMove) throw new Error("Stage pan handlers were not captured.");
    const panEvent = (x: number, y: number) => ({
      target: { getStage: () => ({ getPointerPosition: () => ({ x, y }) }) },
      evt: { button: 1, preventDefault: vi.fn() },
    });
    group.cache.mockImplementationOnce(() => {
      throw new Error("Canvas allocation failed");
    });

    await act(async () => onMouseDown(panEvent(100, 100)));
    const cacheConfig = group.cache.mock.calls.at(-1)?.[0] as
      { width: number; height: number; pixelRatio: number } | undefined;
    if (!cacheConfig) throw new Error("Pan cache was not attempted.");
    expect(cacheConfig.pixelRatio).toBeLessThan(zoom);
    expect(
      Math.floor(cacheConfig.width * cacheConfig.pixelRatio) *
        Math.floor(cacheConfig.height * cacheConfig.pixelRatio),
    ).toBeLessThanOrEqual(4 * 1024 * 1024);
    expect(Math.floor(cacheConfig.height * cacheConfig.pixelRatio)).toBeLessThanOrEqual(4096);
    expect(group.clearCache).toHaveBeenCalled();
    await act(async () => onMouseMove(panEvent(140, 130)));
    expect(group.position).toHaveBeenCalledWith(expect.objectContaining({ x: expect.any(Number) }));
  });

  it("preserves a zoom made during an active pan and continues from the current translation", async () => {
    const pdfPage = createPdfPage();
    const runtime = createPdfDocument({ 1: pdfPage.page });
    let navigation: ViewerNavigationModel | null = null;
    const registerNavigation: ViewerNavigationRegistration = (next) => {
      navigation = next;
    };

    await mountViewer(runtime.document, { registerNavigation });
    const initialZoom = (navigation as ViewerNavigationModel | null)?.zoom;
    if (initialZoom === undefined) throw new Error("Viewer navigation was not registered.");
    const initialLeft = Number.parseFloat(canvas().style.left);
    const initialTop = Number.parseFloat(canvas().style.top);
    const stage = konvaCapture.stages.at(-1);
    const onMouseDown = stage?.onMouseDown as ((event: unknown) => void) | undefined;
    const onMouseMove = stage?.onMouseMove as ((event: unknown) => void) | undefined;
    if (!onMouseDown || !onMouseMove) throw new Error("Stage pan handlers were not captured.");
    const panEvent = (x: number, y: number, button = 1) => ({
      target: {
        getStage: () => ({ getPointerPosition: () => ({ x, y }) }),
      },
      evt: { button, preventDefault: vi.fn() },
    });

    await act(async () => {
      onMouseDown(panEvent(100, 100));
      onMouseMove(panEvent(130, 120));
    });
    expect(konvaCapture.layers.at(-2)?.listening).toBe(false);
    expect(Number.parseFloat(canvas().style.left)).toBeCloseTo(initialLeft);
    expect(Number.parseFloat(canvas().style.top)).toBeCloseTo(initialTop);
    expect(canvasTranslation().x).toBeCloseTo(30);
    expect(canvasTranslation().y).toBeCloseTo(20);

    await act(async () => navigation?.onZoomIn());
    expect((navigation as ViewerNavigationModel | null)?.zoom).toBeCloseTo(initialZoom * 1.25);
    const zoomedLeft = Number.parseFloat(canvas().style.left);
    const zoomedTop = Number.parseFloat(canvas().style.top);
    const currentStage = konvaCapture.stages.at(-1);
    const continuePan = currentStage?.onMouseMove as ((event: unknown) => void) | undefined;
    const finishPan = currentStage?.onMouseUp as (() => void) | undefined;
    if (!continuePan || !finishPan)
      throw new Error("Updated Stage pan handlers were not captured.");

    await act(async () => continuePan(panEvent(140, 135)));
    expect(Number.parseFloat(canvas().style.left)).toBeCloseTo(zoomedLeft);
    expect(Number.parseFloat(canvas().style.top)).toBeCloseTo(zoomedTop);
    expect(canvasTranslation().x).toBeCloseTo(10);
    expect(canvasTranslation().y).toBeCloseTo(15);

    await act(async () => finishPan());
    expect(konvaCapture.layers.at(-2)?.listening).toBe(true);
    expect((navigation as ViewerNavigationModel | null)?.zoom).toBeCloseTo(initialZoom * 1.25);
    expect(Number.parseFloat(canvas().style.left)).toBeCloseTo(zoomedLeft + 10);
    expect(Number.parseFloat(canvas().style.top)).toBeCloseTo(zoomedTop + 15);
    expect(canvas().style.transform).toBe("");
  });

  it("starts Space pan without viewer focus while preserving native button activation", async () => {
    const pdfPage = createPdfPage();
    const runtime = createPdfDocument({ 1: pdfPage.page });

    await mountViewer(runtime.document);
    const viewer = container.querySelector<HTMLElement>('[role="region"]');
    if (!viewer) throw new Error("Viewer focus surface was not mounted.");

    const outsideControl = document.createElement("button");
    document.body.append(outsideControl);
    outsideControl.focus();
    const nativeSpace = new KeyboardEvent("keydown", {
      key: " ",
      bubbles: true,
      cancelable: true,
    });
    await act(async () => {
      outsideControl.dispatchEvent(nativeSpace);
    });
    expect(nativeSpace.defaultPrevented).toBe(false);
    expect(konvaCapture.annotationLayers.at(-1)?.spacePan).toBe(false);

    outsideControl.blur();
    const viewerSpace = new KeyboardEvent("keydown", {
      key: " ",
      bubbles: true,
      cancelable: true,
    });
    await act(async () => document.body.dispatchEvent(viewerSpace));
    expect(viewerSpace.defaultPrevented).toBe(true);
    expect(konvaCapture.annotationLayers.at(-1)?.spacePan).toBe(true);

    const stage = konvaCapture.stages.at(-1);
    const onMouseDown = stage?.onMouseDown as ((event: unknown) => void) | undefined;
    const onMouseMove = stage?.onMouseMove as ((event: unknown) => void) | undefined;
    const onMouseUp = stage?.onMouseUp as (() => void) | undefined;
    if (!onMouseDown || !onMouseMove || !onMouseUp) {
      throw new Error("Stage pan handlers were not captured.");
    }
    const panEvent = (x: number, y: number) => ({
      target: { getStage: () => ({ getPointerPosition: () => ({ x, y }) }) },
      evt: { button: 0, preventDefault: vi.fn() },
    });
    const initialLeft = Number.parseFloat(canvas().style.left);
    await act(async () => {
      viewer.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
      onMouseDown(panEvent(100, 100));
      onMouseMove(panEvent(130, 120));
    });

    expect(document.activeElement).toBe(viewer);
    expect(Number.parseFloat(canvas().style.left)).toBeCloseTo(initialLeft);
    expect(canvasTranslation().x).toBeCloseTo(30);

    await act(async () => onMouseUp());
    const updatedStage = konvaCapture.stages.at(-1);
    const secondMouseDown = updatedStage?.onMouseDown as ((event: unknown) => void) | undefined;
    const secondMouseMove = updatedStage?.onMouseMove as ((event: unknown) => void) | undefined;
    const secondMouseUp = updatedStage?.onMouseUp as (() => void) | undefined;
    if (!secondMouseDown || !secondMouseMove || !secondMouseUp) {
      throw new Error("Updated Stage pan handlers were not captured.");
    }
    await act(async () => {
      secondMouseDown(panEvent(130, 120));
      secondMouseMove(panEvent(160, 140));
    });
    expect(Number.parseFloat(canvas().style.left)).toBeCloseTo(initialLeft + 30);
    expect(canvasTranslation().x).toBeCloseTo(30);

    await act(async () => {
      secondMouseUp();
      window.dispatchEvent(new KeyboardEvent("keyup", { key: " " }));
    });
    outsideControl.remove();
  });

  it("dispatches viewer shortcuts once from outside controls and respects editing and overlays", async () => {
    const chooseTool = vi.fn();
    await mountViewer(createPdfDocument({ 1: createPdfPage().page }).document, {
      onChooseTool: chooseTool,
    });
    const button = document.createElement("button");
    const input = document.createElement("input");
    const dialog = document.createElement("dialog");
    document.body.append(button, input, dialog);
    const press = (target: EventTarget, key: string) => {
      const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
      target.dispatchEvent(event);
      return event;
    };
    button.focus();
    await act(async () => {
      expect(press(button, "l").defaultPrevented).toBe(true);
    });
    expect(chooseTool).toHaveBeenCalledExactlyOnceWith("line");
    expect(document.activeElement).toBe(button);
    chooseTool.mockClear();
    await act(async () => {
      press(document.body, "h");
    });
    expect(chooseTool).toHaveBeenCalledExactlyOnceWith("hand");
    chooseTool.mockClear();
    input.focus();
    await act(async () => {
      expect(press(input, "l").defaultPrevented).toBe(false);
    });
    dialog.setAttribute("open", "");
    await act(async () => {
      expect(press(button, "l").defaultPrevented).toBe(false);
    });
    expect(chooseTool).not.toHaveBeenCalled();
    dialog.remove();
    const viewer = container.querySelector<HTMLElement>('[role="region"]')!;
    await act(async () => {
      press(viewer, "l");
    });
    expect(chooseTool).toHaveBeenCalledExactlyOnceWith("line");
    button.remove();
    input.remove();
  });

  it("updates the Stage cursor for stationary-pointer viewer state changes", async () => {
    const pdfPage = createPdfPage();
    const runtime = createPdfDocument({ 1: pdfPage.page });
    let navigation: ViewerNavigationModel | null = null;
    const registerNavigation: ViewerNavigationRegistration = (next) => {
      navigation = next;
    };

    await mountViewer(runtime.document, { registerNavigation });
    const initialStageContent = stageContent();
    expect(stageCursor()).toBe("default");

    // No mousemove: changing tools while the pointer is already over the Stage
    // must update the cursor property on that existing interaction surface.
    await act(async () => workspaceProbe!.chooseTool("line"));
    expect(stageContent()).toBe(initialStageContent);
    expect(stageCursor()).toBe("crosshair");

    // Snap changes viewer state without changing the selected tool or moving the pointer.
    await act(async () => workspaceProbe!.toggleSnap());
    expect(stageContent()).toBe(initialStageContent);
    expect(stageCursor()).toBe("crosshair");

    // Space-pan is another stationary-pointer transition with a distinct cursor.
    const viewer = container.querySelector<HTMLElement>("[data-dialog-focus-fallback]");
    if (!viewer) throw new Error("Viewer focus surface was not mounted.");
    viewer.focus();
    await act(async () => {
      viewer.dispatchEvent(
        new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }),
      );
    });
    expect(stageContent()).toBe(initialStageContent);
    expect(stageCursor()).toBe("grab");

    // Normal pointer movement remains wired after the state transitions.
    const onMouseMove = konvaCapture.stages.at(-1)?.onMouseMove as
      ((event: unknown) => void) | undefined;
    if (!onMouseMove) throw new Error("Stage mouse-move handler was not captured.");
    await act(async () =>
      onMouseMove({
        target: { getStage: () => ({ getPointerPosition: () => ({ x: 100, y: 100 }) }) },
        evt: { button: 0 },
      }),
    );
    expect(stageContent()).toBe(initialStageContent);
    expect(stageCursor()).toBe("grab");

    await act(async () => window.dispatchEvent(new KeyboardEvent("keyup", { key: " " })));
    expect(stageContent()).toBe(initialStageContent);
    expect(stageCursor()).toBe("crosshair");

    await act(async () => navigation?.onZoomIn());
    expect(stageContent()).toBe(initialStageContent);
    expect(stageCursor()).toBe("crosshair");
  });

  it("uses native cursor styles in macOS WebKit across shortcuts, drag and focus loss", async () => {
    vi.spyOn(navigator, "vendor", "get").mockReturnValue("Apple Computer, Inc.");
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
      "Mozilla/5.0 (Macintosh) Safari/605.1.15",
    );
    const pdfPage = createPdfPage();
    let navigation: ViewerNavigationModel | null = null;
    await mountViewer(createPdfDocument({ 1: pdfPage.page }).document, {
      registerNavigation: (next) => {
        navigation = next;
      },
      onChooseTool: (tool) => workspaceProbe!.chooseTool(tool),
    });

    const viewer = container.querySelector<HTMLElement>('[role="region"]');
    if (!viewer) throw new Error("Missing viewer");
    expect(viewer.querySelector("[data-cursor]")).toBeNull();
    expect(stageCursor()).toBe("default");
    viewer.focus();
    const key = (value: string, options: KeyboardEventInit = {}) =>
      viewer.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: value,
          bubbles: true,
          cancelable: true,
          ...options,
        }),
      );
    await act(async () => {
      expect(key("l")).toBe(true);
    });
    expect(stageCursor()).toBe("crosshair");
    await act(async () => {
      expect(key(".", { metaKey: true })).toBe(false);
    });
    expect(stageCursor()).toBe("default");
    await act(async () => {
      key("h");
    });
    expect(stageCursor()).toBe("grab");
    await act(async () => {
      expect(key("Escape")).toBe(true);
    });
    expect(stageCursor()).toBe("default");
    await act(async () => {
      key("l");
    });
    await act(async () => navigation?.onZoomIn());
    expect(stageCursor()).toBe("crosshair");
    await act(async () => {
      expect(key(" ")).toBe(true);
    });
    expect(stageCursor()).toBe("grab");
    const onMouseDown = konvaCapture.stages.at(-1)?.onMouseDown as
      ((event: unknown) => void) | undefined;
    const onMouseMove = konvaCapture.stages.at(-1)?.onMouseMove as
      ((event: unknown) => void) | undefined;
    if (!onMouseDown || !onMouseMove) throw new Error("Stage pan handlers were not captured.");
    const panEvent = (x: number, y: number) => ({
      target: { getStage: () => ({ getPointerPosition: () => ({ x, y }) }) },
      evt: { button: 0, preventDefault: vi.fn() },
    });
    await act(async () => {
      onMouseDown(panEvent(120, 150));
      onMouseMove(panEvent(140, 160));
    });
    await act(async () => {
      expect(key(" ", { repeat: true })).toBe(true);
    });
    expect(stageCursor()).toBe("grabbing");
    await act(async () => window.dispatchEvent(new Event("blur")));
    expect(stageCursor()).toBe("crosshair");
    await act(async () => window.dispatchEvent(new Event("focus")));
    expect(stageCursor()).toBe("crosshair");
  });

  it("accepts calibration points on an exact screen edge without admitting outside pointers", async () => {
    const dimensions = { width: 595.276, height: 841.89 };
    const pdfPage = createPdfPage(resolvedRenderTask, dimensions);
    const runtime = createPdfDocument({ 1: pdfPage.page });
    const onCalibrationCandidate = vi.fn<(points: [Point, Point]) => void>();
    let navigation: ViewerNavigationModel | null = null;
    const registerNavigation: ViewerNavigationRegistration = (next) => {
      navigation = next;
    };

    await mountViewer(runtime.document, { registerNavigation, onCalibrationCandidate });
    await act(async () => navigation?.onZoomIn());
    const layer = konvaCapture.annotationLayers.at(-1);
    const transform = layer?.transform as ViewTransform;
    const edgePointer = pageToScreen({ x: dimensions.width, y: 100 }, transform);
    expect(screenToPage(edgePointer, transform).x).toBeGreaterThan(dimensions.width);

    await act(async () => workspaceProbe!.chooseTool("calibrate"));
    const clickAt = async (point: Point) => {
      const onClick = konvaCapture.stages.at(-1)?.onClick as ((event: unknown) => void) | undefined;
      if (!onClick) throw new Error("Stage click handler was not captured.");
      await act(async () =>
        onClick({
          target: { getStage: () => ({ getPointerPosition: () => point }) },
          evt: { button: 0 },
        }),
      );
    };

    await clickAt(edgePointer);
    expect(workspaceProbe?.draft).toMatchObject({
      type: "calibrate",
      points: [{ x: dimensions.width, y: 100 }],
    });

    const interiorPoint = { x: 100, y: 100 };
    await clickAt(pageToScreen(interiorPoint, transform));
    const candidate = onCalibrationCandidate.mock.calls[0]?.[0];
    expect(candidate?.[0]).toEqual({ x: dimensions.width, y: 100 });
    expect(candidate?.[1]?.x).toBeCloseTo(interiorPoint.x);
    expect(candidate?.[1]?.y).toBeCloseTo(interiorPoint.y);

    await act(async () => workspaceProbe!.chooseTool("calibrate"));
    await clickAt({ x: edgePointer.x + 1, y: edgePointer.y });
    expect(workspaceProbe?.draft).toBeNull();
    expect(onCalibrationCandidate).toHaveBeenCalledTimes(1);
  });

  it("keeps Fit and programmatic zoom inert when the Dock exclusion leaves no safe viewport", async () => {
    resizeViewer(rect(320, 40));
    const pdfPage = createPdfPage();
    const runtime = createPdfDocument({ 1: pdfPage.page });
    let navigation: ViewerNavigationModel | null = null;
    const registerNavigation: ViewerNavigationRegistration = (next) => {
      navigation = next;
    };

    await mountViewer(runtime.document, { registerNavigation, bottomExclusion: 40 });
    expect(pdfPage.render).toHaveBeenCalledTimes(1);
    expect((navigation as ViewerNavigationModel | null)?.zoom).toBe(1);

    await act(async () => navigation?.onFit());
    await act(async () => navigation?.onZoomIn());
    await act(async () => navigation?.onZoomOut());

    expect(pdfPage.render).toHaveBeenCalledTimes(1);
    expect((navigation as ViewerNavigationModel | null)?.zoom).toBe(1);
    expect(canvas().style.left).not.toMatch(/NaN|Infinity/);
    expect(canvas().style.top).not.toMatch(/NaN|Infinity/);
    expect(canvas().style.width).not.toMatch(/NaN|Infinity/);
    expect(canvas().style.height).not.toMatch(/NaN|Infinity/);
  });
});
