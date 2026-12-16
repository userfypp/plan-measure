import type { CurrentSession, PageState } from "../types/domain";
import { isActiveRevision, openSessionsTransaction, STATE_KEY } from "./persistence";
import { assertValidSessionV20 } from "./persistenceValidation";

const UNDO_HISTORY_KEY = "undo-history-v1";
const UNDO_HISTORY_REVISION_KEY = "undo-history-revision-v1";
const UNDO_HISTORY_FORMAT = 1;
const UNDO_HISTORY_SCHEMA_VERSION: CurrentSession["schemaVersion"] = 20;
const ENTRY_PREFIX = `${UNDO_HISTORY_KEY}:`;
const PAGE_PREFIX = `${ENTRY_PREFIX}page:`;
const MAX_STORED_ENTRIES = 10_000;

export interface UndoHistory {
  undo: readonly CurrentSession[];
  redo: readonly CurrentSession[];
}

interface UndoHistoryMetaRecord {
  key: string;
  format: number;
  projectId: string;
  token: string;
  undoCount: number;
  redoCount: number;
}

interface UndoHistoryEntryRecord {
  key: string;
  session: Omit<CurrentSession, "pages">;
  pageIds: Record<string, string>;
}

interface UndoHistoryPageRecord {
  key: string;
  page: PageState;
}

interface UndoHistoryRevisionRecord {
  key: string;
  revision: string;
}

// The history records share the `sessions` store but are not part of `PlanispanDb`'s value
// union: widening it would make every `record.serialized` and `"projectId" in record` check in
// `persistence.ts` handle them. They carry neither `serialized` nor `activeRevision`, so those
// guards already skip them, and every flow that replaces the active session deletes them.
interface UndoHistoryStore {
  get(key: string | IDBKeyRange): Promise<unknown>;
  getAllKeys(query: IDBKeyRange): Promise<string[]>;
  put(
    record:
      | UndoHistoryMetaRecord
      | UndoHistoryEntryRecord
      | UndoHistoryPageRecord
      | UndoHistoryRevisionRecord,
  ): Promise<unknown>;
  delete(key: string): Promise<unknown>;
}

/**
 * What the previous successful write left in the database, by reference. Sessions and pages are
 * weakly held so a closed project can be collected; the token proves the records are still the
 * ones this module wrote, even when another tab wrote in between.
 */
interface WrittenHistory {
  projectId: string;
  token: string;
  undo: readonly WeakRef<CurrentSession>[];
  redo: readonly WeakRef<CurrentSession>[];
  pageIds: WeakMap<PageState, string>;
  storedPageIds: ReadonlySet<string>;
}

let writtenHistory: WrittenHistory | null = null;

function entryKey(kind: "undo" | "redo", index: number): string {
  return `${ENTRY_PREFIX}${kind}:${index}`;
}

function pageKey(id: string): string {
  return `${PAGE_PREFIX}${id}`;
}

function entryRange(): IDBKeyRange {
  // "page:" sorts below "redo:" and "undo:", so this covers both stacks and no pages.
  return IDBKeyRange.bound(`${ENTRY_PREFIX}redo:`, `${ENTRY_PREFIX}undo:\uffff`);
}

function pageRange(): IDBKeyRange {
  return IDBKeyRange.bound(PAGE_PREFIX, `${PAGE_PREFIX}\uffff`);
}

function isValidCount(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value <= MAX_STORED_ENTRIES
  );
}

function readMeta(value: unknown): UndoHistoryMetaRecord | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Partial<UndoHistoryMetaRecord>;
  return record.format === UNDO_HISTORY_FORMAT &&
    typeof record.projectId === "string" &&
    record.projectId.length > 0 &&
    typeof record.token === "string" &&
    record.token.length > 0 &&
    isValidCount(record.undoCount) &&
    isValidCount(record.redoCount)
    ? (record as UndoHistoryMetaRecord)
    : null;
}

function isEntryRecord(value: unknown): value is UndoHistoryEntryRecord {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Partial<UndoHistoryEntryRecord>;
  return (
    typeof record.key === "string" &&
    typeof record.session === "object" &&
    record.session !== null &&
    typeof record.pageIds === "object" &&
    record.pageIds !== null &&
    !Array.isArray(record.pageIds) &&
    Object.values(record.pageIds).every((id) => typeof id === "string" && id.length > 0)
  );
}

