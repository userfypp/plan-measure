import type { PDFPageProxy } from "pdfjs-dist";
import { useSyncExternalStore } from "react";
import type { LoadedPdf } from "../../services/pdf";
import { PdfUserError, validatePdfFile } from "../../services/pdfValidation";
import type { LogicalPageBounds, Point } from "../../types/domain";
import { logicalPageBoundsFromViewport } from "../../utils/coordinates";
import { chooseRasterScale, renderPageGray } from "../symbolCount/pageRaster";
import type { GrayImage } from "../symbolCount/templateMatch";
import type { PlanDiffImage, PlanDiffPalette, Rgb } from "./planDiff";
import { createPlanDiff, type CreatePlanDiff } from "./planDiffWorkerClient";

export type PlanComparePhase = "idle" | "loading" | "ready" | "error";
/** Which click of "Align" is expected next, if it is on. */
export type PlanCompareAlign = "off" | "other" | "current";

export const PLAN_COMPARE_PAGE_PROBLEM = "The pages could not be compared.";
export const PLAN_COMPARE_OPEN_PROBLEM =
  "The PDF could not be loaded. Check the file and try again.";
/** The raster is as fine as a 20-unit feature allows within the pixel budget. */
const DETAIL_FEATURE_SIZE = 20;

export interface PlanCompareResult extends PlanDiffImage {
  /** Page of the current version it shows. */
  pageNumber: number;
  /** Raster pixels per page unit. */
  scale: number;
}

export interface PlanCompareState {
  phase: PlanComparePhase;
  fileName: string | null;
  /** Pages of the other PDF. */
  pageCount: number;
  /** Page of the other PDF shown. */
  otherPage: number;
  /** Where the other version is moved to, in page units. */
  offset: Point;
  align: PlanCompareAlign;
  message: string | null;
  mismatch: { base: LogicalPageBounds; other: LogicalPageBounds } | null;
  fitWidth: boolean;
  result: PlanCompareResult | null;
}

export interface PlanCompareCurrentPage {
  pdfPage: PDFPageProxy;
  bounds: LogicalPageBounds;
  pageNumber: number;
}

const NO_OFFSET: Point = { x: 0, y: 0 };

const INITIAL_STATE: PlanCompareState = {
  phase: "idle",
  fileName: null,
  pageCount: 0,
  otherPage: 1,
  offset: NO_OFFSET,
  align: "off",
  message: null,
  mismatch: null,
  fitWidth: false,
  result: null,
};

export interface PlanCompareDependencies {
  loadPdf: (file: File, signal: AbortSignal) => Promise<LoadedPdf>;
  createDiff: CreatePlanDiff;
  renderGray: typeof renderPageGray;
}

const defaultDependencies: PlanCompareDependencies = {
  loadPdf: async (file, signal) =>
    (await import("../../app/openPdf")).openPdf(file, file.name, signal),
  createDiff: createPlanDiff,
  renderGray: renderPageGray,
};

function sameRgb(a: Rgb, b: Rgb): boolean {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
}

function samePalette(a: PlanDiffPalette | null, b: PlanDiffPalette | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    sameRgb(a.paper, b.paper) &&
    sameRgb(a.common, b.common) &&
    sameRgb(a.added, b.added) &&
    sameRgb(a.removed, b.removed)
  );
}

function sameBounds(a: LogicalPageBounds, b: LogicalPageBounds): boolean {
  return a.width === b.width && a.height === b.height && a.rotation === b.rotation;
}

/** The page of the other PDF a page of the plan is compared with by default. */
export function defaultOtherPage(pageNumber: number, pageCount: number): number {
  return Math.min(Math.max(pageNumber, 1), Math.max(pageCount, 1));
}

