export interface PlatformFileWritable {
  write(data: Blob): Promise<void>;
  close(): Promise<void>;
}

export interface PlatformProjectFileHandle {
  readonly name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<PlatformFileWritable>;
  queryPermission?(descriptor: { mode: "read" | "readwrite" }): Promise<PermissionState>;
  requestPermission?(descriptor: { mode: "read" | "readwrite" }): Promise<PermissionState>;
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
}

const PROJECT_FILE_TYPES = [
  {
    description: "Plan Measure project",
    accept: { "application/octet-stream": [".planmeasure"] },
  },
];

function pickerWindow(): FilePickerWindow | null {
  return typeof window === "undefined" ? null : (window as FilePickerWindow);
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException
    ? error.name === "AbortError"
    : error instanceof Error && error.name === "AbortError";
}

export function supportsDirectFileOpen(): boolean {
  return typeof pickerWindow()?.showOpenFilePicker === "function";
}

export function supportsDirectFileSave(): boolean {
  return typeof pickerWindow()?.showSaveFilePicker === "function";
}

/** Opens a `.planmeasure` file via the native picker and returns both File and writable handle. */
export async function openDirectProjectFile(): Promise<{
  file: File;
  handle: PlatformProjectFileHandle;
} | null> {
  const showOpen = pickerWindow()?.showOpenFilePicker;
  if (typeof showOpen !== "function") return null;
  try {
    const [handle] = await showOpen({
      multiple: false,
      excludeAcceptAllOption: false,
      types: PROJECT_FILE_TYPES,
    });
    if (!handle) return null;
    return { file: await handle.getFile(), handle };
  } catch (error) {
    if (isAbortError(error)) return null;
    throw error;
  }
}

async function ensureWritePermission(handle: PlatformProjectFileHandle): Promise<void> {
  if (typeof handle.queryPermission === "function") {
    const state = await handle.queryPermission({ mode: "readwrite" });
    if (state === "granted") return;
  }
  if (typeof handle.requestPermission === "function") {
    const state = await handle.requestPermission({ mode: "readwrite" });
    if (state !== "granted") {
      throw new Error("Permission to write to this project file was denied.");
    }
  }
}

/** Writes a `.planmeasure` blob directly to an existing handle or prompts for a destination file. */
export async function saveDirectProjectFile(
  blob: Blob,
  suggestedName: string,
  existingHandle: PlatformProjectFileHandle | null = null,
): Promise<PlatformProjectFileHandle | null> {
  let target = existingHandle;
  if (!target) {
    const showSave = pickerWindow()?.showSaveFilePicker;
    if (typeof showSave !== "function") return null;
    try {
      target = await showSave({
        suggestedName,
        excludeAcceptAllOption: false,
        types: PROJECT_FILE_TYPES,
      });
    } catch (error) {
      if (isAbortError(error)) return null;
      throw error;
    }
  }
  await ensureWritePermission(target);
  const writable = await target.createWritable();
  try {
    await writable.write(blob);
  } finally {
    await writable.close();
  }
  return target;
}

/** Connects PWA OS file launches (`.planmeasure` and `.pdf`) when `launchQueue` is available. */
export function installLaunchQueueConsumer(
  onProjectFile: (file: File, handle: PlatformProjectFileHandle) => void,
  onPdfFile: (file: File) => void,
): boolean {
  const queue = pickerWindow()?.launchQueue;
  if (!queue || typeof queue.setConsumer !== "function") return false;
  queue.setConsumer((params) => {
    const handle = params.files?.[0];
    if (!handle) return;
    void handle
      .getFile()
      .then((file) => {
        if (/\.planmeasure$/i.test(file.name)) onProjectFile(file, handle);
        else onPdfFile(file);
      })
      .catch((error) => {
        console.error("Could not open launched file.", error);
      });
  });
  return true;
}
