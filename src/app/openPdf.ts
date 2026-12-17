import { loadPdf, type PdfSource } from "../services/pdf";
import { createPasswordPrompt, registerPasswordPrompt } from "./pdfPasswordPromptActions";

// A plan has already loaded this chunk by the time its editor mounts.
export { watchProjectTab } from "./projectTab";

export async function openPdf(source: PdfSource, name: string, signal: AbortSignal) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal.aborted) controller.abort();
  else signal.addEventListener("abort", abort, { once: true });

  let prompt: ReturnType<typeof createPasswordPrompt> | undefined;
  try {
    if (controller.signal.aborted) throw new DOMException("Opening cancelled.", "AbortError");
    return await loadPdf(
      source,
      async (incorrect) => {
        if (controller.signal.aborted) return null;
        if (!prompt) {
          const { default: PdfPasswordDialog } = await import("./PdfPasswordDialog");
          registerPasswordPrompt(PdfPasswordDialog);
          prompt = createPasswordPrompt(name, controller.signal, abort);
        }
        return prompt.ask(incorrect);
      },
      controller.signal,
    );
  } finally {
    signal.removeEventListener("abort", abort);
    prompt?.close();
  }
}