function isPageRecord(value: unknown): value is UndoHistoryPageRecord {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Partial<UndoHistoryPageRecord>;
  return typeof record.key === "string" && typeof record.page === "object" && record.page !== null;
}

/**
 * Stores the Undo and Redo stacks tied to `revision` by a separate label so that a save that
 * leaves the stacks alone only rewrites the label. `history: null` writes the label only.
 * Each entry and each distinct page is a record of its own, and only entries and pages that were
 * not stored by the previous write are cloned again, so a save does not clone the whole history.
 * Nothing is written, and false is returned, unless `revision` still is the active one of
 * `projectId`. It never throws: the history is an extra and must not affect saving.
 */
export async function writeUndoHistory(
  projectId: string,
  revision: string,
  history: UndoHistory | null,
): Promise<boolean> {
  try {
    const transaction = await openSessionsTransaction("readwrite");
    void transaction.done.catch(() => undefined);
    const sessions = transaction.objectStore("sessions");
    const store = sessions as unknown as UndoHistoryStore;
    if (!isActiveRevision(await sessions.get(STATE_KEY), projectId, revision)) {
      transaction.abort();
      await transaction.done.catch(() => undefined);
      return false;
    }
    if (!history) {
      await store.put({ key: UNDO_HISTORY_REVISION_KEY, revision });
      await transaction.done;
      return true;
    }

    const [storedMeta, existingEntryKeys, existingPageKeys] = await Promise.all([
      store.get(UNDO_HISTORY_KEY),
      store.getAllKeys(entryRange()),
      store.getAllKeys(pageRange()),
    ]);
    const meta = readMeta(storedMeta);
    const cached = writtenHistory;
    const existingEntries = new Set(existingEntryKeys);
    const existingPages = new Set(existingPageKeys);
    const cachedEntriesIntact =
      cached !== null &&
      meta !== null &&
      cached.projectId === projectId &&
      meta.projectId === projectId &&
      meta.token === cached.token &&
      meta.undoCount === cached.undo.length &&
      meta.redoCount === cached.redo.length &&
      cached.undo.every((_, index) => existingEntries.has(entryKey("undo", index))) &&
      cached.redo.every((_, index) => existingEntries.has(entryKey("redo", index))) &&
      existingEntries.size === cached.undo.length + cached.redo.length &&
      [...cached.storedPageIds].every((id) => existingPages.has(pageKey(id)));
    const trusted = cachedEntriesIntact ? cached : null;

    const writes: Promise<unknown>[] = [];
    const expectedKeys = new Set<string>();
    const referencedPages = new Set<string>();
    const nextPageIds = new WeakMap<PageState, string>();

    const addEntry = (kind: "undo" | "redo", index: number, session: CurrentSession) => {
      const key = entryKey(kind, index);
      const { pages, ...shell } = session;
      const pageEntries = Object.entries(pages).map(([number, page]) => ({
        number,
        page,
        known: trusted?.pageIds.get(page) ?? nextPageIds.get(page),
      }));
      const unchanged =
        trusted !== null &&
        (kind === "undo" ? trusted.undo[index] : trusted.redo[index])?.deref() === session &&
        pageEntries.every(({ known }) => known !== undefined);
      expectedKeys.add(key);
      const pageIds: Record<string, string> = {};
      if (unchanged) {
        for (const { number, page, known } of pageEntries) {
          pageIds[number] = known!;
          nextPageIds.set(page, known!);
          referencedPages.add(known!);
        }
        return;
      }
      for (const { number, page, known } of pageEntries) {
        const id = known ?? crypto.randomUUID();
        pageIds[number] = id;
        nextPageIds.set(page, id);
        referencedPages.add(id);
        if (!known) writes.push(store.put({ key: pageKey(id), page }));
      }
      writes.push(store.put({ key, session: shell, pageIds }));
    };

    history.undo.forEach((session, index) => addEntry("undo", index, session));
    history.redo.forEach((session, index) => addEntry("redo", index, session));

    for (const key of existingEntryKeys) {
      if (!expectedKeys.has(key)) writes.push(store.delete(key));
    }
    for (const key of existingPageKeys) {
      if (!referencedPages.has(key.slice(PAGE_PREFIX.length))) writes.push(store.delete(key));
    }
    const token = trusted?.token ?? crypto.randomUUID();
    writes.push(
      store.put({
        key: UNDO_HISTORY_KEY,
        format: UNDO_HISTORY_FORMAT,
        projectId,
        token,
        undoCount: history.undo.length,
        redoCount: history.redo.length,
      }),
      store.put({ key: UNDO_HISTORY_REVISION_KEY, revision }),
    );
    await Promise.all(writes);
    await transaction.done;
    writtenHistory = {
      projectId,
      token,
      undo: history.undo.map((session) => new WeakRef(session)),
      redo: history.redo.map((session) => new WeakRef(session)),
      pageIds: nextPageIds,
      storedPageIds: referencedPages,
    };
    return true;
  } catch {
    return false;
  }
}

