import "fake-indexeddb/auto";
import { openDB } from "idb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEmptySession } from "../app/sessionState";
import type { CurrentSession } from "../types/domain";
import {
  activateSavedProject,
  closeActiveSession,
  discardSavedProject,
  discardSavedSession,
  listSavedProjects,
  loadSavedProject,
  loadSavedSession,
  PersistenceConflictError,
  PersistenceLoadError,
  preparePdfSnapshot,
  replaceSavedSession,
  replaceSavedSessionForRecovery,
  resetPersistenceForTests,
  saveSessionMetadata,
} from "./persistence";
import { deserializeSession, serializeSession } from "./persistenceCodec";

beforeEach(resetPersistenceForTests);
afterEach(async () => {
  vi.restoreAllMocks();
  await resetPersistenceForTests();
});

// Not valid UTF-8, so a copy through text would change these bytes.
const pdfBytes = (seed: number) =>
  Uint8Array.from([0x25, 0x50, 0x44, 0x46, 0xff, 0x00, 0xfe, 0x80, 0xc3, 0x28, seed]);
const pdfBlob = (seed: number) => new Blob([pdfBytes(seed)], { type: "application/pdf" });

const sessionNamed = (name: string): CurrentSession =>
  createEmptySession({ name, size: pdfBytes(0).length, lastModified: 1 }, 1);
const relabeled = (session: CurrentSession, label: string): CurrentSession => ({
  ...session,
  pageLabelOverrides: { 1: label },
});

const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());

type StoredRecord = Record<string, unknown> & { key: string };

function withDatabase<T>(run: (database: IDBDatabase) => Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("plan-measure");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const database = request.result;
      run(database)
        .then(resolve, reject)
        .finally(() => database.close());
    };
  });
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/** Everything stored, with each PDF as its bytes, so two snapshots can be compared exactly. */
async function storedRecords() {
  const { sessions, pdfs } = await withDatabase(async (database) => {
    const transaction = database.transaction(["sessions", "pdfs"]);
    return {
      sessions: await requestResult<StoredRecord[]>(transaction.objectStore("sessions").getAll()),
      pdfs: await requestResult<StoredRecord[]>(transaction.objectStore("pdfs").getAll()),
    };
  });
  return {
    sessions,
    pdfs: await Promise.all(
      pdfs.map(async ({ blob, ...record }) => ({ ...record, bytes: await bytesOf(blob as Blob) })),
    ),
  };
}

function editStore(store: "sessions" | "pdfs", edit: (records: IDBObjectStore) => void) {
  return withDatabase(async (database) => {
    const transaction = database.transaction(store, "readwrite");
    edit(transaction.objectStore(store));
    await new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
  });
}

const storedRecord = (records: StoredRecord[], key: string) =>
  records.find((record) => record.key === key);

const tearActivePair = (store: "sessions" | "pdfs") =>
  store === "sessions"
    ? editStore("sessions", (sessions) => sessions.delete("active-v2"))
    : editStore("pdfs", (pdfs) => pdfs.delete("project:second"));
const storeActivePdf = (blob: Blob) =>
  editStore("pdfs", (pdfs) => {
    pdfs.put({ key: "project:second", blob });
  });
const storeLegacyActivePdf = (blob: Blob, revision: string) =>
  editStore("pdfs", (pdfs) => {
    pdfs.put({ key: "active-v2", blob, revision });
  });
const storeState = (activeRevision: string) =>
  editStore("sessions", (sessions) =>
    sessions.put({ key: "persistence-v2", activeRevision, activeProjectId: "second" }),
  );
/** Recreates the old layout where only active-v2 kept the PDF of the current project. */
async function keepOnlyLegacyActivePdf(revision: string, blob: Blob) {
  await editStore("sessions", (sessions) => {
    const request = sessions.get("active-v2");
    request.onsuccess = () => {
      const record = request.result as StoredRecord;
      delete record.pdfKey;
      sessions.put(record);
    };
  });
  await editStore("sessions", (sessions) =>
    sessions.put({ key: "persistence-v2", activeRevision: revision, activeProjectId: "second" }),
  );
  await editStore("pdfs", (pdfs) => pdfs.delete("project:second"));
  await storeLegacyActivePdf(blob, revision);
}

/** What an old build leaves behind when it stored a pair this one cannot prove belongs together. */
async function leaveLegacyPair(blob: Blob) {
  const serialized = serializeSession(sessionNamed("legacy.pdf"));
  await editStore("sessions", (sessions) =>
    sessions.put({ key: "active", serialized, savedAt: 1 }),
  );
  await editStore("pdfs", (pdfs) => pdfs.put({ key: "active", blob }));
}

interface Seeded {
  revision: string;
  staleRevision: string;
  original: CurrentSession;
}

/** Project "first" is saved, then project "second" becomes the active one with an Undo history. */
async function seed(): Promise<Seeded> {
  const first = sessionNamed("first.pdf");
  const staleRevision = await replaceSavedSession(first, pdfBlob(1), null, "first");
  const original = sessionNamed("second.pdf");
  const revision = await replaceSavedSession(original, pdfBlob(2), staleRevision, "second", first);
  await editStore("sessions", (sessions) => sessions.put({ key: "undo-history", revision }));
  return { revision, staleRevision, original };
}

