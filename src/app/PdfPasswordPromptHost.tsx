import { useSyncExternalStore } from "react";
import { getPasswordPrompt, subscribePasswordPrompt } from "./pdfPasswordPromptStore";

/** Keeps the prompt inside the app tree while its dialog code loads on demand. */
export function PasswordPromptHost() {
  const active = useSyncExternalStore(subscribePasswordPrompt, getPasswordPrompt);
  if (!active) return null;
  const Dialog = active.dialog;
  return <Dialog key={active.request.round} prompt={active.request} />;
}
