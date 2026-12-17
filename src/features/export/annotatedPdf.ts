import type { PDFDocumentProxy } from "pdfjs-dist";
import type { PDFFont, PDFPage } from "pdf-lib";
import type {
  CurrentSession,
  LogicalPageBounds,
  Measurement,
  PageState,
  Point,
  SessionSettings,
} from "../../types/domain";
import { CLOUD_FILL_OPACITY, resolveCloudColor, withHexAlpha } from "../../utils/cloudColors";
import { countItemName } from "../../utils/countItems";
import { getMeasuringCalibration } from "../../utils/calibration";
import { normalizeRotation } from "../../utils/coordinates";
import { formatMeasurement } from "../../utils/format";
import {
  isAreaMeasurement,
  measurementPathSpecs,
  measurementTypeRequiresScale,
} from "../../utils/geometry";
import { measurementOutlinePoints } from "../../utils/quickShapesOutline";
import {
  applyLabelOffset,
  createLabelCollisionIndex,
  LABEL_EDGE_MARGIN_SCREEN_PX,
  placeLabelAvoidingOverlaps,
  placeLabelInsideMeasurementGeometry,
  type LabelDimensions,
  type LabelPlacement,
} from "../../utils/labelLayout";
import { shouldRenderMeasurement } from "../measurements/measurementViewModels";
import { CANVAS_VISUAL_METRICS, resolveCanvasVisualRoles } from "../viewer/canvasVisualRoles";

const LABEL_PADDING_PDF_PT = CANVAS_VISUAL_METRICS.labelPaddingScreenPx;
const LABEL_FONT_SIZE_PDF_PT = CANVAS_VISUAL_METRICS.measurementLabelFontSizeScreenPx;
const MEASUREMENT_STROKE_PDF_PT = CANVAS_VISUAL_METRICS.measurementStrokeScreenPx;
const LABEL_BACKGROUND_OPACITY = 0.88;
const DOWNLOAD_URL_LIFETIME_MS = 60_000;
const exportVisualRoles = resolveCanvasVisualRoles("light");

interface PdfViewportLike {
  width: number;
  height: number;
  rotation: number;
  convertToPdfPoint(x: number, y: number): unknown[];
}

interface ParsedColor {
  red: number;
  green: number;
  blue: number;
  alpha: number;
}

export interface AnnotatedPdfLabelPlan {
  text: string;
  placement: LabelPlacement;
  dimensions: LabelDimensions;
}

export interface AnnotatedPdfMeasurementPlan {
  measurement: Measurement;
  label: AnnotatedPdfLabelPlan | null;
  itemLabels: AnnotatedPdfLabelPlan[];
}

function averagePoint(points: readonly Point[]): Point {
  if (points.length === 0) return { x: 0, y: 0 };
  return {
    x: points.reduce((sum, point) => sum + point.x, 0) / points.length,
    y: points.reduce((sum, point) => sum + point.y, 0) / points.length,
  };
}

function parseHexColor(value: string): ParsedColor {
  const match = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(value);
  if (!match) throw new Error(`Unsupported annotation color: ${value}`);
  const rgbHex = match[1]!;
  return {
    red: Number.parseInt(rgbHex.slice(0, 2), 16) / 255,
    green: Number.parseInt(rgbHex.slice(2, 4), 16) / 255,
    blue: Number.parseInt(rgbHex.slice(4, 6), 16) / 255,
    alpha: match[2] ? Number.parseInt(match[2], 16) / 255 : 1,
  };
}

function pageBounds(viewport: PdfViewportLike): LogicalPageBounds {
  return {
    width: viewport.width,
    height: viewport.height,
    rotation: normalizeRotation(viewport.rotation),
  };
}

function pdfPoint(viewport: PdfViewportLike, point: Point): Point {
  const converted = viewport.convertToPdfPoint(point.x, point.y);
  const x = Number(converted[0]);
  const y = Number(converted[1]);
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    throw new Error("A measurement contains coordinates that cannot be exported.");
  }
  return { x, y };
}

