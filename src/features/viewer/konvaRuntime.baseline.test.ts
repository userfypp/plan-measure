// @vitest-environment jsdom
import { expect, it, vi } from "vitest";

it("caches independent copies of M per font, not label strings, and invalidates on font load", async () => {
  const fonts = new EventTarget();
  const original = Object.getOwnPropertyDescriptor(document, "fonts");
  Object.defineProperty(document, "fonts", { value: fonts, configurable: true });
  try {
    let width = 8;
    const measureText = vi.fn((text: string) => ({ width: text.length * width }));
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      save() {},
      restore() {},
      measureText,
    } as unknown as CanvasRenderingContext2D);
    // The font listener is installed once, when the runtime patches Konva.
    const { default: Konva } = await import("konva");
    vi.spyOn(Konva.Util, "isCanvasFarblingActive").mockReturnValue(false);
    const a = new Konva.Text({ fontSize: 12 });
    const b = new Konva.Text({ fontSize: 12 });
    fonts.dispatchEvent(new Event("loadingdone"));
    measureText.mockClear();
    const first = a.measureSize("M");
    first.width = 0;
    expect(b.measureSize("M").width).toBe(8);
    expect(measureText).toHaveBeenCalledExactlyOnceWith("M");
    width = 10;
    expect(a.measureSize("mm").width).toBe(20);
    width = 12;
    expect(a.measureSize("mm").width).toBe(24);
    b.fontSize(18);
    expect(b.measureSize("M").width).toBe(12);
    expect(a.measureSize("M").width).toBe(8);
    fonts.dispatchEvent(new Event("loadingdone"));
    expect(a.measureSize("M").width).toBe(12);
    for (let i = 1; i <= 257; i++) a.fontSize(100 + i);
    width = 16;
    b.fontSize(12);
    expect(b.measureSize("M").width).toBe(16);
  } finally {
    if (original) Object.defineProperty(document, "fonts", original);
    else Reflect.deleteProperty(document, "fonts");
  }
});
