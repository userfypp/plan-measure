import { deleteDB, openDB, type DBSchema, type IDBPDatabase, type IDBPTransaction } from "idb";
import type { CurrentSession, PdfMetadata } from "../types/domain";
import {
  deserializeSessionForRecovery,
  serializeSession,
  readPreparedSessionSnapshot,
  type DecodedSession,
  type PreparedSessionSnapshot,
} from "./persistenceCodec";

// Keep the pre-rebrand database name: changing it hides local autosaves and history.
const DATABASE_NAME = "plan-measure";
const LEGACY_ACTIVE_KEY = "active";
const ACTIVE_KEY = "active-v2";
export const STATE_KEY = "persistence-v2";

interface SessionRecord {
  key: string;
  serialized: string;
  savedAt: number;
  revision?: string;
  pdfKey?: string;
}

interface PersistenceStateRecord {
  key: string;
  activeRevision: string | null;
  activeProjectId?: string | null;
  activePdfKey?: string | null;
}

interface ProjectRecord extends SessionRecord {
  projectId: string;
}

export interface SavedProjectSummary {
  id: string;
  name: string;
  pageCount: number;
  savedAt: number;
  isCurrent: boolean;
  /** False once no copy of the PDF is left: the project can only be discarded. */
  pdfAvailable: boolean;
}

interface PdfRecord {
  key: string;
  blob: Blob;
  revision?: string;
  /** Identifies one write of a detached Blob, not a session edit or a file name. */
  contentId?: string;
}

interface PlanispanDb extends DBSchema {
  sessions: {
    key: string;
    value: SessionRecord | ProjectRecord | PersistenceStateRecord;
  };
  pdfs: {
    key: string;
    value: PdfRecord;
  };
}

type PersistenceTransaction = IDBPTransaction<PlanispanDb, ["sessions", "pdfs"], "readwrite">;

let databasePromise: Promise<IDBPDatabase<PlanispanDb>> | null = null;
let databaseInstance: IDBPDatabase<PlanispanDb> | null = null;

function getDatabase(): Promise<IDBPDatabase<PlanispanDb>> {
  if (databasePromise) return databasePromise;
  let connection: IDBPDatabase<PlanispanDb> | null = null;
  const invalidate = () => {
    // A late callback from an old connection must not clear its replacement.
    if (databasePromise !== opening) return;
    databasePromise = null;
    databaseInstance = null;
  };
  const opening: Promise<IDBPDatabase<PlanispanDb>> = openDB<PlanispanDb>(DATABASE_NAME, 1, {
    upgrade(database) {
      database.createObjectStore("sessions", { keyPath: "key" });
      database.createObjectStore("pdfs", { keyPath: "key" });
    },
    terminated: invalidate,
    blocking() {
      connection?.close();
      invalidate();
    },
  })
    .then((database) => {
      connection = database;
      if (databasePromise === opening) databaseInstance = database;
      return database;
    })
    .catch((error: unknown) => {
      invalidate();
      throw error;
    });
  databasePromise = opening;
  return opening;
}

export class PersistenceConflictError extends Error {
  constructor() {
    super("The saved session changed in another tab.");
    this.name = "PersistenceConflictError";
  }
}

export class PersistenceLoadError extends Error {
  constructor(
    message: string,
    readonly revision: string,
  ) {
    super(message);
    this.name = "PersistenceLoadError";
  }
}

export interface SavedSession extends DecodedSession {
  projectId: string;
  pdfBlob: Blob;
  revision: string;
}

function isPersistenceStateRecord(
  record: SessionRecord | ProjectRecord | PersistenceStateRecord | undefined,
): record is PersistenceStateRecord {
  return Boolean(
    record &&
    "activeRevision" in record &&
    (record.activeRevision === null ||
      (typeof record.activeRevision === "string" && record.activeRevision.length > 0)),
  );
}

function isProjectRecord(
  record: SessionRecord | ProjectRecord | PersistenceStateRecord | undefined,
): record is ProjectRecord {
  return Boolean(
    record &&
    "projectId" in record &&
    typeof record.projectId === "string" &&
    record.projectId.length > 0 &&
    typeof record.serialized === "string",
  );
}

function projectRecordKey(projectId: string): string {
  return `project:${projectId}`;
}

function sessionPdfKey(
  record: SessionRecord | ProjectRecord | PersistenceStateRecord | undefined,
): string | null {
  if (!record || isPersistenceStateRecord(record)) return null;
  if (typeof record.pdfKey === "string" && record.pdfKey.length > 0) return record.pdfKey;
  if (
    "projectId" in record &&
    typeof record.projectId === "string" &&
    record.projectId.length > 0
  ) {
    return projectRecordKey(record.projectId);
  }
  return null;
}

function statePdfKey(state: PersistenceStateRecord | undefined): string | null {
  if (!state) return null;
  if (typeof state.activePdfKey === "string" && state.activePdfKey.length > 0) {
    return state.activePdfKey;
  }
  if (typeof state.activeProjectId === "string" && state.activeProjectId.length > 0) {
    return projectRecordKey(state.activeProjectId);
  }
  return null;
}

/** Drops the persisted Undo history (`undo-history-*` records) with the session it belonged to. */
function deleteUndoHistory(transaction: PersistenceTransaction): Promise<unknown> {
  return transaction
    .objectStore("sessions")
    .delete(IDBKeyRange.bound("undo-history", "undo-history\uffff"));
}

