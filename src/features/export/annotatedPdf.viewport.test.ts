import { PDFDocument, PDFName, PDFNumber, PDFPage, degrees } from "pdf-lib";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { afterEach, describe, expect, it, vi, type MockInstance } from "vitest";
import type { CurrentSession, Measurement, Point } from "../../types/domain";
import { measurementOutlinePoints } from "../../utils/quickShapesOutline";
import { CANVAS_VISUAL_METRICS } from "../viewer/canvasVisualRoles";
import { createAnnotatedPdf } from "./annotatedPdf";

const CROP = { x: 50, y: 40, width: 200, height: 120 };

function sessionWith(measurements: Measurement[], showLabels = true): CurrentSession {
  return {
    schemaVersion: 20,
    pdf: { name: "plan.pdf", size: 10, lastModified: 1 },
    pageCount: 1,
    currentPage: 1,
    pages: {
      1: {
        pageNumber: 1,
        calibrations: [
          {
            id: "scale",
            name: "Scale 1",
            mode: "uniform",
            start: { x: 0, y: 0 },
            end: { x: 100, y: 0 },
            referenceDistanceMm: 1000,
          },
        ],
        activeCalibrationId: "scale",
        nextCalibrationNumber: 2,
        measurements,
        nextMeasurementNumber: {
          line: 2,
          polyline: 1,
          polygon: 2,
          rectangle: 1,
          ellipse: 2,
          cloud: 2,
          count: 2,
        },
      },
    },
    pageLabelOverrides: {},
    settings: {
      displayUnit: "m",
      areaDisplay: "auto",
      showLabels,
      showMeasurements: true,
      showCalibration: false,
      labelClassificationDimensionId: null,
      measureClouds: false,
      defaultMeasurementFilters: null,
      currency: null,
      csvExport: { columnOverrides: {} },
      measurementDecimalPlaces: 2,
    },
    classificationCatalog: { dimensions: [] },
    classificationRates: [],
  };
}

function session(points: [Point, Point]): CurrentSession {
  return sessionWith([
    {
      id: "line",
      name: "Line 1",
      type: "line",
      calibrationId: "scale",
      classificationValueIds: [],
      visible: true,
      points,
    },
  ]);
}

async function realDocument(edit: (page: PDFPage) => void): Promise<PDFDocumentProxy> {
  const document = await PDFDocument.create();
  edit(document.addPage([400, 300]));
  const task = getDocument({ data: await document.save() });
  tasks.push(task);
  return task.promise as Promise<PDFDocumentProxy>;
}

const tasks: Array<{ destroy(): Promise<void> }> = [];

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(tasks.splice(0).map((task) => task.destroy()));
});

function drawnLine(drawLine: MockInstance<PDFPage["drawLine"]>) {
  expect(drawLine).toHaveBeenCalledTimes(1);
  const { start, end, thickness } = drawLine.mock.calls[0]![0];
  return { start, end, thickness };
}

function drawnLabel(drawText: MockInstance<PDFPage["drawText"]>) {
  expect(drawText).toHaveBeenCalledTimes(1);
  const [text, options] = drawText.mock.calls[0]!;
  return {
    text,
    x: options!.x!,
    y: options!.y!,
    size: options!.size!,
    angle: options!.rotate?.angle ?? 0,
  };
}

function expectPoint(actual: Point, expected: Point, digits = 9) {
  expect(actual.x).toBeCloseTo(expected.x, digits);
  expect(actual.y).toBeCloseTo(expected.y, digits);
}

/** Parses `M x -y L x -y ... Z` back into PDF user-space points (`pdf-lib` flips SVG Y). */
function parseSvgRingPoints(path: string): Point[] {
  return Array.from(path.matchAll(/[ML]\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)/g), (match) => ({
    x: Number(match[1]),
    y: -Number(match[2]),
  }));
}

