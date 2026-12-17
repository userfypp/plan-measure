import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from "pdfjs-dist";
import { LruRenderCache } from "../viewer/renderCache";
import {
  mainPdfBusy,
  mainPdfPage,
  mainPdfRaster,
  mainPdfRenderMs,
  subscribePdfPriority,
} from "../viewer/pdfRenderPriority";
import {
  reclaimThumbnails,
  releaseRetainedThumbnails,
  retainedThumbnails,
  retainThumbnails,
} from "./thumbnailRetention";

export const THUMBNAIL_WIDTH = 144;
export const THUMBNAIL_HEIGHT = 104;
export const THUMBNAIL_MAX_DPR = 1.5;
export const MAX_THUMBNAILS = 32;
export const MAX_THUMBNAIL_PIXELS =
  THUMBNAIL_WIDTH * THUMBNAIL_HEIGHT * THUMBNAIL_MAX_DPR ** 2 * 24;
export const MAX_THUMBNAIL_WINDOW = Math.floor(
  MAX_THUMBNAIL_PIXELS / (THUMBNAIL_WIDTH * THUMBNAIL_HEIGHT * THUMBNAIL_MAX_DPR ** 2),
);

// Decoding a page that is not rendered yet can expand its images far beyond the thumbnail size,
// so heavy documents wait for an explicit request instead of loading those previews automatically.
export const DEFERRED_PREVIEW_FILE_BYTES = 32 * 1024 * 1024;
export const DEFERRED_PREVIEW_RENDER_MS = 750;

function thumbnailDensity(dpr: number) {
  return Math.min(THUMBNAIL_MAX_DPR, Math.max(1, dpr));
}
export function thumbnailViewport(page: PDFPageProxy, dpr: number) {
  const logical = page.getViewport({ scale: 1 }); // Includes the PDF's intrinsic rotation.
  const scale =
    Math.min(THUMBNAIL_WIDTH / logical.width, THUMBNAIL_HEIGHT / logical.height) *
    thumbnailDensity(dpr);
  if (!(scale > 0 && Number.isFinite(scale))) throw new Error("Invalid thumbnail bounds");
  return page.getViewport({ scale });
}
function releaseCanvas(canvas: HTMLCanvasElement) {
  canvas.width = 0;
  canvas.height = 0;
}
/** Downscales a completed page background, which already includes the page rotation. */
export function thumbnailFromRaster(source: HTMLCanvasElement, dpr: number) {
  const scale =
    Math.min(THUMBNAIL_WIDTH / source.width, THUMBNAIL_HEIGHT / source.height) *
    thumbnailDensity(dpr);
  if (!(scale > 0 && Number.isFinite(scale))) return null;
  const canvas = window.document.createElement("canvas");
  canvas.width = Math.max(1, Math.floor(source.width * scale));
  canvas.height = Math.max(1, Math.floor(source.height * scale));
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) {
    releaseCanvas(canvas);
    return null;
  }
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "medium";
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}
interface Request {
  number: number;
  cancelled: boolean;
  task?: RenderTask;
}

// Also serialize cancellation across rapid close/reopen and document replacement.
let thumbnailOwner: object | null = null;
// The queue of the open panel, which prefetching must not duplicate.
let panelQueue: ThumbnailQueue | null = null;
const waitingQueues = new Set<() => void>();