/**
 * Fails the transaction at its Nth `put` as a full disk does: the write is accepted, then the
 * transaction aborts with `QuotaExceededError`, the writes still queued fail with `AbortError`, and
 * everything rolls back. On the last write this is the failure a browser reports at commit.
 */
function failOnPut(writeNumber: number) {
  const original = IDBObjectStore.prototype.put as (...args: unknown[]) => IDBRequest;
  let writes = 0;
  vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (
    this: IDBObjectStore,
    ...args: unknown[]
  ) {
    const request = original.apply(this, args);
    writes += 1;
    if (writes === writeNumber) {
      const transaction = this.transaction as IDBTransaction & { _abort(name: string): void };
      request.addEventListener("success", () => transaction._abort("QuotaExceededError"));
    }
    return request;
  } as never);
}

describe("a write that fails for lack of space", () => {
  interface Operation {
    label: string;
    writes: number;
    run(seeded: Seeded): Promise<unknown>;
    /** What the active session and project "second" hold once this has succeeded. */
    active(seeded: Seeded): CurrentSession | null;
    second(seeded: Seeded): CurrentSession;
  }

  const outgoing = ({ original }: Seeded) => relabeled(original, "outgoing");
  const edited = ({ original }: Seeded) => relabeled(original, "edited");

  const operations: Operation[] = [
    {
      label: "replacing the session",
      writes: 4,
      run: ({ revision }) =>
        replaceSavedSession(sessionNamed("third.pdf"), pdfBlob(3), revision, "new"),
      active: () => sessionNamed("third.pdf"),
      second: ({ original }) => original,
    },
    {
      label: "replacing the session and saving the outgoing one",
      writes: 5,
      run: (seeded) =>
        replaceSavedSession(
          sessionNamed("third.pdf"),
          pdfBlob(3),
          seeded.revision,
          "new",
          outgoing(seeded),
        ),
      active: () => sessionNamed("third.pdf"),
      second: outgoing,
    },
    {
      label: "activating a project and saving the outgoing one",
      writes: 3,
      run: (seeded) => activateSavedProject("first", seeded.revision, outgoing(seeded)),
      active: () => sessionNamed("first.pdf"),
      second: outgoing,
    },
    {
      label: "closing the project and saving its latest session",
      writes: 2,
      run: (seeded) => closeActiveSession(seeded.revision, outgoing(seeded)),
      active: () => null,
      second: outgoing,
    },
    {
      label: "saving the session metadata",
      writes: 3,
      run: (seeded) => saveSessionMetadata(edited(seeded), seeded.revision),
      active: edited,
      second: edited,
    },
  ];

  const failures = operations.flatMap((operation) =>
    Array.from({ length: operation.writes }, (_, index) => ({
      ...operation,
      writeNumber: index + 1,
    })),
  );

  it.each(failures)(
    "$label keeps every record intact when write $writeNumber of $writes fails",
    async ({ writeNumber, writes, run }) => {
      const seeded = await seed();
      const before = await storedRecords();
      failOnPut(writeNumber);

      await expect(run(seeded)).rejects.toMatchObject({
        name: writeNumber === writes ? "QuotaExceededError" : "AbortError",
      });

      vi.restoreAllMocks();
      expect(await storedRecords()).toStrictEqual(before);
    },
  );

  it.each(operations)(
    "$label succeeds on retry once there is space",
    async ({ writes, run, active, second }) => {
      const seeded = await seed();
      failOnPut(writes);
      await expect(run(seeded)).rejects.toMatchObject({ name: "QuotaExceededError" });
      vi.restoreAllMocks();

      await run(seeded);

      expect((await loadSavedSession())?.session ?? null).toStrictEqual(active(seeded));
      expect((await loadSavedProject("second")).session).toStrictEqual(second(seeded));
    },
  );
});

