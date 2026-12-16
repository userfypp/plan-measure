// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { copyRasterToCanvas, panCachePixelRatio } from "./pdfViewerRaster";

describe("whole-page pan cache", () => {
  const ratio = (width: number, height: number, zoom = 4, dpr = 2) =>
    panCachePixelRatio({ width, height, rotation: 0 }, zoom, dpr);

  it("uses the physical zoom unless constrained by total pixels or a long edge", () => {
    expect(ratio(100, 100)).toBe(8);
    expect(ratio(100, 100, 0.5, 0.75)).toBe(0.5);
    expect(ratio(1023.1, 1023.1)).toBe(2); // ceil both sides before budgeting 4 Mi pixels
    expect(ratio(128, 8192)).toBe(0.5);
    expect(ratio(8192, 128)).toBe(0.5);
  });

  it("rejects degenerate, nonfinite and subpixel cache surfaces", () => {
    expect(ratio(0, 100)).toBeNull();
    expect(ratio(Infinity, 100)).toBeNull();
    expect(ratio(100, 100, NaN)).toBeNull();
    expect(ratio(8192, 1)).toBeNull();
    expect(ratio(1, 8192)).toBeNull();
  });
});

describe("copyRasterToCanvas", () => {
  it("keeps the previous surface intact without a context, then copies once at native size", () => {
    const source = document.createElement("canvas");
    source.width = 640;
    source.height = 480;
    const target = document.createElement("canvas");
    const context = vi.spyOn(target, "getContext").mockReturnValueOnce(null);
    expect(copyRasterToCanvas(source, target)).toBe(false);
    expect([target.width, target.height]).toEqual([300, 150]);

    const drawImage = vi.fn(() => {
      expect([target.width, target.height]).toEqual([640, 480]);
    });
    context.mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D);
    expect(copyRasterToCanvas(source, target)).toBe(true);
    expect(context).toHaveBeenLastCalledWith("2d", { alpha: false });
    expect(drawImage).toHaveBeenCalledExactlyOnceWith(source, 0, 0);

    const resetWidth = vi.spyOn(target, "width", "set");
    const resetHeight = vi.spyOn(target, "height", "set");
    expect(copyRasterToCanvas(source, target)).toBe(true);
    expect(drawImage).toHaveBeenCalledTimes(2);
    expect(resetWidth).not.toHaveBeenCalled();
    expect(resetHeight).not.toHaveBeenCalled();
  });
});
