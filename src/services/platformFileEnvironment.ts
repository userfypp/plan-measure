import type { PlatformProjectFileHandle } from "./platformFile";

export interface TauriInternals {
  invoke<T>(
    cmd: string,
    args?: Record<string, unknown> | Uint8Array | ArrayBuffer,
    options?: { headers?: Record<string, string> },
  ): Promise<T>;
}

interface FilePickerWindow extends Window {
  showOpenFilePicker?: (options?: {
    multiple?: boolean;
    excludeAcceptAllOption?: boolean;
    types?: Array<{ description?: string; accept: Record<string, string[]> }>;
  }) => Promise<PlatformProjectFileHandle[]>;
  showSaveFilePicker?: (options?: {
    suggestedName?: string;
    excludeAcceptAllOption?: boolean;
    types?: Array<{ description?: string; accept: Record<string, string[]> }>;
  }) => Promise<PlatformProjectFileHandle>;
  launchQueue?: {
    setConsumer(consumer: (params: { files?: readonly PlatformProjectFileHandle[] }) => void): void;
  };
  __TAURI_INTERNALS__?: TauriInternals;
}

export function pickerWindow(): FilePickerWindow | null {
  return typeof window === "undefined" ? null : (window as FilePickerWindow);
}

export function tauriInternals(): TauriInternals | null {
  const internals = pickerWindow()?.__TAURI_INTERNALS__;
  return typeof internals?.invoke === "function" ? internals : null;
}

export function isAbortError(error: unknown): boolean {
  return (error instanceof DOMException || error instanceof Error) && error.name === "AbortError";
}

export const loadPlatformFile = () => import("./platformFile");
