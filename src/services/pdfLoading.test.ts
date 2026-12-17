import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDocument as getRealDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { PDFDocumentLoadingTask } from "pdfjs-dist";
import { loadPdf, PdfUserError } from "./pdf";

const mocked = vi.hoisted(() => ({ getDocument: vi.fn() }));
vi.mock("pdfjs-dist", () => ({
  getDocument: mocked.getDocument,
  GlobalWorkerOptions: {},
  PasswordResponses: { INCORRECT_PASSWORD: 2 },
}));

type MockTask = {
  promise: Promise<never>;
  destroy: ReturnType<typeof vi.fn>;
  onPassword?: () => void;
};

// One blank page encrypted with pypdf (RC4-40, user password "secret").
const PASSWORD_PROTECTED_PDF_BASE64 =
  "JVBERi0xLjMKJeLjz9MKMSAwIG9iago8PAovUHJvZHVjZXIgPGE3YjgxN2I4M2I+Cj4+CmVuZG9iagoyIDAgb2Jq" +
  "Cjw8Ci9UeXBlIC9QYWdlcwovQ291bnQgMQovS2lkcyBbIDQgMCBSIF0KPj4KZW5kb2JqCjMgMCBvYmoKPDwKL1R5" +
  "cGUgL0NhdGFsb2cKL1BhZ2VzIDIgMCBSCj4+CmVuZG9iago0IDAgb2JqCjw8Ci9UeXBlIC9QYWdlCi9SZXNvdXJj" +
  "ZXMgPDwKPj4KL01lZGlhQm94IFsgMC4wIDAuMCAyMDAgMzAwIF0KL1BhcmVudCAyIDAgUgo+PgplbmRvYmoKNSAw" +
  "IG9iago8PAovViAxCi9SIDIKL0xlbmd0aCA0MAovUCA0Mjk0OTY3MjkyCi9GaWx0ZXIgL1N0YW5kYXJkCi9PIDw5" +
  "MmZlMGY0NDU0YWQ0Yzk2NDQ2OTNmMzNjMDdjYjU0ZjU4N2RjZTFlMjY4MmZlOWVjZWE2MTA3YTFlZjYzMGRkPgov" +
  "VSA8ZjAxZTU5NGRiMTdjNzI2Nzk1ZTRjMGVmODJiMWQzMGJkZjRiZGM1NGZkZmEzNWM1M2NlMDE3ZDgzZGNkNTgy" +
  "Yj4KPj4KZW5kb2JqCnhyZWYKMCA2CjAwMDAwMDAwMDAgNjU1MzUgZiAKMDAwMDAwMDAxNSAwMDAwMCBuIAowMDAw" +
  "MDAwMDU5IDAwMDAwIG4gCjAwMDAwMDAxMTggMDAwMDAgbiAKMDAwMDAwMDE2NyAwMDAwMCBuIAowMDAwMDAwMjYx" +
  "IDAwMDAwIG4gCnRyYWlsZXIKPDwKL1NpemUgNgovUm9vdCAzIDAgUgovSW5mbyAxIDAgUgovSUQgWyA8NjIzMTYz" +
  "NjU2NjMwMzM2NjM0NjUzNzM1MzczNzYyNjYzMzM5MzYzMTY0NjU2NDYxMzkzNjM0MzQzOTY1NjEzMD4gPDYyMzE2" +
  "MzY1NjYzMDMzNjYzNDY1MzczNTM3Mzc2MjY2MzMzOTM2MzE2NDY1NjQ2MTM5MzYzNDM0Mzk2NTYxMzA+IF0KL0Vu" +
  "Y3J5cHQgNSAwIFIKPj4Kc3RhcnR4cmVmCjQ3NQolJUVPRgo=";

function realTaskSpy(tasks: PDFDocumentLoadingTask[]) {
  return (source: Parameters<typeof getRealDocument>[0]) => {
    const task = getRealDocument(source);
    vi.spyOn(task, "destroy");
    tasks.push(task);
    return task;
  };
}

