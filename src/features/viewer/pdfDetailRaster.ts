import type { PDFPageProxy, RenderTask } from "pdfjs-dist";
import type { LogicalPageBounds, ViewTransform } from "../../types/domain";
import {
  effectiveRasterPixels,
  PDF_RASTER_QUALITY_LIMITS,
  pdfRasterLayout,
  type ViewerSize,
} from "../../utils/coordinates";
import type { RenderQuality } from "../../utils/appPreferences";

export const DETAIL_OVERSCAN_RATIO = 0.25;
const SHARP_THRESHOLD = 0.95;
const MIN_GAIN_RATIO = 1.05;
const SCALE_MATCH_TOLERANCE = 0.02;

export interface DetailRasterLayout {
  /** Visible window origin and size in logical page units. */
  pageX: number;
  pageY: number;
  pageWidth: number;
  pageHeight: number;
  /** Backing canvas dimensions in device pixels. */
  backingWidth: number;
  backingHeight: number;
  /** Scale passed to PDF.js getViewport. */
  rasterScale: number;
  /** Device-pixel translation passed to PDF.js render({ transform }). */
  offsetX: number;
  offsetY: number;
}

export interface DetailRaster {
  pageNumber: number;
  rotation: LogicalPageBounds["rotation"];
  layout: DetailRasterLayout;
  canvas: HTMLCanvasElement;
}

/**
 * Computes a high-resolution viewport window raster layout when the whole-page raster was capped
 * below the sharp display scale. Returns null when the whole-page raster is already sharp enough
 * or the page is completely outside the viewport.
 */
export function computeDetailRasterLayout(
  bounds: LogicalPageBounds,
  transform: ViewTransform,
  viewer: ViewerSize,
  devicePixelRatio: number,
  renderQuality: RenderQuality,
): DetailRasterLayout | null {
  if (viewer.width <= 0 || viewer.height <= 0 || transform.zoom <= 0) return null;
  const quality = PDF_RASTER_QUALITY_LIMITS[renderQuality];
  const effectiveDpr = Math.min(Math.max(1, devicePixelRatio), quality.maxDpr);
  const desiredScale = transform.zoom * effectiveDpr;
  const maxPixels = effectiveRasterPixels(quality.maxPixels);
  const whole = pdfRasterLayout(
    bounds,
    { zoom: transform.zoom, panX: 0, panY: 0 },
    effectiveDpr,
    maxPixels,
    quality.maxDimension,
  );
  if (whole.rasterScale >= desiredScale * SHARP_THRESHOLD) return null;

  const visLeft = -transform.panX / transform.zoom;
  const visTop = -transform.panY / transform.zoom;
  const visRight = (viewer.width - transform.panX) / transform.zoom;
  const visBottom = (viewer.height - transform.panY) / transform.zoom;
  if (visRight <= 0 || visBottom <= 0 || visLeft >= bounds.width || visTop >= bounds.height) {
    return null;
  }

  const padX = (visRight - visLeft) * DETAIL_OVERSCAN_RATIO;
  const padY = (visBottom - visTop) * DETAIL_OVERSCAN_RATIO;
  const rawX0 = Math.max(0, visLeft - padX);
  const rawY0 = Math.max(0, visTop - padY);
  const rawX1 = Math.min(bounds.width, visRight + padX);
  const rawY1 = Math.min(bounds.height, visBottom + padY);
  const windowWidth = rawX1 - rawX0;
  const windowHeight = rawY1 - rawY0;
  if (!(windowWidth > 0 && windowHeight > 0)) return null;

  const windowed = pdfRasterLayout(
    { width: windowWidth, height: windowHeight },
    { zoom: transform.zoom, panX: 0, panY: 0 },
    effectiveDpr,
    maxPixels,
    quality.maxDimension,
  );
  const rasterScale = windowed.rasterScale;
  if (rasterScale <= whole.rasterScale * MIN_GAIN_RATIO) return null;

  const offsetX = Math.max(0, Math.floor(rawX0 * rasterScale));
  const offsetY = Math.max(0, Math.floor(rawY0 * rasterScale));
  const maxEndX = Math.max(1, Math.ceil(bounds.width * rasterScale));
  const maxEndY = Math.max(1, Math.ceil(bounds.height * rasterScale));
  const endX = Math.min(maxEndX, Math.ceil(rawX1 * rasterScale));
  const endY = Math.min(maxEndY, Math.ceil(rawY1 * rasterScale));
  let backingWidth = Math.max(1, Math.min(quality.maxDimension, endX - offsetX));
  let backingHeight = Math.max(1, Math.min(quality.maxDimension, endY - offsetY));
  if (backingWidth * backingHeight > maxPixels) {
    const shrink = Math.sqrt(maxPixels / (backingWidth * backingHeight));
    backingWidth = Math.max(1, Math.floor(backingWidth * shrink));
    backingHeight = Math.max(1, Math.floor(backingHeight * shrink));
  }

  return {
    pageX: offsetX / rasterScale,
    pageY: offsetY / rasterScale,
    pageWidth: backingWidth / rasterScale,
    pageHeight: backingHeight / rasterScale,
    backingWidth,
    backingHeight,
    rasterScale,
    offsetX,
    offsetY,
  };
}