async function readActivePdfRecord(
  transaction: PersistenceTransaction,
  state: PersistenceStateRecord,
): Promise<PdfRecord | undefined> {
  const pdfs = transaction.objectStore("pdfs");
  const key = statePdfKey(state);
  if (key) {
    const record = await pdfs.get(key);
    if (record) return record;
  }
  if (state.activeProjectId) {
    const projectKey = projectRecordKey(state.activeProjectId);
    if (projectKey !== key) {
      const record = await pdfs.get(projectKey);
      if (record) return record;
    }
  }
  return pdfs.get(ACTIVE_KEY);
}

async function ensureActiveProject(
  transaction: PersistenceTransaction,
  state: PersistenceStateRecord,
  sessionRecord: SessionRecord | ProjectRecord | PersistenceStateRecord | undefined,
  pdfRecord: PdfRecord | undefined,
  legacyActivePdf: PdfRecord | undefined,
): Promise<PersistenceStateRecord> {
  if (!sessionRecord || isPersistenceStateRecord(sessionRecord) || !pdfRecord) return state;
  const sessions = transaction.objectStore("sessions");
  const pdfs = transaction.objectStore("pdfs");
  const projectId = state.activeProjectId ?? crypto.randomUUID();
  const key = projectRecordKey(projectId);
  const existing = state.activeProjectId ? await sessions.get(key) : undefined;
  // The linked PDF was read in this transaction. If the project already owns it
  // and there is no legacy copy, there is nothing to repair. Do not decode every
  // measurement just to check the index on each autosave or library refresh.
  if (
    !legacyActivePdf &&
    sessionRecord.pdfKey === key &&
    state.activePdfKey === key &&
    isProjectRecord(existing)
  ) {
    return state;
  }
  const sessionPdf = readRecoverableSessionPdfMetadata(sessionRecord.serialized);
  if (sessionPdf && storedFileIdentityMatches(pdfRecord.blob, sessionPdf) === false) return state;
  if (isProjectRecord(existing)) {
    const existingPdf = await pdfs.get(key);
    if (!existingPdf && sessionPdf) {
      await pdfs.put({ key, blob: pdfRecord.blob });
    }
  } else {
    await Promise.all([
      sessions.put({
        key,
        projectId,
        serialized: sessionRecord.serialized,
        savedAt: sessionRecord.savedAt ?? Date.now(),
        pdfKey: key,
      }),
      pdfs.put({ key, blob: pdfRecord.blob }),
    ]);
  }
  const writes: Array<Promise<unknown>> = [];
  if (sessionRecord.pdfKey !== key) {
    writes.push(sessions.put({ ...sessionRecord, pdfKey: key }));
  }
  let nextState = state;
  if (state.activeProjectId !== projectId || state.activePdfKey !== key) {
    nextState = { ...state, activeProjectId: projectId, activePdfKey: key };
    writes.push(sessions.put(nextState));
  }
  if (legacyActivePdf) writes.push(pdfs.delete(ACTIVE_KEY));
  if (writes.length > 0) await Promise.all(writes);
  return nextState;
}

function readRecoverableSessionPdfMetadata(serialized: string): PdfMetadata | null {
  try {
    return deserializeSessionForRecovery(serialized).session.pdf;
  } catch {
    return null;
  }
}

function readStoredFileMetadata(blob: Blob): PdfMetadata | null {
  if (typeof File === "undefined" || !(blob instanceof File)) return null;
  if (!Number.isFinite(blob.lastModified)) return null;
  return { name: blob.name, size: blob.size, lastModified: blob.lastModified };
}

function pdfMetadataMatches(left: PdfMetadata, right: PdfMetadata): boolean {
  return (
    left.name === right.name && left.size === right.size && left.lastModified === right.lastModified
  );
}

function storedFileIdentityMatches(blob: Blob, sessionPdf: PdfMetadata): boolean | null {
  if (blob.size !== sessionPdf.size) return false;
  const storedPdf = readStoredFileMetadata(blob);
  return storedPdf && pdfMetadataMatches(sessionPdf, storedPdf);
}

const copiedPdfBlobs = new WeakSet<Blob>();

// A Blob's identity does not survive an IndexedDB round trip. Only copies prepared
// from that exact stored Blob inherit its write ID. Never reuse by name, size or date.
const savedPdfIds = new WeakMap<Blob, string>();

function savedPdf(record: PdfRecord): Blob {
  if (typeof record.contentId === "string" && record.contentId) {
    // Only the writer of detached bytes assigns an ID. The stored Blob already
    // provides the immutable backup; arrayBuffer() returns a separate copy.
    savedPdfIds.set(record.blob, record.contentId);
    copiedPdfBlobs.add(record.blob);
  }
  return record.blob;
}

export async function preparePdfSnapshot(
  blob: Blob,
  signal?: AbortSignal,
  verify?: (bytes: Uint8Array<ArrayBuffer>) => Promise<void>,
) {
  signal?.throwIfAborted();
  const bytes = new Uint8Array(await readBytes(blob));
  signal?.throwIfAborted();
  if (verify) {
    await verify(bytes);
    signal?.throwIfAborted();
  }
  // PDF.js transfers this buffer. Keep the existing immutable backup, or take an
  // independent copy from the buffer before handing it to the worker.
  if (copiedPdfBlobs.has(blob)) return { bytes, pdfBlob: blob };
  const pdfBlob = new Blob([bytes], { type: blob.type });
  copiedPdfBlobs.add(pdfBlob);
  return { bytes, pdfBlob };
}

