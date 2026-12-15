import { loadPdf } from "../services/pdf";
import type { createPasswordPrompt } from "./PdfPasswordDialog";

export async function openPdf(blob: Blob, name: string, signal: AbortSignal) {
  let prompt: ReturnType<typeof createPasswordPrompt> | undefined;
  try {
    return await loadPdf(blob, async (incorrect) => {
      const { createPasswordPrompt } = await import("./PdfPasswordDialog");
      if (signal.aborted) return null;
      prompt ??= createPasswordPrompt(name, signal);
      return prompt.ask(incorrect);
    });
  } finally {
    prompt?.close();
  }
}