describe("stored PDF bytes", () => {
  const pdfOf = (records: Awaited<ReturnType<typeof storedRecords>>, key: string) =>
    storedRecord(records.pdfs, key)?.bytes;

  it("stores the replaced PDF byte for byte in one project copy", async () => {
    await replaceSavedSession(sessionNamed("plan.pdf"), pdfBlob(1), null, "project");

    const records = await storedRecords();
    expect(pdfOf(records, "active-v2")).toBeUndefined();
    expect(pdfOf(records, "project:project")).toStrictEqual(pdfBytes(1));
    expect(records.pdfs.map(({ key }) => key)).toStrictEqual(["project:project"]);
  });

  it("keeps the selected project's single PDF copy when it becomes active", async () => {
    const { revision, original } = await seed();

    const activated = await activateSavedProject("first", revision, original);

    const records = await storedRecords();
    expect(await bytesOf(activated.pdfBlob)).toStrictEqual(pdfBytes(1));
    expect(pdfOf(records, "active-v2")).toBeUndefined();
    expect(pdfOf(records, "project:first")).toStrictEqual(pdfBytes(1));
    expect(pdfOf(records, "project:second")).toStrictEqual(pdfBytes(2));
  });

  it("keeps the bytes and writes only sessions when the metadata is saved", async () => {
    const { revision, original } = await seed();
    const originalPut = IDBObjectStore.prototype.put;
    const writtenStores: string[] = [];
    vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (
      this: IDBObjectStore,
      value: unknown,
    ) {
      writtenStores.push(this.name);
      return originalPut.call(this, value as never);
    });

    await saveSessionMetadata(relabeled(original, "edited"), revision);

    expect(writtenStores).not.toContain("pdfs");
    const records = await storedRecords();
    expect(pdfOf(records, "active-v2")).toBeUndefined();
    expect(pdfOf(records, "project:second")).toStrictEqual(pdfBytes(2));
    expect(await bytesOf((await loadSavedSession())!.pdfBlob)).toStrictEqual(pdfBytes(2));
  });

  it("keeps the project's bytes after closing it", async () => {
    const { revision, original } = await seed();

    await closeActiveSession(revision, relabeled(original, "edited"));

    const records = await storedRecords();
    expect(pdfOf(records, "active-v2")).toBeUndefined();
    expect(await bytesOf((await loadSavedProject("second")).pdfBlob)).toStrictEqual(pdfBytes(2));
  });

  it.each<[string, (seeded: Seeded) => Promise<unknown>]>([
    ["closing it", (s) => closeActiveSession(s.revision, s.original)],
    ["leaving it for another", (s) => activateSavedProject("first", s.revision, s.original)],
    [
      "replacing it",
      (s) => replaceSavedSession(sessionNamed("third.pdf"), pdfBlob(3), s.revision, "third"),
    ],
  ])(
    "keeps the legacy active bytes when %s a project whose own copy is lost",
    async (_label, run) => {
      const seeded = await seed();
      await storeLegacyActivePdf(pdfBlob(2), seeded.revision);
      await editStore("pdfs", (pdfs) => pdfs.delete("project:second"));

      await run(seeded);

      const records = await storedRecords();
      expect(pdfOf(records, "active-v2")).toBeUndefined();
      expect(pdfOf(records, "project:second")).toStrictEqual(pdfBytes(2));
    },
  );
});

