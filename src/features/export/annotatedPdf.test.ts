/* @vitest-environment jsdom */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { PDFDocumentProxy } from "pdfjs-dist";
import {
  EncryptedPDFError,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFPage,
  PDFRawStream,
  beginText,
  decodePDFRawStream,
  degrees,
  endText,
  moveText,
  setFontAndSize,
  showText,
} from "pdf-lib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  CurrentSession,
  LinearPathMeasurement,
  PageState,
  PathMeasurement,
} from "../../types/domain";
import {
  annotatedPdfFileName,
  createAnnotatedPdf,
  downloadAnnotatedPdf,
  planAnnotatedPdfMeasurements,
  winAnsiLabelText,
} from "./annotatedPdf";

function pageFixture(): PageState {
  return {
    pageNumber: 1,
    calibrations: [
      {
        id: "scale-1",
        name: "Scale 1",
        mode: "uniform",
        start: { x: 0, y: 0 },
        end: { x: 100, y: 0 },
        referenceDistanceMm: 1000,
      },
    ],
    activeCalibrationId: "scale-1",
    nextCalibrationNumber: 2,
    measurements: [
      {
        id: "line-visible",
        name: "Visible line",
        type: "line",
        calibrationId: "scale-1",
        classificationValueIds: [],
        visible: true,
        points: [
          { x: 10, y: 20 },
          { x: 110, y: 20 },
        ],
      },
      {
        id: "line-hidden",
        name: "Hidden line",
        type: "line",
        calibrationId: "scale-1",
        classificationValueIds: [],
        visible: false,
        points: [
          { x: 10, y: 40 },
          { x: 110, y: 40 },
        ],
      },
    ],
    nextMeasurementNumber: {
      line: 3,
      polyline: 1,
      polygon: 1,
      rectangle: 1,
      ellipse: 1,
      cloud: 1,
      count: 1,
    },
  };
}