describe("annotated PDF export through real PDF.js viewports", () => {
  // Logical points are in the displayed (rotated) page; the expected points are PDF user space.
  it.each([
    [0, (p: Point) => ({ x: CROP.x + p.x, y: CROP.y + CROP.height - p.y })],
    [90, (p: Point) => ({ x: CROP.x + p.y, y: CROP.y + p.x })],
    [180, (p: Point) => ({ x: CROP.x + CROP.width - p.x, y: CROP.y + p.y })],
    [270, (p: Point) => ({ x: CROP.x + CROP.width - p.y, y: CROP.y + CROP.height - p.x })],
  ])(
    "places geometry and labels inside the CropBox of a page rotated %i°",
    async (rotation, toPdf) => {
      const points: [Point, Point] = [
        { x: 10, y: 20 },
        { x: 110, y: 20 },
      ];
      const source = await realDocument((page) => {
        page.setCropBox(CROP.x, CROP.y, CROP.width, CROP.height);
        page.setRotation(degrees(rotation));
      });
      const drawLine = vi.spyOn(PDFPage.prototype, "drawLine");
      const drawText = vi.spyOn(PDFPage.prototype, "drawText");

      await createAnnotatedPdf(session(points), source);

      const line = drawnLine(drawLine);
      expectPoint(line.start, toPdf(points[0]));
      expectPoint(line.end, toPdf(points[1]));
      expect(line.thickness).toBeCloseTo(1.5, 9);
      const label = drawnLabel(drawText);
      expect(label.text).toBe("1.00 m");
      expect(label.size).toBeCloseTo(12, 9);
      expect(((label.angle % 360) + 360) % 360).toBe(rotation);
      expect(label.x).toBeGreaterThanOrEqual(CROP.x);
      expect(label.x).toBeLessThanOrEqual(CROP.x + CROP.width);
      expect(label.y).toBeGreaterThanOrEqual(CROP.y);
      expect(label.y).toBeLessThanOrEqual(CROP.y + CROP.height);
    },
  );

  it("scales geometry, strokes and labels by the page UserUnit", async () => {
    const points: [Point, Point] = [
      { x: 20, y: 40 },
      { x: 220, y: 40 },
    ];
    const source = await realDocument((page) => {
      page.node.set(PDFName.of("UserUnit"), PDFNumber.of(2));
    });
    const drawLine = vi.spyOn(PDFPage.prototype, "drawLine");
    const drawText = vi.spyOn(PDFPage.prototype, "drawText");

    await createAnnotatedPdf(session(points), source);

    const line = drawnLine(drawLine);
    expectPoint(line.start, { x: 10, y: 280 });
    expectPoint(line.end, { x: 110, y: 280 });
    expect(line.thickness).toBeCloseTo(0.75, 9);
    expect(drawnLabel(drawText).size).toBeCloseTo(6, 9);
  });

  const rotations: Array<[number, (p: Point) => Point]> = [
    [0, (p) => ({ x: CROP.x + p.x, y: CROP.y + CROP.height - p.y })],
    [90, (p) => ({ x: CROP.x + p.y, y: CROP.y + p.x })],
    [180, (p) => ({ x: CROP.x + CROP.width - p.x, y: CROP.y + p.y })],
    [270, (p) => ({ x: CROP.x + CROP.width - p.y, y: CROP.y + CROP.height - p.x })],
  ];

  it.each(rotations)(
    "emits exact PDF user-space coordinates for count, polygon, ellipse, and cloud at rotation %i°",
    async (rotation, toPdf) => {
      const countPoints: Point[] = [
        { x: 15, y: 25 },
        { x: 95, y: 45 },
      ];
      const polygonPoints: Point[] = [
        { x: 20, y: 15 },
        { x: 80, y: 15 },
        { x: 50, y: 65 },
      ];
      const boxPoints: Point[] = [
        { x: 30, y: 30 },
        { x: 90, y: 30 },
        { x: 90, y: 80 },
        { x: 30, y: 80 },
      ];
      const currentSession = sessionWith(
        [
          {
            id: "cnt",
            name: "Count 1",
            type: "count",
            calibrationId: null,
            classificationValueIds: [],
            visible: true,
            points: countPoints,
          },
          {
            id: "poly",
            name: "Poly 1",
            type: "polygon",
            calibrationId: "scale",
            classificationValueIds: [],
            visible: true,
            points: polygonPoints,
          },
          {
            id: "ell",
            name: "Ellipse 1",
            type: "ellipse",
            calibrationId: "scale",
            classificationValueIds: [],
            visible: true,
            points: boxPoints,
          },
          {
            id: "cld",
            name: "Cloud 1",
            type: "cloud",
            calibrationId: "scale",
            classificationValueIds: [],
            visible: true,
            points: boxPoints,
          },
        ],
        false,
      );

      const source = await realDocument((page) => {
        page.setCropBox(CROP.x, CROP.y, CROP.width, CROP.height);
        page.setRotation(degrees(rotation));
      });
      const drawCircle = vi.spyOn(PDFPage.prototype, "drawCircle");
      const drawLine = vi.spyOn(PDFPage.prototype, "drawLine");
      const drawSvgPath = vi.spyOn(PDFPage.prototype, "drawSvgPath");

      await createAnnotatedPdf(currentSession, source);

      // Count markers: exact center and radius.
      expect(drawCircle).toHaveBeenCalledTimes(countPoints.length);
      countPoints.forEach((pt, idx) => {
        const call = drawCircle.mock.calls[idx]![0]!;
        expectPoint({ x: call.x!, y: call.y! }, toPdf(pt));
        expect(call.size).toBeCloseTo(CANVAS_VISUAL_METRICS.countMarkerRadiusScreenPx, 9);
      });

      // Polygon edges: exact segment endpoints.
      expect(drawLine).toHaveBeenCalledTimes(polygonPoints.length);
      polygonPoints.forEach((pt, idx) => {
        const nextPt = polygonPoints[(idx + 1) % polygonPoints.length]!;
        const call = drawLine.mock.calls[idx]![0];
        expectPoint(call.start, toPdf(pt));
        expectPoint(call.end, toPdf(nextPt));
      });

      // Three SVG paths emitted in order: polygon fill, ellipse (with border), cloud (with border).
      expect(drawSvgPath).toHaveBeenCalledTimes(3);
      const polyVertices = parseSvgRingPoints(drawSvgPath.mock.calls[0]![0]);
      expect(polyVertices).toHaveLength(polygonPoints.length);
      polygonPoints.forEach((pt, idx) => {
        expectPoint(polyVertices[idx]!, toPdf(pt));
      });

      const expectedEllipse = measurementOutlinePoints("ellipse", boxPoints, 0.01).map(toPdf);
      const actualEllipse = parseSvgRingPoints(drawSvgPath.mock.calls[1]![0]);
      expect(actualEllipse).toHaveLength(expectedEllipse.length);
      expectedEllipse.forEach((expectedPt, idx) => {
        expectPoint(actualEllipse[idx]!, expectedPt, 6);
      });

      const expectedCloud = measurementOutlinePoints("cloud", boxPoints, 0.01).map(toPdf);
      const actualCloud = parseSvgRingPoints(drawSvgPath.mock.calls[2]![0]);
      expect(actualCloud).toHaveLength(expectedCloud.length);
      expectedCloud.forEach((expectedPt, idx) => {
        expectPoint(actualCloud[idx]!, expectedPt, 6);
      });
    },
  );
});