/** True when an existing detail raster already covers the visible part of the page at the target scale. */
export function detailCoversViewport(
  current: DetailRaster | null,
  pageNumber: number,
  bounds: LogicalPageBounds,
  transform: ViewTransform,
  viewer: ViewerSize,
  targetScale: number,
): boolean {
  if (!current || current.pageNumber !== pageNumber || current.rotation !== bounds.rotation) {
    return false;
  }
  const scaleDiff =
    Math.abs(current.layout.rasterScale - targetScale) / Math.max(targetScale, 1e-6);
  if (scaleDiff > SCALE_MATCH_TOLERANCE) return false;

  const visX0 = Math.max(0, -transform.panX / transform.zoom);
  const visY0 = Math.max(0, -transform.panY / transform.zoom);
  const visX1 = Math.min(bounds.width, (viewer.width - transform.panX) / transform.zoom);
  const visY1 = Math.min(bounds.height, (viewer.height - transform.panY) / transform.zoom);
  const epsilon = 1 / Math.max(transform.zoom, 1e-6);
  const { pageX, pageY, pageWidth, pageHeight } = current.layout;
  return (
    pageX <= visX0 + epsilon &&
    pageY <= visY0 + epsilon &&
    pageX + pageWidth >= visX1 - epsilon &&
    pageY + pageHeight >= visY1 - epsilon
  );
}

/** Renders the requested viewport window onto a dedicated offscreen canvas using PDF.js transform. */
export function renderDetailRaster(
  pdfPage: PDFPageProxy,
  bounds: LogicalPageBounds,
  layout: DetailRasterLayout,
): { canvas: HTMLCanvasElement; renderTask: RenderTask } | null {
  const canvas = window.document.createElement("canvas");
  canvas.width = layout.backingWidth;
  canvas.height = layout.backingHeight;
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) return null;
  const viewport = pdfPage.getViewport({ scale: layout.rasterScale, rotation: bounds.rotation });
  const renderTask = pdfPage.render({
    canvas,
    canvasContext: context,
    viewport,
    transform: [1, 0, 0, 1, -layout.offsetX, -layout.offsetY],
  });
  return { canvas, renderTask };
}

/** Computes and starts a detail render only when the existing detail raster does not cover the viewport. */
export function startDetailRasterIfNeeded(params: {
  pdfPage: PDFPageProxy;
  pageNumber: number;
  bounds: LogicalPageBounds;
  transform: ViewTransform;
  viewer: ViewerSize;
  devicePixelRatio: number;
  renderQuality: RenderQuality;
  existing: DetailRaster | null;
}): { layout: DetailRasterLayout; canvas: HTMLCanvasElement; renderTask: RenderTask } | null {
  const layout = computeDetailRasterLayout(
    params.bounds,
    params.transform,
    params.viewer,
    params.devicePixelRatio,
    params.renderQuality,
  );
  if (!layout) return null;
  if (
    detailCoversViewport(
      params.existing,
      params.pageNumber,
      params.bounds,
      params.transform,
      params.viewer,
      layout.rasterScale,
    )
  ) {
    return null;
  }
  const rendered = renderDetailRaster(params.pdfPage, params.bounds, layout);
  return rendered ? { layout, ...rendered } : null;
}
