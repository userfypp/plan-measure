// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";
import type { PDFPageProxy, RenderTask } from "pdfjs-dist";
import type { LogicalPageBounds, ViewTransform } from "../../types/domain";
import {
  computeDetailRasterLayout,
  detailCoversViewport,
  renderDetailRaster,
  type DetailRaster,
} from "./pdfDetailRaster";

const A0: LogicalPageBounds = { width: 9933, height: 14043, rotation: 0 };
const A4: LogicalPageBounds = { width: 595, height: 842, rotation: 0 };
const VIEWER = { width: 1200, height: 800 };

describe("computeDetailRasterLayout", () => {
  it("returns null when the whole-page raster already hits the desired sharp scale", () => {
    const transform: ViewTransform = { zoom: 1, panX: 0, panY: 0 };
    expect(computeDetailRasterLayout(A4, transform, VIEWER, 2, "balanced")).toBeNull();
  });

  it("renders the visible window at full sharp scale on a zoomed A0 plan", () => {
    // At zoom 4 and DPR 2, desiredScale is 8; the whole A0 sheet caps around 0.34x,
    // while the visible viewport + 25% overscan (450 × 300 page units) easily fits at 8x.
    const transform: ViewTransform = { zoom: 4, panX: -12000, panY: -20000 };
    const layout = computeDetailRasterLayout(A0, transform, VIEWER, 2, "balanced");

    expect(layout).not.toBeNull();
    expect(layout!.rasterScale).toBeCloseTo(8, 3);
    expect(layout!.backingWidth * layout!.backingHeight).toBeLessThanOrEqual(16 * 1024 * 1024);
    expect(layout!.backingWidth).toBeLessThanOrEqual(8192);
    expect(layout!.backingHeight).toBeLessThanOrEqual(8192);
    // Covers visible page rect [3000..3300, 5000..5200] plus overscan.
    expect(layout!.pageX).toBeLessThan(3000);
    expect(layout!.pageY).toBeLessThan(5000);
    expect(layout!.pageX + layout!.pageWidth).toBeGreaterThan(3300);
    expect(layout!.pageY + layout!.pageHeight).toBeGreaterThan(5200);
  });

  it("clamps the window to page bounds and returns null when the page is offscreen", () => {
    const corner = computeDetailRasterLayout(
      A0,
      { zoom: 4, panX: 200, panY: 150 },
      VIEWER,
      2,
      "balanced",
    );
    expect(corner).not.toBeNull();
    expect(corner!.pageX).toBe(0);
    expect(corner!.pageY).toBe(0);
    expect(corner!.offsetX).toBe(0);
    expect(corner!.offsetY).toBe(0);

    const offscreen = computeDetailRasterLayout(
      A0,
      { zoom: 4, panX: 5000, panY: 5000 },
      VIEWER,
      2,
      "balanced",
    );
    expect(offscreen).toBeNull();
  });

  it("respects the pixel and dimension budgets even on huge viewports and extreme zoom", () => {
    const layout = computeDetailRasterLayout(
      A0,
      { zoom: 16, panX: -40000, panY: -40000 },
      { width: 3840, height: 2160 },
      2,
      "fast",
    );
    expect(layout).not.toBeNull();
    expect(layout!.backingWidth * layout!.backingHeight).toBeLessThanOrEqual(8 * 1024 * 1024);
    expect(layout!.backingWidth).toBeLessThanOrEqual(4096);
    expect(layout!.backingHeight).toBeLessThanOrEqual(4096);
  });
});

describe("detailCoversViewport", () => {
  it("reuses the existing detail raster for small pans inside the overscan margin", () => {
    const initial: ViewTransform = { zoom: 4, panX: -12000, panY: -20000 };
    const layout = computeDetailRasterLayout(A0, initial, VIEWER, 2, "balanced")!;
    const current: DetailRaster = {
      pageNumber: 1,
      rotation: 0,
      layout,
      canvas: document.createElement("canvas"),
    };

    // Small pan (100 screen px = 25 page units, inside the 75 page unit overscan).
    expect(
      detailCoversViewport(
        current,
        1,
        A0,
        { zoom: 4, panX: -12100, panY: -20050 },
        VIEWER,
        layout.rasterScale,
      ),
    ).toBe(true);
    // Large pan (500 screen px = 125 page units, past overscan) requires a fresh detail render.
    expect(
      detailCoversViewport(
        current,
        1,
        A0,
        { zoom: 4, panX: -12500, panY: -20000 },
        VIEWER,
        layout.rasterScale,
      ),
    ).toBe(false);
    // Zoom change requires a fresh detail render.
    expect(detailCoversViewport(current, 1, A0, initial, VIEWER, layout.rasterScale * 1.2)).toBe(
      false,
    );
    // Page change requires a fresh detail render.
    expect(detailCoversViewport(current, 2, A0, initial, VIEWER, layout.rasterScale)).toBe(false);
  });
});

describe("renderDetailRaster", () => {
  it("passes the pixel-aligned offset transform to PDFPageProxy.render", () => {
    const getContext = vi
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockReturnValue({} as CanvasRenderingContext2D);
    const renderTask = { promise: Promise.resolve(), cancel: vi.fn() } as unknown as RenderTask;
    const render = vi.fn(() => renderTask);
    const getViewport = vi.fn(({ scale, rotation }: { scale: number; rotation: number }) => ({
      width: A0.width * scale,
      height: A0.height * scale,
      rotation,
    }));
    const pdfPage = { getViewport, render } as unknown as PDFPageProxy;
    const layout = computeDetailRasterLayout(
      A0,
      { zoom: 4, panX: -12000, panY: -20000 },
      VIEWER,
      2,
      "balanced",
    )!;

    const result = renderDetailRaster(pdfPage, A0, layout);

    expect(result).not.toBeNull();
    expect(result!.canvas.width).toBe(layout.backingWidth);
    expect(result!.canvas.height).toBe(layout.backingHeight);
    expect(getViewport).toHaveBeenCalledWith({ scale: layout.rasterScale, rotation: 0 });
    expect(render).toHaveBeenCalledWith(
      expect.objectContaining({
        canvas: result!.canvas,
        transform: [1, 0, 0, 1, -layout.offsetX, -layout.offsetY],
      }),
    );
    getContext.mockRestore();
  });
});