function logicalXAxisVector(viewport: PdfViewportLike): Point {
  const origin = pdfPoint(viewport, { x: 0, y: 0 });
  const xAxis = pdfPoint(viewport, { x: 1, y: 0 });
  return { x: xAxis.x - origin.x, y: xAxis.y - origin.y };
}

function logicalXAxisAngleDegrees(viewport: PdfViewportLike): number {
  const axis = logicalXAxisVector(viewport);
  return (Math.atan2(axis.y, axis.x) * 180) / Math.PI;
}

function logicalUnitScale(viewport: PdfViewportLike): number {
  const axis = logicalXAxisVector(viewport);
  const scale = Math.hypot(axis.x, axis.y);
  if (!Number.isFinite(scale) || scale <= 0) {
    throw new Error("The PDF page coordinate system cannot be exported.");
  }
  return scale;
}

function svgPdfPoint(viewport: PdfViewportLike, point: Point): string {
  const converted = pdfPoint(viewport, point);
  return `${converted.x} ${-converted.y}`;
}

function roundedLabelBackgroundPath(
  viewport: PdfViewportLike,
  placement: LabelPlacement,
  dimensions: LabelDimensions,
): string {
  const { x, y } = placement;
  const { width, height } = dimensions;
  const radius = Math.min(CANVAS_VISUAL_METRICS.labelCornerRadiusScreenPx, width / 2, height / 2);
  const kappa = 0.5522847498307936;
  const control = radius * kappa;
  const right = x + width;
  const bottom = y + height;

  return [
    `M ${svgPdfPoint(viewport, { x: x + radius, y })}`,
    `L ${svgPdfPoint(viewport, { x: right - radius, y })}`,
    `C ${svgPdfPoint(viewport, { x: right - radius + control, y })} ${svgPdfPoint(viewport, {
      x: right,
      y: y + radius - control,
    })} ${svgPdfPoint(viewport, { x: right, y: y + radius })}`,
    `L ${svgPdfPoint(viewport, { x: right, y: bottom - radius })}`,
    `C ${svgPdfPoint(viewport, { x: right, y: bottom - radius + control })} ${svgPdfPoint(
      viewport,
      { x: right - radius + control, y: bottom },
    )} ${svgPdfPoint(viewport, { x: right - radius, y: bottom })}`,
    `L ${svgPdfPoint(viewport, { x: x + radius, y: bottom })}`,
    `C ${svgPdfPoint(viewport, { x: x + radius - control, y: bottom })} ${svgPdfPoint(viewport, {
      x,
      y: bottom - radius + control,
    })} ${svgPdfPoint(viewport, { x, y: bottom - radius })}`,
    `L ${svgPdfPoint(viewport, { x, y: y + radius })}`,
    `C ${svgPdfPoint(viewport, { x, y: y + radius - control })} ${svgPdfPoint(viewport, {
      x: x + radius - control,
      y,
    })} ${svgPdfPoint(viewport, { x: x + radius, y })} Z`,
  ].join(" ");
}

const WIN_ANSI_EXTRAS = "€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ";

function isWinAnsi(char: string): boolean {
  const code = char.codePointAt(0)!;
  return (
    (code >= 0x20 && code <= 0x7e) ||
    (code >= 0xa1 && code <= 0xff) ||
    code === 0xa0 ||
    WIN_ANSI_EXTRAS.includes(char)
  );
}

/**
 * Helvetica only encodes WinAnsi, and pdf-lib throws on anything else, which would fail the whole
 * export. Keep what it can draw, drop accents it cannot (Ż becomes Z) and mark the rest with "?".
 */
