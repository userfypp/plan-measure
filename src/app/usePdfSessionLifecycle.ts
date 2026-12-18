import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { getAppPreferences } from "../utils/appPreferences";
import { createSaveStatusStore } from "./saveStatus";
import { requestPersistentStorageAfterSave } from "../services/storagePersistence";
import {
  enqueueAutosave,
  isAutosaveReady,
  isSessionPersistable,
  shouldConfirmClose,
} from "./autosave";
import {
  canActivatePdf,
  PdfLoadLifecycle,
  scheduleRetiredPdfRelease,
  shouldConfirmPdfReplacement,
} from "./pdfLoadLifecycle";
import { createEmptySession } from "./sessionState";
import type { OverlayConfirmation, OverlayDialog, ReplacePdfPayload } from "./overlayState";
import type { CurrentSession } from "../types/domain";
import {
  activateSavedProject,
  beginSessionMetadataSaveOnPageExit,
  closeActiveSession,
  discardSavedProject,
  discardSavedSession,
  listSavedProjects,
  loadSavedProject,
  loadSavedSession,
  PersistenceLoadError,
  PersistenceConflictError,
  preparePdfSnapshot,
  replaceSavedSession,
  replaceSavedSessionForRecovery,
  saveSessionMetadata,
  type SavedProjectSummary,
  type SavedSession,
} from "../services/persistence";
import type { UndoHistory } from "../services/undoHistoryStorage";
import type { UndoHistoryWriter } from "./undoHistoryPersistence";
import {
  needsSessionRepair,
  prepareSessionSnapshot,
  type PreparedSessionSnapshot,
  type SessionRepairNeeded,
} from "../services/persistenceCodec";
import type { LoadedPdf, PdfSource } from "../services/pdf";
import { stopPlanCompare } from "../features/planCompare/planCompareStore";
import { setSymbolCount } from "../features/symbolCount/symbolCountStore";
import { PdfUserError, validatePdfFile } from "../services/pdfValidation";
import { loadPlatformFile } from "../services/platformFileEnvironment";
import type { PlatformProjectFileHandle } from "../services/platformFile";
import { saveDirectProjectFile, type DirectSaveLink } from "../services/directProjectSave";
import {
  createProjectFile,
  projectFileName,
  readProjectFileForOpen,
} from "../services/projectFile";
import type { RecoveredPlanStartupWorkspace } from "./recoveredPlanStartupPreference";
import type { WorkspaceModule } from "./workspaceState";
import sampleProjectUrl from "../../assets/orchard-house-sample.planispan?url";

const importPdfRuntime = () => import("./openPdf");

/** Downloads PDF.js ahead of the first plan so opening one does not wait for it. */
export const preloadPdfRuntime = (): Promise<void> => importPdfRuntime().then(() => undefined);

function cancelled(error: unknown) {
  return error instanceof DOMException && error.name === "AbortError";
}

class StorageUnreadableError extends Error {
  constructor() {
    super("Cannot replace a saved session whose revision is unknown.");
    this.name = "StorageUnreadableError";
  }
}

interface PendingPdf {
  pdfId: string;
  projectId: string;
  pdfBlob: Blob;
  loaded: LoadedPdf;
  session: CurrentSession;
  loadGeneration: number;
  discardUnsavedSession?: CurrentSession;
  linkedFileHandle?: PlatformProjectFileHandle | null;
  repairNeeded?: SessionRepairNeeded;
  recoverySerializedSession?: string;
}

interface PdfSessionLifecycleOptions {
  session: CurrentSession | null;

  loadSession: (session: CurrentSession) => void;
  clearSession: () => void;
  getUndoHistory: () => UndoHistory & { session: CurrentSession | null };
  restoreUndoHistory: (
    expected: UndoHistory,
    undo: readonly CurrentSession[],
    redo: readonly CurrentSession[],
  ) => boolean;

  resetWorkspace: (module?: WorkspaceModule) => void;
  recoveredStartupWorkspace: RecoveredPlanStartupWorkspace;
  cancelWorkspaceCalibration: () => void;
  cancelReferenceEdit: () => void;

  requestReplacePdf: (payload: ReplacePdfPayload) => void;
  closeDialog: (dialog?: OverlayDialog) => void;
  closeConfirmation: (confirmation?: OverlayConfirmation) => void;
  closeAllOverlays: () => void;

  setError: (message: string | null) => void;
}

type AutosaveStatus = "inactive" | "available" | "repair-required" | "unavailable";

const HISTORICAL_REPAIR_WARNING =
  "Autosave is paused because one or more measurements from an older version need repair. Edit each invalid measurement to resume autosave automatically.";
const CLASSIFICATION_REPAIR_WARNING =
  "Autosave is paused because classification names from an older version conflict. Rename each duplicate dimension or value to resume autosave automatically.";
const SNAPSHOT_REPAIR_WARNING =
  "Autosave is paused because this project contains invalid measurements or conflicting classification names. Repair them to resume autosave automatically.";
const PROJECT_REPAIR_TRANSITION_ERROR =
  "Repair this project before opening another one. Your unsaved changes have been kept.";
const COMBINED_REPAIR_WARNING =
  "Autosave is paused because classification names conflict and one or more measurements need repair. Repair both to resume autosave automatically.";

function repairWarning(repairNeeded: SessionRepairNeeded): string {
  if (!repairNeeded.classificationNames) return HISTORICAL_REPAIR_WARNING;
  return repairNeeded.incompatibleMeasurementIds.length > 0
    ? COMBINED_REPAIR_WARNING
    : CLASSIFICATION_REPAIR_WARNING;
}