export async function copyPdfBlob(blob: Blob): Promise<Blob> {
  if (copiedPdfBlobs.has(blob)) return blob;
  // Detach from the original file before a linked backup can be overwritten.
  // Limit temporary buffers even when the PDF is hundreds of MiB.
  const chunkSize = 8 * 1024 * 1024;
  const chunks: Blob[] = [];
  for (let offset = 0; offset < blob.size; offset += chunkSize) {
    const part = blob.size <= chunkSize ? blob : blob.slice(offset, offset + chunkSize);
    chunks.push(new Blob([await readBytes(part)]));
  }
  const copy = new Blob(chunks, { type: blob.type });
  copiedPdfBlobs.add(copy);
  return copy;
}

function readBytes(blob: Blob): Promise<ArrayBuffer> {
  return typeof blob.arrayBuffer === "function"
    ? blob.arrayBuffer()
    : new Promise<ArrayBuffer>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as ArrayBuffer);
        reader.onerror = () => reject(reader.error);
        reader.readAsArrayBuffer(blob);
      });
}

function canAdoptLegacyPair(sessionRecord: SessionRecord, pdfRecord: PdfRecord): boolean {
  const sessionPdf = readRecoverableSessionPdfMetadata(sessionRecord.serialized);
  return Boolean(sessionPdf && storedFileIdentityMatches(pdfRecord.blob, sessionPdf) !== false);
}

/** The project of an index that lags behind the active session, if that session still is it. */
async function readLaggingProjectId(
  transaction: PersistenceTransaction,
  state: SessionRecord | ProjectRecord | PersistenceStateRecord | undefined,
  activeSerialized: string,
): Promise<string | null> {
  if (!isPersistenceStateRecord(state) || !state.activeProjectId) return null;
  const project = await transaction
    .objectStore("sessions")
    .get(projectRecordKey(state.activeProjectId));
  const projectPdf = isProjectRecord(project)
    ? readRecoverableSessionPdfMetadata(project.serialized)
    : null;
  const activePdf = readRecoverableSessionPdfMetadata(activeSerialized);
  return projectPdf && activePdf && pdfMetadataMatches(projectPdf, activePdf)
    ? state.activeProjectId
    : null;
}

async function readOrCreatePersistenceState(
  transaction: PersistenceTransaction,
): Promise<PersistenceStateRecord> {
  const sessions = transaction.objectStore("sessions");
  const pdfs = transaction.objectStore("pdfs");
  const [existingState, activeSession, legacyActivePdf] = await Promise.all([
    sessions.get(STATE_KEY),
    sessions.get(ACTIVE_KEY),
    pdfs.get(ACTIVE_KEY),
  ]);
  const existing = isPersistenceStateRecord(existingState) ? existingState : undefined;
  const activeRecord =
    activeSession && !isPersistenceStateRecord(activeSession) ? activeSession : undefined;
  let activeRevision: string | null = null;
  let activePdf: PdfRecord | undefined;
  if (activeRecord) {
    const revision = activeRecord.revision;
    const validRevision = typeof revision === "string" && revision.length > 0;
    const linkedPdfKey = activeRecord.pdfKey ?? existing?.activePdfKey ?? null;
    if (validRevision && linkedPdfKey) {
      const linkedPdf = await pdfs.get(linkedPdfKey);
      if (linkedPdf) {
        activeRevision = revision;
        activePdf = linkedPdf;
      }
    } else if (
      validRevision &&
      !linkedPdfKey &&
      legacyActivePdf &&
      legacyActivePdf.revision === revision
    ) {
      activeRevision = revision;
      activePdf = legacyActivePdf;
    }
  }
  if (activeRevision !== null && activeRecord) {
    const nextState =
      existing && existing.activeRevision === activeRevision
        ? existing
        : {
            key: STATE_KEY,
            activeRevision,
            activeProjectId: await readLaggingProjectId(
              transaction,
              existingState,
              activeRecord.serialized,
            ),
            ...(existing?.activePdfKey ? { activePdfKey: existing.activePdfKey } : {}),
          };
    if (nextState !== existing) await sessions.put(nextState);
    return ensureActiveProject(transaction, nextState, activeRecord, activePdf, legacyActivePdf);
  }
  if (existing && existing.activeRevision !== null) {
    return existing;
  }
  if (activeSession || legacyActivePdf) {
    const protectedRevision = crypto.randomUUID();
    await sessions.put({ key: STATE_KEY, activeRevision: protectedRevision });
    return { key: STATE_KEY, activeRevision: protectedRevision };
  }
  if (existing) return existing;

  const [legacySession, legacyPdf] = await Promise.all([
    sessions.get(LEGACY_ACTIVE_KEY),
    pdfs.get(LEGACY_ACTIVE_KEY),
  ]);
  const legacyRevision = legacySession || legacyPdf ? crypto.randomUUID() : null;
  if (
    legacySession &&
    !isPersistenceStateRecord(legacySession) &&
    legacyPdf &&
    canAdoptLegacyPair(legacySession, legacyPdf) &&
    legacyRevision !== null
  ) {
    const projectId = crypto.randomUUID();
    const key = projectRecordKey(projectId);
    const savedAt = legacySession.savedAt ?? Date.now();
    const nextState: PersistenceStateRecord = {
      key: STATE_KEY,
      activeRevision: legacyRevision,
      activeProjectId: projectId,
      activePdfKey: key,
    };
    await Promise.all([
      sessions.put(nextState),
      sessions.put({
        ...legacySession,
        key: ACTIVE_KEY,
        revision: legacyRevision,
        pdfKey: key,
      }),
      sessions.put({
        key,
        projectId,
        serialized: legacySession.serialized,
        savedAt,
        pdfKey: key,
      }),
      pdfs.put({ key, blob: legacyPdf.blob }),
      sessions.delete(LEGACY_ACTIVE_KEY),
      pdfs.delete(LEGACY_ACTIVE_KEY),
    ]);
    return nextState;
  }
  await sessions.put({ key: STATE_KEY, activeRevision: legacyRevision });
  return { key: STATE_KEY, activeRevision: legacyRevision };
}

