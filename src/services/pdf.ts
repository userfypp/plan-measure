import {
  getDocument,
  PasswordResponses,
  GlobalWorkerOptions,
  type PDFDocumentLoadingTask,
  type PDFDocumentProxy,
} from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { pdfResourceOptions } from "./pdfResources";
import { PdfUserError } from "./pdfValidation";

export { MAX_PDF_SIZE_BYTES, PdfUserError, validatePdfFile } from "./pdfValidation";

GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

function friendlyPdfError(error: unknown): PdfUserError {
  if (error instanceof PdfUserError) return error;
  const name = error instanceof Error ? error.name : "";
  if (name === "PasswordException") {
    return new PdfUserError("This PDF requires a password.");
  }
  if (name === "InvalidPDFException" || name === "FormatError") {
    return new PdfUserError("This PDF is invalid or corrupt and could not be opened.");
  }
  return new PdfUserError("The PDF could not be loaded. Check the file and try again.");
}

export interface LoadedPdf {
  document: PDFDocumentProxy;
  loadingTask: PDFDocumentLoadingTask;
  pageLabels: string[] | null;
  pageLabelsReady?: Promise<string[] | null>;
}

export async function readPdfPageLabels(document: PDFDocumentProxy): Promise<string[] | null> {
  try {
    const pageLabels = await document.getPageLabels();
    if (
      pageLabels === null ||
      pageLabels.length !== document.numPages ||
      !pageLabels.every((pageLabel) => typeof pageLabel === "string")
    ) {
      return null;
    }
    return pageLabels;
  } catch {
    return null;
  }
}

/** PDF.js takes ownership of a supplied byte buffer; do not retain views into it. */
export type PdfSource = Blob | Uint8Array<ArrayBuffer>;

export async function loadPdf(
  source: PdfSource,
  ask?: (incorrect: boolean) => Promise<string | null>,
  signal?: AbortSignal,
): Promise<LoadedPdf> {
  const cancelled = () => new DOMException("Opening cancelled.", "AbortError");
  if (signal?.aborted) throw cancelled();
  const bytes = ArrayBuffer.isView(source) ? source : new Uint8Array(await source.arrayBuffer());
  if (signal?.aborted) throw cancelled();
  const loadingTask = getDocument({ data: bytes, ...pdfResourceOptions(__PDFJS_ASSETS__) });
  const passwordRequested = new Promise<never>((_resolve, reject) => {
    loadingTask.onPassword = async (update: (password: string) => void, reason: number) => {
      try {
        if (!ask) throw new PdfUserError("This PDF requires a password.");
        const password = await ask(reason === PasswordResponses.INCORRECT_PASSWORD);
        if (password === null) throw cancelled();
        update(password);
      } catch (error) {
        reject(error);
      }
    };
  });
  let onAbort: (() => void) | undefined;
  const aborted = signal
    ? new Promise<never>((_resolve, reject) => {
        onAbort = () => reject(cancelled());
        signal.addEventListener("abort", onAbort, { once: true });
      })
    : null;
  try {
    const document = await Promise.race([
      loadingTask.promise,
      passwordRequested,
      ...(aborted ? [aborted] : []),
    ]);
    const pageLabelsReady = readPdfPageLabels(document);
    return { document, loadingTask, pageLabels: null, pageLabelsReady };
  } catch (error) {
    await loadingTask.destroy().catch(() => undefined);
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    console.error("PDF.js failed to load the document.", error);
    throw friendlyPdfError(error);
  } finally {
    loadingTask.onPassword = () => undefined;
    if (onAbort) signal?.removeEventListener("abort", onAbort);
  }
}

export function pdfRenderErrorMessage(error: unknown): string {
  if (error instanceof Error && error.name === "RenderingCancelledException") return "";
  console.error("PDF.js failed to render the page.", error);
  return "This PDF page could not be rendered.";
}
