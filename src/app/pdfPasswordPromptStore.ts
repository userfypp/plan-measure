import type { ComponentType } from "react";

export interface PasswordPromptRequest {
  name: string;
  incorrect: boolean;
  submitting: boolean;
  round: number;
}

export interface PasswordPromptSnapshot {
  dialog: ComponentType<{ prompt: PasswordPromptRequest }>;
  request: PasswordPromptRequest;
}

let snapshot: PasswordPromptSnapshot | null = null;
const listeners = new Set<() => void>();

export function getPasswordPrompt() {
  return snapshot;
}

export function subscribePasswordPrompt(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function showPasswordPrompt(next: PasswordPromptSnapshot | null) {
  snapshot = next;
  for (const listener of listeners) listener();
}