describe("loading, activating and discarding what cannot be used", () => {
  const unsupported = JSON.stringify({ schemaVersion: 99 });
  const unsupportedMessage = "The saved session uses an unsupported schema.";
  const unavailableMessage = "The selected project is no longer available.";
  const mismatchMessage = "The saved PDF does not match its session metadata.";

  const corruptProject = () =>
    editStore("sessions", (sessions) =>
      sessions.put({
        key: "project:first",
        projectId: "first",
        serialized: unsupported,
        savedAt: 1,
      }),
    );
  const swapProjectPdf = () =>
    editStore("pdfs", (pdfs) =>
      pdfs.put({
        key: "project:first",
        blob: new File([pdfBytes(9)], "other.pdf", { lastModified: 1 }),
      }),
    );

  it.each<[string, (seeded: Seeded) => Promise<unknown>]>([
    ["activating a project", (s) => activateSavedProject("first", s.staleRevision, s.original)],
    ["discarding a project", (s) => discardSavedProject("first", s.staleRevision)],
  ])("%s with a stale revision changes nothing", async (_label, run) => {
    const seeded = await seed();
    const before = await storedRecords();

    const failure = run(seeded);

    await expect(failure).rejects.toBeInstanceOf(PersistenceConflictError);
    await expect(failure).rejects.toThrow("The saved session changed in another tab.");
    expect(await storedRecords()).toStrictEqual(before);
  });

  it.each<[string, (seeded: Seeded) => Promise<unknown>]>([
    ["loading", () => loadSavedProject("gone")],
    ["activating", (s) => activateSavedProject("gone", s.revision, s.original)],
    ["discarding", (s) => discardSavedProject("gone", s.revision)],
  ])("%s a project that does not exist changes nothing", async (_label, run) => {
    const seeded = await seed();
    const before = await storedRecords();

    await expect(run(seeded)).rejects.toThrow(unavailableMessage);

    expect(await storedRecords()).toStrictEqual(before);
  });

  it.each<[string, () => Promise<void>, string, (seeded: Seeded) => Promise<unknown>]>([
    ["loading a corrupt", corruptProject, unsupportedMessage, () => loadSavedProject("first")],
    [
      "activating a corrupt",
      corruptProject,
      unsupportedMessage,
      (s) => activateSavedProject("first", s.revision, s.original),
    ],
    ["loading a mismatched", swapProjectPdf, mismatchMessage, () => loadSavedProject("first")],
    [
      "activating a mismatched",
      swapProjectPdf,
      mismatchMessage,
      (s) => activateSavedProject("first", s.revision, s.original),
    ],
  ])("%s project reports why and changes nothing", async (_label, damage, message, run) => {
    const seeded = await seed();
    await damage();
    const before = await storedRecords();

    await expect(run(seeded)).rejects.toThrow(message);

    expect(await storedRecords()).toStrictEqual(before);
  });

  it.each<[string, (seeded: Seeded) => Promise<unknown>]>([
    ["loading", () => loadSavedProject("first")],
    ["activating", (s) => activateSavedProject("first", s.revision, s.original)],
    ["discarding", (s) => discardSavedProject("first", s.revision)],
  ])("%s a project whose session is gone but whose PDF remains", async (_label, run) => {
    const seeded = await seed();
    await editStore("sessions", (sessions) => sessions.delete("project:first"));
    const before = await storedRecords();

    await expect(run(seeded)).rejects.toThrow(unavailableMessage);

    expect(await storedRecords()).toStrictEqual(before);
  });

  it("uses the marked stored Blob unchanged and checks its ID in the committing transaction", async () => {
    const { revision, original } = await seed();
    const preview = await loadSavedProject("first");
    const prepared = await preparePdfSnapshot(preview.pdfBlob);
    expect(prepared.pdfBlob).toBe(preview.pdfBlob);
    const transferred = structuredClone(prepared.bytes.buffer, {
      transfer: [prepared.bytes.buffer],
    });
    expect(new Uint8Array(transferred)).toEqual(pdfBytes(1));
    expect(await bytesOf(prepared.pdfBlob)).toEqual(pdfBytes(1));

    const tx = vi.spyOn(IDBDatabase.prototype, "transaction");
    const read = vi.spyOn(Blob.prototype, "arrayBuffer");
    const activated = await activateSavedProject("first", revision, original, prepared.pdfBlob);
    expect(read).not.toHaveBeenCalled();
    expect(tx.mock.calls.map((params) => params[1])).toEqual(["readwrite"]);
    expect(activated.pdfBlob).toBe(preview.pdfBlob);
    expect(activated.session.pdf.name).toBe("first.pdf");
  });

  it("still takes an independent copy of an older PDF without a content ID", async () => {
    const { revision, original } = await seed();
    await editStore("pdfs", (store) => store.put({ key: "project:first", blob: pdfBlob(1) }));
    const preview = await loadSavedProject("first");
    const prepared = await preparePdfSnapshot(preview.pdfBlob);
    expect(prepared.pdfBlob).not.toBe(preview.pdfBlob);
    const read = vi.spyOn(Blob.prototype, "arrayBuffer");
    const active = await activateSavedProject("first", revision, original, prepared.pdfBlob);
    expect(read).toHaveBeenCalledOnce();
    read.mockRestore();
    expect(active.pdfBlob).not.toBe(prepared.pdfBlob);
    expect(await bytesOf(active.pdfBlob)).toEqual(pdfBytes(1));
  });

  it("cannot reuse a prepared copy from another project, even of identical size", async () => {
    const { revision, original } = await seed();
    const before = await storedRecords();
    const prepared = await preparePdfSnapshot((await loadSavedProject("second")).pdfBlob);
    await expect(
      activateSavedProject("first", revision, original, prepared.pdfBlob),
    ).rejects.toThrow(unavailableMessage);
    expect(await storedRecords()).toStrictEqual(before);
  });

  it("rechecks the PDF write ID after copying and before committing", async () => {
    const { revision, original } = await seed();
    const before = await storedRecords();
    const read = Blob.prototype.arrayBuffer;
    vi.spyOn(Blob.prototype, "arrayBuffer").mockImplementationOnce(async function (this: Blob) {
      // An older build replaced the PDF after the source transaction completed.
      await editStore("pdfs", (pdfs) => pdfs.put({ key: "project:first", blob: pdfBlob(3) }));
      return read.call(this);
    });
    await expect(activateSavedProject("first", revision, original)).rejects.toThrow(
      unavailableMessage,
    );
    expect((await storedRecords()).sessions).toStrictEqual(before.sessions);
    expect(await bytesOf((await loadSavedProject("first")).pdfBlob)).toEqual(pdfBytes(3));
  });

  it("stops activating a project whose PDF disappears while it is copied", async () => {
    const { revision, original } = await seed();
    const before = await storedRecords();
    const read = Blob.prototype.arrayBuffer;
    vi.spyOn(Blob.prototype, "arrayBuffer").mockImplementationOnce(async function (this: Blob) {
      await editStore("pdfs", (pdfs) => pdfs.delete("project:first"));
      return read.call(this);
    });

    await expect(activateSavedProject("first", revision, original)).rejects.toThrow(
      unavailableMessage,
    );

    expect(await storedRecords()).toStrictEqual({
      ...before,
      pdfs: before.pdfs.filter(({ key }) => key !== "project:first"),
    });
  });

  it("leaves a corrupt project out of the list without losing the others", async () => {
    await seed();
    await corruptProject();

    const projects = await listSavedProjects();

    expect(projects.map(({ id }) => id)).toStrictEqual(["second"]);
  });

  it("can discard a corrupt project", async () => {
    const { revision } = await seed();
    await corruptProject();

    await expect(discardSavedProject("first", revision)).resolves.toBe(false);

    const records = await storedRecords();
    expect(storedRecord(records.sessions, "project:first")).toBeUndefined();
    expect(storedRecord(records.pdfs, "project:first")).toBeUndefined();
    expect(storedRecord(records.pdfs, "project:second")).toBeDefined();
  });

  it.each<[string, () => Promise<void>, string]>([
    [
      "corrupt",
      () =>
        editStore("sessions", (sessions) => {
          const request = sessions.get("active-v2");
          request.onsuccess = () => sessions.put({ ...request.result, serialized: unsupported });
        }),
      unsupportedMessage,
    ],
    [
      "mismatched",
      () =>
        editStore("pdfs", (pdfs) => {
          const request = pdfs.get("project:second");
          request.onsuccess = () =>
            pdfs.put({
              ...request.result,
              blob: new File([pdfBytes(9)], "other.pdf", { lastModified: 1 }),
            });
        }),
      mismatchMessage,
    ],
  ])(
    "reports a %s active session with its revision, ready to discard",
    async (_, damage, message) => {
      const { revision } = await seed();
      await damage();
      const before = await storedRecords();

      const failure = loadSavedSession();

      await expect(failure).rejects.toBeInstanceOf(PersistenceLoadError);
      await expect(failure).rejects.toMatchObject({ message, revision });
      expect(await storedRecords()).toStrictEqual(before);

      await discardSavedSession(revision);
      expect(await loadSavedSession()).toBeNull();
    },
  );

  it("notices a stored file of another size", async () => {
    await seed();
    await storeActivePdf(new File([pdfBytes(2), "x"], "second.pdf", { lastModified: 1 }));

    await expect(loadSavedSession()).rejects.toThrow(mismatchMessage);
  });

  it.each(["sessions", "pdfs"] as const)(
    "reports an active pair torn in %s as incomplete and leaves it alone",
    async (store) => {
      const { revision } = await seed();
      await tearActivePair(store);
      const before = await storedRecords();

      await expect(loadSavedSession()).rejects.toMatchObject({
        message: "The saved session is incomplete.",
        revision,
      });

      expect(await storedRecords()).toStrictEqual(before);
    },
  );

  it("refuses to save over a torn active session", async () => {
    const { revision, original } = await seed();
    await tearActivePair("sessions");
    const before = await storedRecords();

    await expect(saveSessionMetadata(relabeled(original, "edited"), revision)).rejects.toThrow(
      "Cannot save session metadata without its active session.",
    );

    expect(await storedRecords()).toStrictEqual(before);
  });

  it("saves metadata without recreating a missing PDF", async () => {
    const { revision, original } = await seed();
    await tearActivePair("pdfs");
    const before = await storedRecords();

    const nextRevision = await saveSessionMetadata(relabeled(original, "edited"), revision);

    expect(nextRevision).not.toBe(revision);
    const after = await storedRecords();
    expect(after.pdfs).toStrictEqual(before.pdfs);
    await expect(loadSavedSession()).rejects.toMatchObject({
      message: "The saved session is incomplete.",
      revision: nextRevision,
    });
  });
});

