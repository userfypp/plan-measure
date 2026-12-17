import { describe, expect, it, vi } from "vitest";
import { createEmptySession } from "../app/sessionState";
import { MAX_PDF_SIZE_BYTES } from "./pdfValidation";
import { serializeSession } from "./persistenceCodec";
import {
  createProjectFile,
  PROJECT_FILE_CHECKSUM_MESSAGE,
  projectFileName,
  readProjectFile,
  readProjectFileForRecovery,
  readProjectFileForOpen,
} from "./projectFile";

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function measuredSession() {
  const session = createEmptySession({ name: "Level 01.pdf", size: 8, lastModified: 123 }, 2);
  session.currentPage = 2;
  session.settings.displayUnit = "ft-in";
  session.settings.showLabels = false;
  session.settings.measurementDecimalPlaces = 3;
  session.classificationCatalog.dimensions.push({
    id: "trade",
    name: "Trade",
    archived: false,
    values: [{ id: "walls", name: "Walls", archived: false }],
  });
  session.pages[2]!.calibrations.push({
    id: "scale",
    name: "Scale 1",
    mode: "uniform",
    start: { x: 0, y: 0 },
    end: { x: 10, y: 0 },
    referenceDistanceMm: 1000,
  });
  session.pages[2]!.activeCalibrationId = "scale";
  session.pages[2]!.nextCalibrationNumber = 2;
  session.pages[2]!.measurements.push({
    id: "wall-1",
    name: "North wall",
    type: "line",
    calibrationId: "scale",
    points: [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
    ],
    classificationValueIds: ["walls"],
    visible: false,
    note: "Check on site",
  });
  return session;
}

describe("portable project files", () => {
  it("round trips the session and embedded PDF", async () => {
    const session = measuredSession();
    const pdf = new Blob(["%PDF-1.7"]);

    const result = await readProjectFile(await createProjectFile(session, pdf));

    expect(result.session).toEqual(session);
    expect(await result.pdfBlob.text()).toBe("%PDF-1.7");
    expect(result.pdfBlob.type).toBe("application/pdf");
    expect(projectFileName(session.pdf.name)).toBe("Level 01.planispan");
  });

  it("keeps the label classification dimension", async () => {
    const session = measuredSession();
    session.settings.labelClassificationDimensionId = "trade";

    const result = await readProjectFile(await createProjectFile(session, new Blob(["%PDF-1.7"])));

    expect(result.session.settings.labelClassificationDimensionId).toBe("trade");
  });

  it("keeps a moved measurement label", async () => {
    const session = measuredSession();
    session.pages[2]!.measurements[0]!.labelOffset = { x: 6, y: -3 };

    const result = await readProjectFile(await createProjectFile(session, new Blob(["%PDF-1.7"])));

    expect(result.session.pages[2]!.measurements[0]!.labelOffset).toEqual({ x: 6, y: -3 });
  });

  it("round trips a large polygon without changing or truncating its vertices", async () => {
    const session = measuredSession();
    const measurement = session.pages[2]!.measurements[0]!;
    measurement.type = "polygon";
    measurement.points = Array.from({ length: 10_000 }, (_, index) => ({
      x: 50 + 40 * Math.cos((index / 10_000) * 2 * Math.PI),
      y: 50 + 40 * Math.sin((index / 10_000) * 2 * Math.PI),
    }));

    const result = await readProjectFile(await createProjectFile(session, new Blob(["%PDF-1.7"])));

    expect(result.session).toEqual(session);
    expect(result.session.pages[2]!.measurements[0]!.points).toHaveLength(10_000);
  });

  it("rejects an unsupported header, truncated PDF, and mismatched export PDF", async () => {
    const session = measuredSession();
    const file = await createProjectFile(session, new Blob(["%PDF-1.7"]));

    await expect(readProjectFile(new Blob(["unknown", file]))).rejects.toThrow(
      "invalid or unsupported",
    );
    await expect(readProjectFile(file.slice(0, file.size - 1))).rejects.toThrow(
      "invalid or unsupported",
    );
    await expect(createProjectFile(session, new Blob(["short"]))).rejects.toThrow("does not match");
  });

  it("rejects an invalid saved session before exposing the PDF", async () => {
    const session = measuredSession();
    const file = await createProjectFile(session, new Blob(["%PDF-1.7"]));
    const bytes = new Uint8Array(await file.arrayBuffer());
    const headerSize = "PLANMEASURE1".length + 4;
    const metadataSize = new DataView(bytes.buffer).getUint32("PLANMEASURE1".length, true);
    const metadata = JSON.parse(
      new TextDecoder().decode(bytes.slice(headerSize, headerSize + metadataSize)),
    );
    metadata.session = JSON.stringify({ schemaVersion: 999 });
    const replacement = new TextEncoder().encode(JSON.stringify(metadata));
    const header = bytes.slice(0, headerSize);
    new DataView(header.buffer).setUint32("PLANMEASURE1".length, replacement.length, true);

    await expect(
      readProjectFile(new Blob([header, replacement, file.slice(headerSize + metadataSize)])),
    ).rejects.toThrow("invalid or unsupported");
  });
});

