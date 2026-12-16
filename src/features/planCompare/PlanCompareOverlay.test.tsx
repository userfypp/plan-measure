/* @vitest-environment jsdom */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ThemeProvider, useTheme, type ThemePreference } from "../../app/themeState";
import { stubMatchMedia } from "../../test/domTestUtils";
import type { LoadedPageData } from "../viewer/pdfViewerRaster";
import { PlanCompareOverlay, readPalette } from "./PlanCompareOverlay";
import { planCompareSession } from "./planCompareSession";
import { getPlanCompare, startPlanCompare, stopPlanCompare } from "./planCompareStore";

const mocks = vi.hoisted(() => ({
  renderPageGray: vi.fn(),
  createPlanDiff: vi.fn(),
  loadPdf: vi.fn(),
}));

vi.mock("../symbolCount/pageRaster", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../symbolCount/pageRaster")>()),
  renderPageGray: mocks.renderPageGray,
}));

vi.mock("./planDiffWorkerClient", () => ({
  createPlanDiff: mocks.createPlanDiff,
}));

vi.mock("../../services/pdf", () => ({
  loadPdf: mocks.loadPdf,
}));

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  stubMatchMedia();
  mocks.renderPageGray.mockReset();
  mocks.createPlanDiff.mockReset();
  mocks.loadPdf.mockReset();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  vi.stubGlobal(
    "ImageData",
    class MockImageData {
      constructor(
        readonly data: Uint8ClampedArray,
        readonly width: number,
        readonly height: number,
      ) {}
    },
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    putImageData: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  planCompareSession.close();
  stopPlanCompare();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("PlanCompareOverlay", () => {
  it("keeps the computed diff when unmounted and remounted on the same page", async () => {
    const diff = vi.fn();
    const terminate = vi.fn();
    mocks.renderPageGray.mockResolvedValue({
      data: new Uint8Array(4),
      width: 2,
      height: 2,
    });
    mocks.createPlanDiff.mockImplementation((_now, _before, callbacks) => {
      diff.mockImplementation(() => {
        callbacks.onResult({
          width: 2,
          height: 2,
          rgba: new Uint8ClampedArray(16),
        });
      });
      return { diff, terminate };
    });
    mocks.loadPdf.mockResolvedValue({
      document: {
        numPages: 1,
        getPage: async () => ({
          pageNumber: 1,
          getViewport: () => ({ width: 100, height: 50, rotation: 0 }),
          cleanup: () => undefined,
        }),
      },
      loadingTask: { destroy: async () => undefined },
    });

    const data: LoadedPageData = {
      document: {} as PDFDocumentProxy,
      pageNumber: 1,
      pdfPage: {} as PDFPageProxy,
      bounds: { width: 100, height: 50, rotation: 0 },
    };
    const transform = { panX: 0, panY: 0, zoom: 1 };

    await act(async () => {
      await planCompareSession.open(new File(["%PDF"], "rev-b.pdf", { type: "application/pdf" }));
    });
    await act(async () => {
      root.render(
        <ThemeProvider>
          <PlanCompareOverlay data={data} transform={transform} />
        </ThemeProvider>,
      );
      await Promise.resolve();
    });

    expect(mocks.renderPageGray).toHaveBeenCalledTimes(2);
    expect(mocks.createPlanDiff).toHaveBeenCalledTimes(1);
    expect(diff).toHaveBeenCalledTimes(1);

    // Transient unmount (e.g. layout change / StrictMode) and remount on the same page.
    act(() => {
      root.render(<ThemeProvider>{null}</ThemeProvider>);
    });
    await act(async () => {
      root.render(
        <ThemeProvider>
          <PlanCompareOverlay data={data} transform={transform} />
        </ThemeProvider>,
      );
      await Promise.resolve();
    });

    expect(mocks.renderPageGray).toHaveBeenCalledTimes(2);
    expect(mocks.createPlanDiff).toHaveBeenCalledTimes(1);
    expect(diff).toHaveBeenCalledTimes(1);
    expect(terminate).not.toHaveBeenCalled();
  });

  it("stops plan compare when the document changes", () => {
    const doc1 = {} as PDFDocumentProxy;
    const doc2 = {} as PDFDocumentProxy;
    const data: LoadedPageData = {
      document: doc1,
      pageNumber: 1,
      pdfPage: {} as PDFPageProxy,
      bounds: { width: 100, height: 50, rotation: 0 },
    };
    const transform = { panX: 0, panY: 0, zoom: 1 };

    startPlanCompare(new File(["%PDF"], "rev-b.pdf", { type: "application/pdf" }));
    expect(getPlanCompare().active).toBe(true);

    act(() => {
      root.render(
        <ThemeProvider>
          <PlanCompareOverlay data={data} transform={transform} />
        </ThemeProvider>,
      );
    });
    expect(getPlanCompare().active).toBe(true);

    act(() => {
      root.render(
        <ThemeProvider>
          <PlanCompareOverlay data={{ ...data, document: doc2 }} transform={transform} />
        </ThemeProvider>,
      );
    });
    expect(getPlanCompare().active).toBe(false);
  });

  it("falls back to black for invalid CSS tokens in readPalette and updates palette on theme change", () => {
    vi.spyOn(window, "getComputedStyle").mockReturnValue({
      getPropertyValue: (token: string) =>
        token === "--color-surface-panel" ? "#ffffff" : "invalid-token",
    } as CSSStyleDeclaration);

    expect(readPalette()).toEqual({
      paper: [255, 255, 255],
      common: [0, 0, 0],
      added: [0, 0, 0],
      removed: [0, 0, 0],
    });

    const setPaletteSpy = vi.spyOn(planCompareSession, "setPalette");
    let setTheme!: (pref: ThemePreference) => void;
    function ThemeHarness({ data }: { data: LoadedPageData }) {
      setTheme = useTheme().setPreference;
      return <PlanCompareOverlay data={data} transform={{ panX: 0, panY: 0, zoom: 1 }} />;
    }
    const data: LoadedPageData = {
      document: {} as PDFDocumentProxy,
      pageNumber: 1,
      pdfPage: {} as PDFPageProxy,
      bounds: { width: 100, height: 50, rotation: 0 },
    };

    act(() => {
      root.render(
        <ThemeProvider>
          <ThemeHarness data={data} />
        </ThemeProvider>,
      );
    });
    expect(setPaletteSpy).toHaveBeenCalledTimes(1);

    act(() => setTheme("dark"));
    expect(setPaletteSpy).toHaveBeenCalledTimes(2);
  });

  it("applies zoom/result.scale CSS transform on matching page, hides other-page results, and forgets page on unmount", async () => {
    const putImageData = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      putImageData,
    } as unknown as CanvasRenderingContext2D);
    mocks.renderPageGray.mockResolvedValue({
      data: new Uint8Array(4),
      width: 2,
      height: 2,
    });
    mocks.createPlanDiff.mockImplementation((_now, _before, callbacks) => ({
      diff: () => callbacks.onResult({ width: 2, height: 2, rgba: new Uint8ClampedArray(16) }),
      terminate: vi.fn(),
    }));
    mocks.loadPdf.mockResolvedValue({
      document: {
        numPages: 2,
        getPage: async () => ({
          pageNumber: 1,
          getViewport: () => ({ width: 100, height: 50, rotation: 0 }),
          cleanup: () => undefined,
        }),
      },
      loadingTask: { destroy: async () => undefined },
    });

    const data: LoadedPageData = {
      document: {} as PDFDocumentProxy,
      pageNumber: 1,
      pdfPage: {} as PDFPageProxy,
      bounds: { width: 100, height: 50, rotation: 0 },
    };

    await act(async () => {
      await planCompareSession.open(new File(["%PDF"], "rev-b.pdf", { type: "application/pdf" }));
    });
    await act(async () => {
      root.render(
        <ThemeProvider>
          <PlanCompareOverlay data={data} transform={{ panX: 12, panY: -8, zoom: 2.5 }} />
        </ThemeProvider>,
      );
      await Promise.resolve();
    });

    const resultScale = planCompareSession.getState().result!.scale;
    const canvas = container.querySelector("canvas")!;
    expect(canvas.hidden).toBe(false);
    expect(canvas.style.transform).toBe(`translate(12px, -8px) scale(${2.5 / resultScale})`);
    expect(putImageData).toHaveBeenCalledTimes(1);

    // Keep page-1 result intact while rendering for page 2 to verify page mismatch guard.
    putImageData.mockClear();
    vi.spyOn(planCompareSession, "setCurrentPage").mockImplementation(() => {});
    act(() => {
      root.render(
        <ThemeProvider>
          <PlanCompareOverlay
            data={{ ...data, pageNumber: 2 }}
            transform={{ panX: 12, panY: -8, zoom: 2.5 }}
          />
        </ThemeProvider>,
      );
    });
    expect(canvas.hidden).toBe(true);
    expect(putImageData).not.toHaveBeenCalled();

    const forgetPageSpy = vi.spyOn(planCompareSession, "forgetPage");
    act(() => root.unmount());
    expect(forgetPageSpy).toHaveBeenCalledOnce();
    root = createRoot(container);
  });

  it("forwards align clicks in page coordinates while ignoring [data-keyboard-controls] clicks", async () => {
    mocks.renderPageGray.mockResolvedValue({
      data: new Uint8Array(4),
      width: 2,
      height: 2,
    });
    mocks.createPlanDiff.mockImplementation((_now, _before, callbacks) => ({
      diff: () => callbacks.onResult({ width: 2, height: 2, rgba: new Uint8ClampedArray(16) }),
      terminate: vi.fn(),
    }));
    mocks.loadPdf.mockResolvedValue({
      document: {
        numPages: 1,
        getPage: async () => ({
          pageNumber: 1,
          getViewport: () => ({ width: 100, height: 50, rotation: 0 }),
          cleanup: () => undefined,
        }),
      },
      loadingTask: { destroy: async () => undefined },
    });

    const data: LoadedPageData = {
      document: {} as PDFDocumentProxy,
      pageNumber: 1,
      pdfPage: {} as PDFPageProxy,
      bounds: { width: 100, height: 50, rotation: 0 },
    };
    let host!: HTMLDivElement;

    await act(async () => {
      await planCompareSession.open(new File(["%PDF"], "rev-b.pdf", { type: "application/pdf" }));
    });
    await act(async () => {
      root.render(
        <ThemeProvider>
          <div
            ref={(el) => {
              if (el) host = el;
            }}
          >
            <PlanCompareOverlay data={data} transform={{ panX: 5, panY: 5, zoom: 2 }} />
            <div data-keyboard-controls>
              <button type="button">Controls</button>
            </div>
          </div>
        </ThemeProvider>,
      );
      await Promise.resolve();
    });

    act(() => planCompareSession.beginAlign());
    const pickSpy = vi.spyOn(planCompareSession, "pickAlignPoint");

    const controlBtn = host.querySelector("button")!;
    const controlClick = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      clientX: 45,
      clientY: 25,
    });
    const controlStop = vi.spyOn(controlClick, "stopPropagation");
    act(() => controlBtn.dispatchEvent(controlClick));
    expect(pickSpy).not.toHaveBeenCalled();
    expect(controlStop).not.toHaveBeenCalled();

    const pageClick = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      clientX: 45,
      clientY: 25,
    });
    const pageStop = vi.spyOn(pageClick, "stopPropagation");
    act(() => host.dispatchEvent(pageClick));
    expect(pageClick.defaultPrevented).toBe(true);
    expect(pageStop).toHaveBeenCalledOnce();
    expect(pickSpy).toHaveBeenCalledWith({ x: 20, y: 10 });
  });
});