export function winAnsiLabelText(text: string): string {
  let result = "";
  for (const char of text) {
    if (isWinAnsi(char)) result += char;
    else if (/\s/u.test(char)) result += " ";
    else {
      const base = char.normalize("NFD").replace(/\p{M}/gu, "");
      result += base && [...base].every(isWinAnsi) ? base : "?";
    }
  }
  return result;
}

export function annotatedPdfFileName(pdfName: string): string {
  const baseName = pdfName.replace(/\.pdf$/i, "").replace(/[\\/]/g, "_");
  return `${baseName || "plan"}-annotated.pdf`;
}

export function planAnnotatedPdfMeasurements(
  page: PageState,
  bounds: LogicalPageBounds,
  settings: Pick<
    SessionSettings,
    | "showMeasurements"
    | "showLabels"
    | "displayUnit"
    | "measurementDecimalPlaces"
    | "areaDisplay"
    | "measureClouds"
  >,
  measureLabel: (text: string) => LabelDimensions,
): AnnotatedPdfMeasurementPlan[] {
  if (!settings.showMeasurements) return [];

  const occupied = createLabelCollisionIndex();
  const planned: AnnotatedPdfMeasurementPlan[] = [];

  for (const measurement of page.measurements) {
    if (!shouldRenderMeasurement(measurement, settings.showMeasurements)) continue;

    let label: AnnotatedPdfLabelPlan | null = null;
    if (settings.showLabels) {
      const calibration = getMeasuringCalibration(page, measurement, settings.measureClouds);
      if (calibration || !measurementTypeRequiresScale(measurement.type)) {
        // An unmeasured cloud is markup: its label is its name.
        const rawText =
          measurement.type === "cloud" && !calibration
            ? measurement.name
            : formatMeasurement(
                measurement,
                calibration,
                settings.displayUnit,
                settings.measurementDecimalPlaces,
                settings.areaDisplay,
              );
        const text = winAnsiLabelText(rawText);
        const dimensions = measureLabel(text);
        const defaultPlacement =
          placeLabelInsideMeasurementGeometry(
            measurement.type,
            measurement.points,
            dimensions,
            bounds,
            1,
            occupied,
            LABEL_EDGE_MARGIN_SCREEN_PX,
          ) ??
          placeLabelAvoidingOverlaps(
            averagePoint(measurement.points),
            dimensions,
            bounds,
            1,
            occupied,
            LABEL_EDGE_MARGIN_SCREEN_PX,
          );
        const placement = applyLabelOffset(defaultPlacement, measurement.labelOffset);
        occupied.insert({ ...placement, ...dimensions });
        label = { text, placement, dimensions };
      }
    }

    const itemLabels: AnnotatedPdfLabelPlan[] = [];
    if (settings.showLabels && measurement.type === "count" && measurement.itemNames?.length) {
      const markerGap =
        CANVAS_VISUAL_METRICS.countMarkerRadiusScreenPx +
        CANVAS_VISUAL_METRICS.handleStrokeScreenPx +
        2;
      measurement.points.forEach((point, index) => {
        const rawName = countItemName(measurement, index);
        if (!rawName) return;
        const text = winAnsiLabelText(rawName);
        const dimensions = measureLabel(text);
        const preferredX =
          point.x + markerGap + dimensions.width > bounds.width
            ? point.x - markerGap - dimensions.width
            : point.x + markerGap;
        const placement = {
          x: Math.max(0, Math.min(preferredX, Math.max(0, bounds.width - dimensions.width))),
          y: Math.max(
            0,
            Math.min(
              point.y - dimensions.height / 2,
              Math.max(0, bounds.height - dimensions.height),
            ),
          ),
        };
        occupied.insert({ ...placement, ...dimensions });
        itemLabels.push({ text, placement, dimensions });
      });
    }

    planned.push({ measurement, label, itemLabels });
  }

  return planned;
}

type GraphicsStateOptions = { opacity?: number; borderOpacity?: number; blendMode?: string };
type GraphicsStateEmbedder = { maybeEmbedGraphicsState(options: GraphicsStateOptions): unknown };