export class ThumbnailQueue {
  private readonly cache = new LruRenderCache<HTMLCanvasElement>(
    MAX_THUMBNAILS,
    MAX_THUMBNAIL_PIXELS,
    releaseCanvas,
  );
  private readonly failed = new Set<number>();
  private completedWindow = new Set<number>();
  private wanted: number[] = [];
  private active: Request | null = null;
  private loadRequested = false;
  private reportedDeferred = false;
  private disposed = false;
  // Density of every cached thumbnail; NaN once the device pixel ratio changed between renders.
  private cacheDensity = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly unsubscribe: () => void;
  constructor(
    private readonly document: PDFDocumentProxy,
    private notify: () => void,
    private readonly fileBytes = 0,
  ) {
    this.unsubscribe = subscribePdfPriority(document, this.schedule);
    waitingQueues.add(this.schedule);
  }
  get(number: number) {
    return this.cache.get(String(number));
  }
  /** Every cached thumbnail by page number, read without changing cache recency. */
  cached() {
    const thumbnails = new Map<number, HTMLCanvasElement>();
    this.cache.forEach((canvas, key) => thumbnails.set(Number(key), canvas));
    return thumbnails;
  }
  /** Stops all work but keeps the cached thumbnails for the next panel of this document. */
  park() {
    if (this.disposed) return;
    this.notify = () => {};
    this.wanted = [];
    this.loadRequested = false; // Heavy previews need a new request in each panel.
    this.cancel();
    this.failed.clear(); // Failed pages get one attempt per panel lifetime.
    this.completedWindow.clear();
    this.retain();
  }
  private retain() {
    if (panelQueue === this) panelQueue = null;
    retainThumbnails(this);
  }
  /** Whether a new panel can show this queue's parked thumbnails as they are. */
  resumable(document: PDFDocumentProxy, fileBytes: number) {
    return (
      !this.disposed &&
      this.document === document &&
      this.fileBytes === fileBytes &&
      (this.cache.size === 0 ||
        this.cacheDensity === thumbnailDensity(window.devicePixelRatio || 1))
    );
  }
  /** Resumes a parked queue for a new panel. */
  resume(notify: () => void) {
    reclaimThumbnails(this);
    this.notify = notify;
  }
  /** Renders the given previews ahead of a panel, keeping them for it. */
  prefetch(numbers: number[]) {
    if (this.disposed) return;
    this.retain();
    this.setWindow(numbers);
  }
  get size() {
    return this.cache.size;
  }
  get pixels() {
    return this.cache.pixels;
  }
  /** Whether a wanted page still needs a full decode that waits for loadDeferred(). */
  get deferred() {
    return (
      !this.automatic() &&
      this.wanted.some((number) => this.pending(number) && !mainPdfRaster(this.document, number))
    );
  }
  loadDeferred() {
    this.loadRequested = true;
    this.notify();
    this.schedule();
  }
  private automatic() {
    const renderMs = mainPdfRenderMs(this.document, mainPdfPage(this.document)) ?? 0;
    return (
      this.loadRequested ||
      (this.fileBytes < DEFERRED_PREVIEW_FILE_BYTES && renderMs < DEFERRED_PREVIEW_RENDER_MS)
    );
  }
  private pending(number: number) {
    return !this.failed.has(number) && !this.completedWindow.has(number) && !this.get(number);
  }
  private store(number: number, canvas: HTMLCanvasElement) {
    const density = thumbnailDensity(window.devicePixelRatio || 1);
    if (this.cache.size === 0) this.cacheDensity = density;
    else if (this.cacheDensity !== density) this.cacheDensity = NaN;
    this.cache.set(String(number), canvas, canvas.width * canvas.height);
    // A caller larger than the cache must finish rather than rerender evicted rows forever.
    this.completedWindow.add(number);
    this.notify();
  }
  private storeRaster(number: number, source: HTMLCanvasElement) {
    const canvas = thumbnailFromRaster(source, window.devicePixelRatio || 1);
    if (canvas) this.store(number, canvas);
    else {
      this.failed.add(number);
      this.notify();
    }
  }
  setWindow(numbers: number[]) {
    this.wanted = numbers;
    this.completedWindow = new Set(
      [...this.completedWindow].filter((number) => numbers.includes(number)),
    );
    // Copying a rendered page needs no decode, so it is ready for the panel's first paint.
    if (!this.disposed && !mainPdfBusy(this.document))
      for (const number of numbers) {
        const source = this.pending(number) ? mainPdfRaster(this.document, number) : undefined;
        if (source) this.storeRaster(number, source);
      }
    if (this.active && (!numbers.includes(this.active.number) || mainPdfBusy(this.document)))
      this.cancel();
    this.notify();
    this.schedule();
  }
  private cancel() {
    if (!this.active) return;
    this.active.cancelled = true;
    this.active.task?.cancel();
  }
  private schedule = () => {
    if (this.disposed) return;
    if (mainPdfBusy(this.document)) {
      this.cancel();
      return;
    }
    if (this.timer !== null) return;
    // Zoom moves foreground priority on every frame. Do not start a timer
    // just to discover that the current window already has every preview.
    if (
      !this.reportedDeferred &&
      !this.wanted.some(
        (number) =>
          !this.completedWindow.has(number) &&
          !this.failed.has(number) &&
          !this.cache.has(String(number)),
      )
    )
      return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.pump();
    }, 0);
  };
  private async pump() {
    if (this.disposed || this.active || thumbnailOwner || mainPdfBusy(this.document)) return;
    const automatic = this.automatic();
    const number = this.wanted.find(
      (number) => this.pending(number) && (automatic || mainPdfRaster(this.document, number)),
    );
    if (number === undefined) {
      if (this.deferred !== this.reportedDeferred) {
        this.reportedDeferred = !this.reportedDeferred;
        this.notify();
      }
      return;
    }
    const source = mainPdfRaster(this.document, number);
    if (source) {
      this.storeRaster(number, source);
      this.schedule();
      return;
    }
    const request: Request = { number, cancelled: false };
    this.active = request;
    thumbnailOwner = request;
    let page: PDFPageProxy | undefined;
    let canvas: HTMLCanvasElement | undefined;
    try {
      page = await this.document.getPage(number);
      if (request.cancelled || this.disposed || mainPdfBusy(this.document)) return;
      const viewport = thumbnailViewport(page, window.devicePixelRatio || 1);
      canvas = window.document.createElement("canvas");
      canvas.width = Math.max(1, Math.floor(viewport.width));
      canvas.height = Math.max(1, Math.floor(viewport.height));
      const context = canvas.getContext("2d", { alpha: false });
      if (!context) throw new Error("Thumbnail canvas unavailable");
      request.task = page.render({ canvas, canvasContext: context, viewport });
      await request.task.promise;
      if (request.cancelled || this.disposed || !this.wanted.includes(number)) return;
      this.store(number, canvas);
      canvas = undefined; // Cache owns and explicitly releases the backing store.
    } catch {
      if (!request.cancelled && !this.disposed) {
        this.failed.add(number); // One attempt per page for this panel lifetime.
        this.notify();
      }
    } finally {
      if (canvas) releaseCanvas(canvas);
      // PDF.js shares page proxies; leave the main page's resources to the viewer.
      if (page && number !== mainPdfPage(this.document)) page.cleanup();
      this.active = null;
      if (thumbnailOwner === request) thumbnailOwner = null;
      waitingQueues.forEach((schedule) => schedule());
    }
  }
  dispose() {
    reclaimThumbnails(this);
    if (panelQueue === this) panelQueue = null;
    this.disposed = true;
    this.wanted = [];
    this.cancel();
    this.unsubscribe();
    waitingQueues.delete(this.schedule);
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.cache.clear();
    this.failed.clear();
    this.completedWindow.clear();
  }
}

