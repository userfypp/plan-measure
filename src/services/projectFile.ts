import { sha256Blob, sha256Bytes } from "./sha256";
import { preparePdfSnapshot } from "./persistence";
import type { CurrentSession } from "../types/domain";
import { PROJECT_FILE_EXTENSION } from "./projectFileExtensions";
import { MAX_PDF_SIZE_BYTES } from "./pdfValidation";
import {
  deserializeSessionForRecovery,
  serializeSession,
  type SessionRepairNeeded,
} from "./persistenceCodec";

// Keep the on-disk signature identical so both extensions use one compatible format.
const MAGIC = "PLANMEASURE1";
const HEADER_SIZE = MAGIC.length + 4;
const MAX_SESSION_SIZE_BYTES = 100 * 1024 * 1024;
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

export const PROJECT_FILE_INVALID_MESSAGE = "This project file is invalid or unsupported.";
export const PROJECT_FILE_CHECKSUM_MESSAGE =
  "The project file PDF does not match its saved checksum.";

export interface RecoveredProjectFile {
  session: CurrentSession;
  pdfBlob: Blob;
  repairNeeded: SessionRepairNeeded;
  /** The session exactly as written in the file, for recovery persistence until it is repaired. */
  serializedSession: string;
}

export function projectFileName(pdfName: string): string {
  const baseName = pdfName.replace(/\.pdf$/i, "").replace(/[\\/]/g, "_");
  return `${baseName || "project"}${PROJECT_FILE_EXTENSION}`;
}

export async function createProjectFile(session: CurrentSession, pdfBlob: Blob): Promise<Blob> {
  if (pdfBlob.size !== session.pdf.size || pdfBlob.size > MAX_PDF_SIZE_BYTES) {
    throw new Error("The project PDF does not match its session metadata.");
  }
  const metadata = encoder.encode(
    JSON.stringify({ session: serializeSession(session), pdfSha256: await sha256Blob(pdfBlob) }),
  );
  if (metadata.byteLength > MAX_SESSION_SIZE_BYTES) {
    throw new Error("The project data is too large to export.");
  }
  const header = new Uint8Array(HEADER_SIZE);
  header.set(encoder.encode(MAGIC));
  new DataView(header.buffer).setUint32(MAGIC.length, metadata.byteLength, true);
  return new Blob([header, metadata, pdfBlob], { type: "application/octet-stream" });
}

interface ParsedProjectFile extends RecoveredProjectFile {
  pdfSha256: string | null;
}

async function parseProjectFile(file: Blob): Promise<ParsedProjectFile> {
  try {
    if (file.size < HEADER_SIZE) throw new Error();
    const header = new Uint8Array(await file.slice(0, HEADER_SIZE).arrayBuffer());
    if (decoder.decode(header.subarray(0, MAGIC.length)) !== MAGIC) throw new Error();
    const sessionSize = new DataView(header.buffer).getUint32(MAGIC.length, true);
    // The header already determines the PDF size. Reject oversized files before
    // decoding up to 100 MiB of session metadata.
    const pdfSize = file.size - HEADER_SIZE - sessionSize;
    if (
      sessionSize === 0 ||
      sessionSize > MAX_SESSION_SIZE_BYTES ||
      pdfSize < 0 ||
      pdfSize > MAX_PDF_SIZE_BYTES
    ) {
      throw new Error();
    }
    const metadata = JSON.parse(
      decoder.decode(await file.slice(HEADER_SIZE, HEADER_SIZE + sessionSize).arrayBuffer()),
    ) as unknown;
    if (
      typeof metadata !== "object" ||
      metadata === null ||
      Array.isArray(metadata) ||
      !("session" in metadata) ||
      typeof metadata.session !== "string"
    ) {
      throw new Error();
    }
    let pdfSha256: string | null = null;
    if ("pdfSha256" in metadata) {
      if (typeof metadata.pdfSha256 !== "string") throw new Error();
      pdfSha256 = metadata.pdfSha256;
    }
    const decoded = deserializeSessionForRecovery(metadata.session);
    const pdfBlob = file.slice(HEADER_SIZE + sessionSize, undefined, "application/pdf");
    if (pdfBlob.size !== decoded.session.pdf.size || pdfBlob.size > MAX_PDF_SIZE_BYTES) {
      throw new Error();
    }
    return {
      session: decoded.session,
      pdfBlob,
      repairNeeded: decoded.repairNeeded,
      serializedSession: metadata.session,
      pdfSha256,
    };
  } catch {
    throw new Error(PROJECT_FILE_INVALID_MESSAGE);
  }
}

function validatePdfChecksum(checksum: string | null): void {
  // An impossible digest cannot match. Avoid reading the entire PDF just to reject it.
  if (checksum !== null && !/^[0-9a-f]{64}$/.test(checksum)) {
    throw new Error(PROJECT_FILE_CHECKSUM_MESSAGE);
  }
}

export async function readProjectFileForRecovery(file: Blob): Promise<RecoveredProjectFile> {
  const { pdfSha256, ...project } = await parseProjectFile(file);
  validatePdfChecksum(pdfSha256);
  if (pdfSha256 !== null && (await sha256Blob(project.pdfBlob)) !== pdfSha256) {
    throw new Error(PROJECT_FILE_CHECKSUM_MESSAGE);
  }
  return project;
}

/** One owned snapshot for verification, viewing and persistence. */
export async function readProjectFileForOpen(file: Blob, signal: AbortSignal) {
  const { pdfSha256, ...project } = await parseProjectFile(file);
  validatePdfChecksum(pdfSha256);
  const prepared = await preparePdfSnapshot(
    project.pdfBlob,
    signal,
    pdfSha256 === null
      ? undefined
      : async (bytes) => {
          if ((await sha256Bytes(bytes, signal)) !== pdfSha256) {
            throw new Error(PROJECT_FILE_CHECKSUM_MESSAGE);
          }
        },
  );
  return { ...project, ...prepared };
}

export async function readProjectFile(
  file: Blob,
): Promise<{ session: CurrentSession; pdfBlob: Blob }> {
  const { session, pdfBlob } = await readProjectFileForRecovery(file);
  return { session, pdfBlob };
}