export function usePdfSessionLifecycle({
  session,
  loadSession,
  clearSession,
  getUndoHistory,
  restoreUndoHistory,
  resetWorkspace,
  recoveredStartupWorkspace,
  cancelWorkspaceCalibration,
  cancelReferenceEdit,
  requestReplacePdf,
  closeDialog,
  closeConfirmation,
  closeAllOverlays,
  setError,
}: PdfSessionLifecycleOptions) {
  const [saveStatusStore] = useState(createSaveStatusStore);
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());
  // Undo may restore the persisted object while another snapshot is still being written.
  const pendingWritesRef = useRef(0);
  const activeProjectOperationQueueRef = useRef<Promise<unknown>>(Promise.resolve());
  const activeProjectOperationCountRef = useRef(0);
  const persistenceGenerationRef = useRef(0);
  const persistenceRevisionRef = useRef<string | null | undefined>(undefined);
  const activeProjectIdRef = useRef<string | null>(null);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [linkedFileName, setLinkedFileName] = useState<string | null>(null);
  // A fresh link per activation: a pending save belongs to the project that requested it,
  // even if a different project opens while hashing its PDF or closing the writable.
  const fileLinkRef = useRef<DirectSaveLink>({ handle: null });
  const directSaveRef = useRef<Promise<void> | null>(null);
  function setLinkedFile(handle: PlatformProjectFileHandle | null) {
    fileLinkRef.current = { handle };
    setLinkedFileName(handle?.name ?? null);
  }
  const persistedSessionRef = useRef<CurrentSession | null>(null);
  const pdfLoadLifecycleRef = useRef(new PdfLoadLifecycle());
  const activePdfRef = useRef<LoadedPdf | null>(null);
  const retiredPdfsRef = useRef<LoadedPdf[]>([]);
  const pendingPdfRef = useRef<PendingPdf | null>(null);
  const activatingPdfRef = useRef<LoadedPdf | null>(null);
  const disposedRef = useRef(false);
  const latestPdfLoadRef = useRef<number | null>(null);
  const activationCountRef = useRef(0);
  const [activePdf, setActivePdf] = useState<LoadedPdf | null>(null);
  const [pdfBlob, setPdfBlob] = useState<Blob | null>(null);
  const [recovery, setRecovery] = useState<SavedSession | null>(null);
  const [savedProjects, setSavedProjects] = useState<SavedProjectSummary[]>([]);
  const [recoveryChecked, setRecoveryChecked] = useState(false);
  const [recoveryIssue, setRecoveryIssue] = useState<string | null>(null);
  const [recoveryProtected, setRecoveryProtected] = useState(false);
  const [confirmDiscardRecovery, setConfirmDiscardRecovery] = useState(false);
  const [loading, setLoading] = useState(false);
  const [autosaveStatus, setAutosaveStatus] = useState<AutosaveStatus>("inactive");
  const [autosaveCycle, setAutosaveCycle] = useState(0);
  const autosaveStatusRef = useRef(autosaveStatus);
  const currentSessionRef = useRef(session);
  const initialSnapshotRef = useRef<{
    session: CurrentSession;
    prepared: PreparedSessionSnapshot;
  } | null>(null);
  // Created on the first confirmed save, so the history code stays out of the startup bundle.
  const undoHistoryWriterRef = useRef<UndoHistoryWriter | null>(null);
  const [projectOperationPending, setProjectOperationPending] = useState(false);
  const [autosaveWarning, setAutosaveWarning] = useState<string | null>(null);
  const [autosaveRetryable, setAutosaveRetryable] = useState(false);

  const [tabWarning, setTabWarning] = useState<string | null>(null);
  // The recovery check sets activeProjectId even on the start screen.
  const openProjectId = activePdf && session ? activeProjectId : null;
  useLayoutEffect(() => {
    if (!openProjectId) return;
    const controller = new AbortController();
    void importPdfRuntime().then(
      ({ watchProjectTab }) => watchProjectTab(openProjectId, controller.signal, setTabWarning),
      () => undefined,
    );
    return () => controller.abort();
  }, [openProjectId]);

  function isQuotaExceededError(error: unknown): boolean {
    let current: unknown = error;
    const seen = new Set<unknown>();
    for (let depth = 0; depth < 6 && current && typeof current === "object"; depth += 1) {
      if (seen.has(current)) return false;
      seen.add(current);
      const name = "name" in current ? current.name : undefined;
      if (name === "QuotaExceededError" || name === "NS_ERROR_DOM_QUOTA_REACHED") return true;
      current = "cause" in current ? current.cause : undefined;
    }
    return false;
  }

  const reportAutosaveFailure = useCallback(
    (error: unknown) => {
      const conflict = error instanceof PersistenceConflictError;
      const quotaExceeded = !conflict && isQuotaExceededError(error);
      saveStatusStore.set(
        conflict ? "conflict" : persistenceRevisionRef.current == null ? "unavailable" : "failed",
      );
      setAutosaveRetryable(!conflict && persistenceRevisionRef.current !== undefined);
      setAutosaveWarning(
        conflict
          ? "Autosave stopped because another tab changed the saved project. Export your edits before reloading the saved projects. The other tab's changes have been kept."
          : quotaExceeded
            ? "Browser storage is full. Export a backup or delete saved projects to free space."
            : "Autosave unavailable. Retry or export before leaving.",
      );
      autosaveStatusRef.current = "unavailable";
      setAutosaveStatus("unavailable");
    },
    [saveStatusStore],
  );

  const withUndoHistoryWriter = useCallback((use: (writer: UndoHistoryWriter) => void) => {
    if (undoHistoryWriterRef.current) use(undoHistoryWriterRef.current);
    else {
      void import("./undoHistoryPersistence").then(({ createUndoHistoryWriter }) => {
        undoHistoryWriterRef.current ??= createUndoHistoryWriter();
        use(undoHistoryWriterRef.current);
      });
    }
  }, []);

  // Called once a save is confirmed: the stacks are stored only if they still end at that snapshot.
  const recordSavedHistory = useCallback(
    (snapshot: CurrentSession, revision: string | null | undefined, generation: number) => {
      const history = getUndoHistory();
      const projectId = activeProjectIdRef.current;
      if (history.session !== snapshot || !projectId || !revision) return;
      withUndoHistoryWriter((writer) =>
        writer.recordSaved({
          projectId,
          revision,
          isCurrent: () => generation === persistenceGenerationRef.current,
          undo: history.undo,
          redo: history.redo,
        }),
      );
    },
    [getUndoHistory, withUndoHistoryWriter],
  );

  useLayoutEffect(() => {
    if (!session) saveStatusStore.set("inactive");
    else if (autosaveStatus === "repair-required") saveStatusStore.set("repair-required");
    else if (autosaveStatus === "available") {
      saveStatusStore.set(
        session === persistedSessionRef.current && !pendingWritesRef.current ? "saved" : "saving",
      );
    }
  }, [session, autosaveStatus, saveStatusStore]);

  const confirmSavedSnapshot = useCallback(
    (snapshot: CurrentSession, blob: Blob) => {
      requestPersistentStorageAfterSave(snapshot.pageCount > 0 && blob.size > 0);
      if (currentSessionRef.current === snapshot && autosaveStatusRef.current === "available") {
        saveStatusStore.set("saved");
      }
    },
    [saveStatusStore],
  );

  function updateAutosaveStatus(status: AutosaveStatus) {
    autosaveStatusRef.current = status;
    setAutosaveStatus(status);
    // React can batch a pause and resume into the same status if a switch fails.
    // Re-arm the current snapshot's timer and exit handler for the new generation.
    setAutosaveCycle(persistenceGenerationRef.current);
  }

  useLayoutEffect(() => {
    currentSessionRef.current = session;
  }, [session]);

  function enqueueActiveProjectOperation<T>(operation: () => Promise<T>): Promise<T> {
    activeProjectOperationCountRef.current += 1;
    setProjectOperationPending(true);
    const result = activeProjectOperationQueueRef.current.then(operation, operation);
    activeProjectOperationQueueRef.current = result.then(
      () => undefined,
      () => undefined,
    );
    return result.finally(() => {
      activeProjectOperationCountRef.current = Math.max(
        0,
        activeProjectOperationCountRef.current - 1,
      );
      if (!disposedRef.current) {
        setProjectOperationPending(activeProjectOperationCountRef.current > 0);
      }
    });
  }

  const destroyPdf = useCallback(
    (loaded: LoadedPdf | null | undefined) => pdfLoadLifecycleRef.current.destroy(loaded),
    [],
  );

  const releaseRetiredPdfs = useCallback(async () => {
    const retiredPdfs = retiredPdfsRef.current.splice(0);
    await Promise.all(retiredPdfs.map((loaded) => destroyPdf(loaded)));
  }, [destroyPdf]);

  useEffect(() => {
    scheduleRetiredPdfRelease(retiredPdfsRef.current, queueMicrotask, destroyPdf);
  }, [activePdf, destroyPdf]);

  const updateLoadingState = useCallback(() => {
    if (disposedRef.current) return;
    setLoading(latestPdfLoadRef.current !== null || activationCountRef.current > 0);
  }, []);

  function beginPdfLoad(generation: number) {
    latestPdfLoadRef.current = generation;
    updateLoadingState();
  }

  function finishPdfLoad(generation: number) {
    if (latestPdfLoadRef.current !== generation) return;
    latestPdfLoadRef.current = null;
    updateLoadingState();
  }

  function beginPdfActivation(loadGeneration: number) {
    activationCountRef.current += 1;
    finishPdfLoad(loadGeneration);
    updateLoadingState();
  }

  function finishPdfActivation() {
    activationCountRef.current = Math.max(0, activationCountRef.current - 1);
    updateLoadingState();
  }

  function canLeaveCurrentProject() {
    const current = currentSessionRef.current;
    if (current && current !== persistedSessionRef.current && !isSessionPersistable(current)) {
      setError(PROJECT_REPAIR_TRANSITION_ERROR);
      return false;
    }
    return true;
  }

  function hasUnsavedMemoryProject() {
    return currentSessionRef.current !== null && persistedSessionRef.current === null;
  }

  function publishPendingPdf(candidate: PendingPdf, recoveryProtected: boolean) {
    const previous = pendingPdfRef.current;
    pendingPdfRef.current = candidate;
    if (hasUnsavedMemoryProject()) candidate.discardUnsavedSession = currentSessionRef.current!;
    requestReplacePdf({
      pdfId: candidate.pdfId,
      fileName: candidate.session.pdf.name,
      recoveryProtected,
      ...(candidate.discardUnsavedSession ? { discardUnsavedProject: true } : {}),
    });
    if (previous && previous !== candidate) void destroyPdf(previous.loaded);
  }

  function clearPendingPdf(candidate?: PendingPdf) {
    const pending = pendingPdfRef.current;
    if (!pending || (candidate && pending !== candidate)) return;
    pendingPdfRef.current = null;
    closeDialog();
    void destroyPdf(pending.loaded);
  }

  const installActivePdf = useCallback(
    (loaded: LoadedPdf): boolean => {
      if (disposedRef.current) {
        void destroyPdf(loaded);
        return false;
      }
      const previous = activePdfRef.current;
      activePdfRef.current = loaded;
      if (previous && previous !== loaded) retiredPdfsRef.current.push(previous);
      setActivePdf(loaded);
      return true;
    },
    [destroyPdf],
  );

  // Find similar and Compare belong to the plan they started on: another PDF or none ends both.
  useEffect(() => {
    setSymbolCount({ active: false });
    stopPlanCompare();
  }, [activePdf]);

  useEffect(() => {
    disposedRef.current = false;
    // After a Fast Refresh the cleanup below destroyed the PDF but React kept the state: drop the stale handle.
    setActivePdf((current) => (current && activePdfRef.current !== current ? null : current));
    const lifecycle = pdfLoadLifecycleRef.current;
    return () => {
      disposedRef.current = true;
      lifecycle.begin();
      latestPdfLoadRef.current = null;
      const active = activePdfRef.current;
      const pending = pendingPdfRef.current;
      const activating = activatingPdfRef.current;
      activePdfRef.current = null;
      pendingPdfRef.current = null;
      activatingPdfRef.current = null;
      void Promise.all([
        destroyPdf(active),
        destroyPdf(pending?.loaded),
        destroyPdf(activating),
        releaseRetiredPdfs(),
      ]);
    };
  }, [destroyPdf, releaseRetiredPdfs]);

  useEffect(() => {
    let cancelled = false;
    void loadSavedSession()
      .then(async (saved) => {
        if (cancelled) return;
        try {
          setSavedProjects(await listSavedProjects());
        } catch (error) {
          console.error("Could not list saved projects.", error);
        }
        if (cancelled) return;
        persistenceRevisionRef.current = saved?.revision ?? null;
        activeProjectIdRef.current = saved?.projectId ?? null;
        setActiveProjectId(activeProjectIdRef.current);
        setRecovery(saved);
        setRecoveryProtected(false);
        setRecoveryChecked(true);
      })
      .catch((error: unknown) => {
        console.error("IndexedDB recovery failed.", error);
        if (cancelled) return;
        void listSavedProjects()
          .then(setSavedProjects)
          .catch(() => undefined);
        if (error instanceof PersistenceLoadError) {
          persistenceRevisionRef.current = error.revision;
        }
        setRecoveryProtected(true);
        setRecoveryIssue(
          "The previous session could not be read. You can try to discard it or continue without browser recovery.",
        );
        setRecoveryChecked(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const canAutosave = autosaveStatus === "available" || autosaveStatus === "repair-required";
    let preparedSnapshot: PreparedSessionSnapshot | undefined;
    const initial = initialSnapshotRef.current;
    initialSnapshotRef.current = null;
    if (canAutosave && session !== null) {
      try {
        // The replacement transaction already prepared the very same immutable
        // snapshot. An edit (even before this effect) always prepares its own.
        preparedSnapshot =
          initial?.session === session ? initial.prepared : prepareSessionSnapshot(session);
      } catch {
        // Historical repair states must remain in memory without scheduling a save.
      }
    }
    if (canAutosave && session !== null && preparedSnapshot === undefined) {
      saveStatusStore.set("repair-required");
      if (autosaveStatus === "available") {
        let cancelled = false;
        queueMicrotask(() => {
          if (cancelled || autosaveStatusRef.current !== "available") return;
          updateAutosaveStatus("repair-required");
          setAutosaveWarning(SNAPSHOT_REPAIR_WARNING);
        });
        return () => {
          cancelled = true;
        };
      }
      return;
    }
    const repairedHistoricalSession = autosaveStatus === "repair-required" && session !== null;
    const autosaveInputs = {
      snapshot: session,
      pdfRuntimeReady: activePdf !== null,
      pdfBlob,
      enabled: autosaveStatus === "available" || repairedHistoricalSession,
    };
    if (!isAutosaveReady(autosaveInputs)) return;
    const snapshot = autosaveInputs.snapshot;
    if (snapshot !== persistedSessionRef.current) saveStatusStore.set("saving");
    const preparedPdfBlob = autosaveInputs.pdfBlob;
    const generation = persistenceGenerationRef.current;
    let queued = false;
    let beforeUnloadRegistered = false;
    const removeBeforeUnload = () => {
      if (!beforeUnloadRegistered) return;
      window.removeEventListener("beforeunload", handleBeforeUnload);
      beforeUnloadRegistered = false;
    };
    const finishAutosave = () => {
      pendingWritesRef.current -= 1;
      removeBeforeUnload();
      // The effect survives a successful save. Release its serialized payload
      // rather than retaining it for the lifetime of the current session.
      preparedSnapshot = undefined;
    };
    const queueAutosave = () => {
      if (queued) return;
      queued = true;
      pendingWritesRef.current += 1;
      saveQueueRef.current = enqueueAutosave(
        saveQueueRef.current,
        snapshot,
        generation,
        (candidateGeneration) => candidateGeneration === persistenceGenerationRef.current,
        async (currentSnapshot) => {
          const expectedRevision = persistenceRevisionRef.current;
          if (expectedRevision === null || expectedRevision === undefined) {
            throw new Error("Cannot autosave without a persisted session revision.");
          }
          persistenceRevisionRef.current = await saveSessionMetadata(
            currentSnapshot,
            expectedRevision,
            preparedPdfBlob,
            preparedSnapshot,
          );
        },
      )
        .then(() => {
          if (generation === persistenceGenerationRef.current) {
            persistedSessionRef.current = snapshot;
            confirmSavedSnapshot(snapshot, preparedPdfBlob);
            recordSavedHistory(snapshot, persistenceRevisionRef.current, generation);
            if (currentSessionRef.current === snapshot) {
              if (repairedHistoricalSession) updateAutosaveStatus("available");
              setAutosaveWarning(null);
            }
          }
        })
        .catch((error: unknown) => {
          if (generation !== persistenceGenerationRef.current) return;
          persistenceGenerationRef.current += 1;
          undoHistoryWriterRef.current?.reset();
          console.error("IndexedDB autosave failed.", error);
          reportAutosaveFailure(error);
        })
        .finally(finishAutosave);
    };
    const timer = window.setTimeout(queueAutosave, getAppPreferences().autosaveDelayMs);
    const handleBeforeUnload = () => {
      if (generation !== persistenceGenerationRef.current) return;
      window.clearTimeout(timer);
      if (persistenceRevisionRef.current === null || persistenceRevisionRef.current === undefined) {
        return;
      }
      const exitSave = beginSessionMetadataSaveOnPageExit(
        snapshot,
        () => {
          const expectedRevision = persistenceRevisionRef.current;
          if (expectedRevision === null || expectedRevision === undefined) {
            throw new Error("Cannot autosave without a persisted session revision.");
          }
          return expectedRevision;
        },
        preparedPdfBlob,
        preparedSnapshot,
      );
      if (!exitSave) {
        queueAutosave();
        return;
      }
      queued = true;
      // The synchronous exit transaction supersedes snapshots still waiting in the JS queue.
      const exitGeneration = ++persistenceGenerationRef.current;
      pendingWritesRef.current += 1;
      saveQueueRef.current = exitSave
        .then((revision) => {
          // Already-started writes must publish their revision for the next exit transaction.
          persistenceRevisionRef.current = revision;
          if (exitGeneration === persistenceGenerationRef.current) {
            persistedSessionRef.current = snapshot;
            confirmSavedSnapshot(snapshot, preparedPdfBlob);
            recordSavedHistory(snapshot, revision, exitGeneration);
          }
        })
        .catch((error: unknown) => {
          if (exitGeneration !== persistenceGenerationRef.current) return;
          persistenceGenerationRef.current += 1;
          undoHistoryWriterRef.current?.reset();
          reportAutosaveFailure(error);
        })
        .finally(finishAutosave);
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState !== "hidden") return;
      window.clearTimeout(timer);
      queueAutosave();
      void saveQueueRef.current.finally(() => undoHistoryWriterRef.current?.flushNow());
    };
    if (snapshot !== persistedSessionRef.current) {
      window.addEventListener("beforeunload", handleBeforeUnload);
      beforeUnloadRegistered = true;
    }
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      window.clearTimeout(timer);
      removeBeforeUnload();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [
    activePdf,
    autosaveCycle,
    autosaveStatus,
    pdfBlob,
    reportAutosaveFailure,
    session,
    saveStatusStore,
    confirmSavedSnapshot,
    recordSavedHistory,
  ]);

  useEffect(() => {
    const handleConfirmClose = (event: BeforeUnloadEvent) => {
      if (
        !shouldConfirmClose(
          getAppPreferences().confirmBeforeClosing,
          currentSessionRef.current,
          persistedSessionRef.current,
        )
      ) {
        return;
      }
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handleConfirmClose);
    return () => window.removeEventListener("beforeunload", handleConfirmClose);
  }, []);

  async function activatePdf(candidate: PendingPdf, requiresPendingConfirmation = false) {
    await enqueueActiveProjectOperation(async () => {
      if (
        disposedRef.current ||
        !canActivatePdf(
          pdfLoadLifecycleRef.current,
          candidate.loadGeneration,
          candidate,
          pendingPdfRef.current,
          requiresPendingConfirmation,
        )
      ) {
        await destroyPdf(candidate.loaded);
        return;
      }
      if (!canLeaveCurrentProject()) {
        clearPendingPdf(candidate);
        finishPdfLoad(candidate.loadGeneration);
        await destroyPdf(candidate.loaded);
        return;
      }
      if (
        candidate.discardUnsavedSession &&
        candidate.discardUnsavedSession !== currentSessionRef.current
      ) {
        publishPendingPdf(candidate, recoveryProtected);
        finishPdfLoad(candidate.loadGeneration);
        return;
      }
      if (pendingPdfRef.current === candidate) {
        pendingPdfRef.current = null;
        closeDialog();
      }
      activatingPdfRef.current = candidate.loaded;
      beginPdfActivation(candidate.loadGeneration);
      const previousAutosaveStatus = autosaveStatusRef.current;
      let previousSession = currentSessionRef.current;
      const previousPdf = activePdfRef.current;
      const recoveryWasProtected = recoveryProtected;
      persistenceGenerationRef.current += 1;
      undoHistoryWriterRef.current?.reset();
      updateAutosaveStatus("inactive");
      try {
        await saveQueueRef.current.catch(() => undefined);
        if (
          disposedRef.current ||
          !pdfLoadLifecycleRef.current.isCurrent(candidate.loadGeneration)
        ) {
          if (autosaveStatusRef.current !== "unavailable") {
            updateAutosaveStatus(previousAutosaveStatus);
          }
          await destroyPdf(candidate.loaded);
          return;
        }

        let saved = false;
        const preparedPdfBlob = candidate.pdfBlob;
        let initialSnapshot: PreparedSessionSnapshot | undefined;
        try {
          previousSession = currentSessionRef.current;
          if (!canLeaveCurrentProject()) {
            updateAutosaveStatus(previousAutosaveStatus);
            await destroyPdf(candidate.loaded);
            return;
          }
          const expectedRevision = persistenceRevisionRef.current;
          if (expectedRevision === undefined) {
            // The initial read failed without a revision, so nothing can be written safely:
            // open the PDF in memory (the user already chose to continue without recovery).
            throw new StorageUnreadableError();
          }
          const persistablePrevious =
            previousSession && isSessionPersistable(previousSession) ? previousSession : undefined;
          if (candidate.recoverySerializedSession === undefined) {
            initialSnapshot = prepareSessionSnapshot(candidate.session);
          }
          const revision = candidate.recoverySerializedSession
            ? await replaceSavedSessionForRecovery(
                candidate.recoverySerializedSession,
                preparedPdfBlob,
                expectedRevision,
                candidate.projectId,
                persistablePrevious,
              )
            : await replaceSavedSession(
                candidate.session,
                preparedPdfBlob,
                expectedRevision,
                candidate.projectId,
                persistablePrevious,
                initialSnapshot,
              );
          persistenceRevisionRef.current = revision;
          persistedSessionRef.current = candidate.session;
          requestPersistentStorageAfterSave(
            candidate.session.pageCount > 0 && preparedPdfBlob.size > 0,
          );
          saved = true;
        } catch (error) {
          console.error("Could not save the new PDF session.", error);
          const openInMemory = error instanceof StorageUnreadableError;
          const discardConfirmedMemoryProject =
            openInMemory ||
            (requiresPendingConfirmation &&
              candidate.discardUnsavedSession === previousSession &&
              hasUnsavedMemoryProject() &&
              !recovery &&
              !recoveryWasProtected &&
              !(error instanceof PersistenceConflictError));
          if (
            !discardConfirmedMemoryProject &&
            (previousSession || previousPdf || recovery || recoveryWasProtected)
          ) {
            if (autosaveStatusRef.current !== "unavailable") {
              updateAutosaveStatus(previousAutosaveStatus);
            }
            if (pdfLoadLifecycleRef.current.isCurrent(candidate.loadGeneration)) {
              setError(
                isQuotaExceededError(error)
                  ? "Browser storage is full, so the new PDF could not be saved. Export a backup or delete saved projects to free space. The current project remains open."
                  : "The new PDF could not be saved. The current project remains open.",
              );
            }
            await destroyPdf(candidate.loaded);
            return;
          }
          reportAutosaveFailure(error);
        }
        if (disposedRef.current) {
          await destroyPdf(candidate.loaded);
          return;
        }

        cancelWorkspaceCalibration();
        closeConfirmation();
        cancelReferenceEdit();
        const installed = installActivePdf(candidate.loaded);
        if (!installed) return;
        activeProjectIdRef.current = candidate.projectId;
        setActiveProjectId(candidate.projectId);
        setLinkedFile(candidate.linkedFileHandle ?? null);
        setPdfBlob(preparedPdfBlob);
        initialSnapshotRef.current =
          saved && initialSnapshot
            ? { session: candidate.session, prepared: initialSnapshot }
            : null;
        currentSessionRef.current = candidate.session;
        loadSession(candidate.session);
        if (pdfLoadLifecycleRef.current.isCurrent(candidate.loadGeneration)) setError(null);
        resetWorkspace();
        if (pdfLoadLifecycleRef.current.isCurrent(candidate.loadGeneration)) closeAllOverlays();
        setRecovery(null);
        setRecoveryProtected(false);
        if (saved) {
          if (candidate.repairNeeded && needsSessionRepair(candidate.repairNeeded)) {
            updateAutosaveStatus("repair-required");
            setAutosaveWarning(repairWarning(candidate.repairNeeded));
          } else {
            saveStatusStore.set("saved");
            updateAutosaveStatus("available");
            setAutosaveWarning(null);
          }
          try {
            setSavedProjects(await listSavedProjects());
          } catch (error) {
            console.error("Could not refresh saved projects.", error);
          }
        } else {
          if (pdfLoadLifecycleRef.current.isCurrent(candidate.loadGeneration)) {
            setError("Autosave could not be started.");
          }
        }
      } finally {
        if (activatingPdfRef.current === candidate.loaded) activatingPdfRef.current = null;
        finishPdfActivation();
      }
    });
  }

  function loadPdfRuntime(
    { openPdf }: Awaited<ReturnType<typeof importPdfRuntime>>,
    source: PdfSource,
    name: string,
    generation: number,
  ) {
    const lifecycle = pdfLoadLifecycleRef.current;
    if (!lifecycle.isCurrent(generation)) throw new DOMException("Superseded", "AbortError");
    return openPdf(source, name, lifecycle.signal);
  }

  async function chooseFile(file: File) {
    if (!canLeaveCurrentProject()) return;
    const loadGeneration = pdfLoadLifecycleRef.current.begin();
    clearPendingPdf();
    beginPdfLoad(loadGeneration);
    let loaded: LoadedPdf | null = null;
    let handedOff = false;
    try {
      validatePdfFile(file);
      const [{ bytes, pdfBlob }, runtime] = await Promise.all([
        preparePdfSnapshot(file, pdfLoadLifecycleRef.current.signal),
        importPdfRuntime(),
      ]);
      loaded = await loadPdfRuntime(runtime, bytes, file.name, loadGeneration);
      if (disposedRef.current || !pdfLoadLifecycleRef.current.isCurrent(loadGeneration)) {
        await destroyPdf(loaded);
        return;
      }
      const newSession = createEmptySession(
        { name: file.name, size: file.size, lastModified: file.lastModified },
        loaded.document.numPages,
        { displayUnit: getAppPreferences().defaultDisplayUnit },
      );
      const candidate = {
        pdfId: crypto.randomUUID(),
        projectId: crypto.randomUUID(),
        pdfBlob,
        loaded,
        session: newSession,
        loadGeneration,
      };
      if (
        hasUnsavedMemoryProject() ||
        shouldConfirmPdfReplacement({
          pdfActivating: Boolean(activatingPdfRef.current),
          recoveryProtected,
        })
      ) {
        handedOff = true;
        publishPendingPdf(candidate, recoveryProtected);
        finishPdfLoad(loadGeneration);
      } else {
        handedOff = true;
        await activatePdf(candidate);
      }
    } catch (error) {
      if (loaded && !handedOff) await destroyPdf(loaded);
      if (disposedRef.current || !pdfLoadLifecycleRef.current.isCurrent(loadGeneration)) return;
      const message =
        error instanceof PdfUserError
          ? error.message
          : "The PDF could not be opened. Try another file.";
      if (!cancelled(error)) setError(message);
      finishPdfLoad(loadGeneration);
    }
  }

  async function importProject(
    file: Blob | Promise<Blob>,
    linkedFileHandle: PlatformProjectFileHandle | null = null,
  ) {
    if (!canLeaveCurrentProject()) return;
    const loadGeneration = pdfLoadLifecycleRef.current.begin();
    clearPendingPdf();
    beginPdfLoad(loadGeneration);
    let loaded: LoadedPdf | null = null;
    let handedOff = false;
    try {
      const projectFile = await file;
      if (disposedRef.current || !pdfLoadLifecycleRef.current.isCurrent(loadGeneration)) return;
      const [imported, runtime] = await Promise.all([
        readProjectFileForOpen(projectFile, pdfLoadLifecycleRef.current.signal),
        importPdfRuntime(),
      ]);
      loaded = await loadPdfRuntime(
        runtime,
        imported.bytes,
        imported.session.pdf.name,
        loadGeneration,
      );
      if (disposedRef.current || !pdfLoadLifecycleRef.current.isCurrent(loadGeneration)) {
        await destroyPdf(loaded);
        return;
      }
      if (loaded.document.numPages !== imported.session.pageCount) {
        throw new Error("The project PDF does not match its saved page count.");
      }
      const candidate: PendingPdf = {
        pdfId: crypto.randomUUID(),
        projectId: crypto.randomUUID(),
        pdfBlob: imported.pdfBlob,
        loaded,
        session: imported.session,
        loadGeneration,
        linkedFileHandle,
        repairNeeded: imported.repairNeeded,
        recoverySerializedSession: needsSessionRepair(imported.repairNeeded)
          ? imported.serializedSession
          : undefined,
      };
      if (
        hasUnsavedMemoryProject() ||
        shouldConfirmPdfReplacement({
          pdfActivating: Boolean(activatingPdfRef.current),
          recoveryProtected,
        })
      ) {
        handedOff = true;
        publishPendingPdf(candidate, recoveryProtected);
        finishPdfLoad(loadGeneration);
      } else {
        handedOff = true;
        await activatePdf(candidate);
      }
    } catch (error) {
      if (loaded && !handedOff) await destroyPdf(loaded);
      if (disposedRef.current || !pdfLoadLifecycleRef.current.isCurrent(loadGeneration)) return;
      if (!cancelled(error))
        setError(error instanceof Error ? error.message : "The project could not be imported.");
      finishPdfLoad(loadGeneration);
    }
  }

  async function openSampleProject() {
    if (!canLeaveCurrentProject()) return;
    await importProject(
      fetch(sampleProjectUrl).then((response) => {
        if (!response.ok)
          throw new Error("The sample project could not be loaded. Please try again.");
        return response.blob();
      }),
    );
  }

  const openLaunchedFile = useEffectEvent((file: File, handle?: PlatformProjectFileHandle) => {
    void (handle ? importProject(file, handle) : chooseFile(file));
  });

  useEffect(() => {
    if ("launchQueue" in window || "__TAURI_INTERNALS__" in window) {
      let unsubscribe: (() => void) | null = null;
      let disposed = false;
      void loadPlatformFile().then(({ installLaunchQueueConsumer }) => {
        const cleanup = installLaunchQueueConsumer(openLaunchedFile, openLaunchedFile);
        if (disposed) cleanup();
        else unsubscribe = cleanup;
      });
      return () => {
        disposed = true;
        unsubscribe?.();
      };
    }
  }, []);

  function assertExportable(sessionToExport: CurrentSession) {
    if (!isSessionPersistable(sessionToExport)) {
      throw new Error(
        "Repair this project's measurements or classification names before exporting it.",
      );
    }
  }

  async function downloadProject(sessionToExport: CurrentSession, projectPdf: Blob) {
    assertExportable(sessionToExport);
    const file = await createProjectFile(sessionToExport, projectPdf);
    const url = URL.createObjectURL(file);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = projectFileName(sessionToExport.pdf.name);
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  async function exportProject(projectId?: string, direct = false) {
    try {
      const current = currentSessionRef.current;
      if ((!projectId || projectId === activeProjectIdRef.current) && current && pdfBlob) {
        if (direct) {
          assertExportable(current);
          const link = fileLinkRef.current;
          const saving = saveDirectProjectFile(
            () => createProjectFile(current, pdfBlob),
            projectFileName(current.pdf.name),
            link,
            directSaveRef.current,
          ).then((handle) => {
            if (handle && fileLinkRef.current === link) setLinkedFileName(handle.name);
          });
          directSaveRef.current = saving;
          try {
            await saving;
          } finally {
            if (directSaveRef.current === saving) directSaveRef.current = null;
          }
        } else {
          await downloadProject(current, pdfBlob);
        }
      } else if (projectId) {
        const saved = await loadSavedProject(projectId);
        await downloadProject(saved.session, saved.pdfBlob);
      } else {
        throw new Error("No project is open to export.");
      }
    } catch (error) {
      setError(error instanceof Error ? error.message : "The project could not be exported.");
    }
  }

  async function openProject(projectId: string, options: { discardUnsavedProject?: boolean } = {}) {
    if (!canLeaveCurrentProject()) return;
    // A project that exists only in memory (storage failed) is lost when another one is opened.
    if (hasUnsavedMemoryProject() && !options.discardUnsavedProject) return;
    const loadGeneration = pdfLoadLifecycleRef.current.begin();
    beginPdfLoad(loadGeneration);
    let loaded: LoadedPdf | null = null;
    let previousAutosaveStatus: AutosaveStatus | null = null;
    try {
      const recoveryCandidate =
        !currentSessionRef.current &&
        recovery?.projectId === projectId &&
        recovery.revision === persistenceRevisionRef.current
          ? recovery
          : null;
      let savedProject = recoveryCandidate ?? (await loadSavedProject(projectId));
      if (!savedProject) throw new Error("The selected project is no longer available.");
      const [{ bytes, pdfBlob: preparedPdfBlob }, runtime] = await Promise.all([
        preparePdfSnapshot(savedProject.pdfBlob, pdfLoadLifecycleRef.current.signal),
        importPdfRuntime(),
      ]);
      if (disposedRef.current || !pdfLoadLifecycleRef.current.isCurrent(loadGeneration)) return;
      loaded = await loadPdfRuntime(runtime, bytes, savedProject.session.pdf.name, loadGeneration);
      if (disposedRef.current || !pdfLoadLifecycleRef.current.isCurrent(loadGeneration)) {
        await destroyPdf(loaded);
        loaded = null;
        return;
      }
      if (loaded.document.numPages !== savedProject.session.pageCount) {
        await destroyPdf(loaded);
        loaded = null;
        throw new Error("The saved PDF does not match this project's page count.");
      }
      const installed = await enqueueActiveProjectOperation(async () => {
        if (disposedRef.current || !pdfLoadLifecycleRef.current.isCurrent(loadGeneration)) {
          await destroyPdf(loaded);
          loaded = null;
          return false;
        }

        previousAutosaveStatus = autosaveStatusRef.current;
        let currentSession = currentSessionRef.current;
        const openingCurrentRecovery =
          recoveryCandidate !== null &&
          !currentSession &&
          recoveryCandidate.revision === persistenceRevisionRef.current;
        let activatedRevision: string | null | undefined = openingCurrentRecovery
          ? recoveryCandidate.revision
          : persistenceRevisionRef.current;
        if (!openingCurrentRecovery) {
          persistenceGenerationRef.current += 1;
          undoHistoryWriterRef.current?.reset();
          updateAutosaveStatus("inactive");
          await saveQueueRef.current.catch(() => undefined);
          if (disposedRef.current || !pdfLoadLifecycleRef.current.isCurrent(loadGeneration)) {
            if (autosaveStatusRef.current !== "unavailable") {
              updateAutosaveStatus(previousAutosaveStatus);
            }
            await destroyPdf(loaded);
            loaded = null;
            return false;
          }
          currentSession = currentSessionRef.current;
          if (!canLeaveCurrentProject()) {
            updateAutosaveStatus(previousAutosaveStatus);
            await destroyPdf(loaded);
            loaded = null;
            return false;
          }
          const expectedRevision = persistenceRevisionRef.current;
          if (expectedRevision === undefined) {
            throw new Error("Cannot switch projects without a saved session revision.");
          }
          const activated = await activateSavedProject(
            projectId,
            expectedRevision,
            currentSession && isSessionPersistable(currentSession) ? currentSession : undefined,
            preparedPdfBlob,
          );
          // Another tab can open, edit and close this project while the PDF loads,
          // returning the active revision to null. Use the snapshot read in the
          // activation transaction so autosave cannot write the stale preview over it.
          savedProject = activated;
          activatedRevision = activated.revision;
          persistenceRevisionRef.current = activated.revision;
          requestPersistentStorageAfterSave(
            savedProject.session.pageCount > 0 && preparedPdfBlob.size > 0,
          );
        }

        if (!activatedRevision) throw new Error("The selected project has no active revision.");
        const installedPdf = loaded;
        if (!installedPdf) return false;
        const didInstall = installActivePdf(installedPdf);
        if (!didInstall) return false;
        loaded = null;
        persistenceRevisionRef.current = activatedRevision;
        activeProjectIdRef.current = projectId;
        setActiveProjectId(projectId);
        setLinkedFile(null);
        setPdfBlob(preparedPdfBlob);
        currentSessionRef.current = savedProject.session;
        persistedSessionRef.current = savedProject.session;
        loadSession(savedProject.session);
        if (openingCurrentRecovery && !needsSessionRepair(savedProject.repairNeeded)) {
          // Only the plan restored from this browser's own session may bring its history back.
          const expected = getUndoHistory();
          const restoredRevision = activatedRevision;
          withUndoHistoryWriter((writer) =>
            writer.restoreWhenIdle({
              projectId,
              revision: restoredRevision,
              base: savedProject.session,
              expected,
              isCurrent: () =>
                !disposedRef.current &&
                persistenceRevisionRef.current === restoredRevision &&
                activeProjectIdRef.current === projectId &&
                autosaveStatusRef.current === "available",
              restore: restoreUndoHistory,
            }),
          );
        }
        if (pdfLoadLifecycleRef.current.isCurrent(loadGeneration)) setError(null);
        resetWorkspace(recoveredStartupWorkspace);
        if (pdfLoadLifecycleRef.current.isCurrent(loadGeneration)) closeAllOverlays();
        if (needsSessionRepair(savedProject.repairNeeded)) {
          updateAutosaveStatus("repair-required");
          setAutosaveWarning(repairWarning(savedProject.repairNeeded));
        } else {
          updateAutosaveStatus("available");
          setAutosaveWarning(null);
        }
        setRecovery(null);
        setRecoveryProtected(false);
        setConfirmDiscardRecovery(false);
        setRecoveryIssue(null);
        return true;
      });
      if (installed) {
        try {
          setSavedProjects(await listSavedProjects());
        } catch (error) {
          console.error("Could not refresh saved projects.", error);
        }
      }
    } catch (error) {
      if (loaded) await destroyPdf(loaded);
      if (
        previousAutosaveStatus &&
        autosaveStatusRef.current !== "unavailable" &&
        currentSessionRef.current &&
        activePdfRef.current
      ) {
        updateAutosaveStatus(previousAutosaveStatus);
      }
      if (disposedRef.current || !pdfLoadLifecycleRef.current.isCurrent(loadGeneration)) return;
      if (cancelled(error)) return;
      console.error("Saved PDF recovery failed.", error);
      setError("This project could not be opened. Its saved copy has been kept on this device.");
    } finally {
      finishPdfLoad(loadGeneration);
    }
  }

  async function continueRecovery() {
    if (!recovery) return;
    await openProject(recovery.projectId);
  }

  async function refreshSavedProjects() {
    const projects = await listSavedProjects();
    setSavedProjects(projects);
    return projects;
  }

  async function discardRecovery() {
    const expectedRevision = recovery?.revision ?? persistenceRevisionRef.current;
    const loadGeneration = pdfLoadLifecycleRef.current.begin();
    latestPdfLoadRef.current = null;
    updateLoadingState();
    let previousAutosaveStatus: AutosaveStatus | null = null;
    try {
      await enqueueActiveProjectOperation(async () => {
        if (expectedRevision === null || expectedRevision === undefined) {
          throw new Error("Cannot discard a saved session whose revision is unknown.");
        }
        if (
          disposedRef.current ||
          !pdfLoadLifecycleRef.current.isCurrent(loadGeneration) ||
          persistenceRevisionRef.current !== expectedRevision
        ) {
          throw new Error("The saved session changed before it could be discarded.");
        }
        previousAutosaveStatus = autosaveStatusRef.current;
        persistenceGenerationRef.current += 1;
        undoHistoryWriterRef.current?.reset();
        updateAutosaveStatus("inactive");
        cancelWorkspaceCalibration();
        closeConfirmation();
        cancelReferenceEdit();
        await saveQueueRef.current.catch(() => undefined);
        if (
          disposedRef.current ||
          !pdfLoadLifecycleRef.current.isCurrent(loadGeneration) ||
          persistenceRevisionRef.current !== expectedRevision
        ) {
          throw new Error("The saved session changed before it could be discarded.");
        }
        await discardSavedSession(expectedRevision);
        persistenceRevisionRef.current = null;
        activeProjectIdRef.current = null;
        setActiveProjectId(null);
        setLinkedFile(null);
        persistedSessionRef.current = null;
        currentSessionRef.current = null;
        if (disposedRef.current) return;
        setRecovery(null);
        setRecoveryIssue(null);
        setRecoveryProtected(false);
        setConfirmDiscardRecovery(false);
        clearSession();
        resetWorkspace();
        closeAllOverlays();
        try {
          setSavedProjects(await listSavedProjects());
        } catch (error) {
          console.error("Could not refresh saved projects.", error);
        }
      });
    } catch (error) {
      if (
        previousAutosaveStatus &&
        autosaveStatusRef.current !== "unavailable" &&
        currentSessionRef.current &&
        activePdfRef.current
      ) {
        updateAutosaveStatus(previousAutosaveStatus);
      }
      if (disposedRef.current || !pdfLoadLifecycleRef.current.isCurrent(loadGeneration)) return;
      console.error("Could not discard the saved session.", error);
      setError("The saved session could not be discarded.");
    }
  }

  async function closeProject(options: { discardUnsavedProject?: boolean } = {}) {
    if (!currentSessionRef.current || !canLeaveCurrentProject()) return;
    // A project that exists only in memory (storage failed) is lost when it is closed.
    if (hasUnsavedMemoryProject() && !options.discardUnsavedProject) return;
    const loadGeneration = pdfLoadLifecycleRef.current.begin();
    latestPdfLoadRef.current = null;
    updateLoadingState();
    let previousAutosaveStatus: AutosaveStatus | null = null;
    try {
      await enqueueActiveProjectOperation(async () => {
        if (disposedRef.current || !pdfLoadLifecycleRef.current.isCurrent(loadGeneration)) return;
        previousAutosaveStatus = autosaveStatusRef.current;
        persistenceGenerationRef.current += 1;
        undoHistoryWriterRef.current?.reset();
        updateAutosaveStatus("inactive");
        cancelWorkspaceCalibration();
        closeConfirmation();
        cancelReferenceEdit();
        await saveQueueRef.current.catch(() => undefined);
        const currentSession = currentSessionRef.current;
        const expectedRevision = persistenceRevisionRef.current;
        if (expectedRevision !== undefined) {
          await closeActiveSession(
            expectedRevision,
            currentSession && persistedSessionRef.current && isSessionPersistable(currentSession)
              ? currentSession
              : undefined,
          );
        }
        const previousPdf = activePdfRef.current;
        activePdfRef.current = null;
        if (previousPdf) retiredPdfsRef.current.push(previousPdf);
        persistenceRevisionRef.current = null;
        activeProjectIdRef.current = null;
        setActiveProjectId(null);
        setLinkedFile(null);
        persistedSessionRef.current = null;
        currentSessionRef.current = null;
        if (disposedRef.current) return;
        setActivePdf(null);
        setPdfBlob(null);
        setAutosaveWarning(null);
        setRecovery(null);
        setRecoveryIssue(null);
        setRecoveryProtected(false);
        setConfirmDiscardRecovery(false);
        setError(null);
        clearSession();
        resetWorkspace();
        closeAllOverlays();
        try {
          setSavedProjects(await listSavedProjects());
        } catch (error) {
          console.error("Could not refresh saved projects.", error);
        }
      });
    } catch (error) {
      if (
        previousAutosaveStatus &&
        autosaveStatusRef.current !== "unavailable" &&
        currentSessionRef.current &&
        activePdfRef.current
      ) {
        updateAutosaveStatus(previousAutosaveStatus);
      }
      if (disposedRef.current || !pdfLoadLifecycleRef.current.isCurrent(loadGeneration)) return;
      console.error("Could not close the project.", error);
      setError("The project could not be closed.");
    }
  }

  async function discardProject(projectId: string) {
    const loadGeneration = pdfLoadLifecycleRef.current.begin();
    latestPdfLoadRef.current = null;
    updateLoadingState();
    let previousAutosaveStatus: AutosaveStatus | null = null;
    try {
      await enqueueActiveProjectOperation(async () => {
        if (disposedRef.current || !pdfLoadLifecycleRef.current.isCurrent(loadGeneration)) return;
        const project = (await listSavedProjects()).find((candidate) => candidate.id === projectId);
        if (!project) throw new Error("The selected project is no longer available.");
        const discardingCurrent = project.isCurrent;
        previousAutosaveStatus = autosaveStatusRef.current;
        persistenceGenerationRef.current += 1;
        undoHistoryWriterRef.current?.reset();
        updateAutosaveStatus("inactive");
        if (discardingCurrent) {
          cancelWorkspaceCalibration();
          closeConfirmation();
          cancelReferenceEdit();
        }
        await saveQueueRef.current.catch(() => undefined);
        const expectedRevision = persistenceRevisionRef.current;
        if (expectedRevision === undefined) {
          throw new Error("Cannot discard a project whose active session revision is unknown.");
        }
        const discardedCurrent = await discardSavedProject(projectId, expectedRevision);
        if (discardedCurrent) {
          const previousPdf = activePdfRef.current;
          activePdfRef.current = null;
          if (previousPdf) retiredPdfsRef.current.push(previousPdf);
          persistenceRevisionRef.current = null;
          activeProjectIdRef.current = null;
          setActiveProjectId(null);
          setLinkedFile(null);
          persistedSessionRef.current = null;
          currentSessionRef.current = null;
          if (disposedRef.current) return;
          setActivePdf(null);
          setPdfBlob(null);
          setAutosaveWarning(null);
          setRecovery(null);
          setRecoveryIssue(null);
          setRecoveryProtected(false);
          setConfirmDiscardRecovery(false);
          clearSession();
          resetWorkspace();
          closeAllOverlays();
        } else if (previousAutosaveStatus && autosaveStatusRef.current !== "unavailable") {
          updateAutosaveStatus(previousAutosaveStatus);
        }
        try {
          setSavedProjects(await listSavedProjects());
        } catch (error) {
          console.error("Could not refresh saved projects.", error);
        }
      });
    } catch (error) {
      if (
        previousAutosaveStatus &&
        autosaveStatusRef.current !== "unavailable" &&
        currentSessionRef.current &&
        activePdfRef.current
      ) {
        updateAutosaveStatus(previousAutosaveStatus);
      }
      if (disposedRef.current || !pdfLoadLifecycleRef.current.isCurrent(loadGeneration)) return;
      console.error("Could not discard the saved project.", error);
      setError("The project could not be discarded.");
    }
  }

  function continueWithoutRecovery() {
    setRecoveryIssue(null);
    // Without a known revision nothing is ever written, so there is no saved session to protect.
    if (persistenceRevisionRef.current === undefined) setRecoveryProtected(false);
    updateAutosaveStatus("inactive");
    setAutosaveWarning(
      "The previous saved session is protected. Opening another PDF will require confirmation.",
    );
  }

  function showDiscardRecoveryConfirmation() {
    setConfirmDiscardRecovery(true);
  }

  function hideDiscardRecoveryConfirmation() {
    setConfirmDiscardRecovery(false);
  }

  async function retryAutosave() {
    if (
      autosaveStatusRef.current !== "unavailable" ||
      !autosaveRetryable ||
      activeProjectOperationCountRef.current > 0
    )
      return;
    await enqueueActiveProjectOperation(async () => {
      const snapshot = currentSessionRef.current;
      const projectId = activeProjectIdRef.current;
      const expectedRevision = persistenceRevisionRef.current;
      if (
        !snapshot ||
        !pdfBlob ||
        !projectId ||
        expectedRevision === undefined ||
        disposedRef.current
      )
        return;
      if (!isSessionPersistable(snapshot)) {
        setError("Repair the invalid project data before retrying autosave.");
        return;
      }
      const generation = persistenceGenerationRef.current;
      try {
        await saveQueueRef.current.catch(() => undefined);
        if (disposedRef.current || generation !== persistenceGenerationRef.current) return;
        saveStatusStore.set("saving");
        const revision =
          expectedRevision === null
            ? await replaceSavedSession(snapshot, pdfBlob, expectedRevision, projectId)
            : await saveSessionMetadata(snapshot, expectedRevision, pdfBlob);
        if (disposedRef.current || generation !== persistenceGenerationRef.current) return;
        persistenceRevisionRef.current = revision;
        persistedSessionRef.current = snapshot;
        confirmSavedSnapshot(snapshot, pdfBlob);
        setAutosaveRetryable(false);
        const current = currentSessionRef.current;
        const needsRepair = current !== null && !isSessionPersistable(current);
        updateAutosaveStatus(needsRepair ? "repair-required" : "available");
        setAutosaveWarning(needsRepair ? SNAPSHOT_REPAIR_WARNING : null);
        try {
          setSavedProjects(await listSavedProjects());
        } catch (error) {
          console.error("Could not refresh saved projects.", error);
        }
      } catch (error) {
        if (disposedRef.current || generation !== persistenceGenerationRef.current) return;
        persistenceGenerationRef.current += 1;
        undoHistoryWriterRef.current?.reset();
        console.error("IndexedDB autosave retry failed.", error);
        reportAutosaveFailure(error);
      }
    });
  }

  function dismissAutosaveWarning() {
    if (autosaveStatus === "unavailable" || autosaveStatus === "repair-required") return;
    if (autosaveWarning) setAutosaveWarning(null);
    else setTabWarning(null);
  }

  function confirmPdfReplacement(dialog: OverlayDialog) {
    if (dialog.type !== "replacePdf") return;
    const candidate = pendingPdfRef.current;
    if (!candidate || candidate.pdfId !== dialog.payload.pdfId) return;
    void activatePdf(candidate, true);
  }

  function cancelPdfReplacement(dialog: OverlayDialog) {
    if (dialog.type !== "replacePdf") return;
    const candidate = pendingPdfRef.current;
    if (!candidate || candidate.pdfId !== dialog.payload.pdfId) return;
    clearPendingPdf(candidate);
  }

  return {
    activePdf,
    recovery,
    savedProjects,
    activeProjectId,
    linkedFileName,
    recoveryChecked,
    recoveryIssue,
    confirmDiscardRecovery,
    loading,
    projectOperationPending,
    saveStatusStore,
    autosaveWarning: autosaveWarning ?? tabWarning,
    tabWarningVisible: !autosaveWarning && Boolean(tabWarning),
    autosaveFailed: autosaveStatus === "unavailable",
    canRetryAutosave: autosaveStatus === "unavailable" && autosaveRetryable,
    retryAutosave,
    autosaveUnavailable: autosaveStatus === "unavailable" || autosaveStatus === "repair-required",
    chooseFile,
    importProject,
    openSampleProject,
    exportProject,
    openProject,
    hasUnsavedMemoryProject,
    // Check the actual snapshot, independent of the optional beforeunload preference.
    canReloadForUpdate: () =>
      !disposedRef.current &&
      !activeProjectOperationCountRef.current &&
      !pendingWritesRef.current &&
      !directSaveRef.current &&
      latestPdfLoadRef.current === null &&
      !activationCountRef.current &&
      !shouldConfirmClose(true, currentSessionRef.current, persistedSessionRef.current),
    refreshSavedProjects,
    continueRecovery,
    discardRecovery,
    discardProject,
    closeProject,
    continueWithoutRecovery,
    showDiscardRecoveryConfirmation,
    hideDiscardRecoveryConfirmation,
    dismissAutosaveWarning,
    confirmPdfReplacement,
    cancelPdfReplacement,
  };
}