function pendingTask(): MockTask {
  return {
    promise: new Promise<never>(() => undefined),
    destroy: vi.fn().mockResolvedValue(undefined),
  };
}

function failingTask(error: Error): MockTask {
  return { promise: Promise.reject(error), destroy: vi.fn().mockResolvedValue(undefined) };
}

function namedError(name: string): Error {
  const error = new Error(name);
  error.name = name;
  return error;
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  mocked.getDocument.mockReset();
});

describe("PDF loading options", () => {
  it("gives PDF.js the folders with its decoders, CMaps, fonts and ICC data", async () => {
    mocked.getDocument.mockReturnValue(pendingTask());

    void loadPdf(new Blob(["%PDF-1.7"]));
    await vi.waitFor(() => expect(mocked.getDocument).toHaveBeenCalledTimes(1));

    expect(mocked.getDocument).toHaveBeenCalledWith({
      data: expect.any(Uint8Array),
      cMapUrl: "/node_modules/pdfjs-dist/cmaps/",
      standardFontDataUrl: "/node_modules/pdfjs-dist/standard_fonts/",
      wasmUrl: "/node_modules/pdfjs-dist/wasm/",
      iccUrl: "/node_modules/pdfjs-dist/iccs/",
    });
  });
});

describe("PDF loading failures", () => {
  it("rejects a password-protected PDF as soon as PDF.js asks for a password and destroys its task", async () => {
    const task = pendingTask();
    mocked.getDocument.mockReturnValue(task);
    const loading = loadPdf(new Blob(["%PDF-1.7"]));
    await vi.waitFor(() => expect(task.onPassword).toBeTypeOf("function"));

    task.onPassword!();

    await expect(loading).rejects.toThrow(new PdfUserError("This PDF requires a password."));
    expect(task.destroy).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["PasswordException", "This PDF requires a password."],
    ["InvalidPDFException", "This PDF is invalid or corrupt and could not be opened."],
    ["FormatError", "This PDF is invalid or corrupt and could not be opened."],
    ["UnknownErrorException", "The PDF could not be loaded. Check the file and try again."],
  ])("explains a %s from the parser and destroys the loading task", async (name, message) => {
    const task = failingTask(namedError(name));
    mocked.getDocument.mockReturnValue(task);

    const loading = loadPdf(new Blob(["%PDF-1.7"]));

    await expect(loading).rejects.toBeInstanceOf(PdfUserError);
    await expect(loading).rejects.toThrow(message);
    expect(task.destroy).toHaveBeenCalledTimes(1);
    expect(console.error).toHaveBeenCalledWith(
      "PDF.js failed to load the document.",
      expect.any(Error),
    );
  });

  it("explains an empty file, which only the real parser refuses", async () => {
    const tasks: PDFDocumentLoadingTask[] = [];
    mocked.getDocument.mockImplementation(realTaskSpy(tasks));

    await expect(loadPdf(new Blob([]))).rejects.toThrow(
      "This PDF is invalid or corrupt and could not be opened.",
    );
    expect(tasks[0]!.destroy).toHaveBeenCalledTimes(1);
  });

  it("keeps the explained error when destroying the failed task also fails", async () => {
    const task = failingTask(namedError("InvalidPDFException"));
    task.destroy.mockRejectedValue(new Error("Worker already terminated"));
    mocked.getDocument.mockReturnValue(task);

    await expect(loadPdf(new Blob(["%PDF-1.7"]))).rejects.toThrow(
      "This PDF is invalid or corrupt and could not be opened.",
    );
    expect(task.destroy).toHaveBeenCalledTimes(1);
  });

  it("reports corrupt bytes rejected by the real PDF.js parser and destroys that task", async () => {
    const tasks: PDFDocumentLoadingTask[] = [];
    mocked.getDocument.mockImplementation(realTaskSpy(tasks));

    await expect(loadPdf(new Blob(["this is not a PDF"]))).rejects.toThrow(
      "This PDF is invalid or corrupt and could not be opened.",
    );
    expect(tasks).toHaveLength(1);
    expect(tasks[0]!.destroy).toHaveBeenCalledTimes(1);
    expect(tasks[0]!.destroyed).toBe(true);
  });

  it.each([{ answers: ["secret"] }, { answers: ["wrong", "secret"] }])(
    "opens a real encrypted PDF using $answers",
    async ({ answers }) => {
      const tasks: PDFDocumentLoadingTask[] = [];
      mocked.getDocument.mockImplementation(realTaskSpy(tasks));
      const ask = vi.fn(async () => answers.shift() ?? null);
      const retry = answers.length === 2;
      const loaded = await loadPdf(
        new Blob([Uint8Array.from(atob(PASSWORD_PROTECTED_PDF_BASE64), (c) => c.charCodeAt(0))]),
        ask,
      );
      expect(loaded.document.numPages).toBe(1);
      expect(ask.mock.calls).toEqual(retry ? [[false], [true]] : [[false]]);
      await loaded.loadingTask.destroy();
    },
  );

  it("passes saved bytes to the PDF worker without rereading them, including after a password retry", async () => {
    const tasks: PDFDocumentLoadingTask[] = [];
    mocked.getDocument.mockImplementation(realTaskSpy(tasks));
    const bytes = Uint8Array.from(atob(PASSWORD_PROTECTED_PDF_BASE64), (c) => c.charCodeAt(0));
    const ask = vi.fn(async (incorrect: boolean) => (incorrect ? "secret" : "wrong"));
    const loaded = await loadPdf(bytes, ask);
    try {
      expect(mocked.getDocument.mock.calls[0]![0].data).toBe(bytes);
      expect(loaded.document.numPages).toBe(1);
      expect(ask.mock.calls).toEqual([[false], [true]]);
    } finally {
      await loaded.loadingTask.destroy();
    }
  });

  it("destroys the encrypted document on cancellation without logging an error", async () => {
    const tasks: PDFDocumentLoadingTask[] = [];
    mocked.getDocument.mockImplementation(realTaskSpy(tasks));
    await expect(
      loadPdf(
        new Blob([Uint8Array.from(atob(PASSWORD_PROTECTED_PDF_BASE64), (c) => c.charCodeAt(0))]),
        async () => null,
      ),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(tasks[0]!.destroyed).toBe(true);
    expect(console.error).not.toHaveBeenCalled();
  });

  it("rejects a real password-protected PDF and destroys its PDF.js task", async () => {
    const tasks: PDFDocumentLoadingTask[] = [];
    mocked.getDocument.mockImplementation(realTaskSpy(tasks));
    const bytes = Uint8Array.from(atob(PASSWORD_PROTECTED_PDF_BASE64), (char) =>
      char.charCodeAt(0),
    );

    await expect(loadPdf(new Blob([bytes]))).rejects.toThrow("This PDF requires a password.");
    expect(tasks).toHaveLength(1);
    expect(tasks[0]!.destroy).toHaveBeenCalledTimes(1);
    expect(tasks[0]!.destroyed).toBe(true);
  });

  it("aborts a pending load and destroys its PDF.js task", async () => {
    const task = pendingTask();
    mocked.getDocument.mockReturnValue(task);
    const controller = new AbortController();
    const loading = loadPdf(new Blob(["%PDF-1.7"]), undefined, controller.signal);
    await vi.waitFor(() => expect(mocked.getDocument).toHaveBeenCalledTimes(1));

    controller.abort();

    await expect(loading).rejects.toMatchObject({ name: "AbortError" });
    expect(task.destroy).toHaveBeenCalledTimes(1);
    expect(console.error).not.toHaveBeenCalled();
  });

  it("does not create a PDF.js task for an already-aborted signal", async () => {
    const controller = new AbortController();
    controller.abort();

    await expect(
      loadPdf(new Blob(["%PDF-1.7"]), undefined, controller.signal),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(mocked.getDocument).not.toHaveBeenCalled();
  });
});