/**
 * pdf-lib embeds a new ExtGState for every call that has an opacity and looks up a free
 * key by scanning the existing ones, which is quadratic over thousands of shapes. Reuse
 * one ExtGState per distinct opacity; the drawing operations are unchanged.
 */
function shareGraphicsStates(page: PDFPage) {
  const target = page as unknown as Partial<GraphicsStateEmbedder>;
  const embed = target.maybeEmbedGraphicsState?.bind(page);
  // This hook is internal to pdf-lib: if an update renames it, the export only loses the
  // optimization instead of failing.
  if (!embed) return;
  const keys = new Map<string, unknown>();
  target.maybeEmbedGraphicsState = (options) => {
    const id = `${options.opacity}|${options.borderOpacity}|${options.blendMode}`;
    if (!keys.has(id)) keys.set(id, embed(options));
    return keys.get(id);
  };
}

function ringSignedArea(points: readonly Point[]): number {
  let area = 0;
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    area += a.x * b.y - b.x * a.y;
  }
  return area;
}

function orientRing(points: readonly Point[], positive: boolean): readonly Point[] {
  const signed = ringSignedArea(points);
  return (positive ? signed < 0 : signed > 0) ? [...points].reverse() : points;
}

function svgRingPath(ring: readonly Point[]): string {
  return `${ring
    .map((point, index) => `${index === 0 ? "M" : "L"} ${point.x} ${-point.y}`)
    .join(" ")} Z`;
}

