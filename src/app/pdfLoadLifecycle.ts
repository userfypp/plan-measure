import type { PDFDocumentLoadingTask } from "pdfjs-dist";
import type { LoadedPdf } from "../services/pdf";

export class PdfLoadLifecycle {
  private request = new AbortController();

  get signal() {
    return this.request.signal;
  }

  private generation = 0;

  private readonly destroyedTasks = new WeakSet<PDFDocumentLoadingTask>();

  begin(): number {
    this.request.abort();
    this.request = new AbortController();
    this.generation += 1;
    return this.generation;
  }

  /** Changes each time a different PDF or project is started, so a stale operation can detect that. */
  get currentGeneration(): number {
    return this.generation;
  }

  isCurrent(generation: number): boolean {
    return generation === this.generation;
  }

  async destroy(loaded: LoadedPdf | null | undefined): Promise<void> {
    if (!loaded || this.destroyedTasks.has(loaded.loadingTask)) return;
    this.destroyedTasks.add(loaded.loadingTask);
    await loaded.loadingTask.destroy().catch(() => undefined);
  }
}

export function scheduleRetiredPdfRelease(
  retiredPdfs: LoadedPdf[],
  schedule: (callback: VoidFunction) => void,
  destroy: (loaded: LoadedPdf) => Promise<void>,
): void {
  const releaseBatch = retiredPdfs.splice(0);
  schedule(() => {
    void Promise.all(releaseBatch.map((loaded) => destroy(loaded)));
  });
}

export function canActivatePdf<T>(
  lifecycle: PdfLoadLifecycle,
  loadGeneration: number,
  candidate: T,
  pending: T | null,
  requiresPendingConfirmation: boolean,
): boolean {
  return (
    lifecycle.isCurrent(loadGeneration) && (!requiresPendingConfirmation || pending === candidate)
  );
}

export interface PdfReplacementState {
  pdfActivating: boolean;
  recoveryProtected: boolean;
}

export function shouldConfirmPdfReplacement(state: PdfReplacementState): boolean {
  return state.pdfActivating || state.recoveryProtected;
}
