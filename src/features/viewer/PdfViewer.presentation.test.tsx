// @vitest-environment jsdom
import {
  canvas,
  container,
  controlledRenderTask,
  createPageState,
  createPdfDocument,
  createPdfPage,
  drawImage,
  konvaCapture,
  mountViewer,
  resolvedRenderTask,
  stageContent,
  workspaceProbe,
} from "./viewerRenderHarness";
import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { degrees, PDFDocument, PDFName, PDFNumber } from "pdf-lib";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { resetAppPreferences, setAppPreference } from "../../utils/appPreferences";
import { mainPdfBusy } from "./pdfRenderPriority";
import { konvaPointerEvent } from "./viewerTestUtils";

afterEach(() => resetAppPreferences());

it.each([
  [0, 1, 200, 120, 60, 140],
  [90, 1, 120, 200, 70, 50],
  [180, 2, 400, 240, 245, 50],
  [270, 2, 240, 400, 240, 155],
] as const)(
  "aligns clicks and the raster on a cropped page rotated %i° at UserUnit %i",
  async (rotation, unit, width, height, pdfX, pdfY) => {
    const source = await PDFDocument.create();
    const sheet = source.addPage([400, 300]);
    sheet.setCropBox(50, 40, 200, 120);
    sheet.setRotation(degrees(rotation));
    sheet.node.set(PDFName.of("UserUnit"), PDFNumber.of(unit));
    const task = getDocument({ data: await source.save() });
    try {
      const pdf = await task.promise;
      const page = await pdf.getPage(1);
      // Keep PDF.js parsing, CropBox, rotation, UserUnit and viewport transforms real.
      // Replace only the drawing task: jsdom has no rasterizer.
      const render = vi.spyOn(page, "render").mockImplementation(resolvedRenderTask);
      setAppPreference("defaultZoom", "actual");
      await mountViewer(pdf);
      expect([canvas().width, canvas().height]).toEqual([width, height]);
      const viewport = render.mock.calls[0]![0].viewport;
      expect(viewport.rotation).toBe(rotation);
      expect(konvaCapture.annotationLayers.at(-1)!.bounds).toEqual({ width, height, rotation });
      await act(async () => workspaceProbe!.chooseTool("calibrate"));
      const click = konvaCapture.stages.at(-1)!.onClick as (event: unknown) => void;
      await act(async () =>
        click(konvaPointerEvent({ x: (1000 - width) / 2 + 10, y: (700 - height) / 2 + 20 })),
      );
      const point = workspaceProbe!.draft!.points[0]!;
      expect(point).toEqual({ x: 10, y: 20 });
      expect(viewport.convertToPdfPoint(point.x, point.y)).toEqual([pdfX, pdfY]);
    } finally {
      await task.destroy();
    }
  },
);

it.each(["raster", "annotations"])(
  "keeps both stages inert until both are ready (%s first)",
  async (first) => {
    const next = controlledRenderTask();
    const second = createPdfPage(() => next.task);
    const pdf = createPdfDocument({ 1: createPdfPage().page, 2: second.page }).document;
    await mountViewer(pdf, { page: createPageState(1) });
    const firstStage = stageContent();
    expect(firstStage.style.pointerEvents).toBe("auto");
    expect(canvas(1).style.visibility).toBe("visible");
    drawImage.mockClear();
    konvaCapture.deferDraw = true;
    await mountViewer(pdf, { page: createPageState(2) });
    const [retained, candidate] = container.querySelectorAll<HTMLElement>(
      "[data-testid=konva-content]",
    );
    expect(retained).toBe(firstStage);
    expect(retained!.style.visibility).toBe("visible");
    expect(candidate!.style.visibility).toBe("hidden");
    expect(retained!.style.pointerEvents).toBe("none");
    expect(candidate!.style.pointerEvents).toBe("none");
    expect(drawImage).not.toHaveBeenCalled();
    const ready = konvaCapture.layers.at(-1)!.onDraw as () => void;
    await act(async () => (first === "raster" ? next.resolve() : ready()));
    expect(drawImage).not.toHaveBeenCalled();
    expect(canvas(1).style.visibility).toBe("visible");
    expect(candidate!.style.pointerEvents).toBe("none");
    await act(async () => (first === "raster" ? ready() : next.resolve()));
    expect(drawImage).toHaveBeenCalledExactlyOnceWith(second.render.mock.calls[0]![0].canvas, 0, 0);
    expect(canvas(2).style.visibility).toBe("visible");
    expect(firstStage.isConnected).toBe(false);
    expect(stageContent()).toBe(candidate);
    expect(candidate!.style.visibility).toBe("visible");
    expect(candidate!.style.pointerEvents).toBe("auto");
  },
);