describe("what a change of session clears", () => {
  it.each<[string, (seeded: Seeded) => Promise<unknown>]>([
    ["discarding the session", (s) => discardSavedSession(s.revision)],
    ["closing the session", (s) => closeActiveSession(s.revision, s.original)],
    ["discarding the active project", (s) => discardSavedProject("second", s.revision)],
  ])("%s deletes any legacy pair left behind", async (_label, run) => {
    const seeded = await seed();
    await leaveLegacyPair(pdfBlob(3));

    await run(seeded);

    const records = await storedRecords();
    expect(storedRecord(records.sessions, "active")).toBeUndefined();
    expect(storedRecord(records.pdfs, "active")).toBeUndefined();
  });

  it("discarding the session takes its project and no other", async () => {
    const { revision } = await seed();

    await discardSavedSession(revision);

    const { sessions, pdfs } = await storedRecords();
    expect(storedRecord(sessions, "project:second")).toBeUndefined();
    expect(storedRecord(pdfs, "project:second")).toBeUndefined();
    expect((await listSavedProjects()).map(({ id }) => id)).toStrictEqual(["first"]);
  });
});

describe("two writers holding the same revision", () => {
  const thisTab = {
    activateSavedProject,
    closeActiveSession,
    discardSavedProject,
    discardSavedSession,
    replaceSavedSession,
    saveSessionMetadata,
  };

  /** A separate module instance has its own connection, like another tab of the app. */
  async function openOtherTab() {
    vi.resetModules();
    const tab = await import("./persistence");
    await tab.listSavedProjects();
    return tab;
  }

  interface Writer {
    run(tab: typeof thisTab, seeded: Seeded): Promise<unknown>;
    /** The active session once this writer has won; `null` when it leaves none. */
    leaves(seeded: Seeded): CurrentSession | null;
  }

  const replacing = (name: string): Writer => ({
    run: (tab, { revision }) => tab.replaceSavedSession(sessionNamed(name), pdfBlob(7), revision),
    leaves: () => sessionNamed(name),
  });
  const saving = (label: string): Writer => ({
    run: (tab, { revision, original }) =>
      tab.saveSessionMetadata(relabeled(original, label), revision),
    leaves: ({ original }) => relabeled(original, label),
  });
  const activating: Writer = {
    run: (tab, { revision, original }) => tab.activateSavedProject("first", revision, original),
    leaves: () => sessionNamed("first.pdf"),
  };
  const closing: Writer = {
    run: (tab, { revision, original }) => tab.closeActiveSession(revision, original),
    leaves: () => null,
  };
  const discardingSession: Writer = {
    run: (tab, { revision }) => tab.discardSavedSession(revision),
    leaves: () => null,
  };
  const discardingProject: Writer = {
    run: (tab, { revision }) => tab.discardSavedProject("second", revision),
    leaves: () => null,
  };

  it.each<[string, Writer, Writer]>([
    ["replace and replace", replacing("left.pdf"), replacing("right.pdf")],
    ["replace and activate", replacing("left.pdf"), activating],
    ["activate and replace", activating, replacing("right.pdf")],
    ["replace and close", replacing("left.pdf"), closing],
    ["replace and discard", replacing("left.pdf"), discardingSession],
    ["save and save", saving("left"), saving("right")],
    ["save and replace", saving("left"), replacing("right.pdf")],
    ["save and activate", saving("left"), activating],
    ["save and discard the project", saving("left"), discardingProject],
    ["activate and discard", activating, discardingSession],
    ["activate and close", activating, closing],
    ["close and discard", closing, discardingSession],
  ])("%s: one wins whole and the other conflicts", async (_label, left, right) => {
    const seeded = await seed();
    const otherTab = await openOtherTab();

    const results = await Promise.allSettled([
      left.run(thisTab, seeded),
      right.run(otherTab, seeded),
    ]);

    expect(results.map(({ status }) => status).sort()).toStrictEqual(["fulfilled", "rejected"]);
    const [leftResult, rightResult] = results;
    const loser = leftResult.status === "rejected" ? leftResult : rightResult;
    expect(loser).toMatchObject({
      reason: {
        name: "PersistenceConflictError",
        message: "The saved session changed in another tab.",
      },
    });

    const expected = (leftResult.status === "fulfilled" ? left : right).leaves(seeded);
    const { sessions, pdfs } = await storedRecords();
    const state = storedRecord(sessions, "persistence-v2") as unknown as {
      activeRevision: string | null;
      activeProjectId: string | null;
      activePdfKey?: string | null;
    };
    const active = storedRecord(sessions, "active-v2");
    expect(storedRecord(pdfs, "active-v2")).toBeUndefined();
    if (expected === null) {
      expect(state).toMatchObject({
        activeRevision: null,
        activeProjectId: null,
        activePdfKey: null,
      });
      expect(active).toBeUndefined();
      return;
    }
    expect(deserializeSession(active?.serialized as string)).toStrictEqual(expected);
    expect(active?.revision).toBe(state.activeRevision);
    const projectKey = `project:${state.activeProjectId}`;
    expect(active?.pdfKey).toBe(projectKey);
    expect(state.activePdfKey).toBe(projectKey);
    expect(storedRecord(sessions, projectKey)?.serialized).toBe(active?.serialized);
    expect(storedRecord(pdfs, projectKey)?.bytes).toBeDefined();
  });
});

