import {
  showPasswordPrompt,
  type PasswordPromptRequest,
  type PasswordPromptSnapshot,
} from "./pdfPasswordPromptStore";

type Answer = (password: string | null) => void;

let dialog: PasswordPromptSnapshot["dialog"] | null = null;
let request: PasswordPromptRequest | null = null;
let pending: Answer | null = null;
let cancelOpening: (() => void) | null = null;

function publish(next: PasswordPromptRequest | null) {
  request = next;
  showPasswordPrompt(next && dialog ? { dialog, request: next } : null);
}

/** Keeps the dialog code out of startup; openPdf registers it only when a PDF is locked. */
export function registerPasswordPrompt(component: PasswordPromptSnapshot["dialog"]) {
  dialog = component;
  publish(request);
}

function takePending(): Answer | null {
  const answer = pending;
  pending = null;
  return answer;
}

/** Answers the current round. Once submitted, Open stays disabled until PDF.js asks again. */
export function submitPasswordPrompt(password: string) {
  if (!request || request.submitting) return;
  const answer = takePending();
  if (!answer) return;
  publish({ ...request, submitting: true });
  answer(password);
}

/** Closes the prompt and aborts the in-flight PDF opening. */
export function cancelPasswordPrompt() {
  const answer = takePending();
  const abort = cancelOpening;
  cancelOpening = null;
  publish(null);
  answer?.(null);
  abort?.();
}

export function createPasswordPrompt(name: string, signal: AbortSignal, abort: () => void) {
  let round = 0;
  let closed = signal.aborted;

  const finish = () => {
    closed = true;
    cancelOpening = null;
    publish(null);
    takePending()?.(null);
  };
  const onAbort = () => {
    if (!closed) finish();
  };
  if (!closed) signal.addEventListener("abort", onAbort, { once: true });

  return {
    ask(incorrect: boolean) {
      if (closed || signal.aborted) return Promise.resolve<string | null>(null);
      round += 1;
      return new Promise<string | null>((answer) => {
        pending = answer;
        cancelOpening = abort;
        publish({ name, incorrect, submitting: false, round });
      });
    },
    close() {
      signal.removeEventListener("abort", onAbort);
      finish();
    },
  };
}