it.each(["raster", "display"])(
  "does not present a blank page if the %s context is unavailable",
  async (failure) => {
    const source = createPdfPage();
    const pdf = createPdfDocument({ 1: source.page }).document;
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockImplementation(function (
      this: HTMLCanvasElement,
    ) {
      return this.isConnected === (failure === "display")
        ? null
        : ({ drawImage } as unknown as CanvasRenderingContext2D);
    });
    await mountViewer(pdf, { page: createPageState(1) });
    expect(source.render).toHaveBeenCalledTimes(failure === "display" ? 1 : 0);
    expect(mainPdfBusy(pdf)).toBe(false);
    expect(container.querySelector('[data-testid="viewer-error"]')!.textContent).toBe(
      "The PDF canvas could not be created.",
    );
    expect(canvas(1).style.visibility).toBe("hidden");
    expect(drawImage).not.toHaveBeenCalled();
    expect(container.querySelector("[data-testid=konva-content]")).toBeNull();
  },
);

it("moves the grid beyond its original line cap on a very large page", async () => {
  setAppPreference("defaultZoom", "actual");
  setAppPreference("wheelBehavior", "pan");
  setAppPreference("pageGrid", "fine");
  const source = createPdfPage(resolvedRenderTask, { width: 60000, height: 40000 });
  await mountViewer(createPdfDocument({ 1: source.page }).document);
  await act(async () => vi.dynamicImportSettled());
  const wheel = konvaCapture.stages.at(-1)!.onWheel as (event: unknown) => void;
  // Actual size places the origin at (24,24). Pan a 1000×700 viewport to (50000,30000).
  await act(async () =>
    wheel(konvaPointerEvent({ x: 400, y: 300 }, { deltaX: 50024, deltaY: 30024 })),
  );
  const grid = konvaCapture.shapes.at(-1)!;
  expect(grid).toMatchObject({ name: "page-grid", listening: false, strokeWidth: 1 });
  const context = { beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), strokeShape: vi.fn() };
  (grid.sceneFunc as (ctx: unknown, node: unknown) => void)(context, grid);
  // One viewport of overscan on each side, not 500 lines from the page origin.
  expect(context.moveTo).toHaveBeenCalledTimes(60 + 42);
  expect(context.moveTo.mock.calls[0]).toEqual([49000, 0]);
  expect(context.moveTo.mock.calls[59]).toEqual([51950, 0]);
  expect(context.moveTo.mock.calls[60]).toEqual([0, 29300]);
  expect(context.moveTo.mock.calls.at(-1)).toEqual([0, 31350]);
  expect(context.strokeShape).toHaveBeenCalledExactlyOnceWith(grid);
});

it("retains the last zoom and annotation page together until the next raster is ready", async () => {
  const next = controlledRenderTask();
  const pdf = createPdfDocument({
    1: createPdfPage().page,
    2: createPdfPage(() => next.task).page,
  }).document;
  const first = createPageState(1);
  let zoomIn: () => void = () => {
    throw new Error("Missing zoom action");
  };
  await mountViewer(pdf, {
    strict: true,
    page: first,
    registerNavigation: (commands) => {
      zoomIn = commands.onZoomIn;
    },
  });
  const fit = canvas(1).style.width;
  await act(async () => zoomIn());
  const width = canvas(1).style.width;
  expect(width).not.toBe(fit);
  const transform = konvaCapture.annotationLayers.at(-1)?.transform;
  expect(transform).toBeDefined();
  konvaCapture.annotationLayers.length = 0;
  await mountViewer(pdf, { strict: true, page: createPageState(2) });
  expect(canvas(1).style.width).toBe(width);
  const retained = konvaCapture.annotationLayers.filter((layer) => layer.page === first);
  expect(retained.length).toBeGreaterThan(0);
  for (const layer of retained) expect(layer.transform).toEqual(transform);
  await act(async () => next.resolve());
  expect(canvas(2).style.width).toBe(fit);
});