describe("leaving a project whose only copy of the PDF is lost", () => {
  it.each<[string, (revision: string) => Promise<unknown>]>([
    ["closing it", (revision) => closeActiveSession(revision)],
    ["switching to another project", (revision) => activateSavedProject("first", revision)],
    [
      "replacing it with a new project",
      (revision) => replaceSavedSession(sessionNamed("third.pdf"), pdfBlob(3), revision, "third"),
    ],
  ])("keeps it unavailable when %s", async (_name, leave) => {
    const { revision } = await seed();
    await editStore("pdfs", (pdfs) => pdfs.delete("project:second"));

    await leave(revision);

    await expect(loadSavedProject("second")).rejects.toThrow(
      "The selected project is no longer available.",
    );
    expect((await listSavedProjects()).find(({ id }) => id === "second")).toMatchObject({
      pdfAvailable: false,
    });
    expect(storedRecord((await storedRecords()).pdfs, "project:second")).toBeUndefined();
  });
});

describe("loading and activating with only a legacy active PDF copy", () => {
  it("loads the current project using the legacy active PDF when its project copy is missing", async () => {
    const { revision, original } = await seed();
    await keepOnlyLegacyActivePdf(revision, pdfBlob(2));

    const loaded = await loadSavedProject("second");

    expect(loaded.session).toStrictEqual(original);
    expect(await bytesOf(loaded.pdfBlob)).toStrictEqual(pdfBytes(2));
  });

  it("activates the current project using the legacy active PDF when its project copy is missing", async () => {
    const { revision, original } = await seed();
    await keepOnlyLegacyActivePdf(revision, pdfBlob(2));

    const activated = await activateSavedProject("second", revision, original);

    expect(activated.session).toStrictEqual(original);
    expect(await bytesOf(activated.pdfBlob)).toStrictEqual(pdfBytes(2));
    const records = await storedRecords();
    expect(storedRecord(records.pdfs, "active-v2")).toBeUndefined();
    expect(storedRecord(records.pdfs, "project:second")?.bytes).toStrictEqual(pdfBytes(2));
  });

  it("repairs a missing project PDF from the matching legacy active pair", async () => {
    const { revision } = await seed();
    await keepOnlyLegacyActivePdf(revision, pdfBlob(2));

    await listSavedProjects();

    const records = await storedRecords();
    expect(storedRecord(records.pdfs, "project:second")?.bytes).toStrictEqual(pdfBytes(2));
    expect(storedRecord(records.pdfs, "active-v2")).toBeUndefined();
    expect(storedRecord(records.sessions, "active-v2")?.pdfKey).toBe("project:second");
    expect(storedRecord(records.sessions, "persistence-v2")).toMatchObject({
      activePdfKey: "project:second",
    });
  });

  it("does not repair a missing project PDF from a mismatched legacy active PDF", async () => {
    const { revision } = await seed();
    await keepOnlyLegacyActivePdf(
      revision,
      new File([pdfBytes(9)], "other.pdf", { lastModified: 1 }),
    );

    await listSavedProjects();

    const records = await storedRecords();
    expect(storedRecord(records.pdfs, "project:second")).toBeUndefined();
    expect(storedRecord(records.pdfs, "active-v2")?.bytes).toStrictEqual(pdfBytes(9));
  });
});

