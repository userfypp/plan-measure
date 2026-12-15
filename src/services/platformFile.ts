import {
  isProjectFileName,
  PROJECT_FILE_EXTENSION,
  PROJECT_FILE_EXTENSIONS,
} from "./projectFileExtensions";

export interface PlatformFileWritable {
  write(data: Blob): Promise<void>;
  close(): Promise<void>;
  abort?(): Promise<void>;
}

export interface PlatformProjectFileHandle {
  readonly name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<PlatformFileWritable>;
  queryPermission?(descriptor: { mode: "read" | "readwrite" }): Promise<PermissionState>;
  requestPermission?(descriptor: { mode: "read" | "readwrite" }): Promise<PermissionState>;
}

interface TauriInternals {
  invoke<T>(
    cmd: string,
    args?: Record<string, unknown> | Uint8Array | ArrayBuffer,
    options?: { headers?: Record<string, string> },
  ): Promise<T>;
}

interface TauriPickedFile {
  path: string;
  name: string;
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

const OPEN_PROJECT_FILE_TYPES = [
  {
    description: "Planispan project",
    accept: { "application/octet-stream": [...PROJECT_FILE_EXTENSIONS] },
  },
];

const SAVE_PROJECT_FILE_TYPES = [
  {
    description: "Planispan project",
    accept: { "application/octet-stream": [PROJECT_FILE_EXTENSION] },
  },
];

function pickerWindow(): FilePickerWindow | null {
  return typeof window === "undefined" ? null : (window as FilePickerWindow);
}

function tauriInternals(): TauriInternals | null {
  const internals = pickerWindow()?.__TAURI_INTERNALS__;
  return typeof internals?.invoke === "function" ? internals : null;
}

function createTauriFileHandle(
  internals: TauriInternals,
  picked: TauriPickedFile,
): PlatformProjectFileHandle {
  return {
    name: picked.name,
    async getFile() {
      const payload = await internals.invoke<ArrayBuffer | Uint8Array | number[]>(
        "read_allowed_file",
        { path: picked.path },
      );
      const bytes =
        payload instanceof ArrayBuffer
          ? new Uint8Array(payload)
          : payload instanceof Uint8Array
            ? payload
            : new Uint8Array(payload);
      const type = /\.pdf$/i.test(picked.name) ? "application/pdf" : "application/octet-stream";
      return new File([bytes as BlobPart], picked.name, { type });
    },
    async createWritable() {
      let pending: Blob | null = null;
      return {
        async write(data: Blob) {
          pending = data;
        },
        async close() {
          if (!pending) return;
          const bytes = new Uint8Array(await pending.arrayBuffer());
          await internals.invoke<void>("write_allowed_file", bytes, {
            headers: { "x-file-path": encodeURIComponent(picked.path) },
          });
          pending = null;
        },
        async abort() {
          pending = null;
        },
      };
    },
  };
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException
    ? error.name === "AbortError"
    : error instanceof Error && error.name === "AbortError";
}

export function supportsDirectFileOpen(): boolean {
  return tauriInternals() !== null || typeof pickerWindow()?.showOpenFilePicker === "function";
}

export function supportsDirectFileSave(): boolean {
  return tauriInternals() !== null || typeof pickerWindow()?.showSaveFilePicker === "function";
}

/** Opens a new or legacy project file via the native picker and returns both File and writable handle. */
export async function openDirectProjectFile(): Promise<{
  file: File;
  handle: PlatformProjectFileHandle;
} | null> {
  const tauri = tauriInternals();
  if (tauri) {
    const picked = await tauri.invoke<TauriPickedFile | null>("open_project_file");
    if (!picked) return null;
    const handle = createTauriFileHandle(tauri, picked);
    return { file: await handle.getFile(), handle };
  }
  const showOpen = pickerWindow()?.showOpenFilePicker;
  if (typeof showOpen !== "function") return null;
  try {
    const [handle] = await showOpen({
      multiple: false,
      excludeAcceptAllOption: false,
      types: OPEN_PROJECT_FILE_TYPES,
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

/** Writes a project blob directly to an existing handle or prompts for a destination file. */
export async function saveDirectProjectFile(
  blob: Blob,
  suggestedName: string,
  existingHandle: PlatformProjectFileHandle | null = null,
): Promise<PlatformProjectFileHandle | null> {
  let target = existingHandle;
  if (!target) {
    const tauri = tauriInternals();
    if (tauri) {
      const picked = await tauri.invoke<TauriPickedFile | null>("pick_save_project_path", {
        suggestedName,
      });
      if (!picked) return null;
      target = createTauriFileHandle(tauri, picked);
    } else {
      const showSave = pickerWindow()?.showSaveFilePicker;
      if (typeof showSave !== "function") return null;
      try {
        target = await showSave({
          suggestedName,
          excludeAcceptAllOption: false,
          types: SAVE_PROJECT_FILE_TYPES,
        });
      } catch (error) {
        if (isAbortError(error)) return null;
        throw error;
      }
    }
  }
  await ensureWritePermission(target);
  const writable = await target.createWritable();
  try {
    await writable.write(blob);
    await writable.close();
  } catch (error) {
    await writable.abort?.().catch(() => undefined);
    throw error;
  }
  return target;
}

/** Connects PWA `launchQueue` or Tauri desktop OS file launches (current and legacy projects, plus PDFs). */
export function installLaunchQueueConsumer(
  onProjectFile: (file: File, handle: PlatformProjectFileHandle) => void,
  onPdfFile: (file: File) => void,
): boolean {
  const tauri = tauriInternals();
  if (tauri) {
    const consumePending = () => {
      void tauri
        .invoke<TauriPickedFile | null>("take_launched_file")
        .then(async (picked) => {
          if (!picked) return;
          const handle = createTauriFileHandle(tauri, picked);
          const file = await handle.getFile();
          if (isProjectFileName(file.name)) onProjectFile(file, handle);
          else onPdfFile(file);
        })
        .catch((error) => {
          console.error("Could not open launched desktop file.", error);
        });
    };
    window.addEventListener("planispan:open-file", consumePending);
    consumePending();
    return true;
  }
  const queue = pickerWindow()?.launchQueue;
  if (!queue || typeof queue.setConsumer !== "function") return false;
  queue.setConsumer((params) => {
    const handle = params.files?.[0];
    if (!handle) return;
    void handle
      .getFile()
      .then((file) => {
        if (isProjectFileName(file.name)) onProjectFile(file, handle);
        else onPdfFile(file);
      })
      .catch((error) => {
        console.error("Could not open launched file.", error);
      });
  });
  return true;
}
