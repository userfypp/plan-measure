/* @vitest-environment jsdom */

import type { PDFPageProxy } from "pdfjs-dist";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_RASTER_PIXELS, chooseRasterScale, renderPageGray, rgbaToGray } from "./pageRaster";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("chooseRasterScale", () => {
  it("renders a small symbol up to 40 pixels, capped at 4x", () => {
    expect(chooseRasterScale(20, 600, 800)).toBe(2);
    expect(chooseRasterScale(5, 600, 800)).toBe(4);
  });

  it("keeps a large symbol at 1x", () => {
    expect(chooseRasterScale(100, 600, 800)).toBe(1);
    expect(chooseRasterScale(0, 600, 800)).toBe(1);
  });

  it("shrinks the scale so a big page stays within the pixel budget", () => {
    const scale = chooseRasterScale(5, 3000, 2000);
    expect(scale).toBeLessThan(4);
    expect(3000 * 2000 * scale * scale).toBeLessThanOrEqual(MAX_RASTER_PIXELS + 1);
  });
});

describe("rgbaToGray", () => {
  it("weights channels and composites transparency over white", () => {
    const rgba = new Uint8ClampedArray([
      0, 0, 0, 255, 255, 255, 255, 255, 255, 0, 0, 255, 0, 0, 0, 0,
    ]);
    const out = new Uint8Array(5);
    rgbaToGray(rgba, out, 1);
    expect(Array.from(out)).toEqual([0, 0, 255, (255 * 77) >> 8, 255]);
  });
});