function drawMeasurementGeometry(
  page: PDFPage,
  viewport: PdfViewportLike,
  measurement: Measurement,
  pdfLib: typeof import("pdf-lib"),
) {
  const points = measurement.points.map((point) => pdfPoint(viewport, point));

  // Revision clouds use their own color, a thicker stroke and a faint matching fill.
  const cloudColor = measurement.type === "cloud" ? resolveCloudColor(measurement.color) : null;
  const strokeColor = parseHexColor(cloudColor ?? exportVisualRoles.measurementDefaultStroke);
  const fillColor = parseHexColor(
    cloudColor
      ? withHexAlpha(cloudColor, CLOUD_FILL_OPACITY)
      : exportVisualRoles.measurementDefaultFill,
  );
  const outlineWidthPx = cloudColor
    ? CANVAS_VISUAL_METRICS.cloudStrokeScreenPx
    : MEASUREMENT_STROKE_PDF_PT;
  const stroke = pdfLib.rgb(strokeColor.red, strokeColor.green, strokeColor.blue);

  if (measurement.type === "count") {
    for (const point of points) {
      page.drawCircle({
        x: point.x,
        y: point.y,
        size: CANVAS_VISUAL_METRICS.countMarkerRadiusScreenPx * logicalUnitScale(viewport),
        borderColor: stroke,
        borderWidth: MEASUREMENT_STROKE_PDF_PT * logicalUnitScale(viewport),
        color: pdfLib.rgb(1, 1, 1),
      });
    }
    return;
  }
  if (points.length < 2) return;

  const cutoutOutlines =
    isAreaMeasurement(measurement) && measurement.cutouts?.length
      ? measurement.cutouts.map((cutout) => ({
          type: cutout.type,
          ring: (cutout.type === "ellipse"
            ? measurementOutlinePoints("ellipse", cutout.points, 0.01)
            : cutout.points
          ).map((point) => pdfPoint(viewport, point)),
        }))
      : [];

  if (measurement.type === "ellipse" || measurement.type === "cloud") {
    // One closed path with fill and border so the curved contour is not split into many short segments.
    const outline = measurementOutlinePoints(measurement.type, measurement.points, 0.01).map(
      (point) => pdfPoint(viewport, point),
    );
    const path = cutoutOutlines.length
      ? [
          svgRingPath(orientRing(outline, true)),
          ...cutoutOutlines.map((cutout) => svgRingPath(orientRing(cutout.ring, false))),
        ].join(" ")
      : svgRingPath(outline);
    page.drawSvgPath(path, {
      x: 0,
      y: 0,
      color: pdfLib.rgb(fillColor.red, fillColor.green, fillColor.blue),
      opacity: fillColor.alpha,
      borderColor: stroke,
      borderWidth: outlineWidthPx * logicalUnitScale(viewport),
      borderOpacity: strokeColor.alpha,
      borderLineCap: pdfLib.LineCapStyle.Round,
    });
    return;
  }

  if (measurementPathSpecs[measurement.type].closed && points.length >= 3) {
    // pdf-lib fills SVG paths with the nonzero winding rule, so orient cutouts opposite to the outer ring.
    const path = cutoutOutlines.length
      ? [
          svgRingPath(orientRing(points, true)),
          ...cutoutOutlines.map((cutout) => svgRingPath(orientRing(cutout.ring, false))),
        ].join(" ")
      : svgRingPath(points);
    page.drawSvgPath(path, {
      x: 0,
      y: 0,
      color: pdfLib.rgb(fillColor.red, fillColor.green, fillColor.blue),
      opacity: fillColor.alpha,
    });
  }

  const drawClosedSegments = (ring: readonly Point[]) => {
    for (let index = 0; index < ring.length; index += 1) {
      page.drawLine({
        start: ring[index]!,
        end: ring[(index + 1) % ring.length]!,
        thickness: MEASUREMENT_STROKE_PDF_PT * logicalUnitScale(viewport),
        color: stroke,
        opacity: strokeColor.alpha,
        lineCap: pdfLib.LineCapStyle.Round,
      });
    }
  };

  if (measurementPathSpecs[measurement.type].closed) {
    drawClosedSegments(points);
    for (const cutout of cutoutOutlines) {
      if (cutout.type === "ellipse") {
        page.drawSvgPath(svgRingPath(cutout.ring), {
          x: 0,
          y: 0,
          borderColor: stroke,
          borderWidth: MEASUREMENT_STROKE_PDF_PT * logicalUnitScale(viewport),
          borderOpacity: strokeColor.alpha,
          borderLineCap: pdfLib.LineCapStyle.Round,
        });
      } else {
        drawClosedSegments(cutout.ring);
      }
    }
  } else {
    for (let index = 0; index < points.length - 1; index += 1) {
      page.drawLine({
        start: points[index]!,
        end: points[index + 1]!,
        thickness: MEASUREMENT_STROKE_PDF_PT * logicalUnitScale(viewport),
        color: stroke,
        opacity: strokeColor.alpha,
        lineCap: pdfLib.LineCapStyle.Round,
      });
    }
  }
}

function drawMeasurementLabel(
  page: PDFPage,
  viewport: PdfViewportLike,
  font: PDFFont,
  label: AnnotatedPdfLabelPlan,
  pdfLib: typeof import("pdf-lib"),
) {
  const backgroundColor = parseHexColor(exportVisualRoles.labelBackground);
  const textColor = parseHexColor(exportVisualRoles.labelText);
  const { x, y } = label.placement;
  const rotation = pdfLib.degrees(logicalXAxisAngleDegrees(viewport));
  const unitScale = logicalUnitScale(viewport);

  page.drawSvgPath(roundedLabelBackgroundPath(viewport, label.placement, label.dimensions), {
    x: 0,
    y: 0,
    color: pdfLib.rgb(backgroundColor.red, backgroundColor.green, backgroundColor.blue),
    opacity: LABEL_BACKGROUND_OPACITY * backgroundColor.alpha,
  });

  const textHeight = font.heightAtSize(LABEL_FONT_SIZE_PDF_PT);
  const baseline = pdfPoint(viewport, {
    x: x + LABEL_PADDING_PDF_PT,
    y: y + LABEL_PADDING_PDF_PT + textHeight,
  });
  page.drawText(label.text, {
    x: baseline.x,
    y: baseline.y,
    size: LABEL_FONT_SIZE_PDF_PT * unitScale,
    rotate: rotation,
    color: pdfLib.rgb(textColor.red, textColor.green, textColor.blue),
    opacity: textColor.alpha,
  });
}