describe("unexpected stored state", () => {
  const upgradeDatabase = async () => {
    const database = await openDB("plan-measure", 2, {
      upgrade(upgrading) {
        upgrading.createObjectStore("added-by-a-newer-build");
      },
    });
    database.close();
  };

  it("refuses to read or write a database a newer build has upgraded", async () => {
    const { revision, original } = await seed();
    const before = await storedRecords();
    await upgradeDatabase();

    await expect(loadSavedSession()).rejects.toMatchObject({ name: "VersionError" });
    await expect(
      saveSessionMetadata(relabeled(original, "edited"), revision),
    ).rejects.toMatchObject({ name: "VersionError" });

    expect(await storedRecords()).toStrictEqual(before);
  });

  it("rebuilds an active project whose record is missing from the active pair", async () => {
    const { revision, original } = await seed();
    await editStore("sessions", (sessions) => sessions.delete("project:second"));

    const loaded = await loadSavedSession();

    expect(loaded?.projectId).toBe("second");
    expect(loaded?.revision).toBe(revision);
    expect(loaded?.session).toStrictEqual(original);
    const project = await loadSavedProject("second");
    expect(project.session).toStrictEqual(original);
    expect(await bytesOf(project.pdfBlob)).toStrictEqual(pdfBytes(2));
    expect((await listSavedProjects()).map(({ id }) => id)).toStrictEqual(["second", "first"]);
  });

  it("restores a missing project PDF from the legacy active copy while migrating", async () => {
    const { revision, original } = await seed();
    await editStore("sessions", (sessions) => {
      const request = sessions.get("active-v2");
      request.onsuccess = () => {
        const record = request.result as StoredRecord;
        delete record.pdfKey;
        sessions.put(record);
      };
    });
    await editStore("sessions", (sessions) => sessions.delete("project:second"));
    await editStore("pdfs", (pdfs) => pdfs.delete("project:second"));
    await storeLegacyActivePdf(pdfBlob(2), revision);
    await editStore("sessions", (sessions) =>
      sessions.put({ key: "persistence-v2", activeRevision: revision, activeProjectId: "second" }),
    );

    const loaded = await loadSavedSession();

    expect(loaded?.projectId).toBe("second");
    expect(loaded?.revision).toBe(revision);
    expect(loaded?.session).toStrictEqual(original);
    const records = await storedRecords();
    expect(storedRecord(records.pdfs, "active-v2")).toBeUndefined();
    expect(storedRecord(records.pdfs, "project:second")?.bytes).toStrictEqual(pdfBytes(2));
    const state = storedRecord(records.sessions, "persistence-v2") as unknown as {
      activePdfKey?: string | null;
    };
    expect(state.activePdfKey).toBe("project:second");
  });

  it("does not rebuild a project from a PDF that does not match its session", async () => {
    await seed();
    await editStore("sessions", (sessions) => sessions.delete("project:second"));
    await editStore("pdfs", (pdfs) => pdfs.delete("project:second"));
    await storeActivePdf(new File([pdfBytes(9)], "other.pdf", { lastModified: 1 }));

    expect((await listSavedProjects()).map(({ id }) => id)).toStrictEqual(["first"]);

    const { sessions, pdfs } = await storedRecords();
    expect(storedRecord(sessions, "project:second")).toBeUndefined();
    expect(storedRecord(pdfs, "project:second")?.bytes).toStrictEqual(pdfBytes(9));
  });

  it("rolls that repair back when the writer turns out to be stale", async () => {
    const { staleRevision } = await seed();
    await storeState("behind");
    const before = await storedRecords();

    await expect(discardSavedSession(staleRevision)).rejects.toBeInstanceOf(
      PersistenceConflictError,
    );

    expect(await storedRecords()).toStrictEqual(before);
  });

  const pdfAvailability = async () =>
    (await listSavedProjects()).map(({ id, pdfAvailable }) => [id, pdfAvailable]);

  it("flags a project without a PDF and refuses to open it", async () => {
    const { revision, original } = await seed();
    await editStore("pdfs", (pdfs) => pdfs.delete("project:first"));
    const before = await storedRecords();

    expect(await pdfAvailability()).toStrictEqual([
      ["second", true],
      ["first", false],
    ]);
    await expect(loadSavedProject("first")).rejects.toThrow(
      "The selected project is no longer available.",
    );
    await expect(activateSavedProject("first", revision, original)).rejects.toThrow(
      "The selected project is no longer available.",
    );

    expect(await storedRecords()).toStrictEqual(before);
  });

  it("counts a legacy active copy as the PDF of the current project", async () => {
    const { revision } = await seed();
    await storeLegacyActivePdf(pdfBlob(2), revision);
    await editStore("pdfs", (pdfs) => pdfs.delete("project:second"));

    expect(await pdfAvailability()).toStrictEqual([
      ["second", true],
      ["first", true],
    ]);
  });

  it("flags the current project when its only PDF copy is lost", async () => {
    await seed();
    await editStore("pdfs", (pdfs) => pdfs.delete("project:second"));

    expect(await pdfAvailability()).toStrictEqual([
      ["second", false],
      ["first", true],
    ]);
  });

  it("discards a project that lost its PDF", async () => {
    const { revision } = await seed();
    await editStore("pdfs", (pdfs) => pdfs.delete("project:first"));

    await expect(discardSavedProject("first", revision)).resolves.toBe(false);

    expect((await listSavedProjects()).map(({ id }) => id)).toStrictEqual(["second"]);
    const { sessions } = await storedRecords();
    expect(storedRecord(sessions, "project:first")).toBeUndefined();
  });

  it("notices a stored PDF of the wrong size, as saved by every build since V11", async () => {
    await seed();
    await storeActivePdf(new Blob([pdfBytes(2).slice(1)], { type: "application/pdf" }));

    await expect(loadSavedSession()).rejects.toThrow(
      "The saved PDF does not match its session metadata.",
    );
  });

  it("keeps the project of the active pair when the index lags behind it", async () => {
    await seed();
    await storeState("older");

    expect((await loadSavedSession())?.projectId).toBe("second");

    expect((await listSavedProjects()).map(({ id }) => id).sort()).toStrictEqual([
      "first",
      "second",
    ]);
  });

  it("gives the active pair its own project when the lagging index names another PDF", async () => {
    await seed();
    await storeState("older");
    const other = sessionNamed("other.pdf");
    await editStore("sessions", (sessions) => {
      const request = sessions.get("project:second");
      request.onsuccess = () =>
        sessions.put({ ...request.result, serialized: serializeSession(other) });
    });

    const loaded = await loadSavedSession();

    expect(loaded?.projectId).not.toBe("second");
    expect((await loadSavedProject("second")).session).toStrictEqual(other);
    expect(await listSavedProjects()).toHaveLength(3);
  });

  it.each(["active session", "active PDF"])(
    "reports an incomplete session when the %s is missing, ready to discard",
    async (missing) => {
      const { revision } = await seed();
      await editStore(missing === "active PDF" ? "pdfs" : "sessions", (store) => {
        store.delete(missing === "active PDF" ? "project:second" : "active-v2");
      });
      await editStore("sessions", (sessions) =>
        sessions.put({
          key: "persistence-v2",
          activeRevision: revision,
          activeProjectId: "second",
        }),
      );

      await expect(loadSavedSession()).rejects.toMatchObject({
        message: "The saved session is incomplete.",
        revision,
      });

      await discardSavedSession(revision);
      expect(await loadSavedSession()).toBeNull();
    },
  );
});