export function createPlanCompareSession(dependencies: Partial<PlanCompareDependencies> = {}) {
  const { loadPdf, createDiff, renderGray } = { ...defaultDependencies, ...dependencies };
  let state = INITIAL_STATE;
  let other: LoadedPdf | null = null;
  let current: PlanCompareCurrentPage | null = null;
  let palette: PlanDiffPalette | null = null;
  let diff: ReturnType<CreatePlanDiff> | null = null;
  let scale = 1;
  let controller: AbortController | null = null;
  let opening: AbortController | null = null;
  let openGeneration = 0;
  let alignReference: Point | null = null;
  let renderedFor: {
    pdfPage: PDFPageProxy;
    bounds: LogicalPageBounds;
    pageNumber: number;
  } | null = null;
  let lastPalette: PlanDiffPalette | null = null;
  const listeners = new Set<() => void>();

  function set(patch: Partial<PlanCompareState>) {
    state = { ...state, ...patch };
    for (const listener of [...listeners]) listener();
  }

  function endDiff() {
    controller?.abort();
    controller = null;
    diff?.terminate();
    diff = null;
  }

  function fail(message: string) {
    endDiff();
    renderedFor = null;
    set({ phase: "error", message, result: null, align: "off" });
  }

  function requestDiff() {
    if (!diff || !palette) return;
    diff.diff(Math.round(state.offset.x * scale), Math.round(state.offset.y * scale), palette);
  }

  /** Renders both pages and starts the comparison; later changes of alignment reuse the renders. */
  async function start(fitWidth = false) {
    if (!other || !current || !palette) return;
    endDiff();
    const job = new AbortController();
    controller = job;
    const { pdfPage, bounds, pageNumber } = current;
    renderedFor = { pdfPage, bounds, pageNumber };
    lastPalette = palette;
    const document = other.document;
    const otherPage = state.otherPage;
    // A half-finished alignment belongs to the pages it started on; the offset is kept.
    alignReference = null;
    set({ phase: "loading", message: null, result: null, align: "off", mismatch: null, fitWidth });
    try {
      const otherPdfPage = await document.getPage(otherPage);
      try {
        if (job.signal.aborted) return;
        const otherBounds = logicalPageBoundsFromViewport(otherPdfPage.getViewport({ scale: 1 }));
        const differs =
          Math.abs(bounds.width - otherBounds.width) > bounds.width * 0.01 ||
          Math.abs(bounds.height - otherBounds.height) > bounds.height * 0.01;
        const mismatch = differs ? { base: bounds, other: otherBounds } : null;
        const factor =
          fitWidth && bounds.width > 0 && otherBounds.width > 0
            ? bounds.width / otherBounds.width
            : 1;
        // Both rasters must fit the pixel budget at the same effective resolution.
        scale = Math.min(
          chooseRasterScale(DETAIL_FEATURE_SIZE, bounds.width, bounds.height),
          chooseRasterScale(
            DETAIL_FEATURE_SIZE,
            otherBounds.width * factor,
            otherBounds.height * factor,
          ),
        );
        const now: GrayImage = await renderGray(pdfPage, bounds, scale, job.signal);
        if (job.signal.aborted) return;
        const before: GrayImage = await renderGray(
          otherPdfPage,
          otherBounds,
          scale * factor,
          job.signal,
        );
        if (job.signal.aborted) return;
        diff = createDiff(now, before, {
          onResult: (image) => {
            if (job.signal.aborted) return;
            set({
              phase: "ready",
              message: null,
              mismatch,
              result: { ...image, pageNumber, scale },
            });
          },
          onError: (message) => {
            if (!job.signal.aborted) fail(message);
          },
        });
        requestDiff();
      } finally {
        // The decoded page is large and no longer needed once both rasters exist.
        otherPdfPage.cleanup();
      }
    } catch {
      if (!job.signal.aborted) fail(PLAN_COMPARE_PAGE_PROBLEM);
    }
  }

  /** Drops the other PDF and the worker; what the page gave (page, colours) stays. */
  function release() {
    opening?.abort();
    opening = null;
    openGeneration += 1;
    endDiff();
    renderedFor = null;
    lastPalette = null;
    const loaded = other;
    other = null;
    void loaded?.loadingTask.destroy().catch(() => undefined);
    alignReference = null;
  }

  function toInitial() {
    if (state === INITIAL_STATE) return;
    state = INITIAL_STATE;
    for (const listener of [...listeners]) listener();
  }

  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** Back to the first state; drops the other PDF and the worker but keeps the page and colours. */
    close() {
      release();
      toInitial();
    },
    /**
     * Forgets the page and colours, as the overlay unmounts. The other PDF and its loading stay:
     * the bar owns them, and a remount (StrictMode, a page change) must not cancel the comparison.
     */
    forgetPage() {
      current = null;
      palette = null;
    },
    /** Loads the other version; it is only kept in memory. */
    async open(file: File) {
      release();
      const generation = openGeneration;
      state = { ...INITIAL_STATE, phase: "loading", fileName: file.name };
      for (const listener of [...listeners]) listener();
      try {
        validatePdfFile(file);
        opening = new AbortController();
        const loaded = await loadPdf(file, opening.signal);
        if (generation !== openGeneration) {
          void loaded.loadingTask.destroy().catch(() => undefined);
          return;
        }
        other = loaded;
        const pageCount = loaded.document.numPages;
        set({ pageCount, otherPage: defaultOtherPage(current?.pageNumber ?? 1, pageCount) });
        void start();
      } catch (error) {
        if (generation !== openGeneration) return;
        if (error instanceof DOMException && error.name === "AbortError") {
          toInitial();
          return;
        }
        set({
          phase: "error",
          message: error instanceof PdfUserError ? error.message : PLAN_COMPARE_OPEN_PROBLEM,
        });
      }
    },
    /** The page of the plan on screen; the other page follows its number. */
    setCurrentPage(page: PlanCompareCurrentPage) {
      const changed =
        current?.pageNumber !== page.pageNumber ||
        current?.pdfPage !== page.pdfPage ||
        (current ? !sameBounds(current.bounds, page.bounds) : false);
      current = page;
      if (!changed) return;
      if (
        renderedFor &&
        (diff || controller) &&
        renderedFor.pageNumber === page.pageNumber &&
        renderedFor.pdfPage === page.pdfPage &&
        sameBounds(renderedFor.bounds, page.bounds)
      ) {
        return;
      }
      if (other) set({ otherPage: defaultOtherPage(page.pageNumber, state.pageCount) });
      void start();
    },
    /** The paper and ink colours for the active theme. */
    setPalette(next: PlanDiffPalette) {
      const paletteChanged = !samePalette(lastPalette ?? palette, next);
      palette = next;
      if (diff) {
        if (paletteChanged) {
          lastPalette = next;
          requestDiff();
        }
        return;
      }
      if (!controller) void start();
    },
    selectPage(otherPage: number) {
      if (!other || otherPage === state.otherPage) return;
      if (otherPage < 1 || otherPage > state.pageCount) return;
      set({ otherPage });
      void start();
    },
    toggleFitWidth() {
      if (!state.mismatch || state.phase !== "ready") return;
      set({ offset: NO_OFFSET });
      void start(!state.fitWidth);
    },
    /** Asks for the two clicks that move the other version onto this one. */
    beginAlign() {
      if (state.phase !== "ready") return;
      alignReference = null;
      set({ align: "other" });
    },
    cancelAlign() {
      alignReference = null;
      if (state.align !== "off") set({ align: "off" });
    },
    /** A click on the page, in page units, while aligning. */
    pickAlignPoint(point: Point) {
      if (state.align === "other") {
        alignReference = point;
        set({ align: "current" });
        return;
      }
      if (state.align !== "current" || !alignReference) return;
      const offset = {
        x: state.offset.x + point.x - alignReference.x,
        y: state.offset.y + point.y - alignReference.y,
      };
      alignReference = null;
      set({ align: "off", offset });
      requestDiff();
    },
    resetAlignment() {
      alignReference = null;
      if (state.offset === NO_OFFSET && state.align === "off") return;
      set({ align: "off", offset: NO_OFFSET });
      requestDiff();
    },
  };
}

export type PlanCompareSession = ReturnType<typeof createPlanCompareSession>;

export const planCompareSession = createPlanCompareSession();

export function usePlanCompareState(session: PlanCompareSession = planCompareSession) {
  return useSyncExternalStore(session.subscribe, session.getState, session.getState);
}