describe("malformed project files", () => {
  const MAGIC = "PLANMEASURE1";
  const HEADER_SIZE = MAGIC.length + 4;
  const MAX_METADATA_BYTES = 100 * 1024 * 1024;
  const PDF = "%PDF-1.7";

  function header(
    declaredMetadataSize: number,
    magic: Uint8Array = new TextEncoder().encode(MAGIC),
  ) {
    const bytes = new Uint8Array(HEADER_SIZE);
    bytes.set(magic);
    new DataView(bytes.buffer).setUint32(MAGIC.length, declaredMetadataSize, true);
    return bytes;
  }

  function projectBytes(
    metadata: Uint8Array<ArrayBuffer>,
    pdf: BlobPart = PDF,
    declaredSize = metadata.length,
  ) {
    return new Blob([header(declaredSize), metadata, pdf]);
  }

  function metadataFor(value: unknown) {
    return new TextEncoder().encode(JSON.stringify(value));
  }

  it("opens a file exported before the PDF checksum existed", async () => {
    const session = measuredSession();
    const metadata = metadataFor({ session: serializeSession(session) });

    const result = await readProjectFile(projectBytes(metadata));

    expect(result.session).toStrictEqual(session);
    expect(await result.pdfBlob.text()).toBe(PDF);
  });

  it.each([true, false])(
    "reads the embedded PDF once for opening (checksum: %s)",
    async (checksummed) => {
      const session = measuredSession();
      const prefix = metadataFor({ session: serializeSession(session) });
      const file = checksummed
        ? await createProjectFile(session, new Blob([PDF]))
        : projectBytes(prefix);
      const read = vi.spyOn(Blob.prototype, "arrayBuffer");
      try {
        const prepared = await readProjectFileForOpen(file, new AbortController().signal);
        expect(read.mock.contexts.map((blob) => (blob as Blob).size).slice(2)).toEqual([
          PDF.length,
        ]);
        const transferred = structuredClone(prepared.bytes.buffer, {
          transfer: [prepared.bytes.buffer],
        });
        expect(prepared.bytes.byteLength).toBe(0);
        expect(new TextDecoder().decode(transferred)).toBe(PDF);
        expect(await prepared.pdfBlob.text()).toBe(PDF);
        expect(prepared.session).toEqual(session);
      } finally {
        read.mockRestore();
      }
    },
  );

  it("does not read the backup's PDF after an aborted open", async () => {
    const file = await createProjectFile(measuredSession(), new Blob([PDF]));
    const read = vi.spyOn(Blob.prototype, "arrayBuffer");
    try {
      await expect(readProjectFileForOpen(file, AbortSignal.abort())).rejects.toMatchObject({
        name: "AbortError",
      });
      expect(read).toHaveBeenCalledTimes(2);
    } finally {
      read.mockRestore();
    }
  });

  it("stores the SHA-256 of the PDF next to the session", async () => {
    const file = await createProjectFile(measuredSession(), new Blob([PDF]));
    const size = new DataView(await file.slice(MAGIC.length, HEADER_SIZE).arrayBuffer());
    const metadata = file.slice(HEADER_SIZE, HEADER_SIZE + size.getUint32(0, true));

    expect((JSON.parse(await metadata.text()) as { pdfSha256: unknown }).pdfSha256).toBe(
      "86edbaa24831badfa0a8b04bb410141e2ee4182b6d0014493fe262a7a331c20b",
    );
  });

  it("rejects a PDF swapped for another of the same size", async () => {
    const file = await createProjectFile(measuredSession(), new Blob([PDF]));
    const bytes = new Uint8Array(await file.arrayBuffer());
    bytes[bytes.length - 1] = 0x39;

    const altered = new Blob([bytes]);
    await expect(readProjectFile(altered)).rejects.toThrow(PROJECT_FILE_CHECKSUM_MESSAGE);
    await expect(readProjectFileForOpen(altered, new AbortController().signal)).rejects.toThrow(
      PROJECT_FILE_CHECKSUM_MESSAGE,
    );
  });

  it.each([
    ["missing its value", null],
    ["a number", 1],
  ])("rejects a PDF checksum that is %s", async (_name, pdfSha256) => {
    const metadata = metadataFor({ session: serializeSession(measuredSession()), pdfSha256 });

    await expect(readProjectFile(projectBytes(metadata))).rejects.toThrow(
      "This project file is invalid or unsupported.",
    );
  });

  it("reports a PDF checksum that does not match separately from an invalid file", async () => {
    const metadata = metadataFor({
      session: serializeSession(measuredSession()),
      pdfSha256: "0".repeat(64),
    });

    await expect(readProjectFileForRecovery(projectBytes(metadata))).rejects.toThrow(
      PROJECT_FILE_CHECKSUM_MESSAGE,
    );
  });

  it.each(["", "0".repeat(63), "g".repeat(64), "0".repeat(65)])(
    "rejects an impossible checksum %j without reading the embedded PDF",
    async (pdfSha256) => {
      const metadata = metadataFor({ session: serializeSession(measuredSession()), pdfSha256 });
      const reads = vi.spyOn(Blob.prototype, "arrayBuffer");

      await expect(readProjectFile(projectBytes(metadata))).rejects.toThrow(
        PROJECT_FILE_CHECKSUM_MESSAGE,
      );
      expect(reads.mock.contexts).toMatchObject([{ size: HEADER_SIZE }, { size: metadata.length }]);
    },
  );

  it("opens a historical backup that needs repair and reports both repair flags", async () => {
    const session = measuredSession();
    const raw = JSON.parse(serializeSession(session)) as Json;
    raw.schemaVersion = 5;
    raw.settings.displayUnit = "cm";
    const page = raw.pages["2"];
    page.measurements[0].type = "polygon";
    page.measurements[0].points = [
      { x: 0, y: 0 },
      { x: 6, y: 5 },
      { x: 0, y: 4 },
      { x: 4, y: 0 },
    ];
    raw.classificationCatalog.dimensions[0].values[0].name = "Électrique";
    raw.classificationCatalog.dimensions[0].values.push({
      id: "other",
      name: "E\u0301lectrique",
      archived: false,
    });
    const serialized = JSON.stringify(raw);
    const metadata = metadataFor({ session: serialized });

    const recovered = await readProjectFileForRecovery(projectBytes(metadata));

    expect(recovered.repairNeeded).toEqual({
      classificationNames: true,
      incompatibleMeasurementIds: ["wall-1"],
    });
    expect(recovered.serializedSession).toBe(serialized);
    expect(await recovered.pdfBlob.text()).toBe(PDF);
    const strict = await readProjectFile(projectBytes(metadata));
    expect(strict.session).toEqual(recovered.session);
    expect(await strict.pdfBlob.text()).toBe(PDF);
  });

  it("creates and verifies checksummed files when WebCrypto is unavailable", async () => {
    const subtle = crypto.subtle;
    Object.defineProperty(crypto, "subtle", { configurable: true, value: undefined });
    try {
      const file = await createProjectFile(measuredSession(), new Blob([PDF]));

      const recovered = await readProjectFileForRecovery(file);

      expect(await recovered.pdfBlob.text()).toBe(PDF);
      expect(recovered.repairNeeded).toEqual({
        classificationNames: false,
        incompatibleMeasurementIds: [],
      });
    } finally {
      Object.defineProperty(crypto, "subtle", { configurable: true, value: subtle });
    }
  });

  /** A file whose embedded PDF is only sized, so size limits can be checked without allocating it. */
  function withSizedPdf(prefix: Blob, pdfSize: number): Blob {
    return {
      size: prefix.size + pdfSize,
      slice(start = 0, end?: number, type?: string) {
        if (start >= prefix.size)
          return { size: (end ?? prefix.size + pdfSize) - start, type } as Blob;
        return prefix.slice(start, end, type);
      },
    } as Blob;
  }

  function sessionPrefix(pdfSize: number) {
    const session = measuredSession();
    session.pdf.size = pdfSize;
    const metadata = metadataFor({ session: serializeSession(session) });
    return new Blob([header(metadata.length), metadata]);
  }

  it.each([
    ["a file shorter than the header", () => new Blob([MAGIC])],
    ["an empty file", () => new Blob([])],
    [
      "a header that is not valid UTF-8",
      () => new Blob([header(2, new Uint8Array(MAGIC.length).fill(0xff)), "{}", PDF]),
    ],
    [
      "metadata that is not valid UTF-8",
      () => projectBytes(new Uint8Array([0x7b, 0xc3, 0x28, 0x7d])),
    ],
    ["metadata that is not JSON", () => projectBytes(new TextEncoder().encode("{session"))],
    ["null metadata", () => projectBytes(metadataFor(null))],
    ["array metadata", () => projectBytes(metadataFor([{ session: "{}" }]))],
    ["numeric metadata", () => projectBytes(metadataFor(42))],
    ["string metadata", () => projectBytes(metadataFor("session"))],
    ["metadata without a session", () => projectBytes(metadataFor({ pdf: PDF }))],
    ["a numeric session", () => projectBytes(metadataFor({ session: 1 }))],
    ["an object session", () => projectBytes(metadataFor({ session: {} }))],
    ["a session that is not JSON", () => projectBytes(metadataFor({ session: "{" }))],
  ])("rejects %s", async (_, file) => {
    await expect(readProjectFile(file())).rejects.toThrow(
      "This project file is invalid or unsupported.",
    );
  });

  it.each([
    ["empty", () => projectBytes(new Uint8Array(), PDF, 0)],
    ["beyond the end of the file", () => projectBytes(metadataFor({ session: "{}" }), "", 1_000)],
    [
      "above the limit",
      () => withSizedPdf(new Blob([header(MAX_METADATA_BYTES + 1)]), MAX_METADATA_BYTES + 1),
    ],
  ])("rejects a metadata length %s without reading the metadata", async (_, createFile) => {
    const file = createFile();
    const reads: Array<[number | undefined, number | undefined]> = [];
    const tracked = {
      size: file.size,
      slice: (start?: number, end?: number, type?: string) => {
        reads.push([start, end]);
        return file.slice(start, end, type);
      },
    } as Blob;

    await expect(readProjectFile(tracked)).rejects.toThrow(
      "This project file is invalid or unsupported.",
    );
    expect(reads).toEqual([[0, HEADER_SIZE]]);
  });

  it("rejects an oversized embedded PDF after just the header, before decoding the session", async () => {
    const size = MAX_PDF_SIZE_BYTES + 1;
    const file = withSizedPdf(sessionPrefix(size), size);
    const slices = vi.spyOn(file, "slice");

    await expect(readProjectFile(file)).rejects.toThrow(
      "This project file is invalid or unsupported.",
    );
    expect(slices.mock.calls).toEqual([[0, HEADER_SIZE]]);
  });

  it("rejects metadata whose only defect is an invalid UTF-8 byte inside a string", async () => {
    const file = await createProjectFile(measuredSession(), new Blob([PDF]));
    const bytes = new Uint8Array(await file.arrayBuffer());
    const name = new TextEncoder().encode("Level 01");
    const at = bytes.findIndex((_, index) =>
      name.every((byte, offset) => bytes[index + offset] === byte),
    );
    expect(at).toBeGreaterThan(HEADER_SIZE);
    // A lenient decoder would read this as "Level \uFFFD1" and accept the project.
    bytes[at + "Level ".length] = 0xff;

    await expect(readProjectFile(new Blob([bytes]))).rejects.toThrow(
      "This project file is invalid or unsupported.",
    );
  });

  it("accepts an embedded PDF at the size limit and rejects one above it", async () => {
    const atLimit = await readProjectFile(
      withSizedPdf(sessionPrefix(MAX_PDF_SIZE_BYTES), MAX_PDF_SIZE_BYTES),
    );
    expect(atLimit.session.pdf.size).toBe(MAX_PDF_SIZE_BYTES);
    expect(atLimit.pdfBlob.size).toBe(MAX_PDF_SIZE_BYTES);

    await expect(
      readProjectFile(withSizedPdf(sessionPrefix(MAX_PDF_SIZE_BYTES + 1), MAX_PDF_SIZE_BYTES + 1)),
    ).rejects.toThrow("This project file is invalid or unsupported.");
  });

  it("rejects an embedded PDF a byte longer than its session says", async () => {
    const file = await createProjectFile(measuredSession(), new Blob([PDF]));

    await expect(readProjectFile(new Blob([file, "x"]))).rejects.toThrow(
      "This project file is invalid or unsupported.",
    );
  });

  it("exports a PDF at the size limit", async () => {
    const session = measuredSession();
    session.pdf.size = MAX_PDF_SIZE_BYTES;

    const file = await createProjectFile(session, new Blob([new Uint8Array(MAX_PDF_SIZE_BYTES)]));

    expect((await readProjectFile(file)).pdfBlob.size).toBe(MAX_PDF_SIZE_BYTES);
  });

  it("refuses to export a PDF above the size limit", async () => {
    const session = measuredSession();
    session.pdf.size = MAX_PDF_SIZE_BYTES + 1;
    await expect(
      createProjectFile(session, { size: MAX_PDF_SIZE_BYTES + 1 } as Blob),
    ).rejects.toThrow("does not match");
  });
});