function parkedQueue(document: PDFDocumentProxy, fileBytes: number) {
  const parked = retainedThumbnails();
  return parked instanceof ThumbnailQueue && parked.resumable(document, fileBytes) ? parked : null;
}
/** Thumbnails a previous panel of this document left cached, for the first paint of a new one. */
export function parkedThumbnails(document: PDFDocumentProxy, fileBytes = 0) {
  const parked = parkedQueue(document, fileBytes);
  return parked?.cached() ?? new Map<number, HTMLCanvasElement>();
}
/** Resumes the queue a previous panel of this document parked, or starts a new one. */
export function acquireThumbnailQueue(
  document: PDFDocumentProxy,
  notify: () => void,
  fileBytes = 0,
) {
  const parked = parkedQueue(document, fileBytes);
  if (parked) parked.resume(notify);
  else releaseRetainedThumbnails();
  panelQueue = parked ?? new ThumbnailQueue(document, notify, fileBytes);
  return panelQueue;
}
/** Starts rendering the previews a panel would show first, unless a panel is already open. */
export function prefetchThumbnails(document: PDFDocumentProxy, numbers: number[], fileBytes = 0) {
  if (panelQueue) return;
  const parked = parkedQueue(document, fileBytes);
  if (!parked) releaseRetainedThumbnails();
  (parked ?? new ThumbnailQueue(document, () => {}, fileBytes)).prefetch(numbers);
}