describe("persistence of recovery backups", () => {
  it("stores a historical session raw until its repair is saved, then switches to a current snapshot", async () => {
    const session = createEmptySession(
      { name: "historical.pdf", size: pdfBytes(1).length, lastModified: 1 },
      1,
    );
    session.classificationCatalog.dimensions = [
      { id: "d1", name: "I", archived: false, values: [] },
      { id: "d2", name: "i", archived: false, values: [] },
    ];
    const serialized = JSON.stringify({ ...session, schemaVersion: 11 });
    const pdf = pdfBlob(1);

    const revision = await replaceSavedSessionForRecovery(serialized, pdf, null);

    const loaded = await loadSavedSession();
    expect(loaded?.session).toStrictEqual(session);
    expect(loaded?.repairNeeded).toStrictEqual({
      classificationNames: true,
      incompatibleMeasurementIds: [],
    });
    expect(await bytesOf(loaded!.pdfBlob)).toStrictEqual(pdfBytes(1));
    const { sessions } = await storedRecords();
    expect(storedRecord(sessions, "active-v2")?.serialized).toBe(serialized);
    expect(storedRecord(sessions, `project:${loaded!.projectId}`)?.serialized).toBe(serialized);

    const repaired = structuredClone(loaded!.session);
    repaired.classificationCatalog.dimensions[1]!.name = "Other";
    const nextRevision = await saveSessionMetadata(repaired, revision);

    expect(nextRevision).not.toBe(revision);
    const reopened = await loadSavedSession();
    expect(reopened?.session).toStrictEqual(repaired);
    expect(reopened?.repairNeeded).toStrictEqual({
      classificationNames: false,
      incompatibleMeasurementIds: [],
    });
    expect(await bytesOf(reopened!.pdfBlob)).toStrictEqual(pdfBytes(1));
  });

  it("rejects a recovery session whose PDF does not match its metadata", async () => {
    const session = createEmptySession(
      { name: "historical.pdf", size: pdfBytes(1).length, lastModified: 1 },
      1,
    );
    const serialized = JSON.stringify({ ...session, schemaVersion: 11 });

    await expect(
      replaceSavedSessionForRecovery(serialized, pdfBlob(1).slice(0, 1), null),
    ).rejects.toThrow("The project PDF does not match its session metadata.");
    expect(await loadSavedSession()).toBeNull();
  });
});
