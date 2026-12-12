/* @vitest-environment jsdom */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ThemeProvider } from "../../app/themeState";
import { stubMatchMedia } from "../../test/domTestUtils";
import type { LoadedPageData } from "../viewer/pdfViewerRaster";
import { PlanCompareOverlay } from "./PlanCompareOverlay";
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
});