async function abort(transaction: PersistenceTransaction, error: Error): Promise<never> {
  transaction.abort();
  await transaction.done.catch(() => undefined);
  throw error;
}

async function requireExpectedRevision(
  transaction: PersistenceTransaction,
  expectedRevision: string | null,
): Promise<PersistenceStateRecord> {
  const state = await readOrCreatePersistenceState(transaction);
  if (state.activeRevision !== expectedRevision) {
    return abort(transaction, new PersistenceConflictError());
  }
  return state;
}

export async function loadSavedSession(): Promise<SavedSession | null> {
  const database = await getDatabase();
  const transaction = database.transaction(["sessions", "pdfs"], "readwrite");
  // A failed transaction rejects `done` as well as the request that failed. Callers get the error
  // from the request, so the extra rejection must not surface as unhandled.
  void transaction.done.catch(() => undefined);
  const state = await readOrCreatePersistenceState(transaction);
  if (state.activeRevision === null) {
    await transaction.done;
    return null;
  }
  const sessionRecord = await transaction.objectStore("sessions").get(ACTIVE_KEY);
  const pdfKey = sessionPdfKey(sessionRecord) ?? statePdfKey(state);
  const pdfRecord = pdfKey
    ? await transaction.objectStore("pdfs").get(pdfKey)
    : await transaction.objectStore("pdfs").get(ACTIVE_KEY);
  await transaction.done;
  if (
    !sessionRecord ||
    isPersistenceStateRecord(sessionRecord) ||
    !pdfRecord ||
    sessionRecord.revision !== state.activeRevision
  ) {
    throw new PersistenceLoadError("The saved session is incomplete.", state.activeRevision);
  }
  try {
    const decoded = deserializeSessionForRecovery(sessionRecord.serialized);
    if (storedFileIdentityMatches(pdfRecord.blob, decoded.session.pdf) === false) {
      throw new Error("The saved PDF does not match its session metadata.");
    }
    if (state.activeProjectId) {
      rememberProjectSessionSummary(
        state.activeProjectId,
        sessionRecord.serialized,
        decoded.session,
      );
    }
    return {
      projectId: state.activeProjectId ?? "",
      ...decoded,
      pdfBlob: savedPdf(pdfRecord),
      revision: state.activeRevision,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "The saved session is invalid.";
    throw new PersistenceLoadError(message, state.activeRevision);
  }
}

type ProjectSessionSummary = Pick<SavedProjectSummary, "name" | "pageCount">;

// Listing a project only needs its name and page count, but it must decode its whole session to
// skip invalid ones, which blocks the UI for every saved project. The result is a pure function of
// the serialized text, so it is kept per project and reused while that text is unchanged.
const projectSessionSummaries = new Map<
  string,
  { serialized: string; summary: ProjectSessionSummary | null }
>();

function readProjectSessionSummary(record: ProjectRecord): ProjectSessionSummary | null {
  const cached = projectSessionSummaries.get(record.projectId);
  if (cached?.serialized === record.serialized) return cached.summary;
  let summary: ProjectSessionSummary | null;
  try {
    const session = deserializeSessionForRecovery(record.serialized).session;
    summary = { name: session.pdf.name, pageCount: session.pageCount };
  } catch {
    summary = null;
  }
  projectSessionSummaries.set(record.projectId, { serialized: record.serialized, summary });
  return summary;
}

/**
 * Records a summary after a validated read or write. Reuse requires an exact match
 * of the serialized text, even when another tab edits or replaces the project.
 */
function rememberProjectSessionSummary(
  projectId: string,
  serialized: string,
  session: CurrentSession,
): void {
  projectSessionSummaries.set(projectId, {
    serialized,
    summary: { name: session.pdf.name, pageCount: session.pageCount },
  });
}

export async function listSavedProjects(): Promise<SavedProjectSummary[]> {
  const database = await getDatabase();
  const transaction = database.transaction(["sessions", "pdfs"], "readwrite");
  void transaction.done.catch(() => undefined);
  const state = await readOrCreatePersistenceState(transaction);
  const [records, pdfKeys] = await Promise.all([
    transaction.objectStore("sessions").getAll(IDBKeyRange.bound("project:", "project:\uffff")),
    transaction.objectStore("pdfs").getAllKeys(),
  ]);
  const storedPdfKeys = new Set<string>(pdfKeys);
  const listedProjectIds = new Set<string>();
  const projects = records.flatMap((record) => {
    if (!isProjectRecord(record)) return [];
    listedProjectIds.add(record.projectId);
    const summary = readProjectSessionSummary(record);
    if (!summary) return [];
    const isCurrent = record.projectId === state.activeProjectId;
    return [
      {
        id: record.projectId,
        name: summary.name,
        pageCount: summary.pageCount,
        savedAt: record.savedAt,
        isCurrent,
        pdfAvailable:
          storedPdfKeys.has(projectRecordKey(record.projectId)) ||
          (isCurrent && storedPdfKeys.has(ACTIVE_KEY)),
      },
    ];
  });
  for (const projectId of projectSessionSummaries.keys()) {
    if (!listedProjectIds.has(projectId)) projectSessionSummaries.delete(projectId);
  }
  await transaction.done;
  return projects.sort(
    (left, right) =>
      Number(right.isCurrent) - Number(left.isCurrent) || right.savedAt - left.savedAt,
  );
}

export async function loadSavedProject(projectId: string): Promise<Omit<SavedSession, "revision">> {
  const database = await getDatabase();
  const transaction = database.transaction(["sessions", "pdfs"], "readonly");
  void transaction.done.catch(() => undefined);
  const key = projectRecordKey(projectId);
  const [project, stateRecord, projectPdf] = await Promise.all([
    transaction.objectStore("sessions").get(key),
    transaction.objectStore("sessions").get(STATE_KEY),
    transaction.objectStore("pdfs").get(key),
  ]);
  const state = isPersistenceStateRecord(stateRecord) ? stateRecord : undefined;
  let pdf = projectPdf;
  if (!pdf && state && state.activeProjectId === projectId) {
    const activePdfKey = statePdfKey(state);
    if (activePdfKey && activePdfKey !== key) {
      pdf = await transaction.objectStore("pdfs").get(activePdfKey);
    }
    if (!pdf) pdf = await transaction.objectStore("pdfs").get(ACTIVE_KEY);
  }
  await transaction.done;
  if (!isProjectRecord(project) || !pdf) {
    throw new Error("The selected project is no longer available.");
  }
  try {
    const decoded = deserializeSessionForRecovery(project.serialized);
    if (storedFileIdentityMatches(pdf.blob, decoded.session.pdf) === false) {
      throw new Error("The saved PDF does not match its session metadata.");
    }
    return { ...decoded, projectId, pdfBlob: savedPdf(pdf) };
  } catch (error) {
    const message = error instanceof Error ? error.message : "The saved project is invalid.";
    throw new Error(message, { cause: error });
  }
}

async function readActivationPdf(
  database: IDBPDatabase<PlanispanDb>,
  key: string,
  projectId: string,
): Promise<PdfRecord | undefined> {
  const source = database.transaction(["sessions", "pdfs"], "readonly");
  void source.done.catch(() => undefined);
  const [sourceStateRecord, projectPdf, legacyActivePdf] = await Promise.all([
    source.objectStore("sessions").get(STATE_KEY),
    source.objectStore("pdfs").get(key),
    source.objectStore("pdfs").get(ACTIVE_KEY),
  ]);
  const sourceState = isPersistenceStateRecord(sourceStateRecord) ? sourceStateRecord : undefined;
  let sourcePdf = projectPdf;
  if (!sourcePdf && sourceState?.activeProjectId === projectId) {
    const activePdfKey = statePdfKey(sourceState);
    if (activePdfKey && activePdfKey !== key) {
      sourcePdf = await source.objectStore("pdfs").get(activePdfKey);
    }
    if (!sourcePdf) sourcePdf = legacyActivePdf;
  }
  await source.done;
  return sourcePdf;
}

export async function activateSavedProject(
  projectId: string,
  expectedRevision: string | null,
  currentSession?: CurrentSession,
  preparedPdf?: Blob,
): Promise<SavedSession> {
  const serializedCurrentSession = currentSession ? serializeSession(currentSession) : null;
  const database = await getDatabase();
  const key = projectRecordKey(projectId);
  const preparedId = preparedPdf ? savedPdfIds.get(preparedPdf) : undefined;
  let activePdfBlob: Blob;
  let contentId: string | undefined;
  if (preparedPdf && preparedId) {
    activePdfBlob = preparedPdf;
    contentId = preparedId;
  } else {
    // Older unmarked records and callers without a preview still take the
    // conservative independent snapshot outside the committing transaction.
    const sourcePdf = await readActivationPdf(database, key, projectId);
    if (!sourcePdf || (preparedPdf && sourcePdf.contentId !== undefined)) {
      throw new Error("The selected project is no longer available.");
    }
    activePdfBlob = await copyPdfBlob(sourcePdf.blob);
    contentId = sourcePdf.contentId;
  }
  const transaction = database.transaction(["sessions", "pdfs"], "readwrite");
  void transaction.done.catch(() => undefined);
  const state = await requireExpectedRevision(transaction, expectedRevision);
  const [project, projectPdfRecord, previousActivePdf] = await Promise.all([
    transaction.objectStore("sessions").get(key),
    transaction.objectStore("pdfs").get(key),
    readActivePdfRecord(transaction, state),
  ]);
  const pdf =
    projectPdfRecord ?? (state.activeProjectId === projectId ? previousActivePdf : undefined);
  // Only the committing transaction can certify that the preview still refers
  // to the current PDF, even if a different tab has since closed the project.
  if (!isProjectRecord(project) || !pdf || contentId !== pdf.contentId) {
    return abort(transaction, new Error("The selected project is no longer available."));
  }
  let decoded: ReturnType<typeof deserializeSessionForRecovery>;
  try {
    decoded = deserializeSessionForRecovery(project.serialized);
    if (storedFileIdentityMatches(pdf.blob, decoded.session.pdf) === false) {
      throw new Error("The saved PDF does not match its session metadata.");
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "The saved project is invalid.";
    return abort(transaction, new Error(message));
  }
  const writes: Array<Promise<unknown>> = [];
  if (state.activeProjectId && previousActivePdf) {
    writes.push(
      putProjectSessionSnapshot(
        transaction,
        state.activeProjectId,
        serializedCurrentSession,
        previousActivePdf.blob,
      ),
    );
  }
  const revision = crypto.randomUUID();
  writes.push(
    deleteUndoHistory(transaction),
    transaction.objectStore("sessions").put({
      key: ACTIVE_KEY,
      serialized: project.serialized,
      savedAt: Date.now(),
      revision,
      pdfKey: key,
    }),
    transaction.objectStore("pdfs").delete(ACTIVE_KEY),
    transaction.objectStore("sessions").put({
      key: STATE_KEY,
      activeRevision: revision,
      activeProjectId: projectId,
      activePdfKey: key,
    }),
  );
  if (!projectPdfRecord) {
    writes.push(transaction.objectStore("pdfs").put({ key, blob: pdf.blob }));
  }
  if (project.pdfKey !== key) {
    writes.push(transaction.objectStore("sessions").put({ ...project, pdfKey: key }));
  }
  await finishWrites(transaction, writes);
  rememberProjectSessionSummary(projectId, project.serialized, decoded.session);
  if (state.activeProjectId && serializedCurrentSession && previousActivePdf && currentSession) {
    rememberProjectSessionSummary(state.activeProjectId, serializedCurrentSession, currentSession);
  }
  return {
    ...decoded,
    projectId,
    pdfBlob: activePdfBlob,
    revision,
  };
}

export async function replaceSavedSession(
  session: CurrentSession,
  pdfBlob: Blob,
  expectedRevision: string | null,
  projectId: string = crypto.randomUUID(),
  currentSession?: CurrentSession,
  prepared?: PreparedSessionSnapshot,
): Promise<string> {
  return writeReplacedSession(
    prepared ? readPreparedSessionSnapshot(session, prepared) : serializeSession(session),
    session,
    pdfBlob,
    expectedRevision,
    projectId,
    currentSession,
  );
}

/**
 * Starts a project from a backup whose session still needs historical repair. The raw serialized
 * session is stored as-is so opening it keeps reporting the same repair requirements until the user
 * fixes the project and autosave writes a current-schema snapshot.
 */
export async function replaceSavedSessionForRecovery(
  serializedSession: string,
  pdfBlob: Blob,
  expectedRevision: string | null,
  projectId: string = crypto.randomUUID(),
  currentSession?: CurrentSession,
): Promise<string> {
  const decoded = deserializeSessionForRecovery(serializedSession);
  if (storedFileIdentityMatches(pdfBlob, decoded.session.pdf) === false) {
    throw new Error("The project PDF does not match its session metadata.");
  }
  return writeReplacedSession(
    serializedSession,
    decoded.session,
    pdfBlob,
    expectedRevision,
    projectId,
    currentSession,
  );
}

async function writeReplacedSession(
  serialized: string,
  session: CurrentSession,
  pdfBlob: Blob,
  expectedRevision: string | null,
  projectId: string,
  currentSession?: CurrentSession,
): Promise<string> {
  const serializedCurrentSession = currentSession ? serializeSession(currentSession) : null;
  const persistedPdfBlob = await copyPdfBlob(pdfBlob);
  const database = await getDatabase();
  const transaction = database.transaction(["sessions", "pdfs"], "readwrite");
  void transaction.done.catch(() => undefined);
  const state = await requireExpectedRevision(transaction, expectedRevision);
  const previousActivePdf = await readActivePdfRecord(transaction, state);
  const projectKey = projectRecordKey(projectId);
  const writes: Array<Promise<unknown>> = [];
  if (state.activeProjectId && previousActivePdf) {
    writes.push(
      putProjectSessionSnapshot(
        transaction,
        state.activeProjectId,
        serializedCurrentSession,
        previousActivePdf.blob,
      ),
    );
  }
  const revision = crypto.randomUUID();
  writes.push(
    deleteUndoHistory(transaction),
    transaction.objectStore("sessions").put({
      key: ACTIVE_KEY,
      serialized,
      savedAt: Date.now(),
      revision,
      pdfKey: projectKey,
    }),
    transaction.objectStore("pdfs").delete(ACTIVE_KEY),
    putProjectSnapshot(transaction, projectId, serialized, persistedPdfBlob),
    transaction.objectStore("sessions").put({
      key: STATE_KEY,
      activeRevision: revision,
      activeProjectId: projectId,
      activePdfKey: projectKey,
    }),
  );
  await finishWrites(transaction, writes);
  rememberProjectSessionSummary(projectId, serialized, session);
  if (state.activeProjectId && serializedCurrentSession && previousActivePdf && currentSession) {
    rememberProjectSessionSummary(state.activeProjectId, serializedCurrentSession, currentSession);
  }
  return revision;
}

async function putProjectSnapshot(
  transaction: PersistenceTransaction,
  projectId: string,
  serialized: string,
  pdfBlob: Blob,
  savedAt = Date.now(),
): Promise<void> {
  const key = projectRecordKey(projectId);
  await Promise.all([
    transaction.objectStore("sessions").put({
      key,
      projectId,
      serialized,
      savedAt,
      pdfKey: key,
    }),
    // Every replacement (including recovery) writes a fresh detached copy. Legacy
    // adoption and repair writers omit the ID, invalidating any earlier preview.
    transaction.objectStore("pdfs").put({ key, blob: pdfBlob, contentId: crypto.randomUUID() }),
  ]);
}

async function putProjectSessionSnapshot(
  transaction: PersistenceTransaction,
  projectId: string,
  serialized: string | null,
  fallbackPdfBlob?: Blob,
  savedAt = Date.now(),
): Promise<void> {
  const key = projectRecordKey(projectId);
  const existingPdf = await transaction.objectStore("pdfs").get(key);
  if (!existingPdf && fallbackPdfBlob) {
    await transaction.objectStore("pdfs").put({ key, blob: fallbackPdfBlob });
  }
  if (serialized === null) return;
  await transaction.objectStore("sessions").put({
    key,
    projectId,
    serialized,
    savedAt,
    pdfKey: key,
  });
}

async function putProjectSessionRecord(
  transaction: PersistenceTransaction,
  projectId: string,
  serialized: string,
  savedAt = Date.now(),
): Promise<void> {
  const key = projectRecordKey(projectId);
  await transaction.objectStore("sessions").put({
    key,
    projectId,
    serialized,
    savedAt,
    pdfKey: key,
  });
}

async function finishWrites(
  transaction: PersistenceTransaction,
  writes: Array<Promise<unknown>>,
): Promise<void> {
  try {
    await Promise.all(writes);
    await transaction.done;
  } catch (error) {
    await transaction.done.catch(() => undefined);
    throw error;
  }
}

export async function saveSessionMetadata(
  session: CurrentSession,
  expectedRevision: string,
  _preparedPdfBlob?: Blob,
  preparedSnapshot?: PreparedSessionSnapshot,
): Promise<string> {
  const serialized =
    preparedSnapshot === undefined
      ? serializeSession(session)
      : readPreparedSessionSnapshot(session, preparedSnapshot);
  const database = databaseInstance ?? (await getDatabase());
  const transaction = database.transaction(["sessions", "pdfs"], "readwrite");
  void transaction.done.catch(() => undefined);
  return saveSerializedSessionMetadata(serialized, () => expectedRevision, transaction, session);
}

async function saveSerializedSessionMetadata(
  serialized: string,
  expectedRevision: () => string,
  transaction: PersistenceTransaction,
  snapshot?: CurrentSession,
): Promise<string> {
  const state = await readOrCreatePersistenceState(transaction);
  const currentExpectedRevision = expectedRevision();
  if (state.activeRevision !== currentExpectedRevision) {
    return abort(transaction, new PersistenceConflictError());
  }
  const sessionRecord = await transaction.objectStore("sessions").get(ACTIVE_KEY);
  if (
    !sessionRecord ||
    isPersistenceStateRecord(sessionRecord) ||
    sessionRecord.revision !== currentExpectedRevision
  ) {
    return abort(
      transaction,
      new Error("Cannot save session metadata without its active session."),
    );
  }
  if (sessionRecord.serialized === serialized) {
    await finishWrites(
      transaction,
      snapshot && state.activeProjectId
        ? [
            putProjectSessionRecord(
              transaction,
              state.activeProjectId,
              serialized,
              sessionRecord.savedAt,
            ),
          ]
        : [],
    );
    if (snapshot && state.activeProjectId) {
      rememberProjectSessionSummary(state.activeProjectId, serialized, snapshot);
    }
    return currentExpectedRevision;
  }
  const revision = crypto.randomUUID();
  const writes: Array<Promise<unknown>> = [
    transaction.objectStore("sessions").put({
      ...sessionRecord,
      key: ACTIVE_KEY,
      serialized,
      savedAt: Date.now(),
      revision,
    }),
    transaction.objectStore("sessions").put({
      ...state,
      key: STATE_KEY,
      activeRevision: revision,
      activeProjectId: state.activeProjectId ?? null,
    }),
  ];
  if (snapshot && state.activeProjectId) {
    writes.push(putProjectSessionRecord(transaction, state.activeProjectId, serialized));
  }
  await finishWrites(transaction, writes);
  if (snapshot && state.activeProjectId) {
    rememberProjectSessionSummary(state.activeProjectId, serialized, snapshot);
  }
  return revision;
}

/**
 * Starts the IndexedDB transaction synchronously while the page is still in
 * beforeunload. The revision getter stays live so an already-started save from
 * this tab can finish first without weakening stale-writer protection.
 */
export function beginSessionMetadataSaveOnPageExit(
  session: CurrentSession,
  expectedRevision: () => string,
  _preparedPdfBlob: Blob,
  preparedSnapshot?: PreparedSessionSnapshot,
): Promise<string> | null {
  const database = databaseInstance;
  if (!database) return null;
  const serialized =
    preparedSnapshot === undefined
      ? serializeSession(session)
      : readPreparedSessionSnapshot(session, preparedSnapshot);
  const transaction = database.transaction(["sessions", "pdfs"], "readwrite");
  void transaction.done.catch(() => undefined);
  return saveSerializedSessionMetadata(serialized, expectedRevision, transaction, session);
}

export async function discardSavedSession(expectedRevision: string): Promise<void> {
  const database = await getDatabase();
  const transaction = database.transaction(["sessions", "pdfs"], "readwrite");
  void transaction.done.catch(() => undefined);
  const state = await requireExpectedRevision(transaction, expectedRevision);
  const writes: Array<Promise<unknown>> = [
    deleteUndoHistory(transaction),
    transaction.objectStore("sessions").delete(ACTIVE_KEY),
    transaction.objectStore("pdfs").delete(ACTIVE_KEY),
    transaction.objectStore("sessions").delete(LEGACY_ACTIVE_KEY),
    transaction.objectStore("pdfs").delete(LEGACY_ACTIVE_KEY),
    transaction.objectStore("sessions").put({
      key: STATE_KEY,
      activeRevision: null,
      activeProjectId: null,
      activePdfKey: null,
    }),
  ];
  if (state.activeProjectId) {
    const key = projectRecordKey(state.activeProjectId);
    writes.push(transaction.objectStore("sessions").delete(key));
    writes.push(transaction.objectStore("pdfs").delete(key));
  }
  if (state.activePdfKey) {
    writes.push(transaction.objectStore("pdfs").delete(state.activePdfKey));
  }
  await Promise.all(writes);
  await transaction.done;
}

/** Leaves no project open while keeping the active one, with its latest session, in the library. */
export async function closeActiveSession(
  expectedRevision: string | null,
  currentSession?: CurrentSession,
): Promise<void> {
  const serializedCurrentSession = currentSession ? serializeSession(currentSession) : null;
  const database = await getDatabase();
  const transaction = database.transaction(["sessions", "pdfs"], "readwrite");
  void transaction.done.catch(() => undefined);
  const state = await requireExpectedRevision(transaction, expectedRevision);
  const activePdf = await readActivePdfRecord(transaction, state);
  const writes: Array<Promise<unknown>> = [];
  if (state.activeProjectId && activePdf) {
    writes.push(
      putProjectSessionSnapshot(
        transaction,
        state.activeProjectId,
        serializedCurrentSession,
        activePdf.blob,
      ),
    );
  }
  writes.push(
    deleteUndoHistory(transaction),
    transaction.objectStore("sessions").delete(ACTIVE_KEY),
    transaction.objectStore("pdfs").delete(ACTIVE_KEY),
    transaction.objectStore("sessions").delete(LEGACY_ACTIVE_KEY),
    transaction.objectStore("pdfs").delete(LEGACY_ACTIVE_KEY),
    transaction.objectStore("sessions").put({
      key: STATE_KEY,
      activeRevision: null,
      activeProjectId: null,
      activePdfKey: null,
    }),
  );
  await finishWrites(transaction, writes);
  if (state.activeProjectId && serializedCurrentSession && activePdf && currentSession) {
    rememberProjectSessionSummary(state.activeProjectId, serializedCurrentSession, currentSession);
  }
}

export async function discardSavedProject(
  projectId: string,
  expectedRevision: string | null,
): Promise<boolean> {
  const database = await getDatabase();
  const transaction = database.transaction(["sessions", "pdfs"], "readwrite");
  void transaction.done.catch(() => undefined);
  const state = await requireExpectedRevision(transaction, expectedRevision);
  const key = projectRecordKey(projectId);
  const project = await transaction.objectStore("sessions").get(key);
  if (!isProjectRecord(project)) {
    return abort(transaction, new Error("The selected project is no longer available."));
  }
  const isActive = state.activeProjectId === projectId || state.activePdfKey === key;
  const writes: Array<Promise<unknown>> = [
    transaction.objectStore("sessions").delete(key),
    transaction.objectStore("pdfs").delete(key),
  ];
  if (isActive) {
    writes.push(
      deleteUndoHistory(transaction),
      transaction.objectStore("sessions").delete(ACTIVE_KEY),
      transaction.objectStore("pdfs").delete(ACTIVE_KEY),
      transaction.objectStore("sessions").delete(LEGACY_ACTIVE_KEY),
      transaction.objectStore("pdfs").delete(LEGACY_ACTIVE_KEY),
      transaction.objectStore("sessions").put({
        key: STATE_KEY,
        activeRevision: null,
        activeProjectId: null,
        activePdfKey: null,
      }),
    );
  }
  await Promise.all(writes);
  await transaction.done;
  return isActive;
}

/** The shared connection, for the lazily loaded Undo history storage. */
export async function openSessionsTransaction<Mode extends IDBTransactionMode>(mode: Mode) {
  const database = databaseInstance ?? (await getDatabase());
  return database.transaction("sessions", mode);
}

/** Whether `state`, the `persistence-v2` record, has `revision` active for `projectId`. */
export function isActiveRevision(state: unknown, projectId: string, revision: string): boolean {
  const record = state as PersistenceStateRecord | undefined;
  return (
    isPersistenceStateRecord(record) &&
    record.activeRevision === revision &&
    record.activeProjectId === projectId
  );
}

export async function resetPersistenceForTests(): Promise<void> {
  projectSessionSummaries.clear();
  if (databasePromise) {
    const database = await databasePromise;
    database.close();
    databasePromise = null;
    databaseInstance = null;
  }
  await deleteDB(DATABASE_NAME);
}
