// @vitest-environment jsdom
import {
  pdfJs,
  PAGE_WIDTH,
  PAGE_HEIGHT,
  VIEWER_WIDTH,
  VIEWER_HEIGHT,
  noop,
  createPageState,
  controlledRenderTask,
  createPdfPage,
  createPdfDocument,
  rect,
  ViewerHarness,
  container,
  root,
  drawImage,
  canvas,
  observer,
  mountViewer,
  resizeViewer,
  remountRoot,
} from "./viewerRenderHarness";
import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import { loadPdf } from "../../services/pdf";
import { pdfRasterLayout } from "../../utils/coordinates";
import { mainPdfBusy, mainPdfRaster, mainPdfRenderMs } from "./pdfRenderPriority";
import { MAX_RENDER_CACHE_PIXELS } from "./renderCache";
import { type ViewerNavigationModel, type ViewerNavigationRegistration } from "./ViewerNavigation";
describe("PdfViewer renderLiveness", () => {
  it("releases thumbnail priority after the main raster settles, including Strict Mode", async () => {
    const pdfPage = createPdfPage();
    const runtime = createPdfDocument({ 1: pdfPage.page });
    await mountViewer(runtime.document, { strict: true });
    expect(mainPdfBusy(runtime.document)).toBe(false);
  });

  it("holds thumbnail priority while the main render is pending and releases it on completion", async () => {
    const task = controlledRenderTask();
    const pdfPage = createPdfPage(() => task.task);
    const runtime = createPdfDocument({ 1: pdfPage.page });
    await mountViewer(runtime.document);
    expect(mainPdfBusy(runtime.document)).toBe(true);
    await act(async () => task.resolve());
    expect(mainPdfBusy(runtime.document)).toBe(false);
  });

  it("offers thumbnails only a completed background of the same document, with its render cost", async () => {
    const task = controlledRenderTask();
    const pdfPage = createPdfPage(() => task.task);
    const runtime = createPdfDocument({ 1: pdfPage.page });
    await mountViewer(runtime.document);
    expect(mainPdfRaster(runtime.document, 1)).toBeUndefined();
    expect(mainPdfRenderMs(runtime.document, 1)).toBeUndefined();
    await act(async () => task.resolve());
    const raster = mainPdfRaster(runtime.document, 1);
    const [options] = pdfPage.render.mock.calls[0] as unknown as [{ canvas: HTMLCanvasElement }];
    expect(raster).toBe(options.canvas);
    expect(mainPdfRaster(runtime.document, 2)).toBeUndefined();
    expect(mainPdfRenderMs(runtime.document, 1)).toBeGreaterThanOrEqual(0);
    await act(async () => root.unmount());
    expect(mainPdfRaster(runtime.document, 1)).toBeUndefined();
    remountRoot();
  });

  it("starts rasterization when the mounted viewer is already non-zero before ResizeObserver publishes", async () => {
    const pdfPage = createPdfPage();
    const runtime = createPdfDocument({ 1: pdfPage.page });

    await mountViewer(runtime.document);

    expect(runtime.getPage).toHaveBeenCalledWith(1);
    expect(observer().target?.getBoundingClientRect()).toMatchObject({
      width: VIEWER_WIDTH,
      height: VIEWER_HEIGHT,
    });
    expect(pdfPage.render).toHaveBeenCalledTimes(1);
    expect(Number.parseFloat(canvas().style.width)).toBeLessThan(PAGE_WIDTH);
    expect(canvas().style.visibility).toBe("visible");
    expect(container.textContent).not.toContain("Rendering page…");
  });

  it("waits for a later positive ResizeObserver size when the page resolves before layout exists", async () => {
    resizeViewer(rect(0, 0));
    const pdfPage = createPdfPage();
    const runtime = createPdfDocument({ 1: pdfPage.page });

    await mountViewer(runtime.document);

    expect(runtime.getPage).toHaveBeenCalledWith(1);
    expect(pdfPage.render).not.toHaveBeenCalled();
    expect(canvas().style.width).toBe(`${PAGE_WIDTH}px`);
    expect(canvas().style.visibility).toBe("hidden");
    expect(container.textContent).toContain("Rendering page…");

    resizeViewer(rect(VIEWER_WIDTH, VIEWER_HEIGHT));
    await act(async () => observer().emit(VIEWER_WIDTH, VIEWER_HEIGHT));

    expect(pdfPage.render).toHaveBeenCalledTimes(1);
    expect(canvas().style.visibility).toBe("visible");
    expect(container.textContent).not.toContain("Rendering page…");
  });

  it("does not restart the raster for an unchanged ResizeObserver size", async () => {
    const pdfPage = createPdfPage();
    const runtime = createPdfDocument({ 1: pdfPage.page });

    await mountViewer(runtime.document);
    expect(pdfPage.render).toHaveBeenCalledTimes(1);

    await act(async () => observer().emit(VIEWER_WIDTH, VIEWER_HEIGHT));

    expect(pdfPage.render).toHaveBeenCalledTimes(1);
    expect(canvas().style.visibility).toBe("visible");
  });

  it("reuses the same high-zoom raster when it exceeds the multi-page cache budget", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const pdfPage = createPdfPage();
    const runtime = createPdfDocument({ 1: pdfPage.page });
    let navigation: ViewerNavigationModel | null = null;

    await mountViewer(runtime.document, { registerNavigation: (next) => (navigation = next) });
    expect(pdfPage.render).toHaveBeenCalledTimes(1);

    await act(async () => {
      for (let index = 0; index < 9; index += 1) navigation?.onZoomIn();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(110);
    });

    expect(pdfPage.render).toHaveBeenCalledTimes(2);
    const firstZoom = (navigation as ViewerNavigationModel | null)?.zoom;
    if (firstZoom === undefined) throw new Error("Viewer navigation was not registered.");
    const firstLayout = pdfRasterLayout(
      { width: PAGE_WIDTH, height: PAGE_HEIGHT },
      { zoom: firstZoom, panX: 0, panY: 0 },
      window.devicePixelRatio,
    );
    const firstHighZoomCanvas = pdfPage.render.mock.calls[1]?.[0]?.canvas as
      HTMLCanvasElement | undefined;
    if (!firstHighZoomCanvas) throw new Error("The high-zoom raster canvas was not created.");

    await act(async () => navigation?.onZoomIn());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(110);
    });

    // The timer starts a lazy import. Wait for the detail module before inspecting render calls.
    await act(async () => {
      await vi.dynamicImportSettled();
    });

    const nextZoom = (navigation as ViewerNavigationModel | null)?.zoom;
    if (nextZoom === undefined) throw new Error("Viewer navigation was not registered.");
    const nextLayout = pdfRasterLayout(
      { width: PAGE_WIDTH, height: PAGE_HEIGHT },
      { zoom: nextZoom, panX: 0, panY: 0 },
      window.devicePixelRatio,
    );
    const wholePageRenders = pdfPage.render.mock.calls.filter(
      ([params]) => !(params as { transform?: unknown } | undefined)?.transform,
    );
    const detailRenders = pdfPage.render.mock.calls.filter(([params]) =>
      Boolean((params as { transform?: unknown } | undefined)?.transform),
    );
    expect(wholePageRenders).toHaveLength(2);
    // Cache hits still cost a full-size copy if a new presentation is requested.
    expect(drawImage.mock.calls.filter(([source]) => source === firstHighZoomCanvas)).toHaveLength(
      1,
    );
    expect(mainPdfBusy(runtime.document)).toBe(false);
    expect(Number.parseFloat(canvas().style.width)).toBeCloseTo(nextLayout.cssWidth);
    expect(detailRenders.length).toBeGreaterThanOrEqual(1);
    expect(firstZoom).toBeGreaterThan(6);
    expect(nextZoom).toBeGreaterThan(firstZoom);
    expect(firstLayout.backingWidth).toBe(nextLayout.backingWidth);
    expect(firstLayout.backingHeight).toBe(nextLayout.backingHeight);
    expect(firstHighZoomCanvas.width * firstHighZoomCanvas.height).toBeGreaterThan(
      MAX_RENDER_CACHE_PIXELS,
    );
  });

  it("drops the detail raster when a different PDF replaces the open document", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const firstPage = createPdfPage();
    const first = createPdfDocument({ 1: firstPage.page });
    const second = createPdfDocument({ 1: createPdfPage().page });
    let navigation: ViewerNavigationModel | null = null;
    const registerNavigation: ViewerNavigationRegistration = (next) => {
      navigation = next;
    };
    const zoomToDetail = async () => {
      await act(async () => {
        for (let index = 0; index < 10; index += 1) navigation?.onZoomIn();
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(110);
        await vi.dynamicImportSettled();
      });
    };

    await mountViewer(first.document, { registerNavigation });
    await zoomToDetail();
    expect(container.querySelector("[data-pdf-detail]")).not.toBeNull();
    const firstDetail = firstPage.render.mock.calls.find(([options]) => options.transform)?.[0]
      .canvas;
    expect(firstDetail).toBeInstanceOf(HTMLCanvasElement);

    await mountViewer(second.document, { registerNavigation });
    expect(container.querySelector("[data-pdf-detail]")).toBeNull();
    expect(mainPdfRaster(first.document, 1)).toBeUndefined();

    // Returning to the very same proxy must not resurrect a discarded document cache.
    drawImage.mockClear();
    await mountViewer(first.document, { registerNavigation });
    await zoomToDetail();
    expect(container.querySelector("[data-pdf-detail]")).not.toBeNull();
    expect(drawImage.mock.calls.some(([source]) => source === firstDetail)).toBe(false);
    expect(firstPage.render.mock.calls.filter(([options]) => options.transform)).toHaveLength(2);
  });

  it.each([
    ["Blob", () => new Blob([new Uint8Array([1, 2, 3])], { type: "application/pdf" })],
    [
      "File",
      () =>
        new File([new Uint8Array([1, 2, 3])], "recovered.pdf", {
          type: "application/pdf",
          lastModified: 1,
        }),
    ],
  ])("renders a recovered %s through the PDF runtime", async (_label, sourceFactory) => {
    const pdfPage = createPdfPage();
    const runtime = createPdfDocument({ 1: pdfPage.page });
    const loadingTask = {
      promise: Promise.resolve(runtime.document),
      destroy: vi.fn(async () => undefined),
      onPassword: null,
    };
    pdfJs.getDocument.mockReturnValue(loadingTask);

    const loaded = await loadPdf(sourceFactory());
    await mountViewer(loaded.document);

    expect(pdfJs.getDocument).toHaveBeenCalledTimes(1);
    expect(pdfJs.getDocument.mock.calls[0]?.[0]?.data).toEqual(new Uint8Array([1, 2, 3]));
    expect(pdfPage.render).toHaveBeenCalledTimes(1);
    expect(canvas().style.visibility).toBe("visible");
  });

  it("loads and renders the recovered current page when it is not page 1", async () => {
    const page1 = createPdfPage();
    const page2 = createPdfPage();
    const runtime = createPdfDocument({ 1: page1.page, 2: page2.page });

    await mountViewer(runtime.document, { page: createPageState(2) });

    expect(runtime.getPage).toHaveBeenCalledTimes(1);
    expect(runtime.getPage).toHaveBeenCalledWith(2);
    expect(page1.render).not.toHaveBeenCalled();
    expect(page2.render).toHaveBeenCalledTimes(1);
    expect(canvas(2).style.visibility).toBe("visible");
  });

  it("hides the previous page and reports a load failure when the next page cannot load", async () => {
    const page1 = createPdfPage();
    const runtime = createPdfDocument({ 1: page1.page });
    const consoleError = vi.spyOn(console, "error").mockImplementation(noop);

    await mountViewer(runtime.document);
    expect(canvas(1).style.visibility).toBe("visible");

    await act(async () => {
      root.render(<ViewerHarness document={runtime.document} page={createPageState(2)} />);
    });

    expect(runtime.getPage).toHaveBeenCalledWith(2);
    expect(canvas(2).style.visibility).toBe("hidden");
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      "Could not load this page.",
    );
    expect(container.querySelector('[data-testid="viewer-error"]')?.textContent).toContain(
      "This PDF page could not be rendered.",
    );
    expect(consoleError).toHaveBeenCalledTimes(1);
    expect(consoleError).toHaveBeenCalledWith(
      "PDF.js failed to render the page.",
      expect.objectContaining({ message: "Missing test page 2." }),
    );
  });

  it("waits for an in-flight render to settle before cleaning an inactive page", async () => {
    const firstRender = controlledRenderTask(false);
    const page1 = createPdfPage(() => firstRender.task);
    const page2 = createPdfPage();
    const runtime = createPdfDocument({ 1: page1.page, 2: page2.page });

    await mountViewer(runtime.document);
    expect(page1.render).toHaveBeenCalledTimes(1);

    await act(async () => {
      root.render(<ViewerHarness document={runtime.document} page={createPageState(2)} />);
    });

    expect(firstRender.cancel).toHaveBeenCalledTimes(1);
    expect(page1.cleanup).not.toHaveBeenCalled();
    expect(page2.render).toHaveBeenCalledTimes(1);
    expect(page2.cleanup).not.toHaveBeenCalled();

    await act(async () => firstRender.resolve());

    expect(page1.cleanup).toHaveBeenCalledTimes(1);
    expect(page2.cleanup).not.toHaveBeenCalled();
  });

  it("does not clean a page that becomes active again before its cancelled render settles", async () => {
    const staleRender = controlledRenderTask(false);
    const resumedRender = controlledRenderTask();
    const page1Tasks = [staleRender, resumedRender];
    const page1 = createPdfPage(() => {
      const task = page1Tasks.shift();
      if (!task) throw new Error("Unexpected extra page 1 render task.");
      return task.task;
    });
    const page2 = createPdfPage();
    const runtime = createPdfDocument({ 1: page1.page, 2: page2.page });

    await mountViewer(runtime.document);
    await act(async () => {
      root.render(<ViewerHarness document={runtime.document} page={createPageState(2)} />);
    });
    expect(staleRender.cancel).toHaveBeenCalledTimes(1);
    expect(page1.cleanup).not.toHaveBeenCalled();

    await act(async () => {
      root.render(<ViewerHarness document={runtime.document} page={createPageState(1)} />);
    });
    expect(page1.render).toHaveBeenCalledTimes(2);

    await act(async () => staleRender.resolve());

    expect(page1.cleanup).not.toHaveBeenCalled();

    await act(async () => resumedRender.resolve());
    expect(canvas(1).style.visibility).toBe("visible");
    expect(page1.cleanup).not.toHaveBeenCalled();
  });

  it("leaves pending page cleanup to document teardown after the viewer unmounts", async () => {
    const staleRender = controlledRenderTask(false);
    const page1 = createPdfPage(() => staleRender.task);
    const page2 = createPdfPage();
    const runtime = createPdfDocument({ 1: page1.page, 2: page2.page });

    await mountViewer(runtime.document);
    await act(async () => {
      root.render(<ViewerHarness document={runtime.document} page={createPageState(2)} />);
    });
    expect(staleRender.cancel).toHaveBeenCalledTimes(1);
    expect(page1.cleanup).not.toHaveBeenCalled();

    await act(async () => root.unmount());
    await act(async () => staleRender.resolve());

    expect(page1.cleanup).not.toHaveBeenCalled();
  });

  it("keeps cached rasters reusable after cleaning an inactive PDF page", async () => {
    const page1 = createPdfPage();
    const page2 = createPdfPage();
    const runtime = createPdfDocument({ 1: page1.page, 2: page2.page });

    await mountViewer(runtime.document);
    expect(page1.render).toHaveBeenCalledTimes(1);

    await act(async () => {
      root.render(<ViewerHarness document={runtime.document} page={createPageState(2)} />);
    });
    expect(page1.cleanup).toHaveBeenCalledTimes(1);
    expect(page2.render).toHaveBeenCalledTimes(1);

    await act(async () => {
      root.render(<ViewerHarness document={runtime.document} page={createPageState(1)} />);
    });

    expect(page2.cleanup).toHaveBeenCalledTimes(1);
    expect(page1.render).toHaveBeenCalledTimes(1);
    expect(canvas(1).style.visibility).toBe("visible");
  });

  it("renders a cleaned page again after its raster has been evicted", async () => {
    const page1 = createPdfPage();
    const page2 = createPdfPage();
    const page3 = createPdfPage();
    const runtime = createPdfDocument({ 1: page1.page, 2: page2.page, 3: page3.page });

    await mountViewer(runtime.document);
    await act(async () => {
      root.render(<ViewerHarness document={runtime.document} page={createPageState(2)} />);
    });
    await act(async () => {
      root.render(<ViewerHarness document={runtime.document} page={createPageState(3)} />);
    });

    expect(page1.cleanup).toHaveBeenCalledTimes(1);
    expect(page2.cleanup).toHaveBeenCalledTimes(1);
    expect(page1.render).toHaveBeenCalledTimes(1);

    await act(async () => {
      root.render(<ViewerHarness document={runtime.document} page={createPageState(1)} />);
    });

    expect(page3.cleanup).toHaveBeenCalledTimes(1);
    expect(page1.render).toHaveBeenCalledTimes(2);
    expect(canvas(1).style.visibility).toBe("visible");
  });

  it("cancels a pending raster on resize and lets the successor reveal the page", async () => {
    const first = controlledRenderTask();
    const second = controlledRenderTask();
    const tasks = [first, second];
    const pdfPage = createPdfPage(() => {
      const task = tasks.shift();
      if (!task) throw new Error("Unexpected extra render task.");
      return task.task;
    });
    const runtime = createPdfDocument({ 1: pdfPage.page });

    await mountViewer(runtime.document);
    expect(pdfPage.render).toHaveBeenCalledTimes(1);

    resizeViewer(rect(900, 650));
    await act(async () => observer().emit(900, 650));

    expect(first.cancel).toHaveBeenCalledTimes(1);
    expect(pdfPage.render).toHaveBeenCalledTimes(2);
    expect(container.querySelector('[data-testid="viewer-error"]')?.textContent).toBe("");
    expect(canvas().style.visibility).toBe("hidden");

    await act(async () => second.resolve());

    expect(canvas().style.visibility).toBe("visible");
    expect(container.textContent).not.toContain("Rendering page…");
    expect(container.querySelector('[data-testid="viewer-error"]')?.textContent).toBe("");
  });

  it("cancels pending rasters for zoom and Fit and only the latest successor reveals the page", async () => {
    const first = controlledRenderTask();
    const second = controlledRenderTask();
    const third = controlledRenderTask();
    const tasks = [first, second, third];
    const pdfPage = createPdfPage(() => {
      const task = tasks.shift();
      if (!task) throw new Error("Unexpected extra render task.");
      return task.task;
    });
    const runtime = createPdfDocument({ 1: pdfPage.page });
    let navigation: ViewerNavigationModel | null = null;
    const registerNavigation: ViewerNavigationRegistration = (next) => {
      navigation = next;
    };

    await mountViewer(runtime.document, { registerNavigation });
    expect(pdfPage.render).toHaveBeenCalledTimes(1);

    await act(async () => navigation?.onZoomIn());
    expect(first.cancel).toHaveBeenCalledTimes(1);
    expect(pdfPage.render).toHaveBeenCalledTimes(2);
    expect(pdfPage.cleanup).not.toHaveBeenCalled();

    await act(async () => navigation?.onFit());
    expect(second.cancel).toHaveBeenCalledTimes(1);
    expect(pdfPage.render).toHaveBeenCalledTimes(3);
    expect(pdfPage.cleanup).not.toHaveBeenCalled();
    expect(canvas().style.visibility).toBe("hidden");

    await act(async () => third.resolve());

    expect(canvas().style.visibility).toBe("visible");
    expect(container.querySelector('[data-testid="viewer-error"]')?.textContent).toBe("");
    expect(pdfPage.cleanup).not.toHaveBeenCalled();
  });

  it("ignores a stale completion after replacing the document and page while rendering", async () => {
    const stale = controlledRenderTask(false);
    const current = controlledRenderTask();
    const firstPage = createPdfPage(() => stale.task);
    const secondPage = createPdfPage(() => current.task);
    const firstDocument = createPdfDocument({ 1: firstPage.page });
    const secondDocument = createPdfDocument({ 1: createPdfPage().page, 2: secondPage.page });

    await mountViewer(firstDocument.document);
    expect(firstPage.render).toHaveBeenCalledTimes(1);

    await act(async () => {
      root.render(<ViewerHarness document={secondDocument.document} page={createPageState(2)} />);
    });

    expect(stale.cancel).toHaveBeenCalledTimes(1);
    expect(secondDocument.getPage).toHaveBeenCalledWith(2);
    expect(secondPage.render).toHaveBeenCalledTimes(1);

    await act(async () => stale.resolve());
    expect(drawImage).not.toHaveBeenCalled();
    expect(canvas(2).style.visibility).toBe("hidden");
    expect(firstPage.cleanup).not.toHaveBeenCalled();

    await act(async () => current.resolve());

    expect(drawImage).toHaveBeenCalledTimes(1);
    expect(canvas(2).style.visibility).toBe("visible");
  });

  it("keeps intentional RenderingCancelledException silent when an invalidation has a successor", async () => {
    const cancelled = controlledRenderTask();
    const successor = controlledRenderTask();
    const tasks = [cancelled, successor];
    const pdfPage = createPdfPage(() => {
      const task = tasks.shift();
      if (!task) throw new Error("Unexpected extra render task.");
      return task.task;
    });
    const runtime = createPdfDocument({ 1: pdfPage.page });

    await mountViewer(runtime.document);
    resizeViewer(rect(950, 675));
    await act(async () => observer().emit(950, 675));

    expect(cancelled.cancel).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[data-testid="viewer-error"]')?.textContent).toBe("");

    await act(async () => successor.resolve());

    expect(canvas().style.visibility).toBe("visible");
    expect(container.querySelector('[data-testid="viewer-error"]')?.textContent).toBe("");
  });

  it("surfaces a genuine current render failure instead of marking the canvas ready", async () => {
    const failed = controlledRenderTask(false);
    const pdfPage = createPdfPage(() => failed.task);
    const runtime = createPdfDocument({ 1: pdfPage.page });
    const consoleError = vi.spyOn(console, "error").mockImplementation(noop);

    await mountViewer(runtime.document);
    await act(async () => failed.reject(new Error("Raster failed")));

    expect(consoleError).toHaveBeenCalled();
    expect(container.querySelector('[data-testid="viewer-error"]')?.textContent).toBe(
      "This PDF page could not be rendered.",
    );
    expect(canvas().style.visibility).toBe("hidden");
    expect(container.textContent).toContain("Rendering page…");
  });

  it("converges to a visible current page under StrictMode effect replay", async () => {
    const pdfPage = createPdfPage();
    const runtime = createPdfDocument({ 1: pdfPage.page });

    await mountViewer(runtime.document, { strict: true });

    expect(runtime.getPage).toHaveBeenCalled();
    expect(pdfPage.render).toHaveBeenCalled();
    expect(canvas().style.visibility).toBe("visible");
    expect(container.textContent).not.toContain("Rendering page…");
  });
});