export async function createAnnotatedPdf(
  session: CurrentSession,
  sourceDocument: PDFDocumentProxy,
): Promise<Uint8Array> {
  if (sourceDocument.numPages !== session.pageCount) {
    throw new Error("The source PDF does not match this project's saved page count.");
  }

  const [sourceBytes, pdfLib] = await Promise.all([sourceDocument.getData(), import("pdf-lib")]);
  const output = await pdfLib.PDFDocument.load(sourceBytes).catch((error: unknown) => {
    // pdf-lib's compiled Error subclasses do not preserve their prototype.
    if (error instanceof Error && error.message === new pdfLib.EncryptedPDFError().message) {
      throw new Error(
        "Annotated PDF export is not available for encrypted PDFs. Save an unencrypted copy in your PDF editor, then open that copy in Planispan to export an annotated PDF.",
        { cause: error },
      );
    }
    throw error;
  });
  const pages = output.getPages();
  if (pages.length !== session.pageCount) {
    throw new Error("The source PDF does not match this project's saved page count.");
  }

  const font = await output.embedFont(pdfLib.StandardFonts.Helvetica);

  for (let pageNumber = 1; pageNumber <= session.pageCount; pageNumber += 1) {
    const pageState = session.pages[pageNumber];
    if (
      !session.settings.showMeasurements ||
      !pageState?.measurements.some((measurement) =>
        shouldRenderMeasurement(measurement, session.settings.showMeasurements),
      )
    )
      continue;

    const sourcePage = await sourceDocument.getPage(pageNumber);
    const rotation = normalizeRotation(sourcePage.rotate);
    const viewport = sourcePage.getViewport({ scale: 1, rotation }) as PdfViewportLike;
    const bounds = pageBounds(viewport);
    const plans = planAnnotatedPdfMeasurements(pageState, bounds, session.settings, (text) => ({
      width: font.widthOfTextAtSize(text, LABEL_FONT_SIZE_PDF_PT) + LABEL_PADDING_PDF_PT * 2,
      height: font.heightAtSize(LABEL_FONT_SIZE_PDF_PT) + LABEL_PADDING_PDF_PT * 2,
    }));
    const outputPage = pages[pageNumber - 1]!;
    shareGraphicsStates(outputPage);

    for (const plan of plans) {
      drawMeasurementGeometry(outputPage, viewport, plan.measurement, pdfLib);
    }
    // Passing a font to each drawText makes pdf-lib scan and grow the resource dictionary
    // for every label. Set it once on pages that actually have labels.
    if (plans.some((plan) => plan.label || plan.itemLabels.length)) outputPage.setFont(font);
    for (const plan of plans) {
      if (plan.label) drawMeasurementLabel(outputPage, viewport, font, plan.label, pdfLib);
      for (const itemLabel of plan.itemLabels) {
        drawMeasurementLabel(outputPage, viewport, font, itemLabel, pdfLib);
      }
    }
  }

  return output.save();
}

export async function downloadAnnotatedPdf(
  session: CurrentSession,
  sourceDocument: PDFDocumentProxy,
): Promise<void> {
  const bytes = await createAnnotatedPdf(session, sourceDocument);
  // Blob snapshots its input. Give it a view over the exact saved range instead of
  // allocating another full PDF first. Shared buffers still need an ordinary copy.
  const body =
    bytes.buffer instanceof ArrayBuffer
      ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
      : new Uint8Array(bytes);
  const blob = new Blob([body], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = annotatedPdfFileName(session.pdf.name);
  document.body.append(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), DOWNLOAD_URL_LIFETIME_MS);
  }
}