describe("renderPageGray", () => {
  function mockCanvasFactory(
    getImageData: (x: number, y: number, w: number, h: number) => { data: Uint8ClampedArray },
  ) {
    const canvas = document.createElement("canvas");
    const fillRect = vi.fn();
    const ctx = {
      fillStyle: "",
      fillRect,
      getImageData: vi.fn(getImageData),
    } as unknown as CanvasRenderingContext2D;
    vi.spyOn(canvas, "getContext").mockReturnValue(ctx);
    const originalCreate = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation((tagName: string) =>
      tagName === "canvas" ? canvas : originalCreate(tagName),
    );
    return { canvas, ctx, fillRect };
  }

  it("passes rotation to getViewport, reads 256-row bands, and zeroes canvas dimensions in finally", async () => {
    const { canvas, ctx } = mockCanvasFactory((_x, y, w, h) => {
      const data = new Uint8ClampedArray(w * h * 4);
      const value = y === 0 ? 10 : 200;
      for (let i = 0; i < w * h; i += 1) {
        const at = i * 4;
        data[at] = value;
        data[at + 1] = value;
        data[at + 2] = value;
        data[at + 3] = 255;
      }
      return { data };
    });

    const getViewport = vi.fn(() => ({ width: 3, height: 300 }));
    const cancel = vi.fn();
    const render = vi.fn(() => ({ promise: Promise.resolve(), cancel }));
    const pdfPage = { getViewport, render } as unknown as PDFPageProxy;
    const controller = new AbortController();
    const addSpy = vi.spyOn(controller.signal, "addEventListener");
    const removeSpy = vi.spyOn(controller.signal, "removeEventListener");

    const image = await renderPageGray(
      pdfPage,
      { width: 3, height: 300, rotation: 90 },
      2,
      controller.signal,
    );

    expect(getViewport).toHaveBeenCalledWith({ scale: 2, rotation: 90 });
    expect(ctx.getImageData).toHaveBeenNthCalledWith(1, 0, 0, 3, 256);
    expect(ctx.getImageData).toHaveBeenNthCalledWith(2, 0, 256, 3, 44);
    expect(image.width).toBe(3);
    expect(image.height).toBe(300);
    // (10*77 + 10*150 + 10*29) >> 8 = 2560 >> 8 = 10; (200*256) >> 8 = 200.
    expect(image.data[0]).toBe(10);
    expect(image.data[256 * 3 - 1]).toBe(10);
    expect(image.data[256 * 3]).toBe(200);
    expect(image.data[300 * 3 - 1]).toBe(200);

    expect(canvas.width).toBe(0);
    expect(canvas.height).toBe(0);
    expect(addSpy).toHaveBeenCalledTimes(1);
    expect(removeSpy).toHaveBeenCalledWith("abort", addSpy.mock.calls[0]![1]);
  });

  it("cancels the PDF render task on abort and always cleans up listener and canvas", async () => {
    const { canvas } = mockCanvasFactory(() => ({ data: new Uint8ClampedArray(16) }));
    const cancel = vi.fn();
    let rejectRender!: (err: Error) => void;
    const pdfPage = {
      getViewport: () => ({ width: 2, height: 2 }),
      render: () => ({
        promise: new Promise<void>((_resolve, reject) => {
          rejectRender = reject;
        }),
        cancel,
      }),
    } as unknown as PDFPageProxy;

    const controller = new AbortController();
    const removeSpy = vi.spyOn(controller.signal, "removeEventListener");

    const pending = renderPageGray(
      pdfPage,
      { width: 2, height: 2, rotation: 0 },
      1,
      controller.signal,
    );
    controller.abort();
    expect(cancel).toHaveBeenCalledOnce();
    rejectRender(new Error("Rendering cancelled"));

    await expect(pending).rejects.toThrow("Rendering cancelled");
    expect(removeSpy).toHaveBeenCalledTimes(1);
    expect(canvas.width).toBe(0);
    expect(canvas.height).toBe(0);
  });

  it("throws when 2D canvas context is unavailable", async () => {
    const canvas = document.createElement("canvas");
    vi.spyOn(canvas, "getContext").mockReturnValue(null);
    const originalCreate = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation((tagName: string) =>
      tagName === "canvas" ? canvas : originalCreate(tagName),
    );
    const pdfPage = {
      getViewport: () => ({ width: 10, height: 10 }),
      render: vi.fn(),
    } as unknown as PDFPageProxy;

    await expect(
      renderPageGray(
        pdfPage,
        { width: 10, height: 10, rotation: 0 },
        1,
        new AbortController().signal,
      ),
    ).rejects.toThrow("The page could not be rendered.");
  });

  it("keeps extreme-aspect-ratio pages within MAX_RASTER_PIXELS with non-blank output", async () => {
    const pageWidth = 20_000;
    const pageHeight = 300;
    const scale = chooseRasterScale(10, pageWidth, pageHeight);
    expect(scale).toBeGreaterThan(0);
    expect(pageWidth * scale * pageHeight * scale).toBeLessThanOrEqual(MAX_RASTER_PIXELS + 1);

    mockCanvasFactory((_x, _y, w, h) => {
      const data = new Uint8ClampedArray(w * h * 4);
      for (let i = 0; i < w * h; i += 1) {
        data[i * 4] = 80;
        data[i * 4 + 1] = 80;
        data[i * 4 + 2] = 80;
        data[i * 4 + 3] = 255;
      }
      return { data };
    });

    const pdfPage = {
      getViewport: ({ scale: s }: { scale: number }) => ({
        width: pageWidth * s,
        height: pageHeight * s,
      }),
      render: () => ({ promise: Promise.resolve(), cancel: vi.fn() }),
    } as unknown as PDFPageProxy;

    const image = await renderPageGray(
      pdfPage,
      { width: pageWidth, height: pageHeight, rotation: 0 },
      scale,
      new AbortController().signal,
    );
    expect(image.width).toBeGreaterThanOrEqual(1);
    expect(image.height).toBeGreaterThanOrEqual(1);
    expect(image.width * image.height).toBeLessThanOrEqual(MAX_RASTER_PIXELS + 10_000);
    expect(image.data.some((px) => px < 255)).toBe(true);
  });
});
