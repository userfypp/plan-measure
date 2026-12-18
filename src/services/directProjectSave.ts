import type { PlatformProjectFileHandle, PreparedProjectWrite } from "./platformFile";
import {
  isAbortError,
  loadPlatformFile,
  pickerWindow,
  tauriInternals,
} from "./platformFileEnvironment";
import { PROJECT_FILE_EXTENSION } from "./projectFileExtensions";

const SAVE_PROJECT_FILE_TYPES = [
  {
    description: "Planispan project",
    accept: { "application/octet-stream": [PROJECT_FILE_EXTENSION] },
  },
];

export interface DirectSaveLink {
  handle: PlatformProjectFileHandle | null;
  destination?: Promise<PreparedProjectWrite | null>;
}

async function requestDestination(
  suggestedName: string,
  existingHandle: PlatformProjectFileHandle | null,
): Promise<PreparedProjectWrite | null> {
  let target = existingHandle;
  if (!target && !tauriInternals()) {
    try {
      target =
        (await pickerWindow()?.showSaveFilePicker?.({
          suggestedName,
          types: SAVE_PROJECT_FILE_TYPES,
        })) ?? null;
      if (!target) return null;
    } catch (error) {
      if (isAbortError(error)) return null;
      throw error;
    }
  }
  const adapter = await loadPlatformFile();
  return adapter.prepareProjectWrite(suggestedName, target);
}

/** Request the native picker while the click is still active, before waiting for disk I/O or hashing. */
export async function saveDirectProjectFile(
  build: () => Promise<Blob>,
  suggestedName: string,
  link: DirectSaveLink = { handle: null },
  previous: Promise<void> | null = null,
): Promise<PlatformProjectFileHandle | null> {
  // Double clicks on an unlinked project share one picker. A different project has its own link.
  const destination = (link.destination ??= requestDestination(suggestedName, link.handle));
  // Wait even if this picker failed: pending saves must still block reload and finish in order.
  const [, result] = await Promise.allSettled([previous, destination]);
  try {
    if (result.status === "rejected") throw result.reason;
    if (!result.value) return null;
    link.handle = await result.value(await build());
    return link.handle;
  } finally {
    if (link.destination === destination) delete link.destination;
  }
}