function sessionFixture(pageCount = 1): CurrentSession {
  const page = pageFixture();
  const pages: Record<number, PageState> = { 1: page };
  if (pageCount > 1) {
    pages[2] = {
      ...page,
      pageNumber: 2,
      measurements: [],
    };
  }
  return {
    schemaVersion: 20,
    pdf: { name: "sample.pdf", size: 10, lastModified: 1 },
    pageCount,
    currentPage: 1,
    pages,
    pageLabelOverrides: {},
    settings: {
      displayUnit: "m",
      areaDisplay: "auto",
      showLabels: true,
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

async function sourcePdf(pageCount = 1): Promise<Uint8Array> {
  const document = await PDFDocument.create();
  document.addPage([200, 120]);
  if (pageCount > 1) {
    const rotated = document.addPage([300, 180]);
    rotated.setRotation(degrees(90));
  }
  return document.save();
}

function readDecodedPageStreams(loaded: PDFDocument, page: PDFPage): string {
  const contents = page.node.Contents();
  if (!contents) return "";
  const streams =
    contents instanceof PDFArray
      ? Array.from({ length: contents.size() }, (_, idx) =>
          loaded.context.lookup(contents.get(idx)),
        )
      : [loaded.context.lookup(contents)];
  return streams
    .filter((stream): stream is PDFRawStream => stream instanceof PDFRawStream)
    .map((stream) => Buffer.from(decodePDFRawStream(stream).decode()).toString("latin1"))
    .join("\n");
}

function sourceDocument(bytes: Uint8Array, pageCount = 1): PDFDocumentProxy {
  return {
    numPages: pageCount,
    getData: vi.fn(async () => bytes),
    getPage: vi.fn(async (pageNumber: number) => {
      const rotated = pageNumber === 2;
      const width = rotated ? 180 : 200;
      const height = rotated ? 300 : 120;
      return {
        rotate: rotated ? 90 : 0,
        getViewport: () => ({
          width,
          height,
          rotation: rotated ? 90 : 0,
          convertToPdfPoint: (x: number, y: number) => (rotated ? [y, x] : [x, 120 - y]),
        }),
      };
    }),
  } as unknown as PDFDocumentProxy;
}

describe("annotated PDF export", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("creates a safe annotated-PDF filename from the source PDF name", () => {
    expect(annotatedPdfFileName("Level 01.pdf")).toBe("Level 01-annotated.pdf");
    expect(annotatedPdfFileName("folder\\Level/01.PDF")).toBe("folder_Level_01-annotated.pdf");
    expect(annotatedPdfFileName(".pdf")).toBe("plan-annotated.pdf");
  });

  it("plans only visible measurements and includes value labels when labels are enabled", () => {
    const session = sessionFixture();
    const page = session.pages[1]!;
    const plans = planAnnotatedPdfMeasurements(
      page,
      { width: 200, height: 120, rotation: 0 },
      session.settings,
      (text) => ({ width: text.length * 6 + 8, height: 20 }),
    );

    expect(plans).toHaveLength(1);
    expect(plans[0]?.measurement.id).toBe("line-visible");
    expect(plans[0]?.label?.text).toBe("1.00 m");
    expect(plans[0]?.label?.placement.x).toBeGreaterThanOrEqual(0);
    expect(plans[0]?.label?.placement.y).toBeGreaterThanOrEqual(0);
  });

  it("places a moved label at its offset from the default position", () => {
    const session = sessionFixture();
    const page = session.pages[1]!;
    const plan = () =>
      planAnnotatedPdfMeasurements(
        page,
        { width: 200, height: 120, rotation: 0 },
        session.settings,
        (text) => ({ width: text.length * 6 + 8, height: 20 }),
      )[0]!.label!.placement;
    const before = plan();
    page.measurements.find((item) => item.id === "line-visible")!.labelOffset = { x: 7, y: -3 };

    expect(plan()).toEqual({ x: before.x + 7, y: before.y - 3 });
  });

  it("labels a recovered Line whose endpoints coincide as needing repair", () => {
    const session = sessionFixture();
    const page = session.pages[1]!;
    const coincident: PageState = {
      ...page,
      measurements: [
        {
          ...page.measurements[0]!,
          points: [
            { x: 20, y: 20 },
            { x: 20, y: 20 },
          ],
        },
      ],
    };
    const plans = planAnnotatedPdfMeasurements(
      coincident,
      { width: 200, height: 120, rotation: 0 },
      session.settings,
      (text) => ({ width: text.length * 6 + 8, height: 20 }),
    );

    expect(plans).toHaveLength(1);
    expect(plans[0]?.label?.text).toBe("Repair required");
  });

  it("keeps visible geometry while omitting labels that are hidden or lack a scale", () => {
    const session = sessionFixture();
    const page = session.pages[1]!;
    const withoutLabels = planAnnotatedPdfMeasurements(
      page,
      { width: 200, height: 120, rotation: 0 },
      { ...session.settings, showLabels: false },
      () => ({ width: 40, height: 20 }),
    );
    expect(withoutLabels).toHaveLength(1);
    expect(withoutLabels[0]?.label).toBeNull();

    const missingScale = {
      ...page,
      measurements: [{ ...page.measurements[0]!, type: "line" as const, calibrationId: "missing" }],
    };
    const withoutScaleLabel = planAnnotatedPdfMeasurements(
      missingScale,
      { width: 200, height: 120, rotation: 0 },
      session.settings,
      () => ({ width: 40, height: 20 }),
    );
    expect(withoutScaleLabel).toHaveLength(1);
    expect(withoutScaleLabel[0]?.label).toBeNull();

    expect(
      planAnnotatedPdfMeasurements(
        page,
        { width: 200, height: 120, rotation: 0 },
        { ...session.settings, showMeasurements: false },
        () => ({ width: 40, height: 20 }),
      ),
    ).toEqual([]);
  });

  it("labels a revision cloud with its name unless the project measures clouds and it has a scale", () => {
    const session = sessionFixture();
    const page = session.pages[1]!;
    const cloud: PathMeasurement = {
      id: "cloud-1",
      name: "Cloud 1",
      type: "cloud",
      calibrationId: "scale-1",
      classificationValueIds: [],
      visible: true,
      points: [
        { x: 10, y: 10 },
        { x: 60, y: 10 },
        { x: 10, y: 60 },
      ],
    };
    const plan = (cloudPage: PageState, measureClouds: boolean) =>
      planAnnotatedPdfMeasurements(
        cloudPage,
        { width: 200, height: 120, rotation: 0 },
        { ...session.settings, measureClouds },
        (text) => ({ width: text.length * 6 + 8, height: 20 }),
      )[0]?.label?.text;
    const withCloud = (measurement: PathMeasurement): PageState => ({
      ...page,
      measurements: [measurement],
    });

    expect(plan(withCloud(cloud), false)).toBe("Cloud 1");
    expect(plan(withCloud({ ...cloud, calibrationId: null }), true)).toBe("Cloud 1");
    expect(plan(withCloud(cloud), true)).toMatch(/^P .+ · A .+m²$/);
  });

  it("keeps only text the PDF's Helvetica can draw", async () => {
    expect(winAnsiLabelText("Cloud 1 – café € ’")).toBe("Cloud 1 – café € ’");
    expect(winAnsiLabelText("Żółć 雲")).toBe("Zó?c ?");
    expect(winAnsiLabelText("a\tb\nc 😀")).toBe("a b c ?");
    // Whatever survives must be measurable by pdf-lib; the check is exhaustive over the BMP.
    const font = await (await PDFDocument.create()).embedFont("Helvetica");
    for (let code = 0; code <= 0xffff; code += 1) {
      if (code >= 0xd800 && code <= 0xdfff) continue;
      const text = winAnsiLabelText(String.fromCharCode(code));
      expect(() => font.widthOfTextAtSize(text, 10), `U+${code.toString(16)}`).not.toThrow();
    }
  });

  it("exports an unmeasured cloud whose name is outside Latin-1", async () => {
    const source = await sourcePdf();
    const session = sessionFixture();
    session.pages[1]!.measurements = [
      {
        id: "cloud-1",
        name: "Żółć 雲",
        type: "cloud",
        calibrationId: null,
        classificationValueIds: [],
        visible: true,
        points: [
          { x: 10, y: 10 },
          { x: 60, y: 10 },
          { x: 10, y: 60 },
        ],
      },
    ];
    const drawText = vi.spyOn(PDFPage.prototype, "drawText");

    await expect(createAnnotatedPdf(session, sourceDocument(source))).resolves.toBeInstanceOf(
      Uint8Array,
    );
    expect(drawText.mock.calls[0]?.[0]).toBe("Zó?c ?");
  });

  it("writes visible measurement geometry and labels while preserving original pages", async () => {
    const source = await sourcePdf(2);
    const session = sessionFixture(2);
    const drawLine = vi.spyOn(PDFPage.prototype, "drawLine");
    const drawText = vi.spyOn(PDFPage.prototype, "drawText");

    const output = await createAnnotatedPdf(session, sourceDocument(source, 2));
    const exported = await PDFDocument.load(output);
    const pages = exported.getPages();

    expect(drawLine).toHaveBeenCalledTimes(1);
    expect(drawText).toHaveBeenCalledTimes(1);
    expect(drawText.mock.calls[0]?.[0]).toBe("1.00 m");
    expect(pages).toHaveLength(2);
    expect(pages[0]?.getSize()).toEqual({ width: 200, height: 120 });
    expect(pages[1]?.getSize()).toEqual({ width: 300, height: 180 });
    expect(pages[1]?.getRotation().angle).toBe(90);
    expect(output.byteLength).toBeGreaterThan(source.byteLength);
  });

  it.each(["empty", "hidden"])("skips %s pages when fetching PDF.js viewports", async (kind) => {
    const session = sessionFixture(2);
    if (kind === "hidden") {
      session.pages[2]!.measurements = [{ ...pageFixture().measurements[1]!, id: "hidden-2" }];
    }
    const source = sourceDocument(await sourcePdf(2), 2);

    const output = await PDFDocument.load(await createAnnotatedPdf(session, source));

    expect(source.getPage).toHaveBeenCalledTimes(1);
    expect(source.getPage).toHaveBeenCalledWith(1);
    expect(output.getPageCount()).toBe(2);
    expect(readDecodedPageStreams(output, output.getPage(0))).toContain("Tj");
    expect(readDecodedPageStreams(output, output.getPage(1))).toBe("");
    expect(output.getPage(1).getRotation().angle).toBe(90);
  });

  it("shares one font key across measurement and item labels without replacing existing text", async () => {
    const source = await PDFDocument.create();
    const original = source.addPage([200, 120]);
    for (const [key, name, y] of [
      ["F10", "Courier", 100],
      ["F100", "Times-Roman", 80],
    ] as const) {
      const font = await source.embedFont(name);
      original.node.setFontDictionary(PDFName.of(key), font.ref);
      original.pushOperators(
        beginText(),
        setFontAndSize(key, 12),
        moveText(10, y),
        showText(font.encodeText("Source")),
        endText(),
      );
    }
    const session = sessionFixture();
    session.pages[1]!.measurements.push({
      id: "count",
      name: "Count",
      type: "count",
      visible: true,
      calibrationId: null,
      classificationValueIds: [],
      points: [
        { x: 20, y: 60 },
        { x: 130, y: 60 },
      ],
      itemNames: ["ABC", "DEF"],
    });

    const bytes = await createAnnotatedPdf(session, sourceDocument(await source.save()));
    const output = await PDFDocument.load(bytes);
    const page = output.getPage(0);
    const fonts = page.node.Resources()!.lookup(PDFName.of("Font"), PDFDict);
    const stream = readDecodedPageStreams(output, page);
    const fontKeys = Array.from(stream.matchAll(/\/(\S+) [\d.]+ Tf/g), (match) => match[1]);

    // Two original source runs, Line, Count, and two named items.
    expect(fontKeys).toHaveLength(6);
    expect(stream.match(/ Tj/g)).toHaveLength(6);
    expect(stream).toContain("<536F75726365> Tj");
    expect(stream).toContain("<414243> Tj");
    expect(stream).toContain("<444546> Tj");
    expect(fontKeys.slice(0, 2)).toEqual(["F10", "F100"]);
    expect(new Set(fontKeys.slice(2)).size).toBe(1);
    expect(fonts.keys()).toHaveLength(3);
    const fontName = (key: string) =>
      fonts.lookup(PDFName.of(key), PDFDict).lookup(PDFName.of("BaseFont"), PDFName).decodeText();
    expect(fontName("F10")).toBe("Courier");
    expect(fontName("F100")).toBe("Times-Roman");
    expect(fontName(fontKeys[2]!)).toBe("Helvetica");
  });

  it("keeps labels aligned with the displayed axes on rotated source pages", async () => {
    const source = await sourcePdf(2);
    const session = sessionFixture(2);
    session.pages[1]!.measurements = [];
    session.pages[2] = {
      ...pageFixture(),
      pageNumber: 2,
    };
    const drawText = vi.spyOn(PDFPage.prototype, "drawText");

    await createAnnotatedPdf(session, sourceDocument(source, 2));

    expect(drawText).toHaveBeenCalledTimes(1);
    expect(drawText.mock.calls[0]?.[1]?.rotate?.angle).toBe(90);
  });

  it("scales stroke and text metrics through the PDF viewport transform", async () => {
    const source = await sourcePdf();
    const session = sessionFixture();
    const scaledDocument = {
      numPages: 1,
      getData: vi.fn(async () => source),
      getPage: vi.fn(async () => ({
        rotate: 0,
        getViewport: () => ({
          width: 400,
          height: 240,
          rotation: 0,
          convertToPdfPoint: (x: number, y: number) => [x / 2, (240 - y) / 2],
        }),
      })),
    } as unknown as PDFDocumentProxy;
    const drawLine = vi.spyOn(PDFPage.prototype, "drawLine");
    const drawText = vi.spyOn(PDFPage.prototype, "drawText");

    await createAnnotatedPdf(session, scaledDocument);

    expect(drawLine.mock.calls[0]?.[0].thickness).toBe(0.75);
    expect(drawText.mock.calls[0]?.[1]?.size).toBe(6);
  });

  it("exports unscaled Count markers as circles and labels, respecting visibility", async () => {
    const source = await sourcePdf();
    const session = sessionFixture();
    const page = session.pages[1]!;
    page.calibrations = [];
    page.activeCalibrationId = null;
    page.measurements = [
      {
        id: "count",
        name: "Socket",
        type: "count",
        calibrationId: null,
        points: [
          { x: 20, y: 30 },
          { x: 60, y: 80 },
        ],
        visible: true,
        classificationValueIds: [],
      },
    ];
    const drawCircle = vi.spyOn(PDFPage.prototype, "drawCircle");
    const drawText = vi.spyOn(PDFPage.prototype, "drawText");
    await createAnnotatedPdf(session, sourceDocument(source));
    expect(drawCircle).toHaveBeenCalledTimes(2);
    expect(drawText.mock.calls.some(([text]) => text === "2 items")).toBe(true);
    page.measurements[0]!.visible = false;
    drawCircle.mockClear();
    await createAnnotatedPdf(session, sourceDocument(source));
    expect(drawCircle).not.toHaveBeenCalled();
  });

  it("exports polyline segments and a closed polygon using the shared measurement styles", async () => {
    const source = await sourcePdf();
    const session = sessionFixture();
    session.pages[1]!.measurements = [
      {
        ...session.pages[1]!.measurements[0]!,
        id: "polyline",
        type: "polyline",
        calibrationId: "scale-1",
        points: [
          { x: 10, y: 20 },
          { x: 80, y: 20 },
          { x: 80, y: 70 },
        ],
      },
      {
        ...session.pages[1]!.measurements[0]!,
        id: "polygon",
        type: "polygon",
        calibrationId: "scale-1",
        points: [
          { x: 120, y: 20 },
          { x: 180, y: 20 },
          { x: 180, y: 80 },
          { x: 120, y: 80 },
        ],
      },
    ];
    const drawLine = vi.spyOn(PDFPage.prototype, "drawLine");
    const drawSvgPath = vi.spyOn(PDFPage.prototype, "drawSvgPath");

    await createAnnotatedPdf(session, sourceDocument(source));

    expect(drawLine).toHaveBeenCalledTimes(6);
    expect(drawLine.mock.calls.every(([options]) => options.thickness === 1.5)).toBe(true);
    expect(drawSvgPath).toHaveBeenCalled();
    expect(
      drawSvgPath.mock.calls.some(
        ([path, options]) => path.endsWith("Z") && options?.opacity === 16 / 255,
      ),
    ).toBe(true);
  });

  it("exports a rectangle as a polygon and an ellipse and cloud as one bordered path each", async () => {
    const source = await sourcePdf();
    const session = sessionFixture();
    const base = session.pages[1]!.measurements[0]! as LinearPathMeasurement;
    const box = [
      { x: 20, y: 20 },
      { x: 120, y: 20 },
      { x: 120, y: 70 },
      { x: 20, y: 70 },
    ];
    session.pages[1]!.measurements = [
      { ...base, id: "rectangle", type: "rectangle", points: box },
      { ...base, id: "ellipse", type: "ellipse", points: box },
      {
        ...base,
        id: "cloud",
        type: "cloud",
        points: [
          { x: 20, y: 100 },
          { x: 120, y: 100 },
          { x: 70, y: 180 },
        ],
      },
    ];
    const drawLine = vi.spyOn(PDFPage.prototype, "drawLine");
    const drawSvgPath = vi.spyOn(PDFPage.prototype, "drawSvgPath");

    await createAnnotatedPdf(session, sourceDocument(source));

    // Only the rectangle uses per-edge lines; ellipse and cloud are a single path each.
    expect(drawLine).toHaveBeenCalledTimes(4);
    const bordered = drawSvgPath.mock.calls.filter(
      ([, options]) => options?.borderWidth !== undefined,
    );
    expect(bordered).toHaveLength(2);
    for (const [path, options] of bordered) {
      expect(path.startsWith("M ")).toBe(true);
      expect(path.endsWith("Z")).toBe(true);
      expect(path.split("L").length).toBeGreaterThan(32);
      expect(options?.borderLineCap).toBeDefined();
    }
  });

  it("draws clouds in review red by default, in their own color when set, with a thicker stroke and faint fill", async () => {
    const source = await sourcePdf();
    const session = sessionFixture();
    const base = session.pages[1]!.measurements[0]! as LinearPathMeasurement;
    const ring = [
      { x: 20, y: 100 },
      { x: 120, y: 100 },
      { x: 70, y: 180 },
    ];
    session.pages[1]!.measurements = [
      { ...base, id: "cloud-default", type: "cloud", points: ring },
      { ...base, id: "cloud-blue", type: "cloud", color: "#2465c7", points: ring },
      { ...base, id: "polygon", type: "polygon", points: ring },
    ];
    const drawSvgPath = vi.spyOn(PDFPage.prototype, "drawSvgPath");

    await createAnnotatedPdf(session, sourceDocument(source));

    const bordered = drawSvgPath.mock.calls.filter(
      ([, options]) => options?.borderWidth !== undefined,
    );
    expect(bordered).toHaveLength(2);
    const [red, blue] = bordered.map(([, options]) => options!) as [
      NonNullable<(typeof bordered)[number][1]>,
      NonNullable<(typeof bordered)[number][1]>,
    ];
    expect(red.borderColor).toMatchObject({ red: 0xd9 / 255, green: 0x2d / 255, blue: 0x20 / 255 });
    expect(red.color).toMatchObject({ red: 0xd9 / 255, green: 0x2d / 255, blue: 0x20 / 255 });
    expect(blue.borderColor).toMatchObject({
      red: 0x24 / 255,
      green: 0x65 / 255,
      blue: 0xc7 / 255,
    });
    expect(blue.color).toMatchObject({ red: 0x24 / 255, green: 0x65 / 255, blue: 0xc7 / 255 });
    expect(red.opacity).toBeCloseTo(0.08, 2);
    expect(red.borderWidth).toBeGreaterThan(1.5);
    expect(red.borderWidth).toBe(2.75);
    // The polygon keeps the default measurement look (no border on its fill path).
    const polygonFill = drawSvgPath.mock.calls.find(
      ([, options]) => options?.borderWidth === undefined,
    );
    expect(polygonFill?.[1]?.opacity).toBe(16 / 255);
  });

  it("rejects a source PDF whose page count no longer matches the session", async () => {
    const source = await sourcePdf();

    await expect(createAnnotatedPdf(sessionFixture(2), sourceDocument(source, 1))).rejects.toThrow(
      "saved page count",
    );
  });

  it("refuses page transforms that cannot place a measurement", async () => {
    const source = await sourcePdf();
    const withConversion = (convertToPdfPoint: (x: number, y: number) => number[]) =>
      ({
        numPages: 1,
        getData: vi.fn(async () => source),
        getPage: vi.fn(async () => ({
          rotate: 0,
          getViewport: () => ({ width: 200, height: 120, rotation: 0, convertToPdfPoint }),
        })),
      }) as unknown as PDFDocumentProxy;

    // A point the viewport cannot convert.
    await expect(
      createAnnotatedPdf(
        sessionFixture(),
        withConversion((x, y) => (x === 110 ? [Number.NaN, y] : [x, 120 - y])),
      ),
    ).rejects.toThrow("A measurement contains coordinates that cannot be exported.");
    // A viewport that maps every point to the same place has no usable scale for labels.
    await expect(
      createAnnotatedPdf(
        sessionFixture(),
        withConversion(() => [5, 5]),
      ),
    ).rejects.toThrow("The PDF page coordinate system cannot be exported.");
  });

  it("copies the pages untouched without reading them when measurements are hidden", async () => {
    const source = await sourcePdf();
    const session = sessionFixture();
    session.settings = { ...session.settings, showMeasurements: false };
    const document = sourceDocument(source);

    const output = await PDFDocument.load(await createAnnotatedPdf(session, document));

    expect(document.getPage).not.toHaveBeenCalled();
    expect(output.getPageCount()).toBe(1);
    expect(output.getPage(0).getSize()).toEqual({ width: 200, height: 120 });
  });

  it("explains how to export an encrypted PDF without exposing pdf-lib internals", async () => {
    const bytes = new Uint8Array(
      readFileSync(resolve(import.meta.dirname, "fixtures/encrypted-empty-password.pdf")),
    );
    await expect(PDFDocument.load(bytes)).rejects.toThrow(new EncryptedPDFError().message);
    const document = sourceDocument(bytes);

    await expect(createAnnotatedPdf(sessionFixture(), document)).rejects.toMatchObject({
      message:
        "Annotated PDF export is not available for encrypted PDFs. Save an unencrypted copy in your PDF editor, then open that copy in Planispan to export an annotated PDF.",
      cause: expect.objectContaining({ message: new EncryptedPDFError().message }),
    });
    expect(document.getPage).not.toHaveBeenCalled();
  });

  it("does not download a file when the source PDF is encrypted", async () => {
    const bytes = new Uint8Array(
      readFileSync(resolve(import.meta.dirname, "fixtures/encrypted-empty-password.pdf")),
    );
    const createObjectURL = vi.fn();
    vi.stubGlobal("URL", { createObjectURL });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click");

    await expect(downloadAnnotatedPdf(sessionFixture(), sourceDocument(bytes))).rejects.toThrow(
      "Annotated PDF export is not available for encrypted PDFs.",
    );
    expect(createObjectURL).not.toHaveBeenCalled();
    expect(click).not.toHaveBeenCalled();
  });

  it("preserves unrelated PDF loading errors", async () => {
    const error = new Error("Invalid PDF structure.");
    vi.spyOn(PDFDocument, "load").mockRejectedValueOnce(error);

    await expect(
      createAnnotatedPdf(sessionFixture(), sourceDocument(new Uint8Array())),
    ).rejects.toBe(error);
  });

  it("downloads only the saved PDF view, not the surrounding buffer", async () => {
    const source = await sourcePdf();
    const range = new Uint8Array([0, 37, 80, 68, 70, 0]).subarray(1, 5);
    vi.spyOn(PDFDocument.prototype, "save").mockResolvedValueOnce(range);
    const createObjectURL = vi.fn<(blob: Blob) => string>(() => "blob:annotated-pdf");
    vi.stubGlobal("URL", { createObjectURL, revokeObjectURL: vi.fn() });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    vi.spyOn(window as Window, "setTimeout").mockImplementation(() => 1);

    await downloadAnnotatedPdf(sessionFixture(), sourceDocument(source));

    const blob = createObjectURL.mock.calls[0]![0];
    await expect(blob.text()).resolves.toBe("%PDF");
  });

  it("downloads the generated PDF with the annotated filename and PDF MIME type", async () => {
    const source = await sourcePdf();
    const createObjectURL = vi.fn((blob: Blob) => {
      void blob;
      return "blob:annotated-pdf";
    });
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", {
      ...URL,
      createObjectURL,
      revokeObjectURL,
    });
    let clicked: { download: string; href: string; attached: boolean } | null = null;
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clicked = { download: this.download, href: this.href, attached: this.isConnected };
    });
    let revokeLater: (() => void) | null = null;
    const timeout = vi
      .spyOn(window as Window, "setTimeout")
      .mockImplementation((handler: TimerHandler) => {
        if (typeof handler === "function") revokeLater = handler as () => void;
        return 1;
      });

    await downloadAnnotatedPdf(sessionFixture(), sourceDocument(source));

    expect(createObjectURL).toHaveBeenCalledTimes(1);
    const blob = createObjectURL.mock.calls[0]?.[0];
    expect(blob).toBeInstanceOf(Blob);
    expect((blob as Blob).type).toBe("application/pdf");
    expect(click).toHaveBeenCalledOnce();
    // The link is in the document with the blob URL when clicked, and gone afterwards.
    expect(clicked).toEqual({
      download: "sample-annotated.pdf",
      href: "blob:annotated-pdf",
      attached: true,
    });
    expect((click.mock.contexts[0] as HTMLAnchorElement).isConnected).toBe(false);
    // The URL outlives the click so the browser can start the download, then is released.
    expect(timeout).toHaveBeenCalledWith(expect.any(Function), 60_000);
    expect(revokeObjectURL).not.toHaveBeenCalled();
    revokeLater!();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:annotated-pdf");

    click.mockRestore();
    timeout.mockRestore();
  });

  it("removes the link and releases the URL when the click fails", async () => {
    const source = await sourcePdf();
    const createObjectURL = vi.fn(() => "blob:annotated-pdf");
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", { ...URL, createObjectURL, revokeObjectURL });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {
      throw new Error("The download was blocked.");
    });
    let revokeLater: (() => void) | null = null;
    const timeout = vi
      .spyOn(window as Window, "setTimeout")
      .mockImplementation((handler: TimerHandler) => {
        if (typeof handler === "function") revokeLater = handler as () => void;
        return 1;
      });

    await expect(downloadAnnotatedPdf(sessionFixture(), sourceDocument(source))).rejects.toThrow(
      "The download was blocked.",
    );

    expect((click.mock.contexts[0] as HTMLAnchorElement).isConnected).toBe(false);
    expect(revokeLater).not.toBeNull();
    revokeLater!();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:annotated-pdf");
    click.mockRestore();
    timeout.mockRestore();
  });

  it("plans and draws labels for named Count items and respects showLabels", async () => {
    const session = sessionFixture();
    session.pages[1]!.measurements = [
      {
        id: "count-1",
        name: "Doors",
        type: "count",
        calibrationId: null,
        points: [
          { x: 50, y: 100 },
          { x: 180, y: 100 },
          { x: 590, y: 100 },
        ],
        itemNames: ["D-1", "", "D-3"],
        classificationValueIds: [],
        visible: true,
      },
    ];
    const bounds = { width: 600, height: 400, rotation: 0 as const };
    const measure = (text: string) => ({ width: text.length * 7 + 8, height: 18 });

    const plans = planAnnotatedPdfMeasurements(
      session.pages[1]!,
      bounds,
      session.settings,
      measure,
    );
    expect(plans).toHaveLength(1);
    expect(plans[0]!.itemLabels.map((item) => item.text)).toEqual(["D-1", "D-3"]);
    // First item sits right of its marker; the item near the right edge flips to its left.
    expect(plans[0]!.itemLabels[0]!.placement.x).toBeGreaterThan(50);
    expect(plans[0]!.itemLabels[1]!.placement.x).toBeLessThan(590);

    const hiddenLabels = planAnnotatedPdfMeasurements(
      session.pages[1]!,
      bounds,
      { ...session.settings, showLabels: false },
      measure,
    );
    expect(hiddenLabels[0]!.itemLabels).toEqual([]);

    const source = await sourcePdf();
    const bytes = await createAnnotatedPdf(session, sourceDocument(source));
    expect(bytes.byteLength).toBeGreaterThan(source.byteLength);
  });

  it("exports rectangle and ellipse measurements with polygon, rectangle, and ellipse cutouts", async () => {
    const session = sessionFixture();
    session.pages[1]!.measurements = [
      {
        id: "rect-cutout",
        name: "Deck",
        type: "rectangle",
        calibrationId: "cal-1",
        points: [
          { x: 10, y: 10 },
          { x: 90, y: 10 },
          { x: 90, y: 90 },
          { x: 10, y: 90 },
        ],
        cutouts: [
          {
            type: "ellipse",
            points: [
              { x: 35, y: 35 },
              { x: 65, y: 35 },
              { x: 65, y: 65 },
              { x: 35, y: 65 },
            ],
          },
        ],
        classificationValueIds: [],
        visible: true,
      },
      {
        id: "ellipse-cutout",
        name: "Plinth",
        type: "ellipse",
        calibrationId: "cal-1",
        points: [
          { x: 100, y: 10 },
          { x: 190, y: 10 },
          { x: 190, y: 100 },
          { x: 100, y: 100 },
        ],
        cutouts: [
          {
            type: "rectangle",
            points: [
              { x: 130, y: 40 },
              { x: 160, y: 40 },
              { x: 160, y: 70 },
              { x: 130, y: 70 },
            ],
          },
        ],
        classificationValueIds: [],
        visible: true,
      },
    ];
    const source = await sourcePdf();
    const bytes = await createAnnotatedPdf(session, sourceDocument(source));
    expect(bytes.byteLength).toBeGreaterThan(source.byteLength);
    const loaded = await PDFDocument.load(bytes);
    expect(loaded.getPageCount()).toBe(1);
  });

  it("plans non-overlapping labels for overlapping measurements and clamps labels within page bounds", () => {
    const session = sessionFixture();
    const bounds = { width: 200, height: 120, rotation: 0 as const };
    const measure = (text: string) => ({ width: text.length * 7 + 8, height: 18 });

    session.pages[1]!.measurements = [
      {
        id: "line-1",
        name: "L1",
        type: "line",
        calibrationId: "scale-1",
        classificationValueIds: [],
        visible: true,
        points: [
          { x: 20, y: 60 },
          { x: 180, y: 60 },
        ],
      },
      {
        id: "line-2",
        name: "L2",
        type: "line",
        calibrationId: "scale-1",
        classificationValueIds: [],
        visible: true,
        points: [
          { x: 20, y: 62 },
          { x: 180, y: 62 },
        ],
      },
      {
        id: "edge-line",
        name: "Edge",
        type: "line",
        calibrationId: "scale-1",
        classificationValueIds: [],
        visible: true,
        points: [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
        ],
      },
      {
        id: "edge-count",
        name: "Corner markers",
        type: "count",
        calibrationId: null,
        itemNames: ["TL-ITEM", "BR-ITEM"],
        classificationValueIds: [],
        visible: true,
        points: [
          { x: 1, y: 1 },
          { x: 199, y: 119 },
        ],
      },
    ];

    const plans = planAnnotatedPdfMeasurements(
      session.pages[1]!,
      bounds,
      session.settings,
      measure,
    );
    const l1 = plans[0]!.label!;
    const l2 = plans[1]!.label!;
    const rectsOverlap = (
      a: { x: number; y: number; width: number; height: number },
      b: { x: number; y: number; width: number; height: number },
    ) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;

    expect(
      rectsOverlap({ ...l1.placement, ...l1.dimensions }, { ...l2.placement, ...l2.dimensions }),
    ).toBe(false);

    for (const plan of plans) {
      const labels = [...(plan.label ? [plan.label] : []), ...plan.itemLabels];
      for (const item of labels) {
        expect(item.placement.x).toBeGreaterThanOrEqual(0);
        expect(item.placement.y).toBeGreaterThanOrEqual(0);
        expect(item.placement.x + item.dimensions.width).toBeLessThanOrEqual(bounds.width);
        expect(item.placement.y + item.dimensions.height).toBeLessThanOrEqual(bounds.height);
      }
    }
  });

  it("reuses one ExtGState per distinct opacity configuration", async () => {
    const session = sessionFixture();
    session.pages[1]!.measurements = [
      ...Array.from({ length: 5 }, (_, index) => ({
        id: `poly-${index}`,
        name: `Poly ${index}`,
        type: "polygon" as const,
        calibrationId: "scale-1",
        classificationValueIds: [],
        visible: true,
        points: [
          { x: 10 + index * 25, y: 15 },
          { x: 30 + index * 25, y: 15 },
          { x: 30 + index * 25, y: 45 },
        ],
      })),
      ...Array.from({ length: 3 }, (_, index) => ({
        id: `cloud-${index}`,
        name: `Cloud ${index}`,
        type: "cloud" as const,
        calibrationId: null,
        color: index === 0 ? undefined : "#2563eb",
        classificationValueIds: [],
        visible: true,
        points: [
          { x: 10 + index * 40, y: 55 },
          { x: 40 + index * 40, y: 55 },
          { x: 40 + index * 40, y: 95 },
          { x: 10 + index * 40, y: 95 },
        ],
      })),
    ];

    const source = await sourcePdf();
    const bytes = await createAnnotatedPdf(session, sourceDocument(source));
    const loaded = await PDFDocument.load(bytes);
    const page = loaded.getPages()[0]!;
    const extGState = page.node.Resources()?.lookupMaybe(PDFName.of("ExtGState"), PDFDict);
    expect(extGState).toBeDefined();

    const entries = extGState!.entries();
    const signatures = entries.map(([, refOrDict]) => {
      const dict = loaded.context.lookup(refOrDict, PDFDict);
      return `${dict.get(PDFName.of("ca"))?.toString()}|${dict.get(PDFName.of("CA"))?.toString()}|${dict.get(PDFName.of("BM"))?.toString()}`;
    });
    expect(signatures.length).toBeGreaterThan(0);
    expect(new Set(signatures).size).toBe(signatures.length);
  });

  it("exports single-point path measurements without crashing or emitting malformed operators", async () => {
    const session = sessionFixture();
    session.settings.showLabels = false;
    session.pages[1]!.measurements = (
      ["line", "polyline", "polygon", "rectangle", "ellipse", "cloud"] as const
    ).map((type, index) => ({
      id: `single-${type}`,
      name: `Single ${type}`,
      type,
      calibrationId: "scale-1",
      classificationValueIds: [],
      visible: true,
      points: [{ x: 20 + index * 10, y: 30 }],
    }));

    const drawSvgPath = vi.spyOn(PDFPage.prototype, "drawSvgPath");
    const drawLine = vi.spyOn(PDFPage.prototype, "drawLine");
    const source = await sourcePdf();
    const bytes = await createAnnotatedPdf(session, sourceDocument(source));

    expect(drawSvgPath).not.toHaveBeenCalled();
    expect(drawLine).not.toHaveBeenCalled();

    const loaded = await PDFDocument.load(bytes);
    expect(loaded.getPageCount()).toBe(1);
    const decoded = readDecodedPageStreams(loaded, loaded.getPages()[0]!);
    expect(decoded).not.toMatch(/\b(?:NaN|undefined|null)\b/);
  });

  it("reopens exported multi-page PDFs with pdf-lib and verifies page geometry, resources, and streams", async () => {
    const session = sessionFixture(2);
    session.pages[2]!.measurements = [
      {
        id: "poly-p2",
        name: "Room 2",
        type: "polygon",
        calibrationId: "scale-1",
        classificationValueIds: [],
        visible: true,
        points: [
          { x: 20, y: 20 },
          { x: 100, y: 20 },
          { x: 100, y: 80 },
        ],
      },
    ];

    const source = await sourcePdf(2);
    const bytes = await createAnnotatedPdf(session, sourceDocument(source, 2));
    const loaded = await PDFDocument.load(bytes);

    expect(loaded.getPageCount()).toBe(2);
    const [page1, page2] = loaded.getPages() as [PDFPage, PDFPage];
    expect(page1.getSize()).toEqual({ width: 200, height: 120 });
    expect(page2.getSize()).toEqual({ width: 300, height: 180 });

    for (const page of [page1, page2]) {
      const resources = page.node.Resources()!;
      expect(resources.lookupMaybe(PDFName.of("Font"), PDFDict)?.entries().length).toBeGreaterThan(
        0,
      );
      expect(
        resources.lookupMaybe(PDFName.of("ExtGState"), PDFDict)?.entries().length,
      ).toBeGreaterThan(0);

      const stream = readDecodedPageStreams(loaded, page);
      expect(stream).toContain("BT");
      expect(stream).toContain("ET");
      expect(stream).toContain("Tj");
      expect(stream).toMatch(/\b(?:m|l|re)\b/);
      expect(stream).not.toMatch(/\b(?:NaN|undefined|null)\b/);
    }
  });
});