function isRestorableHistoryEntry(entry: unknown, base: CurrentSession): entry is CurrentSession {
  if (typeof entry !== "object" || entry === null) return false;
  const candidate = entry as Partial<CurrentSession>;
  if (
    candidate.schemaVersion !== UNDO_HISTORY_SCHEMA_VERSION ||
    candidate.pageCount !== base.pageCount ||
    candidate.pdf?.name !== base.pdf.name ||
    candidate.pdf?.size !== base.pdf.size
  ) {
    return false;
  }
  try {
    assertValidSessionV20(entry as unknown as Record<string, unknown>);
    return true;
  } catch {
    return false;
  }
}

function rebuildSession(
  record: UndoHistoryEntryRecord,
  pages: Map<string, PageState>,
): CurrentSession | null {
  const restored: Record<number, PageState> = {};
  for (const [number, id] of Object.entries(record.pageIds)) {
    if (!/^[1-9]\d*$/.test(number)) return null;
    const pageNumber = Number(number);
    const page = pages.get(id);
    if (!page || page.pageNumber !== pageNumber || !Number.isSafeInteger(pageNumber)) return null;
    restored[pageNumber] = page;
  }
  return { ...record.session, pages: restored };
}

/**
 * Reads the stacks written for `projectId` while `revision` was active. Returns null unless the
 * label names `revision` and every entry is a complete session of the same plan as `base`. It
 * never throws.
 */
export async function loadUndoHistory(
  projectId: string,
  revision: string,
  base: CurrentSession,
): Promise<UndoHistory | null> {
  try {
    const transaction = await openSessionsTransaction("readonly");
    void transaction.done.catch(() => undefined);
    const store = transaction.objectStore("sessions") as unknown as UndoHistoryStore;
    const [storedMeta, label] = (await Promise.all([
      store.get(UNDO_HISTORY_KEY),
      store.get(UNDO_HISTORY_REVISION_KEY),
    ])) as [unknown, Partial<UndoHistoryRevisionRecord> | undefined];
    const meta = readMeta(storedMeta);
    if (!meta || meta.projectId !== projectId || label?.revision !== revision) return null;

    const keys = [
      ...Array.from({ length: meta.undoCount }, (_, index) => entryKey("undo", index)),
      ...Array.from({ length: meta.redoCount }, (_, index) => entryKey("redo", index)),
    ];
    const records = (await Promise.all(keys.map((key) => store.get(key)))) as unknown[];
    if (!records.every(isEntryRecord)) return null;
    const pageIds = new Set(records.flatMap((record) => Object.values(record.pageIds)));
    const storedPages = (await Promise.all(
      [...pageIds].map(async (id) => [id, await store.get(pageKey(id))] as const),
    )) as [string, unknown][];
    const pages = new Map<string, PageState>();
    for (const [id, raw] of storedPages) {
      if (!isPageRecord(raw)) return null;
      pages.set(id, raw.page);
    }
    const sessions = records.map((record) => rebuildSession(record, pages));
    if (sessions.some((session) => !session || !isRestorableHistoryEntry(session, base))) {
      return null;
    }
    await transaction.done;
    const history = {
      undo: sessions.slice(0, meta.undoCount) as CurrentSession[],
      redo: sessions.slice(meta.undoCount) as CurrentSession[],
    };
    const pageIdByPage = new WeakMap<PageState, string>();
    for (const [id, page] of pages) pageIdByPage.set(page, id);
    writtenHistory = {
      projectId,
      token: meta.token,
      undo: history.undo.map((session) => new WeakRef(session)),
      redo: history.redo.map((session) => new WeakRef(session)),
      pageIds: pageIdByPage,
      storedPageIds: pageIds,
    };
    return history;
  } catch {
    return null;
  }
}
