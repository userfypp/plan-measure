/* @vitest-environment jsdom */

import "fake-indexeddb/auto";
import { stubProperty } from "../test/domTestUtils";
import { openDB } from "idb";
import { act, createElement, StrictMode, useEffect, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { usePdfSessionLifecycle } from "./usePdfSessionLifecycle";
import { isSessionPersistable } from "./autosave";
import { resetAppPreferences, setAppPreference } from "../utils/appPreferences";
import { PdfLoadLifecycle } from "./pdfLoadLifecycle";
import type { ReplacePdfPayload } from "./overlayState";
import * as projectFiles from "../services/projectFile";
import * as pdfService from "../services/pdf";
import * as persistenceService from "../services/persistence";
import * as storagePersistence from "../services/storagePersistence";
import * as persistenceCodec from "../services/persistenceCodec";
import * as undoHistoryStorage from "../services/undoHistoryStorage";
import {
  activateSavedProject,
  listSavedProjects,
  loadSavedProject,
  loadSavedSession,
  replaceSavedSession,
  resetPersistenceForTests,
} from "../services/persistence";
import { loadUndoHistory } from "../services/undoHistoryStorage";
import type { CurrentSession } from "../types/domain";
import type { LoadedPdf } from "../services/pdf";
import { createEmptySession, SessionProvider, useSessionState } from "./sessionState";
import { AppProvider } from "./state";
import { createProjectFile, readProjectFile } from "../services/projectFile";
import { createScaleCheckStore } from "../features/calibration/scaleCheckState";
import { getPlanCompare, startPlanCompare } from "../features/planCompare/planCompareStore";
import { getSymbolCount, startSymbolCount } from "../features/symbolCount/symbolCountStore";
import type { WorkspaceModule } from "./workspaceState";

vi.mock("../services/pdf", () => ({
  loadPdf: async () => ({
    document: { numPages: 1 },
    loadingTask: { destroy: async () => undefined },
    pageLabels: null,
  }),
}));

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let lifecycle: ReturnType<typeof usePdfSessionLifecycle> | null = null;
let setHarnessSession: ((session: CurrentSession) => void) | null = null;
let harnessSession: CurrentSession | null = null;
let historyCommands: ReturnType<typeof useSessionState> | null = null;
let resetWorkspaceCalls: Array<WorkspaceModule | undefined> = [];
let replacementPromptCount = 0;
let replacementPromptPayload: ReplacePdfPayload | null = null;
let lifecycleErrors: string[] = [];
let lifecycleErrorClearCount = 0;
let latestLifecycleError: string | null = null;
let closeAllOverlaysCount = 0;
let lifecycleRuntimeEvents: Array<{ type: "viewer-cleanup" | "destroy"; pdf: LoadedPdf }> = [];
const originalStructuredClone = globalThis.structuredClone;

const flushMacrotask = async () => {
  await vi.advanceTimersByTimeAsync(0);
  await new Promise<void>((resolve) => setImmediate(resolve));
};

async function flushTimers(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
    for (let i = 0; i < 16; i += 1) {
      await new Promise<void>((resolve) => setImmediate(resolve));
      await vi.advanceTimersByTimeAsync(0);
    }
  });
}

async function flushUntil(predicate: () => boolean | Promise<boolean>, attempts = 40) {
  for (let i = 0; i < attempts; i += 1) {
    if (await predicate()) return;
    await flushTimers(0);
  }
  throw new Error("Condition did not settle in time.");
}

describe("confirmed save status and persistence requests", () => {
  it("requests only after the initial content write confirms and never waits for the browser permission", async () => {
    const persist = vi.fn(() => new Promise<boolean>(() => undefined));
    const persisted = vi.fn().mockResolvedValue(false);
    const request = vi
      .spyOn(storagePersistence, "requestPersistentStorageAfterSave")
      .mockImplementation(
        storagePersistence.createStoragePersistenceRequest(() => ({
          secure: true,
          storage: { persist, persisted },
        })),
      );
    await renderLifecycleHarness();
    expect(request).not.toHaveBeenCalled();
    expect(persisted).not.toHaveBeenCalled();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const original = persistenceService.replaceSavedSession;
    vi.spyOn(persistenceService, "replaceSavedSession").mockImplementationOnce(async (...args) => {
      await gate;
      return original(...args);
    });
    let opening!: Promise<void>;
    act(() => {
      opening = lifecycle!.chooseFile(new File(["pdf"], "plan.pdf", { type: "application/pdf" }));
    });
    await act(flushMacrotask);
    expect(lifecycle!.canReloadForUpdate()).toBe(false);
    expect(lifecycle!.saveStatusStore.getSnapshot().state).not.toBe("saved");
    expect(request).not.toHaveBeenCalled();
    expect(persist).not.toHaveBeenCalled();
    await act(async () => {
      release();
      await opening;
    });
    expect(lifecycle!.canReloadForUpdate()).toBe(true);
    expect(lifecycle!.saveStatusStore.getSnapshot().state).toBe("saved");
    expect(persist).toHaveBeenCalledOnce();
    const edited = {
      ...harnessSession!,
      settings: { ...harnessSession!.settings, showLabels: false },
    };
    act(() => setHarnessSession!(edited));
    act(() => {
      Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await flushUntil(() => lifecycle!.saveStatusStore.getSnapshot().state === "saved");
    expect(lifecycle!.canReloadForUpdate()).toBe(true);
    expect(lifecycle!.saveStatusStore.getSnapshot().state).toBe("saved");
    expect((await loadSavedSession())!.session).toEqual(edited);
    expect(persist).toHaveBeenCalledOnce();
  });

  it("keeps the latest edit Saving until its own IndexedDB write confirms", async () => {
    await seedRecoverySession();
    await renderLifecycleHarness();
    await act(async () => {
      await lifecycle!.continueRecovery();
    });
    expect(lifecycle!.canReloadForUpdate()).toBe(true);
    expect(lifecycle!.saveStatusStore.getSnapshot().state).toBe("saved");
    let release!: () => void;
    let started!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const starting = new Promise<void>((resolve) => {
      started = resolve;
    });
    const original = persistenceService.saveSessionMetadata;
    vi.spyOn(persistenceService, "saveSessionMetadata").mockImplementationOnce(async (...args) => {
      started();
      await gate;
      return original(...args);
    });
    const originalSnapshot = harnessSession!;
    const edited = {
      ...harnessSession!,
      settings: { ...harnessSession!.settings, showLabels: false },
    };
    act(() => setHarnessSession!(edited));
    expect(lifecycle!.canReloadForUpdate()).toBe(false);
    expect(lifecycle!.saveStatusStore.getSnapshot().state).toBe("saving");
    await act(async () => {
      Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
      await starting;
    });
    expect(lifecycle!.canReloadForUpdate()).toBe(false);
    expect(lifecycle!.saveStatusStore.getSnapshot().state).toBe("saving");
    expect((await loadSavedSession())!.session).not.toEqual(edited);
    // Undo can return the exact last saved object while an older write is still in flight.
    act(() => setHarnessSession!(originalSnapshot));
    expect(lifecycle!.canReloadForUpdate()).toBe(false);
    expect(lifecycle!.saveStatusStore.getSnapshot().state).toBe("saving");
    const latest = { ...edited, settings: { ...edited.settings, showMeasurements: false } };
    act(() => setHarnessSession!(latest));
    await act(async () => {
      release();
      await gate;
    });
    expect(lifecycle!.canReloadForUpdate()).toBe(false);
    expect(lifecycle!.saveStatusStore.getSnapshot().state).toBe("saving");
    act(() => document.dispatchEvent(new Event("visibilitychange")));
    await flushUntil(() => lifecycle!.saveStatusStore.getSnapshot().state === "saved");
    expect(lifecycle!.canReloadForUpdate()).toBe(true);
    expect(lifecycle!.saveStatusStore.getSnapshot().state).toBe("saved");
    const saved = (await loadSavedSession())!;
    expect(saved.session).toEqual(latest);
    expect(saved.session.schemaVersion).toBe(latest.schemaVersion);
    expect(Object.keys(saved.session)).toEqual(Object.keys(latest));
  });

  it("shows Storage unavailable when the initial browser save fails, with no recoverable copy", async () => {
    vi.spyOn(persistenceService, "replaceSavedSession").mockRejectedValueOnce(
      new DOMException("Storage unavailable", "SecurityError"),
    );
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await renderLifecycleHarness();
    await act(async () => {
      await lifecycle!.chooseFile(new File(["pdf"], "plan.pdf", { type: "application/pdf" }));
    });
    expect(lifecycle!.canReloadForUpdate()).toBe(false);
    expect(lifecycle!.saveStatusStore.getSnapshot().state).toBe("unavailable");
    expect(lifecycle!.activePdf).not.toBeNull();
    expect(await loadSavedSession()).toBeNull();
  });
});

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  // jsdom's structuredClone drops Blob data; IndexedDB preserves it in browsers.
  vi.stubGlobal("structuredClone", (value: unknown) => {
    if (value && typeof value === "object" && "blob" in value && value.blob instanceof Blob) {
      return {
        ...originalStructuredClone({ ...value, blob: null }),
        blob: new Blob([value.blob], { type: value.blob.type }),
      };
    }
    return originalStructuredClone(value);
  });
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
  await resetPersistenceForTests();
});

afterEach(async () => {
  if (root) act(() => root?.unmount());
  container?.remove();
  root = null;
  container = null;
  lifecycle = null;
  setHarnessSession = null;
  harnessSession = null;
  historyCommands = null;
  resetWorkspaceCalls = [];
  replacementPromptCount = 0;
  replacementPromptPayload = null;
  lifecycleErrors = [];
  lifecycleErrorClearCount = 0;
  latestLifecycleError = null;
  closeAllOverlaysCount = 0;
  lifecycleRuntimeEvents = [];
  vi.useRealTimers();
  vi.restoreAllMocks();
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
  await resetPersistenceForTests();
  vi.unstubAllGlobals();
});

function LifecycleHarness({
  publish,
  recoveredStartupWorkspace,
  history,
}: {
  publish: (
    currentLifecycle: ReturnType<typeof usePdfSessionLifecycle>,
    updateSession: (session: CurrentSession) => void,
  ) => void;
  recoveredStartupWorkspace: WorkspaceModule;
  history?: ReturnType<typeof useSessionState>;
}) {
  const [localSession, setLocalSession] = useState<CurrentSession | null>(null);
  const session = history ? history.session : localSession;
  const setSession = history ? history.loadSession : setLocalSession;
  const currentLifecycle = usePdfSessionLifecycle({
    session,
    loadSession: (nextSession) => setSession(nextSession),
    clearSession: () => (history ? history.clearSession() : setLocalSession(null)),
    getUndoHistory: history
      ? history.getUndoHistory
      : () => ({ session: null, undo: [], redo: [] }),
    restoreUndoHistory: history ? history.restoreUndoHistory : () => false,
    resetWorkspace: (module) => resetWorkspaceCalls.push(module),
    recoveredStartupWorkspace,
    cancelWorkspaceCalibration: () => undefined,
    cancelReferenceEdit: () => undefined,
    requestReplacePdf: (payload) => {
      replacementPromptCount += 1;
      replacementPromptPayload = payload;
    },
    closeDialog: () => undefined,
    closeConfirmation: () => undefined,
    closeAllOverlays: () => {
      closeAllOverlaysCount += 1;
    },
    setError: (message) => {
      latestLifecycleError = message;
      if (message) lifecycleErrors.push(message);
      else lifecycleErrorClearCount += 1;
    },
  });
  useEffect(() => {
    harnessSession = session;
    publish(currentLifecycle, (nextSession) => setSession(nextSession));
  }, [currentLifecycle, publish, session, setSession]);
  return createElement(PdfEffectProbe, { pdf: currentLifecycle.activePdf });
}

function HistoryLifecycleHarness(props: Parameters<typeof LifecycleHarness>[0]) {
  const history = useSessionState();
  useEffect(() => {
    historyCommands = history;
  }, [history]);
  return createElement(LifecycleHarness, { ...props, history });
}

function PdfEffectProbe({ pdf }: { pdf: LoadedPdf | null }) {
  useEffect(() => {
    if (!pdf) return;
    return () => {
      lifecycleRuntimeEvents.push({ type: "viewer-cleanup", pdf });
    };
  }, [pdf]);
  return null;
}

async function renderLifecycleHarness(
  recoveredStartupWorkspace: WorkspaceModule = "scales",
  withHistory = false,
) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  const publish = (
    currentLifecycle: ReturnType<typeof usePdfSessionLifecycle>,
    updateSession: (session: CurrentSession) => void,
  ) => {
    lifecycle = currentLifecycle;
    setHarnessSession = updateSession;
  };
  await act(async () => {
    const props = { publish, recoveredStartupWorkspace };
    root!.render(
      withHistory
        ? createElement(
            AppProvider,
            null,
            createElement(SessionProvider, null, createElement(HistoryLifecycleHarness, props)),
          )
        : createElement(LifecycleHarness, props),
    );
  });
  await flushUntil(() => Boolean(lifecycle?.recoveryChecked));
  expect(lifecycle?.recoveryChecked).toBe(true);
}

async function seedRecoverySession(): Promise<CurrentSession> {
  const base = createEmptySession({ name: "recovered.pdf", size: 3, lastModified: 1 }, 1);
  const calibration = {
    id: "scale-1",
    name: "Scale 1",
    mode: "uniform" as const,
    start: { x: 10, y: 10 },
    end: { x: 110, y: 10 },
    referenceDistanceMm: 1000,
  };
  const session: CurrentSession = {
    ...base,
    pages: {
      ...base.pages,
      1: {
        ...base.pages[1]!,
        calibrations: [calibration],
        activeCalibrationId: calibration.id,
      },
    },
  };
  await replaceSavedSession(session, new Blob(["pdf"], { type: "application/pdf" }), null);
  return session;
}

describe("workspace initialization", () => {
  it("discards any saved project and closes the workspace only when discarding the current project", async () => {
    const activeProject = createEmptySession({ name: "Active.pdf", size: 10, lastModified: 1 }, 1);
    const archivedProject = createEmptySession(
      { name: "Archived.pdf", size: 12, lastModified: 2 },
      1,
    );
    let revision = await replaceSavedSession(
      activeProject,
      new Blob(["active-pdf"]),
      null,
      "active-project",
    );
    revision = await replaceSavedSession(
      archivedProject,
      new Blob(["archived-pdf"]),
      revision,
      "archived-project",
      activeProject,
    );
    await activateSavedProject("active-project", revision);
    await renderLifecycleHarness();

    await act(async () => {
      await lifecycle!.continueRecovery();
    });
    await act(async () => {
      await lifecycle!.discardProject("active-project");
    });
    expect(harnessSession).toBeNull();
    expect(await loadSavedSession()).toBeNull();
    expect((await listSavedProjects()).map((project) => project.id)).toEqual(["archived-project"]);

    await act(async () => {
      await lifecycle!.openProject("archived-project");
    });
    expect(harnessSession?.pdf.name).toBe("Archived.pdf");
    expect((await loadSavedSession())?.projectId).toBe("archived-project");

    await act(async () => {
      await lifecycle!.discardProject("archived-project");
    });
    expect(harnessSession).toBeNull();
    expect(await loadSavedSession()).toBeNull();
    expect(await listSavedProjects()).toEqual([]);
  });

  it("switches between local projects and saves the outgoing session before switching", async () => {
    const projectA = createEmptySession({ name: "A-101.pdf", size: 5, lastModified: 1 }, 1);
    const projectB = createEmptySession({ name: "B-202.pdf", size: 5, lastModified: 2 }, 1);
    let revision = await replaceSavedSession(
      projectA,
      new Blob(["pdf-a"], { type: "application/pdf" }),
      null,
      "project-a",
    );
    revision = await replaceSavedSession(
      projectB,
      new Blob(["pdf-b"], { type: "application/pdf" }),
      revision,
      "project-b",
      projectA,
    );
    await activateSavedProject("project-a", revision);
    await renderLifecycleHarness();

    await act(async () => {
      await lifecycle!.continueRecovery();
    });
    expect(harnessSession?.pdf.name).toBe("A-101.pdf");

    const clearCountBeforeSwitch = lifecycleErrorClearCount;
    await act(async () => {
      await lifecycle!.openProject("project-b");
    });
    expect(harnessSession?.pdf.name).toBe("B-202.pdf");
    expect(lifecycleErrorClearCount).toBeGreaterThan(clearCountBeforeSwitch);
    expect((await loadSavedSession())?.projectId).toBe("project-b");

    const editedProjectB = {
      ...harnessSession!,
      settings: { ...harnessSession!.settings, showLabels: false },
    };
    act(() => setHarnessSession!(editedProjectB));
    await act(async () => {
      await lifecycle!.openProject("project-a");
    });
    expect(harnessSession?.pdf.name).toBe("A-101.pdf");
    expect((await loadSavedProject("project-b")).session.settings.showLabels).toBe(false);
    expect(
      (await listSavedProjects()).find((project) => project.id === "project-a")?.isCurrent,
    ).toBe(true);
  });

  it("closes the current project to the start screen and keeps its latest edits saved", async () => {
    const project = createEmptySession({ name: "Closed.pdf", size: 3, lastModified: 1 }, 1);
    await replaceSavedSession(project, new Blob(["pdf"]), null, "closed-project");
    await renderLifecycleHarness();
    await act(async () => {
      await lifecycle!.continueRecovery();
    });
    act(() =>
      setHarnessSession!({
        ...harnessSession!,
        settings: { ...harnessSession!.settings, showLabels: false },
      }),
    );
    act(() => {
      startSymbolCount();
      startPlanCompare(new File(["%PDF"], "rev-b.pdf"));
    });

    await act(async () => {
      await lifecycle!.closeProject();
    });

    expect(getSymbolCount().active).toBe(false);
    expect(getPlanCompare()).toMatchObject({ active: false, file: null });
    expect(harnessSession).toBeNull();
    expect(lifecycle!.activePdf).toBeNull();
    expect(lifecycle!.activeProjectId).toBeNull();
    expect(await loadSavedSession()).toBeNull();
    expect(lifecycle!.savedProjects).toEqual([
      expect.objectContaining({ id: "closed-project", isCurrent: false }),
    ]);
    expect((await loadSavedProject("closed-project")).session.settings.showLabels).toBe(false);

    await act(async () => {
      await lifecycle!.openProject("closed-project");
    });
    expect(harnessSession?.settings.showLabels).toBe(false);
  });

  it("closes a memory-only project only after a confirmed discard", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(persistenceService, "replaceSavedSession").mockRejectedValueOnce(
      new DOMException("Full", "QuotaExceededError"),
    );
    await renderLifecycleHarness();
    await act(async () => {
      await lifecycle!.chooseFile(new File(["pdf"], "Memory.pdf", { type: "application/pdf" }));
    });
    expect(lifecycle!.hasUnsavedMemoryProject()).toBe(true);

    await act(async () => {
      await lifecycle!.closeProject();
    });
    expect(harnessSession?.pdf.name).toBe("Memory.pdf");

    await act(async () => {
      await lifecycle!.closeProject({ discardUnsavedProject: true });
    });
    expect(harnessSession).toBeNull();
    expect(lifecycle!.activePdf).toBeNull();
    expect(lifecycleErrors).not.toContain("The project could not be closed.");
  });

  it("releases the previous PDF runtime after the viewer effects clean up", async () => {
    const projectA = createEmptySession({ name: "A.pdf", size: 5, lastModified: 1 }, 1);
    const projectB = createEmptySession({ name: "B.pdf", size: 5, lastModified: 2 }, 1);
    let revision = await replaceSavedSession(
      projectA,
      new Blob(["pdf-a"], { type: "application/pdf" }),
      null,
      "project-a",
    );
    revision = await replaceSavedSession(
      projectB,
      new Blob(["pdf-b"], { type: "application/pdf" }),
      revision,
      "project-b",
      projectA,
    );
    await activateSavedProject("project-a", revision);
    await renderLifecycleHarness();
    await act(async () => {
      await lifecycle!.continueRecovery();
    });

    const previousPdf = lifecycle!.activePdf;
    if (!previousPdf) throw new Error("Expected project A to be active.");
    const destroyPdf = PdfLoadLifecycle.prototype.destroy;
    vi.spyOn(PdfLoadLifecycle.prototype, "destroy").mockImplementation(async function (
      this: PdfLoadLifecycle,
      pdf,
    ) {
      if (pdf) lifecycleRuntimeEvents.push({ type: "destroy", pdf });
      return destroyPdf.call(this, pdf);
    });

    await act(async () => {
      await lifecycle!.openProject("project-b");
    });
    await act(async () => Promise.resolve());

    const viewerCleanupIndex = lifecycleRuntimeEvents.findIndex(
      (event) => event.type === "viewer-cleanup" && event.pdf === previousPdf,
    );
    const destroyIndex = lifecycleRuntimeEvents.findIndex(
      (event) => event.type === "destroy" && event.pdf === previousPdf,
    );
    expect(viewerCleanupIndex).toBeGreaterThanOrEqual(0);
    expect(destroyIndex).toBeGreaterThan(viewerCleanupIndex);
  });

  it("serializes overlapping project switches and leaves the latest requested project active", async () => {
    const projectA = createEmptySession({ name: "A.pdf", size: 1, lastModified: 1 }, 1);
    const projectB = createEmptySession({ name: "B.pdf", size: 1, lastModified: 2 }, 1);
    const projectC = createEmptySession({ name: "C.pdf", size: 1, lastModified: 3 }, 1);
    let revision = await replaceSavedSession(projectA, new Blob(["A"]), null, "project-a");
    revision = await replaceSavedSession(
      projectB,
      new Blob(["B"]),
      revision,
      "project-b",
      projectA,
    );
    revision = await replaceSavedSession(
      projectC,
      new Blob(["C"]),
      revision,
      "project-c",
      projectB,
    );
    await activateSavedProject("project-a", revision);
    await renderLifecycleHarness();
    await act(async () => {
      await lifecycle!.continueRecovery();
    });

    let releaseActivation!: () => void;
    let reportCommitted!: () => void;
    const activationCommitted = new Promise<void>((resolve) => {
      reportCommitted = resolve;
    });
    const activationGate = new Promise<void>((resolve) => {
      releaseActivation = resolve;
    });
    const activate = persistenceService.activateSavedProject;
    vi.spyOn(persistenceService, "activateSavedProject").mockImplementation(async (...args) => {
      const result = await activate(...args);
      if (args[0] === "project-b") {
        reportCommitted();
        await activationGate;
      }
      return result;
    });

    await act(async () => {
      const openingB = lifecycle!.openProject("project-b");
      await activationCommitted;
      const openingC = lifecycle!.openProject("project-c");
      releaseActivation();
      await Promise.all([openingB, openingC]);
    });

    expect(harnessSession?.pdf.name).toBe("C.pdf");
    expect((await loadSavedSession())?.projectId).toBe("project-c");
    expect((await loadSavedProject("project-a")).session.pdf.name).toBe("A.pdf");
    expect((await loadSavedProject("project-b")).session.pdf.name).toBe("B.pdf");
    expect(lifecycleErrors).toEqual([]);
  });

  it("does not open a saved project over a memory-only project without a confirmed discard", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(persistenceService, "replaceSavedSession").mockRejectedValueOnce(
      new DOMException("Full", "QuotaExceededError"),
    );
    await renderLifecycleHarness();
    await act(async () => {
      await lifecycle!.chooseFile(new File(["pdf"], "Memory.pdf", { type: "application/pdf" }));
    });
    expect(harnessSession?.pdf.name).toBe("Memory.pdf");
    expect(lifecycle!.hasUnsavedMemoryProject()).toBe(true);

    await act(async () => {
      await lifecycle!.openProject("any-saved-project");
    });
    expect(harnessSession?.pdf.name).toBe("Memory.pdf");
    expect(lifecycleErrors).not.toContain(
      "This project could not be opened. Its saved copy has been kept on this device.",
    );
  });

  it("opens a PDF in memory after continuing without recovery when storage cannot be read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(persistenceService, "loadSavedSession").mockRejectedValueOnce(
      new DOMException("Storage unavailable", "SecurityError"),
    );
    await renderLifecycleHarness();
    expect(lifecycle!.recoveryIssue).not.toBeNull();
    act(() => lifecycle!.continueWithoutRecovery());

    await act(async () => {
      await lifecycle!.chooseFile(new File(["pdf"], "plan.pdf", { type: "application/pdf" }));
    });
    if (replacementPromptPayload) {
      act(() => {
        lifecycle!.confirmPdfReplacement({
          type: "replacePdf",
          payload: replacementPromptPayload!,
        });
      });
      await flushUntil(() => Boolean(harnessSession));
    }

    expect(harnessSession?.pdf.name).toBe("plan.pdf");
    expect(lifecycle!.activePdf).not.toBeNull();
    expect(lifecycle!.autosaveUnavailable).toBe(true);
    expect(lifecycle!.saveStatusStore.getSnapshot().state).toBe("unavailable");
    expect(lifecycleErrors).not.toContain(
      "The new PDF could not be saved. The current project remains open.",
    );
  });

  async function seedTwoProjects() {
    const projectA = createEmptySession({ name: "A-101.pdf", size: 5, lastModified: 1 }, 1);
    const projectB = createEmptySession({ name: "B-202.pdf", size: 5, lastModified: 2 }, 1);
    let revision = await replaceSavedSession(
      projectA,
      new Blob(["pdf-a"], { type: "application/pdf" }),
      null,
      "project-a",
    );
    revision = await replaceSavedSession(
      projectB,
      new Blob(["pdf-b"], { type: "application/pdf" }),
      revision,
      "project-b",
      projectA,
    );
    await activateSavedProject("project-a", revision);
  }

  it.each(["raw PDF", "backup"] as const)(
    "reuses one embedded PDF read for viewing and the saved %s",
    async (source) => {
      const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0xff, 0x00, 0xfe, 0x80]);
      const plain = new File([bytes], "New.pdf", { type: "application/pdf", lastModified: 1 });
      const backup = await createProjectFile(
        createEmptySession({ name: plain.name, size: plain.size, lastModified: 1 }, 1),
        plain,
      );
      await renderLifecycleHarness();
      const read = vi.spyOn(Blob.prototype, "arrayBuffer");
      const load = pdfService.loadPdf;
      const viewer = vi
        .spyOn(pdfService, "loadPdf")
        .mockImplementationOnce(async (input, ...args) => {
          if (!ArrayBuffer.isView(input)) throw new Error("Expected prepared PDF bytes");
          const transferred = originalStructuredClone(input.buffer, { transfer: [input.buffer] });
          expect(new Uint8Array(transferred)).toEqual(bytes);
          return load(input, ...args);
        });

      await act(async () => {
        await (source === "raw PDF"
          ? lifecycle!.chooseFile(plain)
          : lifecycle!.importProject(backup));
      });
      expect(viewer).toHaveBeenCalledOnce();
      expect(harnessSession?.pdf.name).toBe("New.pdf");
      expect(read.mock.contexts.filter((blob) => (blob as Blob).size === plain.size)).toHaveLength(
        1,
      );
      read.mockRestore();
      const persisted = (await loadSavedSession())!;
      expect(new Uint8Array(await persisted.pdfBlob.arrayBuffer())).toEqual(bytes);
    },
  );

  it("uses the same validated serialization for initial import and its first autosave", async () => {
    const session = createEmptySession({ name: "Approved.pdf", size: 3, lastModified: 1 }, 1);
    const file = await createProjectFile(session, new Blob(["pdf"], { type: "application/pdf" }));
    const serialized = vi.spyOn(JSON, "stringify");
    await renderLifecycleHarness();
    await act(async () => lifecycle!.importProject(file));
    expect(harnessSession).toEqual(session);
    await flushTimers(1000);
    expect(serialized.mock.calls.filter(([value]) => value === harnessSession)).toHaveLength(1);
    serialized.mockRestore();
    expect((await loadSavedSession())?.session).toEqual(session);
    expect(lifecycle!.saveStatusStore.getSnapshot().state).toBe("saved");
  });

  it("reads a recovery PDF once and keeps its backup after the viewer takes the buffer", async () => {
    await seedTwoProjects();
    await renderLifecycleHarness();
    const read = vi.spyOn(Blob.prototype, "arrayBuffer");
    const load = pdfService.loadPdf;
    let transferred: ArrayBuffer | undefined;
    vi.spyOn(pdfService, "loadPdf").mockImplementationOnce(async (input, ...args) => {
      if (!ArrayBuffer.isView(input)) throw new Error("Expected the already-read PDF bytes");
      transferred = originalStructuredClone(input.buffer, { transfer: [input.buffer] });
      return load(input, ...args);
    });
    await act(async () => lifecycle!.continueRecovery());
    expect(read).toHaveBeenCalledOnce();
    read.mockRestore();
    expect(harnessSession?.pdf.name).toBe("A-101.pdf");
    expect(new TextDecoder().decode(transferred)).toBe("pdf-a");
    const download = vi.fn<(blob: Blob) => string>().mockReturnValue("blob:backup");
    vi.stubGlobal(
      "URL",
      Object.assign(class extends URL {}, {
        createObjectURL: download,
        revokeObjectURL: vi.fn(),
      }),
    );
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    await act(async () => lifecycle!.exportProject());
    expect(download).toHaveBeenCalledOnce();
    const backup = await readProjectFile(download.mock.calls[0]![0]);
    expect(await backup.pdfBlob.text()).toBe("pdf-a");
    expect(await (await loadSavedSession())!.pdfBlob.text()).toBe("pdf-a");
  });

  it("does not read the project's unchanged PDF again during activation", async () => {
    await seedTwoProjects();
    await renderLifecycleHarness();
    await act(async () => lifecycle!.continueRecovery());
    const read = vi.spyOn(Blob.prototype, "arrayBuffer");
    await act(async () => lifecycle!.openProject("project-b"));
    expect(harnessSession?.pdf.name).toBe("B-202.pdf");
    expect(read).toHaveBeenCalledOnce();
    read.mockRestore();
    expect(await (await loadSavedSession())!.pdfBlob.text()).toBe("pdf-b");
  });

  it.each(["replace", "recover"] as const)(
    "refuses a different PDF with identical metadata written under the same ID while loading (%s)",
    async (operation) => {
      await seedTwoProjects();
      const saved = (await loadSavedSession())!;
      await persistenceService.closeActiveSession(saved.revision, saved.session);
      await renderLifecycleHarness();
      const load = pdfService.loadPdf;
      vi.spyOn(pdfService, "loadPdf").mockImplementationOnce(async (...args) => {
        const replacement = new Blob(["pdf-c"], { type: "application/pdf" });
        const revision =
          operation === "replace"
            ? await replaceSavedSession(saved.session, replacement, null, saved.projectId)
            : await persistenceService.replaceSavedSessionForRecovery(
                persistenceCodec.serializeSession(saved.session),
                replacement,
                null,
                saved.projectId,
              );
        await persistenceService.closeActiveSession(revision, saved.session);
        return load(...args);
      });

      vi.spyOn(console, "error").mockImplementation(() => undefined);
      await act(async () => lifecycle!.openProject(saved.projectId));
      await flushTimers(1000);
      expect(latestLifecycleError).toContain("could not be opened");
      expect(harnessSession).toBeNull();
      expect(lifecycle!.activePdf).toBeNull();
      expect(await loadSavedSession()).toBeNull();
      expect(await (await loadSavedProject(saved.projectId)).pdfBlob.text()).toBe("pdf-c");
    },
  );

  it("keeps another tab's edits if it opens and closes the library project while its PDF loads", async () => {
    await seedTwoProjects();
    const saved = (await loadSavedSession())!;
    await persistenceService.closeActiveSession(saved.revision, saved.session);
    await renderLifecycleHarness();
    const latest = { ...saved.session, pageLabelOverrides: { 1: "Another tab's edit" } };
    const load = pdfService.loadPdf;
    vi.spyOn(pdfService, "loadPdf").mockImplementationOnce(async (...args) => {
      // Both tabs see no active revision before and after this intervening edit.
      const other = await activateSavedProject(saved.projectId, null);
      await persistenceService.closeActiveSession(other.revision, latest);
      return load(...args);
    });

    await act(async () => lifecycle!.openProject(saved.projectId));
    await flushTimers(1000);
    expect((await loadSavedProject(saved.projectId)).session).toEqual(latest);
    expect((await loadSavedSession())!.session).toEqual(latest);
    expect(harnessSession).toEqual(latest);
    expect(lifecycle!.autosaveUnavailable).toBe(false);
  });

  it("keeps the current edit when another tab deletes the requested project during PDF loading", async () => {
    await seedTwoProjects();
    await renderLifecycleHarness();
    await act(async () => lifecycle!.continueRecovery());
    const saved = (await loadSavedSession())!;
    const edit = { ...harnessSession!, pageLabelOverrides: { 1: "Unsaved edit" } };
    act(() => setHarnessSession!(edit));
    const load = pdfService.loadPdf;
    vi.spyOn(pdfService, "loadPdf").mockImplementationOnce(async (...args) => {
      await persistenceService.discardSavedProject("project-b", saved.revision);
      return load(...args);
    });

    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await act(async () => lifecycle!.openProject("project-b"));
    expect(log).toHaveBeenCalledWith("Saved PDF recovery failed.", expect.any(Error));
    expect(latestLifecycleError).toContain("could not be opened");
    expect(harnessSession).toEqual(edit);
    await flushTimers(1000);
    expect((await loadSavedSession())!.session).toEqual(edit);
    expect((await listSavedProjects()).map((project) => project.id)).toEqual(["project-a"]);
    expect(lifecycle!.autosaveUnavailable).toBe(false);
  });

  function simulateBusyProject(id: string) {
    const request = vi.fn(
      async (name: string, options: LockOptions, callback: LockGrantedCallback<unknown>) => {
        if (options.ifAvailable) {
          return callback(name === `planispan:project:${id}` ? null : { name, mode: "exclusive" });
        }
        return new Promise((_, reject) =>
          options.signal!.addEventListener("abort", () => reject(options.signal!.reason)),
        );
      },
    );
    stubProperty(navigator, "locks", { request });
    return request;
  }

  it("only warns for the open project and cancels its wait on switch", async () => {
    const request = simulateBusyProject("project-a");
    await seedTwoProjects();
    await renderLifecycleHarness();
    expect(lifecycle!.activeProjectId).toBe("project-a");
    expect(lifecycle!.activePdf).toBeNull();
    expect(request).not.toHaveBeenCalled();

    await act(async () => {
      await lifecycle!.continueRecovery();
    });
    await flushUntil(() => lifecycle!.tabWarningVisible);
    expect(lifecycle!.autosaveWarning).toContain("open in another tab");
    expect(lifecycle!.autosaveFailed).toBe(false);
    expect(lifecycle!.saveStatusStore.getSnapshot().state).toBe("saved");
    const waiting = request.mock.calls[1]![1].signal!;
    expect(waiting.aborted).toBe(false);
    act(() => lifecycle!.dismissAutosaveWarning());
    expect(lifecycle!.autosaveWarning).toBeNull();
    expect(waiting.aborted).toBe(false);

    await act(async () => {
      await lifecycle!.openProject("project-b");
    });
    await flushUntil(() => request.mock.calls.length === 3);
    expect(waiting.aborted).toBe(true);
    expect(request.mock.calls[2]![0]).toBe("planispan:project:project-b");
    expect(lifecycle!.autosaveWarning).toBeNull();
    expect(lifecycle!.activeProjectId).toBe("project-b");
    await act(async () => {
      await lifecycle!.closeProject();
    });
    await expect(request.mock.results[2]!.value).resolves.toBeUndefined();
  });

  it("rechecks on back/forward restore and gives actual revision conflicts priority", async () => {
    const request = simulateBusyProject("project-a");
    await seedTwoProjects();
    await renderLifecycleHarness();
    await act(async () => {
      await lifecycle!.continueRecovery();
    });
    await flushUntil(() => lifecycle!.tabWarningVisible);
    act(() => window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })));
    expect(request.mock.calls[1]![1].signal!.aborted).toBe(true);
    expect(lifecycle!.autosaveWarning).toBeNull();
    act(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
    await flushUntil(() => lifecycle!.tabWarningVisible);
    const saved = (await loadSavedSession())!;
    const external = {
      ...saved.session,
      settings: { ...saved.session.settings, showLabels: false },
    };
    await persistenceService.saveSessionMetadata(external, saved.revision, saved.pdfBlob);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const edited = {
      ...saved.session,
      settings: { ...saved.session.settings, displayUnit: "mm" as const },
    };
    act(() => setHarnessSession!(edited));
    await flushTimers(450);
    expect(lifecycle!.tabWarningVisible).toBe(false);
    expect(lifecycle!.autosaveWarning).toContain("another tab changed");
    expect(lifecycle!.saveStatusStore.getSnapshot().state).toBe("conflict");
    act(() => lifecycle!.dismissAutosaveWarning());
    expect(lifecycle!.autosaveWarning).toContain("another tab changed");
    expect(harnessSession).toBe(edited);
    expect((await loadSavedSession())!.session).toEqual(external);
  });

  it("keeps autosave working when the browser denies Web Locks", async () => {
    const request = vi.fn().mockRejectedValue(new DOMException("blocked", "SecurityError"));
    stubProperty(navigator, "locks", { request });
    await seedRecoverySession();
    await renderLifecycleHarness();
    await act(async () => {
      await lifecycle!.continueRecovery();
    });
    await flushUntil(() => request.mock.calls.length === 1);
    const edited = {
      ...harnessSession!,
      settings: { ...harnessSession!.settings, showLabels: false },
    };
    act(() => setHarnessSession!(edited));
    await flushTimers(450);
    expect(lifecycle!.autosaveWarning).toBeNull();
    expect((await loadSavedSession())!.session).toEqual(edited);
  });

  it.each([
    ["reading the selected project", "loadSavedProject"],
    ["activating it and saving the current one", "activateSavedProject"],
  ] as const)("keeps the current project open and saved when %s fails", async (_, failingStep) => {
    setAppPreference("autosaveDelayMs", 300);
    onTestFinished(() => resetAppPreferences());
    await seedTwoProjects();
    await renderLifecycleHarness();
    await act(async () => {
      await lifecycle!.continueRecovery();
    });
    const edited = {
      ...harnessSession!,
      settings: { ...harnessSession!.settings, showLabels: false },
    };
    act(() => setHarnessSession!(edited));
    const statusBefore = lifecycle!.saveStatusStore.getSnapshot().state;
    const failure = new DOMException("Full", "QuotaExceededError");
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(persistenceService, failingStep).mockRejectedValueOnce(failure);

    await act(async () => {
      await lifecycle!.openProject("project-b");
    });

    expect(harnessSession).toBe(edited);
    expect(lifecycle!.activePdf).not.toBeNull();
    expect(lifecycleErrors).toContain(
      "This project could not be opened. Its saved copy has been kept on this device.",
    );
    expect(console.error).toHaveBeenCalledWith("Saved PDF recovery failed.", failure);
    expect(lifecycle!.saveStatusStore.getSnapshot().state).toBe(statusBefore);
    expect((await loadSavedSession())?.projectId).toBe("project-a");
    expect((await loadSavedProject("project-b")).session.pdf.name).toBe("B-202.pdf");
    expect(lifecycle!.hasUnsavedMemoryProject()).toBe(false);

    // Autosave resumes for the project that stayed open.
    const next = { ...edited, settings: { ...edited.settings, showMeasurements: false } };
    act(() => setHarnessSession!(next));
    await flushTimers(450);
    expect((await loadSavedProject("project-a")).session).toEqual(next);
  });

  it("discards another saved project without touching the open one or its autosave", async () => {
    setAppPreference("autosaveDelayMs", 300);
    onTestFinished(() => resetAppPreferences());
    await seedTwoProjects();
    await renderLifecycleHarness();
    await act(async () => {
      await lifecycle!.continueRecovery();
    });
    const edited = {
      ...harnessSession!,
      settings: { ...harnessSession!.settings, showLabels: false },
    };
    act(() => setHarnessSession!(edited));
    const pdf = lifecycle!.activePdf;

    await act(async () => {
      await lifecycle!.discardProject("project-b");
    });

    expect(harnessSession).toBe(edited);
    expect(lifecycle!.activePdf).toBe(pdf);
    expect(lifecycle!.activeProjectId).toBe("project-a");
    expect(lifecycleErrors).toEqual([]);
    expect(lifecycle!.savedProjects.map(({ id }) => id)).toEqual(["project-a"]);
    expect((await loadSavedSession())?.projectId).toBe("project-a");
    expect(lifecycle!.saveStatusStore.getSnapshot().state).not.toBe("unavailable");

    // The edit made before the discard and one made after it both reach the open project.
    const next = { ...edited, settings: { ...edited.settings, showMeasurements: false } };
    act(() => setHarnessSession!(next));
    await flushTimers(450);
    expect((await loadSavedProject("project-a")).session).toEqual(next);
  });

  it("keeps the protected saved project active when another is opened after continuing without recovery", async () => {
    await seedTwoProjects();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(persistenceService, "loadSavedSession").mockRejectedValueOnce(
      new DOMException("Storage unavailable", "SecurityError"),
    );
    await renderLifecycleHarness();
    expect(lifecycle!.recoveryIssue).not.toBeNull();
    act(() => lifecycle!.continueWithoutRecovery());

    await act(async () => {
      await lifecycle!.openProject("project-b");
    });

    // Without a known revision the stored projects cannot be switched safely.
    expect(harnessSession).toBeNull();
    expect(lifecycle!.activePdf).toBeNull();
    expect(lifecycleErrors).toContain(
      "This project could not be opened. Its saved copy has been kept on this device.",
    );
    expect(lifecycle!.saveStatusStore.getSnapshot().state).toBe("inactive");
    expect((await loadSavedSession())?.projectId).toBe("project-a");
    expect((await listSavedProjects()).map((project) => project.name).sort()).toEqual([
      "A-101.pdf",
      "B-202.pdf",
    ]);
  });

  it("keeps the current project open if saving a new PDF fails", async () => {
    await renderLifecycleHarness();
    await act(async () => {
      await lifecycle!.chooseFile(
        new File(["first"], "First.pdf", { type: "application/pdf", lastModified: 1 }),
      );
    });
    const savedBefore = await loadSavedSession();
    if (!savedBefore) throw new Error("Expected the first PDF to be saved.");
    const persistenceFailure = new Error("simulated persistence failure");
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(persistenceService, "replaceSavedSession").mockRejectedValue(persistenceFailure);

    await act(async () => {
      await lifecycle!.chooseFile(
        new File(["second"], "Second.pdf", { type: "application/pdf", lastModified: 2 }),
      );
    });

    expect(harnessSession?.pdf.name).toBe("First.pdf");
    expect((await loadSavedSession())?.projectId).toBe(savedBefore.projectId);
    expect((await listSavedProjects()).map((project) => project.name)).toEqual(["First.pdf"]);
    expect(lifecycleErrors).toContain(
      "The new PDF could not be saved. The current project remains open.",
    );
    expect(consoleError).toHaveBeenCalledTimes(1);
    expect(consoleError).toHaveBeenCalledWith(
      "Could not save the new PDF session.",
      persistenceFailure,
    );
  });

  it("keeps unsaved unrepaired changes open until they can be saved", async () => {
    const projectA = createEmptySession({ name: "A.pdf", size: 1, lastModified: 1 }, 1);
    const projectB = createEmptySession({ name: "B.pdf", size: 1, lastModified: 2 }, 1);
    let revision = await replaceSavedSession(projectA, new Blob(["A"]), null, "project-a");
    revision = await replaceSavedSession(
      projectB,
      new Blob(["B"]),
      revision,
      "project-b",
      projectA,
    );
    await activateSavedProject("project-a", revision);
    await renderLifecycleHarness();
    await act(async () => {
      await lifecycle!.continueRecovery();
    });

    const unrepairedSession = {
      ...harnessSession!,
      pdf: { ...harnessSession!.pdf, size: Number.NaN },
    };
    expect(isSessionPersistable(unrepairedSession)).toBe(false);
    act(() => setHarnessSession!(unrepairedSession));
    await act(async () => {
      await lifecycle!.openProject("project-b");
    });

    expect(harnessSession).toBe(unrepairedSession);
    expect((await loadSavedSession())?.projectId).toBe("project-a");
    const savedA = await loadSavedProject("project-a");
    expect(savedA.session.pdf).toEqual(projectA.pdf);
    expect(lifecycleErrors).toContain(
      "Repair this project before opening another one. Your unsaved changes have been kept.",
    );
    const repaired = {
      ...unrepairedSession,
      pdf: projectA.pdf,
      pageLabelOverrides: { 1: "Kept edit" },
    };
    act(() => setHarnessSession!(repaired));
    await act(async () => {
      await lifecycle!.openProject("project-b");
    });
    expect(harnessSession?.pdf.name).toBe("B.pdf");
    expect((await loadSavedProject("project-a")).session.pageLabelOverrides[1]).toBe("Kept edit");
  });

  it("ignores a stale page-exit save after a project switch", async () => {
    const projectA = createEmptySession({ name: "A.pdf", size: 1, lastModified: 1 }, 1);
    const projectB = createEmptySession({ name: "B.pdf", size: 1, lastModified: 2 }, 1);
    let revision = await replaceSavedSession(projectA, new Blob(["A"]), null, "project-a");
    revision = await replaceSavedSession(
      projectB,
      new Blob(["B"]),
      revision,
      "project-b",
      projectA,
    );
    await activateSavedProject("project-a", revision);
    await renderLifecycleHarness();
    await act(async () => {
      await lifecycle!.continueRecovery();
    });
    const originalA = harnessSession!;
    const editedA = {
      ...originalA,
      settings: { ...originalA.settings, showLabels: false },
    };
    const addEventListener = vi.spyOn(window, "addEventListener");
    act(() => setHarnessSession!(editedA));
    const beforeUnloadHandler = addEventListener.mock.calls.find(
      ([type]) => type === "beforeunload",
    )?.[1];
    if (typeof beforeUnloadHandler !== "function") {
      throw new Error("The changed session did not register its page-exit save.");
    }

    await act(async () => {
      await lifecycle!.openProject("project-b");
    });
    act(() => beforeUnloadHandler(new Event("beforeunload")));

    expect((await loadSavedProject("project-a")).session.settings.showLabels).toBe(false);
    expect((await loadSavedProject("project-b")).session.settings.showLabels).toBe(true);
    expect(harnessSession?.pdf.name).toBe("B.pdf");
  });

  it.each(["scales", "measurements", "takeoff"] as const)(
    "resets recovered sessions directly into %s without mutating session state",
    async (workspace) => {
      const saved = await seedRecoverySession();
      await renderLifecycleHarness(workspace);

      await act(async () => {
        await lifecycle!.continueRecovery();
      });

      expect(resetWorkspaceCalls).toEqual([workspace]);
      expect(harnessSession).toEqual(saved);
      expect(harnessSession?.currentPage).toBe(saved.currentPage);
      expect(harnessSession?.pages[1]?.activeCalibrationId).toBe(
        saved.pages[1]?.activeCalibrationId,
      );
    },
  );

  it.each(["measurements", "takeoff"] as const)(
    "keeps a brand-new PDF on Scales when recovered startup preference is %s",
    async (workspace) => {
      await renderLifecycleHarness(workspace);

      await act(async () => {
        await lifecycle!.chooseFile(
          new File(["pdf"], "new.pdf", { type: "application/pdf", lastModified: 1 }),
        );
      });

      expect(resetWorkspaceCalls).toEqual([undefined]);
    },
  );

  it("waits for saved project summaries before a successful PDF activation resolves", async () => {
    await renderLifecycleHarness();

    const listSavedProjectsNow = persistenceService.listSavedProjects;
    let reportRefreshStarted!: () => void;
    const refreshStarted = new Promise<void>((resolve) => {
      reportRefreshStarted = resolve;
    });
    let releaseRefresh!: () => void;
    const refreshGate = new Promise<void>((resolve) => {
      releaseRefresh = resolve;
    });
    vi.spyOn(persistenceService, "listSavedProjects").mockImplementation(async () => {
      reportRefreshStarted();
      await refreshGate;
      return listSavedProjectsNow();
    });

    let activationSettled = false;
    let activation!: Promise<void>;
    await act(async () => {
      activation = lifecycle!
        .chooseFile(new File(["first"], "First.pdf", { type: "application/pdf", lastModified: 1 }))
        .finally(() => {
          activationSettled = true;
        });
      await refreshStarted;
    });

    expect(activationSettled).toBe(false);
    expect(lifecycle!.projectOperationPending).toBe(true);

    await act(async () => {
      releaseRefresh();
      await activation;
    });

    expect(activationSettled).toBe(true);
    expect(lifecycle!.projectOperationPending).toBe(false);
    expect(lifecycle!.savedProjects.map((project) => project.name)).toEqual(["First.pdf"]);
  });

  it("opens a selected PDF as a new project without a replacement prompt", async () => {
    await renderLifecycleHarness();
    await act(async () => {
      await lifecycle!.chooseFile(
        new File(["first"], "First.pdf", { type: "application/pdf", lastModified: 1 }),
      );
    });
    const firstProject = await loadSavedSession();
    if (!firstProject) throw new Error("Expected the first PDF project to be saved.");

    await act(async () => {
      await lifecycle!.chooseFile(
        new File(["second"], "Second.pdf", { type: "application/pdf", lastModified: 2 }),
      );
    });

    expect(replacementPromptCount).toBe(0);
    expect((await loadSavedSession())?.session.pdf.name).toBe("Second.pdf");
    expect((await loadSavedProject(firstProject.projectId)).session.pdf.name).toBe("First.pdf");
    expect((await listSavedProjects()).map((project) => project.name)).toEqual([
      "Second.pdf",
      "First.pdf",
    ]);
  });

  it("imports a complete project as a new saved project and keeps the previous one", async () => {
    await renderLifecycleHarness();
    await act(async () => {
      await lifecycle!.chooseFile(
        new File(["old"], "Old.pdf", { type: "application/pdf", lastModified: 1 }),
      );
    });
    const previous = await loadSavedSession();
    if (!previous) throw new Error("Expected a saved project before import.");
    const imported = createEmptySession({ name: "Imported.pdf", size: 3, lastModified: 7 }, 1);
    imported.settings.showLabels = false;
    const file = await createProjectFile(imported, new Blob(["new"]));

    await act(async () => {
      await lifecycle!.importProject(file as File);
    });

    expect(harnessSession).toEqual(imported);
    expect((await loadSavedSession())?.session).toEqual(imported);
    expect((await loadSavedProject(previous.projectId)).session.pdf.name).toBe("Old.pdf");
    expect((await listSavedProjects()).map((project) => project.name)).toEqual([
      "Imported.pdf",
      "Old.pdf",
    ]);

    await act(async () => {
      await lifecycle!.importProject(new Blob(["bad project"]) as File);
    });
    expect((await loadSavedSession())?.session).toEqual(imported);
    expect(latestLifecycleError).toContain("invalid or unsupported");
  });

  it("opens an imported historical backup in repair mode and resumes autosave after both repairs", async () => {
    await renderLifecycleHarness("scales", true);
    const base = createEmptySession({ name: "Backup.pdf", size: 3, lastModified: 1 }, 1);
    base.classificationCatalog.dimensions = [
      { id: "d1", name: "I", archived: false, values: [] },
      { id: "d2", name: "i", archived: false, values: [] },
    ];
    base.pages[1]!.calibrations = [
      {
        id: "scale",
        name: "Scale",
        mode: "uniform",
        start: { x: 0, y: 0 },
        end: { x: 10, y: 0 },
        referenceDistanceMm: 1000,
      },
    ];
    base.pages[1]!.activeCalibrationId = "scale";
    base.pages[1]!.nextCalibrationNumber = 2;
    base.pages[1]!.measurements = [
      {
        id: "invalid-polygon",
        name: "Historical polygon",
        type: "polygon",
        calibrationId: "scale",
        points: [
          { x: 0, y: 0 },
          { x: 6, y: 5 },
          { x: 0, y: 4 },
          { x: 4, y: 0 },
        ],
        classificationValueIds: [],
        visible: true,
        note: "",
      },
    ];
    const serialized = JSON.stringify({ ...base, schemaVersion: 8 });
    const magic = new TextEncoder().encode("PLANMEASURE1");
    const metadata = new TextEncoder().encode(JSON.stringify({ session: serialized }));
    const header = new Uint8Array(magic.length + 4);
    header.set(magic);
    new DataView(header.buffer).setUint32(magic.length, metadata.length, true);
    const file = new File(
      [header, metadata, new Blob(["pdf"], { type: "application/pdf" })],
      "backup.planispan",
      { type: "application/octet-stream" },
    );

    await act(async () => {
      await lifecycle!.importProject(file);
    });

    expect(harnessSession?.pdf.name).toBe("Backup.pdf");
    expect(lifecycle!.saveStatusStore.getSnapshot().state).toBe("repair-required");
    expect(lifecycle!.autosaveWarning).toContain("classification names");
    expect(lifecycle!.autosaveWarning).toContain("measurements need repair");
    expect((await loadSavedSession())?.repairNeeded).toEqual({
      classificationNames: true,
      incompatibleMeasurementIds: ["invalid-polygon"],
    });

    act(() => historyCommands!.renameClassificationDimension("d2", "Other"));
    await flushTimers(350);
    expect(lifecycle!.saveStatusStore.getSnapshot().state).toBe("repair-required");

    act(() => historyCommands!.deleteMeasurement(1, "invalid-polygon"));
    await flushTimers(350);
    expect(lifecycle!.saveStatusStore.getSnapshot().state).toBe("saved");
    expect(lifecycle!.autosaveWarning).toBeNull();
    const repaired = await loadSavedSession();
    expect(repaired?.repairNeeded).toEqual({
      classificationNames: false,
      incompatibleMeasurementIds: [],
    });
    expect(repaired?.session).toEqual(harnessSession);
  });

  it("reports a corrupted backup checksum separately from an invalid project file", async () => {
    await renderLifecycleHarness();
    const session = createEmptySession({ name: "Backup.pdf", size: 3, lastModified: 1 }, 1);
    const file = await createProjectFile(session, new Blob(["pdf"]));
    const bytes = new Uint8Array(await file.arrayBuffer());
    bytes[bytes.length - 1] = 0x39;

    await act(async () => {
      await lifecycle!.importProject(new Blob([bytes]) as File);
    });

    expect(harnessSession).toBeNull();
    expect(latestLifecycleError).toBe("The project file PDF does not match its saved checksum.");
  });

  it("loads the sample on demand through project import and preserves saved projects", async () => {
    const previous = await seedRecoverySession();
    await renderLifecycleHarness();
    const sample = createEmptySession({ name: "Sample.pdf", size: 3, lastModified: 7 }, 1);
    const fetchSample = vi.fn().mockResolvedValue({
      ok: true,
      blob: async () => createProjectFile(sample, new Blob(["pdf"])),
    });
    vi.stubGlobal("fetch", fetchSample);
    expect(fetchSample).not.toHaveBeenCalled();
    await act(async () => {
      await lifecycle!.openSampleProject();
    });
    expect(fetchSample).toHaveBeenCalledOnce();
    expect(harnessSession).toEqual(sample);
    expect((await listSavedProjects()).map((project) => project.name)).toEqual([
      "Sample.pdf",
      previous.pdf.name,
    ]);
  });

  it("reports a failed sample download without changing saved projects", async () => {
    const previous = await seedRecoverySession();
    await renderLifecycleHarness();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false }));
    await act(async () => {
      await lifecycle!.openSampleProject();
    });
    expect(harnessSession).toBeNull();
    expect((await loadSavedSession())?.session).toEqual(previous);
    expect(latestLifecycleError).toContain("sample project could not be loaded");
    expect(lifecycle!.loading).toBe(false);
  });

  it("ignores a sample download that completes after a newer PDF is opened", async () => {
    await renderLifecycleHarness();
    const sample = createEmptySession({ name: "Sample.pdf", size: 3, lastModified: 7 }, 1);
    let finishDownload!: (response: { ok: boolean; blob: () => Promise<Blob> }) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn(
        () =>
          new Promise((resolve) => {
            finishDownload = resolve;
          }),
      ),
    );
    let sampleLoad!: Promise<void>;
    await act(async () => {
      sampleLoad = lifecycle!.openSampleProject();
    });
    expect(lifecycle!.loading).toBe(true);
    await act(async () => {
      await lifecycle!.chooseFile(new File(["new"], "New.pdf", { type: "application/pdf" }));
      finishDownload({ ok: true, blob: async () => createProjectFile(sample, new Blob(["pdf"])) });
      await sampleLoad;
    });
    expect(harnessSession?.pdf.name).toBe("New.pdf");
    expect((await listSavedProjects()).map((project) => project.name)).toEqual(["New.pdf"]);
  });

  it("keeps recoverable project data when an imported project cannot be saved", async () => {
    const previous = await seedRecoverySession();
    await renderLifecycleHarness();
    const persistenceFailure = new Error("storage unavailable");
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(persistenceService, "replaceSavedSession").mockRejectedValueOnce(persistenceFailure);
    const imported = createEmptySession({ name: "Imported.pdf", size: 3, lastModified: 7 }, 1);
    await act(async () => {
      await lifecycle!.importProject(
        (await createProjectFile(imported, new Blob(["new"]))) as File,
      );
    });
    expect(harnessSession).toBeNull();
    expect((await loadSavedSession())?.session).toEqual(previous);
    expect(lifecycle!.savedProjects).toHaveLength(1);
    expect(latestLifecycleError).toContain("current project remains open");
    expect(consoleError).toHaveBeenCalledTimes(1);
    expect(consoleError).toHaveBeenCalledWith(
      "Could not save the new PDF session.",
      persistenceFailure,
    );
  });

  describe("direct project saves", () => {
    async function linkedProject(base: string) {
      const session = createEmptySession({ name: base + ".pdf", size: 1, lastModified: 1 }, 1);
      const file = await createProjectFile(session, new Blob([base]));
      const writes: Blob[] = [];
      const close = vi.fn(async () => {});
      const abort = vi.fn(async () => {});
      const handle = {
        name: base + ".planispan",
        getFile: async () => new File([file], handle.name),
        createWritable: async () => ({
          async write(blob: Blob) {
            writes.push(blob);
          },
          close,
          abort,
        }),
      };
      const open = () => act(async () => lifecycle!.importProject(file, handle));
      return { writes, close, abort, open, handle };
    }

    it.each(["checksum", "close"])(
      "keeps the original save destination when another project opens during %s",
      async (phase) => {
        await renderLifecycleHarness();
        const original = await linkedProject("A");
        const next = await linkedProject("B");
        await original.open();

        let release!: () => void;
        const gate = new Promise<void>((resolve) => {
          release = resolve;
        });
        if (phase === "checksum") {
          const create = projectFiles.createProjectFile;
          vi.spyOn(projectFiles, "createProjectFile").mockImplementationOnce(async (...args) => {
            await gate;
            return create(...args);
          });
        } else {
          original.close.mockReturnValueOnce(gate);
        }
        const saving = lifecycle!.exportProject(undefined, true);
        if (phase === "close") await flushUntil(() => original.close.mock.calls.length > 0);
        await next.open();
        expect(lifecycle!.linkedFileName).toBe(next.handle.name);
        await act(async () => {
          release();
          await saving;
        });
        expect(next.writes).toHaveLength(0);
        expect(lifecycle!.linkedFileName).toBe(next.handle.name);
        expect(original.writes).toHaveLength(1);
        const originalFile = await readProjectFile(original.writes[0]!);
        expect(originalFile.session.pdf.name).toBe("A.pdf");
        expect(await originalFile.pdfBlob.text()).toBe("A");
        await act(async () => lifecycle!.exportProject(undefined, true));
        const nextFile = await readProjectFile(next.writes[0]!);
        expect(nextFile.session.pdf.name).toBe("B.pdf");
        expect(await nextFile.pdfBlob.text()).toBe("B");
      },
    );

    it("picks the next project's destination before an older save closes, and shares the prompt", async () => {
      await renderLifecycleHarness();
      const previous = await linkedProject("A");
      const target = await linkedProject("B");
      await previous.open();
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      previous.close.mockReturnValueOnce(gate);
      const first = lifecycle!.exportProject(undefined, true);
      await flushUntil(() => previous.close.mock.calls.length > 0);
      await act(async () => lifecycle!.importProject(await target.handle.getFile()));
      const pick = vi.fn(async () => target.handle);
      stubProperty(window, "showSaveFilePicker", pick);
      const build = vi.spyOn(projectFiles, "createProjectFile");
      const second = lifecycle!.exportProject(undefined, true);
      const third = lifecycle!.exportProject(undefined, true);
      // A lazy adapter may otherwise spend the entire activation window fetching its chunk.
      const synchronousPrompts = pick.mock.calls.length;
      await flushTimers();
      const promptsBeforeClose = pick.mock.calls.length;
      const buildsBeforeClose = build.mock.calls.length;
      expect(lifecycle!.linkedFileName).toBeNull();
      await act(async () => {
        release();
        await Promise.all([first, second, third]);
      });
      expect(synchronousPrompts).toBe(1);
      expect(promptsBeforeClose).toBe(1);
      expect(buildsBeforeClose).toBe(0);
      expect(pick).toHaveBeenCalledOnce();
      expect(target.writes).toHaveLength(2);
      expect((await readProjectFile(target.writes[1]!)).session.pdf.name).toBe("B.pdf");
      expect(lifecycle!.linkedFileName).toBe(target.handle.name);
      expect(lifecycle!.canReloadForUpdate()).toBe(true);
    });

    it("keeps an older write pending for reload when the next activation cancels its picker", async () => {
      await renderLifecycleHarness();
      const a = await linkedProject("A");
      const b = await linkedProject("B");
      await a.open();
      let release!: () => void;
      a.close.mockReturnValueOnce(
        new Promise<void>((resolve) => {
          release = resolve;
        }),
      );
      const first = lifecycle!.exportProject(undefined, true);
      await flushUntil(() => a.close.mock.calls.length > 0);
      await act(async () => lifecycle!.importProject(await b.handle.getFile()));
      const pick = vi.fn().mockRejectedValue(new DOMException("Cancelled", "AbortError"));
      stubProperty(window, "showSaveFilePicker", pick);
      const build = vi.spyOn(projectFiles, "createProjectFile");
      const second = lifecycle!.exportProject(undefined, true);
      await flushUntil(() => pick.mock.calls.length > 0);
      await flushTimers();
      const safeWhileClosing = lifecycle!.canReloadForUpdate();
      await act(async () => {
        release();
        await Promise.all([first, second]);
      });
      expect(safeWhileClosing).toBe(false);
      expect(lifecycle!.canReloadForUpdate()).toBe(true);
      expect(lifecycle!.linkedFileName).toBeNull();
      expect(lifecycleErrors).toEqual([]);
      expect(build).not.toHaveBeenCalled();
      expect(b.writes).toHaveLength(0);
    });

    it("avoids hashing on absent or cancelled pickers and never opens a writer for a failed build", async () => {
      await renderLifecycleHarness();
      const target = await linkedProject("A");
      await act(async () => lifecycle!.importProject(await target.handle.getFile()));
      const build = vi.spyOn(projectFiles, "createProjectFile");
      await act(async () => lifecycle!.exportProject(undefined, true));
      const pick = vi
        .fn(async () => target.handle)
        .mockRejectedValueOnce(new DOMException("Cancelled", "AbortError"));
      stubProperty(window, "showSaveFilePicker", pick);
      await act(async () => lifecycle!.exportProject(undefined, true));
      expect(build).not.toHaveBeenCalled();
      expect(lifecycleErrors).toEqual([]);
      expect(lifecycle!.linkedFileName).toBeNull();
      const writer = vi.spyOn(target.handle, "createWritable");
      build.mockRejectedValueOnce(new Error("Checksum failed"));
      await act(async () => lifecycle!.exportProject(undefined, true));
      expect(pick).toHaveBeenCalledTimes(2);
      expect(writer).not.toHaveBeenCalled();
      expect(lifecycle!.linkedFileName).toBeNull();
      expect(latestLifecycleError).toBe("Checksum failed");
      await act(async () => lifecycle!.exportProject(undefined, true));
      expect(pick).toHaveBeenCalledTimes(3);
      expect(writer).toHaveBeenCalledOnce();
      expect(lifecycle!.linkedFileName).toBe(target.handle.name);
    });

    it("commits overlapping saves in request order and blocks update reload until close", async () => {
      await renderLifecycleHarness();
      const project = await linkedProject("A");
      await project.open();
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      project.close.mockReturnValueOnce(gate);
      const first = lifecycle!.exportProject(undefined, true);
      await flushUntil(() => project.close.mock.calls.length > 0);
      const blocked = !lifecycle!.canReloadForUpdate();
      const current = harnessSession!;
      act(() =>
        setHarnessSession!({ ...current, settings: { ...current.settings, showLabels: false } }),
      );
      const second = lifecycle!.exportProject(undefined, true);
      await flushTimers();
      const writesBeforeClose = project.writes.length;
      await act(async () => {
        release();
        await Promise.all([first, second]);
      });
      expect(writesBeforeClose).toBe(1);
      expect(blocked).toBe(true);
      expect(project.close).toHaveBeenCalledTimes(2);
      expect((await readProjectFile(project.writes[0]!)).session.settings.showLabels).toBe(true);
      expect((await readProjectFile(project.writes[1]!)).session.settings.showLabels).toBe(false);
    });

    it("does not restore a link after the same library project is reopened", async () => {
      await renderLifecycleHarness();
      const original = await linkedProject("A");
      const next = await linkedProject("B");
      await original.open();
      const originalId = lifecycle!.activeProjectId!;
      expect(originalId).toBeTruthy();
      let release!: () => void;
      original.close.mockReturnValueOnce(new Promise<void>((resolve) => (release = resolve)));
      const saving = lifecycle!.exportProject(undefined, true);
      await flushUntil(() => original.close.mock.calls.length > 0);
      await next.open();
      await act(async () => lifecycle!.openProject(originalId));
      expect(lifecycle!.activeProjectId).toBe(originalId);
      expect(lifecycle!.linkedFileName).toBeNull();
      await act(async () => {
        release();
        await saving;
      });
      expect(lifecycle!.linkedFileName).toBeNull();
      expect(await (await readProjectFile(original.writes[0]!)).pdfBlob.text()).toBe("A");
    });

    it("lets a project switch during abort but orders its next write after abort", async () => {
      await renderLifecycleHarness();
      const original = await linkedProject("A");
      const next = await linkedProject("B");
      await original.open();
      let release!: () => void;
      original.close.mockRejectedValueOnce(new Error("Disk full"));
      original.abort.mockReturnValueOnce(new Promise<void>((resolve) => (release = resolve)));
      const failedSave = lifecycle!.exportProject(undefined, true);
      await flushUntil(() => original.abort.mock.calls.length > 0);
      await next.open();
      const nextSave = lifecycle!.exportProject(undefined, true);
      await flushTimers();
      const earlyWrites = next.writes.length;
      const reloadWhileAborting = lifecycle!.canReloadForUpdate();
      await act(async () => {
        release();
        await Promise.all([failedSave, nextSave]);
      });
      expect(earlyWrites).toBe(0);
      expect(reloadWhileAborting).toBe(false);
      expect(lifecycle!.linkedFileName).toBe(next.handle.name);
      expect(lifecycleErrors).toContain("Disk full");
      expect(next.writes).toHaveLength(1);
      expect(await (await readProjectFile(next.writes[0]!)).pdfBlob.text()).toBe("B");
      expect(lifecycle!.canReloadForUpdate()).toBe(true);
    });

    it("releases the update gate and keeps a queued retry after a failed close", async () => {
      await renderLifecycleHarness();
      const project = await linkedProject("A");
      await project.open();
      project.close.mockRejectedValueOnce(new Error("Disk full"));
      await act(async () => {
        await Promise.all([
          lifecycle!.exportProject(undefined, true),
          lifecycle!.exportProject(undefined, true),
        ]);
      });
      expect(lifecycleErrors).toContain("Disk full");
      expect(project.close).toHaveBeenCalledTimes(2);
      expect((await readProjectFile(project.writes[1]!)).session).toEqual(harnessSession);
      expect(lifecycle!.canReloadForUpdate()).toBe(true);
    });
  });

  it("exports current in-memory edits and rejects projects that need repair", async () => {
    await renderLifecycleHarness();
    await act(async () => {
      await lifecycle!.chooseFile(
        new File(["pdf"], "Current.pdf", { type: "application/pdf", lastModified: 1 }),
      );
    });
    const savedBeforeExport = await loadSavedSession();
    if (!savedBeforeExport || !harnessSession) throw new Error("Expected an open project.");
    const changed = {
      ...harnessSession,
      settings: { ...harnessSession.settings, showLabels: false },
    };
    act(() => setHarnessSession!(changed));

    const originalCreate = Object.getOwnPropertyDescriptor(URL, "createObjectURL");
    const originalRevoke = Object.getOwnPropertyDescriptor(URL, "revokeObjectURL");
    const downloads: Blob[] = [];
    let downloadName = "";
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      value: (blob: Blob) => {
        downloads.push(blob);
        return "blob:project-test";
      },
    });
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      downloadName = this.download;
    });
    const setTimeout = window.setTimeout.bind(window);
    // `as Window`: the DOM setTimeout returns a number, Node's a Timeout.
    vi.spyOn(window as Window, "setTimeout").mockImplementation((handler, timeout) =>
      timeout === 60_000 ? 0 : setTimeout(handler, timeout),
    );
    try {
      await act(async () => {
        await lifecycle!.exportProject();
      });
      expect(downloads).toHaveLength(1);
      expect(downloadName).toBe("Current.planispan");
      expect((await readProjectFile(downloads[0]!)).session.settings.showLabels).toBe(false);
      expect((await loadSavedSession())?.session.settings.showLabels).toBe(true);

      const invalid = {
        ...changed,
        pages: {
          ...changed.pages,
          1: {
            ...changed.pages[1]!,
            measurements: [
              {
                id: "unrepairable",
                name: "Needs repair",
                type: "line" as const,
                calibrationId: "missing-scale",
                points: [
                  { x: 0, y: 0 },
                  { x: 1, y: 1 },
                ] as [{ x: number; y: number }, { x: number; y: number }],
                classificationValueIds: [],
                visible: true,
              },
            ],
          },
        },
      };
      act(() => setHarnessSession!(invalid));
      await act(async () => {
        await lifecycle!.exportProject();
      });
      expect(downloads).toHaveLength(1);
      expect(latestLifecycleError).toContain("Repair this project's measurements");
      expect((await loadSavedSession())?.session.settings.showLabels).toBe(true);
    } finally {
      if (originalCreate) Object.defineProperty(URL, "createObjectURL", originalCreate);
      else Reflect.deleteProperty(URL, "createObjectURL");
      if (originalRevoke) Object.defineProperty(URL, "revokeObjectURL", originalRevoke);
      else Reflect.deleteProperty(URL, "revokeObjectURL");
    }
  });

  it("keeps a newer PDF replacement prompt open when an earlier save finishes", async () => {
    await renderLifecycleHarness();
    let releaseFirstSave!: () => void;
    let reportFirstSave!: () => void;
    const firstSaveCommitted = new Promise<void>((resolve) => {
      reportFirstSave = resolve;
    });
    const firstSaveGate = new Promise<void>((resolve) => {
      releaseFirstSave = resolve;
    });
    const replace = persistenceService.replaceSavedSession;
    vi.spyOn(persistenceService, "replaceSavedSession").mockImplementation(async (...args) => {
      const revision = await replace(...args);
      if (args[0].pdf.name === "First.pdf") {
        reportFirstSave();
        await firstSaveGate;
      }
      return revision;
    });

    let openingFirst!: Promise<void>;
    await act(async () => {
      openingFirst = lifecycle!.chooseFile(
        new File(["first"], "First.pdf", { type: "application/pdf", lastModified: 1 }),
      );
      await firstSaveCommitted;
      await lifecycle!.chooseFile(
        new File(["second"], "Second.pdf", { type: "application/pdf", lastModified: 2 }),
      );
    });

    expect(replacementPromptPayload?.fileName).toBe("Second.pdf");
    const closeCountBeforeFirstSaveCompletes = closeAllOverlaysCount;
    await act(async () => {
      releaseFirstSave();
      await openingFirst;
    });
    expect(closeAllOverlaysCount).toBe(closeCountBeforeFirstSaveCompletes);
    expect(replacementPromptPayload?.fileName).toBe("Second.pdf");

    const replacementPayload = replacementPromptPayload;
    if (!replacementPayload) throw new Error("Expected the second PDF to await confirmation.");
    act(() => {
      lifecycle!.confirmPdfReplacement({ type: "replacePdf", payload: replacementPayload });
    });
    await flushUntil(() => harnessSession?.pdf.name === "Second.pdf");

    expect(harnessSession?.pdf.name).toBe("Second.pdf");
    expect((await listSavedProjects()).map((project) => project.name)).toEqual([
      "Second.pdf",
      "First.pdf",
    ]);
  });

  it("preserves a newer PDF load error when an earlier save finishes", async () => {
    await renderLifecycleHarness();
    let releaseFirstSave!: () => void;
    let reportFirstSave!: () => void;
    const firstSaveCommitted = new Promise<void>((resolve) => {
      reportFirstSave = resolve;
    });
    const firstSaveGate = new Promise<void>((resolve) => {
      releaseFirstSave = resolve;
    });
    const replace = persistenceService.replaceSavedSession;
    vi.spyOn(persistenceService, "replaceSavedSession").mockImplementation(async (...args) => {
      const revision = await replace(...args);
      if (args[0].pdf.name === "First.pdf") {
        reportFirstSave();
        await firstSaveGate;
      }
      return revision;
    });

    let openingFirst!: Promise<void>;
    await act(async () => {
      openingFirst = lifecycle!.chooseFile(
        new File(["first"], "First.pdf", { type: "application/pdf", lastModified: 1 }),
      );
      await firstSaveCommitted;
      await lifecycle!.chooseFile(
        new File(["not a pdf"], "Notes.txt", { type: "text/plain", lastModified: 2 }),
      );
    });
    const laterLoadError = latestLifecycleError;
    expect(laterLoadError).not.toBeNull();

    await act(async () => {
      releaseFirstSave();
      await openingFirst;
    });

    expect(harnessSession?.pdf.name).toBe("First.pdf");
    expect(latestLifecycleError).toBe(laterLoadError);
  });
});

describe("autosave after undoing a repair", () => {
  it.each(["polygon", "classification"] as const)(
    "pauses on Undo and resumes on Redo of a %s repair without disabling storage",
    async (kind) => {
      await seedRecoverySession();
      const saved = (await loadSavedSession())!;
      const historical = structuredClone(saved.session);
      if (kind === "polygon") {
        historical.pages[1]!.measurements.push({
          id: "invalid-polygon",
          name: "Historical polygon",
          type: "polygon",
          calibrationId: "scale-1",
          classificationValueIds: [],
          visible: true,
          note: "",
          points: [
            { x: 0, y: 0 },
            { x: 6, y: 5 },
            { x: 0, y: 4 },
            { x: 4, y: 0 },
          ],
        });
      } else {
        historical.classificationCatalog.dimensions.push(
          { id: "first", name: "Trade", archived: false, values: [] },
          { id: "second", name: "Trade", archived: false, values: [] },
        );
      }
      expect(isSessionPersistable(historical)).toBe(false);
      vi.spyOn(persistenceService, "loadSavedSession").mockResolvedValueOnce({
        ...saved,
        session: historical,
        repairNeeded: {
          classificationNames: kind === "classification",
          incompatibleMeasurementIds: kind === "polygon" ? ["invalid-polygon"] : [],
        },
      });
      await renderLifecycleHarness("scales", true);
      await act(async () => {
        await lifecycle!.continueRecovery();
      });
      expect(lifecycle!.autosaveWarning).toContain("Autosave is paused");
      expect(lifecycle!.saveStatusStore.getSnapshot().state).toBe("repair-required");
      const save = vi.spyOn(persistenceService, "saveSessionMetadata");
      act(() => {
        if (kind === "polygon") historyCommands!.deleteMeasurement(1, "invalid-polygon");
        else historyCommands!.renameClassificationDimension("second", "System");
      });
      await flushTimers(350);
      expect(save).toHaveBeenCalledOnce();
      expect(lifecycle!.autosaveUnavailable).toBe(false);
      expect(lifecycle!.autosaveWarning).toBeNull();
      const repairedSaved = (await loadSavedSession())!;

      await act(async () => {
        historyCommands!.undo();
      });
      expect(isSessionPersistable(harnessSession!)).toBe(false);
      expect(lifecycle!.autosaveWarning).toContain("Autosave is paused");
      expect(lifecycle!.saveStatusStore.getSnapshot().state).toBe("repair-required");
      act(() => {
        window.dispatchEvent(new Event("beforeunload"));
        Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await flushTimers(350);
      expect(save).toHaveBeenCalledOnce();
      expect(await loadSavedSession()).toEqual(repairedSaved);

      act(() => historyCommands!.redo());
      await flushTimers(350);
      expect(save).toHaveBeenCalledTimes(2);
      expect(isSessionPersistable(harnessSession!)).toBe(true);
      expect(lifecycle!.autosaveUnavailable).toBe(false);
      expect(lifecycle!.autosaveWarning).toBeNull();
      expect((await loadSavedSession())!.session).toEqual(harnessSession);
    },
  );

  it("pauses autosave until both classification names and historical measurements are repaired", async () => {
    await seedRecoverySession();
    const saved = (await loadSavedSession())!;
    const historical = structuredClone(saved.session);
    historical.pages[1]!.measurements.push({
      id: "invalid-polygon",
      name: "Historical polygon",
      type: "polygon",
      calibrationId: "scale-1",
      classificationValueIds: [],
      visible: true,
      note: "",
      points: [
        { x: 0, y: 0 },
        { x: 6, y: 5 },
        { x: 0, y: 4 },
        { x: 4, y: 0 },
      ],
    });
    historical.classificationCatalog.dimensions.push(
      { id: "first", name: "Trade", archived: false, values: [] },
      { id: "second", name: "Trade", archived: false, values: [] },
    );
    vi.spyOn(persistenceService, "loadSavedSession").mockResolvedValueOnce({
      ...saved,
      session: historical,
      repairNeeded: {
        classificationNames: true,
        incompatibleMeasurementIds: ["invalid-polygon"],
      },
    });
    await renderLifecycleHarness("scales", true);
    await act(async () => {
      await lifecycle!.continueRecovery();
    });
    expect(lifecycle!.autosaveWarning).toContain("classification names conflict");
    expect(lifecycle!.autosaveWarning).toContain("measurements need repair");
    expect(lifecycle!.saveStatusStore.getSnapshot().state).toBe("repair-required");
    const save = vi.spyOn(persistenceService, "saveSessionMetadata");

    act(() => historyCommands!.renameClassificationDimension("second", "System"));
    await flushTimers(350);
    expect(save).not.toHaveBeenCalled();
    expect(isSessionPersistable(harnessSession!)).toBe(false);
    expect(lifecycle!.saveStatusStore.getSnapshot().state).toBe("repair-required");
    expect(lifecycle!.autosaveWarning).toContain("Autosave is paused");

    act(() => historyCommands!.deleteMeasurement(1, "invalid-polygon"));
    await flushTimers(350);
    expect(save).toHaveBeenCalledOnce();
    expect(lifecycle!.autosaveUnavailable).toBe(false);
    expect(lifecycle!.autosaveWarning).toBeNull();
    expect((await loadSavedSession())!.session).toEqual(harnessSession);
  });

  it("keeps the repair warning when an older save finishes after an invalid snapshot is restored", async () => {
    await seedRecoverySession();
    await renderLifecycleHarness();
    await act(async () => {
      await lifecycle!.continueRecovery();
    });
    const valid = harnessSession!;
    const edited = { ...valid, settings: { ...valid.settings, displayUnit: "mm" as const } };
    const invalid = {
      ...edited,
      classificationCatalog: {
        dimensions: [
          { id: "one", name: "Trade", archived: false, values: [] },
          { id: "two", name: "Trade", archived: false, values: [] },
        ],
      },
    };
    let releaseSave!: () => void;
    let reportSaved!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseSave = resolve;
    });
    const saved = new Promise<void>((resolve) => {
      reportSaved = resolve;
    });
    const originalSave = persistenceService.saveSessionMetadata;
    const save = vi
      .spyOn(persistenceService, "saveSessionMetadata")
      .mockImplementationOnce(async (...args) => {
        const revision = await originalSave(...args);
        reportSaved();
        await gate;
        return revision;
      });
    act(() => setHarnessSession!(edited));
    await act(async () => {
      Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
      await saved;
    });
    act(() => setHarnessSession!(invalid));
    await act(async () => {
      releaseSave();
      await gate;
    });
    expect(lifecycle!.autosaveUnavailable).toBe(true);
    expect(lifecycle!.autosaveWarning).toContain("Autosave is paused");
    expect(lifecycle!.saveStatusStore.getSnapshot().state).toBe("repair-required");
    expect(save).toHaveBeenCalledOnce();
    act(() => setHarnessSession!(edited));
    await flushTimers(350);
    expect(save).toHaveBeenCalledTimes(2);
    expect(lifecycle!.autosaveUnavailable).toBe(false);
    expect(lifecycle!.autosaveWarning).toBeNull();
    expect((await loadSavedSession())!.session).toEqual(edited);
  });

  it("does not resume autosave or overwrite another tab after a revision conflict", async () => {
    await seedRecoverySession();
    await renderLifecycleHarness();
    await act(async () => {
      await lifecycle!.continueRecovery();
    });
    const saved = (await loadSavedSession())!;
    const external = {
      ...saved.session,
      settings: { ...saved.session.settings, showLabels: false },
    };
    await persistenceService.saveSessionMetadata(external, saved.revision, saved.pdfBlob);
    const save = vi.spyOn(persistenceService, "saveSessionMetadata");
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const edited = {
      ...saved.session,
      settings: { ...saved.session.settings, displayUnit: "mm" as const },
    };
    act(() => setHarnessSession!(edited));
    await flushTimers(350);
    expect(lifecycle!.autosaveWarning).toContain("another tab changed");
    expect(lifecycle!.saveStatusStore.getSnapshot().state).toBe("conflict");
    expect(save).toHaveBeenCalledOnce();
    expect(lifecycle!.canRetryAutosave).toBe(false);
    await act(async () => {
      await lifecycle!.retryAutosave();
    });
    expect(save).toHaveBeenCalledOnce();
    const invalid = { ...edited, pdf: { ...edited.pdf, size: Number.NaN } };
    act(() => setHarnessSession!(invalid));
    act(() => setHarnessSession!(edited));
    await flushTimers(350);
    expect(save).toHaveBeenCalledOnce();
    expect(lifecycle!.autosaveWarning).toContain("another tab changed");
    expect(lifecycle!.saveStatusStore.getSnapshot().state).toBe("conflict");
    expect((await loadSavedSession())!.session).toEqual(external);
    let downloaded: Blob | null = null;
    vi.stubGlobal(
      "URL",
      Object.assign(class extends URL {}, {
        createObjectURL: (blob: Blob) => {
          downloaded = blob;
          return "blob:conflicted-project";
        },
        revokeObjectURL: vi.fn(),
      }),
    );
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    await act(async () => {
      await lifecycle!.exportProject();
    });
    expect(downloaded).not.toBeNull();
    expect((await readProjectFile(downloaded!)).session).toEqual(edited);
    expect((await loadSavedSession())!.session).toEqual(external);
    expect(consoleError).toHaveBeenCalled();
  });
});

describe("explicit autosave recovery", () => {
  it("retries the same revision once and continues saving edits made during recovery", async () => {
    await seedRecoverySession();
    await renderLifecycleHarness();
    await act(async () => {
      await lifecycle!.continueRecovery();
    });
    const saved = (await loadSavedSession())!;
    const originalSave = persistenceService.saveSessionMetadata;
    const save = vi
      .spyOn(persistenceService, "saveSessionMetadata")
      .mockRejectedValueOnce(new DOMException("Temporary storage failure", "UnknownError"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const edited = {
      ...saved.session,
      settings: { ...saved.session.settings, displayUnit: "mm" as const },
    };
    act(() => setHarnessSession!(edited));
    await flushTimers(350);
    expect(lifecycle!.autosaveFailed).toBe(true);
    expect(lifecycle!.saveStatusStore.getSnapshot().state).toBe("failed");
    expect(lifecycle!.canRetryAutosave).toBe(true);
    expect((await loadSavedSession())!.revision).toBe(saved.revision);
    const latest = { ...edited, settings: { ...edited.settings, showLabels: false } };
    act(() => setHarnessSession!(latest));
    let release!: () => void;
    let started!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const starting = new Promise<void>((resolve) => {
      started = resolve;
    });
    save.mockImplementationOnce(async (...args) => {
      started();
      await gate;
      return originalSave(...args);
    });
    let retry!: Promise<void>;
    act(() => {
      retry = lifecycle!.retryAutosave();
      void lifecycle!.retryAutosave();
    });
    await act(async () => {
      await starting;
    });
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[1]![0]).toEqual(latest);
    expect(save.mock.calls[1]![1]).toBe(saved.revision);
    const duringRetry = { ...latest, settings: { ...latest.settings, displayUnit: "cm" as const } };
    act(() => setHarnessSession!(duringRetry));
    await act(async () => {
      release();
      await retry;
    });
    await flushTimers(350);
    expect(lifecycle!.autosaveFailed).toBe(false);
    expect(lifecycle!.saveStatusStore.getSnapshot().state).toBe("saved");
    expect(lifecycle!.autosaveWarning).toBeNull();
    expect((await loadSavedSession())!.session).toEqual(duringRetry);
    expect(save).toHaveBeenCalledTimes(3);
  });

  it("keeps work in memory after repeated failures and allows another explicit retry", async () => {
    await seedRecoverySession();
    await renderLifecycleHarness();
    await act(async () => {
      await lifecycle!.continueRecovery();
    });
    const saved = (await loadSavedSession())!;
    const save = vi
      .spyOn(persistenceService, "saveSessionMetadata")
      .mockRejectedValueOnce(new DOMException("Full", "QuotaExceededError"))
      .mockRejectedValueOnce(new DOMException("Still full", "QuotaExceededError"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const edited = { ...saved.session, settings: { ...saved.session.settings, showLabels: false } };
    act(() => setHarnessSession!(edited));
    await flushTimers(350);
    await act(async () => {
      await lifecycle!.retryAutosave();
    });
    expect(lifecycle!.autosaveFailed).toBe(true);
    expect(lifecycle!.saveStatusStore.getSnapshot().state).toBe("failed");
    expect(lifecycle!.canRetryAutosave).toBe(true);
    expect(harnessSession).toEqual(edited);
    expect(await loadSavedSession()).toEqual(saved);
    await act(async () => {
      await lifecycle!.retryAutosave();
    });
    expect(save).toHaveBeenCalledTimes(3);
    expect(lifecycle!.autosaveFailed).toBe(false);
    expect(lifecycle!.saveStatusStore.getSnapshot().state).toBe("saved");
    expect((await loadSavedSession())!.session).toEqual(edited);
  });

  it("does not adopt a new revision when another tab saves between failure and retry", async () => {
    await seedRecoverySession();
    await renderLifecycleHarness();
    await act(async () => {
      await lifecycle!.continueRecovery();
    });
    const saved = (await loadSavedSession())!;
    const originalSave = persistenceService.saveSessionMetadata;
    const save = vi
      .spyOn(persistenceService, "saveSessionMetadata")
      .mockRejectedValueOnce(new Error("Temporary failure"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const edited = {
      ...saved.session,
      settings: { ...saved.session.settings, displayUnit: "mm" as const },
    };
    act(() => setHarnessSession!(edited));
    await flushTimers(350);
    const external = {
      ...saved.session,
      settings: { ...saved.session.settings, showLabels: false },
    };
    const externalRevision = await originalSave(external, saved.revision, saved.pdfBlob);
    await act(async () => {
      await lifecycle!.retryAutosave();
    });
    expect(lifecycle!.autosaveWarning).toContain("another tab changed");
    expect(lifecycle!.saveStatusStore.getSnapshot().state).toBe("conflict");
    expect(lifecycle!.canRetryAutosave).toBe(false);
    expect(harnessSession).toEqual(edited);
    expect(save.mock.calls[1]![1]).toBe(saved.revision);
    const recovered = (await loadSavedSession())!;
    expect(recovered.session).toEqual(external);
    expect(recovered.revision).toBe(externalRevision);
  });

  it("can save a new project whose initial browser save failed", async () => {
    await renderLifecycleHarness();
    const replace = vi
      .spyOn(persistenceService, "replaceSavedSession")
      .mockRejectedValueOnce(new Error("Temporary initial failure"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await act(async () => {
      await lifecycle!.chooseFile(
        new File(["pdf"], "plan.pdf", { type: "application/pdf", lastModified: 1 }),
      );
    });
    expect(lifecycle!.autosaveFailed).toBe(true);
    expect(lifecycle!.saveStatusStore.getSnapshot().state).toBe("unavailable");
    expect(await loadSavedSession()).toBeNull();
    await act(async () => {
      await lifecycle!.retryAutosave();
    });
    expect(replace).toHaveBeenCalledTimes(2);
    expect(replace.mock.calls[1]![2]).toBeNull();
    expect(lifecycle!.autosaveFailed).toBe(false);
    expect(lifecycle!.saveStatusStore.getSnapshot().state).toBe("saved");
    expect((await loadSavedSession())!.session).toEqual(harnessSession);
    expect(lifecycle!.savedProjects).toHaveLength(1);
  });
});

describe("page-exit autosave", () => {
  it("registers beforeunload only while a changed snapshot still needs autosave protection", async () => {
    await renderLifecycleHarness();
    const addEventListener = vi.spyOn(window, "addEventListener");
    const removeEventListener = vi.spyOn(window, "removeEventListener");

    await act(async () => {
      await lifecycle!.chooseFile(
        new File(["pdf"], "plan.pdf", { type: "application/pdf", lastModified: 1 }),
      );
    });
    expect(addEventListener.mock.calls.filter(([type]) => type === "beforeunload")).toHaveLength(0);

    const activeSession = (await loadSavedSession())!.session;
    const edited = {
      ...activeSession,
      settings: { ...activeSession.settings, displayUnit: "mm" as const },
    };
    act(() => setHarnessSession!(edited));

    const beforeUnloadCalls = addEventListener.mock.calls.filter(
      ([type]) => type === "beforeunload",
    );
    expect(beforeUnloadCalls).toHaveLength(1);
    const beforeUnloadHandler = beforeUnloadCalls[0]![1];

    await flushTimers(350);
    expect((await loadSavedSession())?.session.settings.displayUnit).toBe("mm");
    expect(removeEventListener).toHaveBeenCalledWith("beforeunload", beforeUnloadHandler);

    addEventListener.mockRestore();
    removeEventListener.mockRestore();
  });

  it("flushes the latest completed session from beforeunload without waiting for the debounce", async () => {
    await renderLifecycleHarness();
    await act(async () => {
      await lifecycle!.chooseFile(
        new File(["pdf"], "plan.pdf", { type: "application/pdf", lastModified: 1 }),
      );
    });
    const activeSession = (await loadSavedSession())!.session;
    const edited = {
      ...activeSession,
      settings: { ...activeSession.settings, displayUnit: "mm" as const },
    };
    act(() => setHarnessSession!(edited));

    const clearTimeout = vi.spyOn(window, "clearTimeout");
    const beforeUnload = new Event("beforeunload", { cancelable: true });
    const preventDefault = vi.spyOn(beforeUnload, "preventDefault");
    act(() => window.dispatchEvent(beforeUnload));
    expect(clearTimeout).toHaveBeenCalled();
    expect(preventDefault).not.toHaveBeenCalled();
    expect(beforeUnload.defaultPrevented).toBe(false);
    clearTimeout.mockRestore();

    let savedDisplayUnit: string | undefined;
    await flushUntil(async () => {
      savedDisplayUnit = (await loadSavedSession())?.session.settings.displayUnit;
      return savedDisplayUnit === "mm";
    });
    expect(savedDisplayUnit).toBe("mm");
  });

  it("reuses one validated snapshot for a queued save and a following beforeunload save", async () => {
    await renderLifecycleHarness();
    await act(async () => {
      await lifecycle!.chooseFile(
        new File(["pdf"], "plan.pdf", { type: "application/pdf", lastModified: 1 }),
      );
    });
    const activeSession = (await loadSavedSession())!.session;
    const edited = {
      ...activeSession,
      settings: { ...activeSession.settings, displayUnit: "mm" as const },
    };
    const prepare = vi.spyOn(persistenceCodec, "prepareSessionSnapshot");
    const originalSave = persistenceService.saveSessionMetadata;
    const exitSave = vi.spyOn(persistenceService, "beginSessionMetadataSaveOnPageExit");
    const save = vi
      .spyOn(persistenceService, "saveSessionMetadata")
      .mockImplementation((...args) => {
        const pending = originalSave(...args);
        window.dispatchEvent(new Event("beforeunload"));
        return pending;
      });
    act(() => setHarnessSession!(edited));
    expect(prepare).toHaveBeenCalledExactlyOnceWith(edited);
    const prepared = prepare.mock.results[0]!.value;
    act(() => {
      Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await flushUntil(async () => (await loadSavedSession())?.session.settings.displayUnit === "mm");
    expect(save).toHaveBeenCalledOnce();
    expect(save.mock.calls[0]![3]).toBe(prepared);
    expect(exitSave).toHaveBeenCalledOnce();
    expect(exitSave.mock.calls[0]![3]).toBe(prepared);
    expect(prepare).toHaveBeenCalledOnce();
    expect((await loadSavedSession())?.session).toEqual(edited);
    expect(lifecycle!.autosaveUnavailable).toBe(false);
  });

  it("flushes the latest completed session when the page becomes hidden", async () => {
    await renderLifecycleHarness();
    await act(async () => {
      await lifecycle!.chooseFile(
        new File(["pdf"], "plan.pdf", { type: "application/pdf", lastModified: 1 }),
      );
    });
    const activeSession = (await loadSavedSession())!.session;
    const edited = {
      ...activeSession,
      settings: { ...activeSession.settings, displayUnit: "cm" as const },
    };
    act(() => setHarnessSession!(edited));

    const clearTimeout = vi.spyOn(window, "clearTimeout");
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    act(() => document.dispatchEvent(new Event("visibilitychange")));
    expect(clearTimeout).toHaveBeenCalled();
    clearTimeout.mockRestore();

    let savedDisplayUnit: string | undefined;
    await flushUntil(async () => {
      savedDisplayUnit = (await loadSavedSession())?.session.settings.displayUnit;
      return savedDisplayUnit === "cm";
    });
    expect(savedDisplayUnit).toBe("cm");
  });
});

describe("autosave delay and closing prompt preferences", () => {
  afterEach(() => resetAppPreferences());

  async function openSavedPlan() {
    await seedRecoverySession();
    await renderLifecycleHarness();
    await act(async () => {
      await lifecycle!.continueRecovery();
    });
    const saved = (await loadSavedSession())!;
    const edited = {
      ...saved.session,
      settings: { ...saved.session.settings, displayUnit: "mm" as const },
    };
    return { saved, edited };
  }

  it("waits for the chosen autosave delay before writing", async () => {
    setAppPreference("autosaveDelayMs", 1000);
    const { saved, edited } = await openSavedPlan();
    const save = vi.spyOn(persistenceService, "saveSessionMetadata");
    act(() => setHarnessSession!(edited));
    await flushTimers(450);
    expect(save).not.toHaveBeenCalled();
    expect((await loadSavedSession())!.revision).toBe(saved.revision);
    await flushTimers(800);
    expect(save).toHaveBeenCalledOnce();
    expect((await loadSavedSession())!.session).toEqual(edited);
  });

  it("keeps the edit in memory and the stored copy intact when a delayed write fails", async () => {
    setAppPreference("autosaveDelayMs", 1000);
    const { saved, edited } = await openSavedPlan();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(persistenceService, "saveSessionMetadata").mockRejectedValueOnce(
      new DOMException("Full", "QuotaExceededError"),
    );
    act(() => setHarnessSession!(edited));
    await flushTimers(1250);
    expect(lifecycle!.autosaveFailed).toBe(true);
    expect(lifecycle!.saveStatusStore.getSnapshot().state).toBe("failed");
    expect(harnessSession).toEqual(edited);
    const stored = (await loadSavedSession())!;
    expect(stored.revision).toBe(saved.revision);
    expect(stored.session).toEqual(saved.session);
  });

  it("asks before closing only when enabled and the project has unsaved changes", async () => {
    const { edited } = await openSavedPlan();
    const closeEvent = () => new Event("beforeunload", { cancelable: true });

    act(() => setHarnessSession!(edited));
    const offEvent = closeEvent();
    window.dispatchEvent(offEvent);
    expect(offEvent.defaultPrevented).toBe(false);
    await flushTimers(350);

    setAppPreference("confirmBeforeClosing", true);
    const savedEvent = closeEvent();
    window.dispatchEvent(savedEvent);
    expect(savedEvent.defaultPrevented).toBe(false);

    act(() =>
      setHarnessSession!({
        ...edited,
        settings: { ...edited.settings, displayUnit: "cm" as const },
      }),
    );
    const dirtyEvent = closeEvent();
    window.dispatchEvent(dirtyEvent);
    expect(dirtyEvent.defaultPrevented).toBe(true);
  });
});

describe("scale check autosave boundary", () => {
  it("never activates Saving or writes metadata for a completed or discarded check", async () => {
    await seedRecoverySession();
    await renderLifecycleHarness("scales", true);
    await act(async () => {
      await lifecycle!.continueRecovery();
    });
    await flushTimers(350);
    const before = harnessSession!;
    const savedBefore = (await loadSavedSession())!;
    const save = vi.spyOn(persistenceService, "saveSessionMetadata");
    const status = vi.spyOn(lifecycle!.saveStatusStore, "set");
    const store = createScaleCheckStore();
    const calibration = before.pages[1]!.calibrations[0]!;
    act(() => {
      store.begin({
        pageNumber: 1,
        workspaceVersion: 0,
        activeCalibrationId: calibration.id,
        calibration,
      });
      store.select([
        { x: 30, y: 40 },
        { x: 140, y: 40 },
      ]);
      store.complete(1100);
    });
    expect(harnessSession).toBe(before);
    expect(historyCommands!.canUndo).toBe(false);
    expect(historyCommands!.canRedo).toBe(false);
    expect(lifecycle!.saveStatusStore.getSnapshot().state).toBe("saved");
    act(() => store.clear());
    await flushTimers(350);
    expect(save).not.toHaveBeenCalled();
    expect(status).not.toHaveBeenCalledWith("saving");
    expect(await loadSavedSession()).toEqual(savedBefore);
  });
});

it("preserves edits to a historical catalog until repair instead of silently switching projects", async () => {
  const a = createEmptySession({ name: "A.pdf", size: 1, lastModified: 1 }, 1);
  a.classificationCatalog.dimensions = [
    { id: "d1", name: "I", archived: false, values: [] },
    { id: "d2", name: "i", archived: false, values: [] },
  ];
  const b = createEmptySession({ name: "B.pdf", size: 1, lastModified: 2 }, 1);
  // Seed the last valid project and then emulate historically persisted distinct names that now conflict.
  const validA = structuredClone(a);
  validA.classificationCatalog.dimensions[1]!.name = "Other";
  let rev = await replaceSavedSession(validA, new Blob(["A"]), null, "a");
  rev = await replaceSavedSession(b, new Blob(["B"]), rev, "b", validA);
  await activateSavedProject("a", rev);
  const db = await openDB("plan-measure", 1);
  const tx = db.transaction("sessions", "readwrite");
  for (const key of ["active-v2", "project:a"]) {
    const record = await tx.store.get(key);
    await tx.store.put({
      ...record,
      serialized: JSON.stringify({ ...a, schemaVersion: 11 }),
    });
  }
  await tx.done;
  db.close();
  await renderLifecycleHarness();
  await act(async () => {
    await lifecycle!.continueRecovery();
  });
  expect(lifecycle!.autosaveUnavailable).toBe(true);
  const edited = structuredClone(harnessSession!);
  edited.pageLabelOverrides[1] = "Important unsaved annotation";
  act(() => setHarnessSession!(edited));
  expect(isSessionPersistable(edited)).toBe(false);
  await act(async () => {
    await lifecycle!.openProject("b");
  });
  expect(harnessSession!.pdf.name).toBe("A.pdf");
  expect(harnessSession!.pageLabelOverrides[1]).toBe("Important unsaved annotation");
  const savedA = await loadSavedProject("a");
  expect(savedA.session.pageLabelOverrides[1]).toBeUndefined();
  expect(replacementPromptCount).toBe(0);
  expect(lifecycleErrors).toContain(
    "Repair this project before opening another one. Your unsaved changes have been kept.",
  );
});

it("supersedes queued snapshots on page exit without a false IndexedDB conflict", async () => {
  await seedRecoverySession();
  await renderLifecycleHarness();
  await act(async () => {
    await lifecycle!.continueRecovery();
  });
  const db = await openDB("plan-measure", 1);
  const blocker = db.transaction(["sessions", "pdfs"], "readwrite");
  let released = false;
  const pump = (): void => {
    void blocker
      .objectStore("sessions")
      .get("active-v2")
      .then(() => {
        if (!released) pump();
      });
  };
  pump();
  let started!: () => void;
  const starting = new Promise<void>((r) => (started = r));
  const original = persistenceService.saveSessionMetadata;
  vi.spyOn(persistenceService, "saveSessionMetadata").mockImplementationOnce((...args) => {
    const saving = original(...args);
    started();
    return saving;
  });
  const a = {
    ...harnessSession!,
    settings: { ...harnessSession!.settings, showLabels: false },
  };
  act(() => setHarnessSession!(a));
  await act(async () => {
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "hidden",
    });
    document.dispatchEvent(new Event("visibilitychange"));
    await starting;
  });
  const b = { ...a, settings: { ...a.settings, showMeasurements: false } };
  act(() => setHarnessSession!(b));
  act(() => document.dispatchEvent(new Event("visibilitychange")));
  const c = { ...b, settings: { ...b.settings, showCalibration: false } };
  act(() => setHarnessSession!(c));
  act(() => window.dispatchEvent(new Event("beforeunload", { cancelable: true })));
  await act(async () => {
    released = true;
    await blocker.done;
    for (let i = 0; i < 20; i++) await flushMacrotask();
  });
  db.close();
  expect((await loadSavedSession())!.session).toEqual(c);
  expect(lifecycle!.saveStatusStore.getSnapshot().state).toBe("saved");
  expect(lifecycle!.autosaveUnavailable).toBe(false);
  const d = { ...c, settings: { ...c.settings, showLabels: true } };
  act(() => setHarnessSession!(d));
  await act(async () => {
    document.dispatchEvent(new Event("visibilitychange"));
    for (let i = 0; i < 20; i++) await flushMacrotask();
  });
  expect((await loadSavedSession())!.session).toEqual(d);
  expect(lifecycle!.autosaveUnavailable).toBe(false);
});

it("can cancel or confirm opening another PDF while browser storage stays unavailable", async () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(persistenceService, "replaceSavedSession").mockRejectedValue(
    new DOMException("Storage unavailable", "SecurityError"),
  );
  await renderLifecycleHarness();
  await act(async () => {
    await lifecycle!.chooseFile(new File(["A"], "A.pdf", { type: "application/pdf" }));
  });
  expect(harnessSession!.pdf.name).toBe("A.pdf");
  expect(lifecycle!.autosaveUnavailable).toBe(true);
  await act(async () => {
    await lifecycle!.chooseFile(new File(["B"], "B.pdf", { type: "application/pdf" }));
  });
  expect(harnessSession!.pdf.name).toBe("A.pdf");
  expect(replacementPromptPayload?.discardUnsavedProject).toBe(true);
  act(() =>
    lifecycle!.cancelPdfReplacement({
      type: "replacePdf",
      payload: replacementPromptPayload!,
    }),
  );
  expect(harnessSession!.pdf.name).toBe("A.pdf");
  await act(async () => {
    await lifecycle!.chooseFile(new File(["C"], "C.pdf", { type: "application/pdf" }));
  });
  act(() => {
    lifecycle!.confirmPdfReplacement({
      type: "replacePdf",
      payload: replacementPromptPayload!,
    });
  });
  await flushUntil(() => harnessSession?.pdf.name === "C.pdf");
  expect(harnessSession!.pdf.name).toBe("C.pdf");
  expect(lifecycle!.autosaveUnavailable).toBe(true);
  expect(await loadSavedSession()).toBeNull();
});

it.each(["pdf", "project"] as const)(
  "captures outgoing edits after waiting to copy the next %s PDF",
  async (kind) => {
    const a = createEmptySession({ name: "A.pdf", size: 1, lastModified: 1 }, 1);
    const b = createEmptySession({ name: "B.pdf", size: 1, lastModified: 2 }, 1);
    let revision = await replaceSavedSession(a, new Blob(["A"]), null, "a");
    revision = await replaceSavedSession(b, new Blob(["B"]), revision, "b", a);
    await activateSavedProject("a", revision);
    await renderLifecycleHarness();
    await act(async () => {
      await lifecycle!.continueRecovery();
    });
    let release!: () => void;
    let started!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const starting = new Promise<void>((resolve) => {
      started = resolve;
    });
    const read = Blob.prototype.arrayBuffer;
    vi.spyOn(Blob.prototype, "arrayBuffer").mockImplementationOnce(async function (this: Blob) {
      started();
      await gate;
      return read.call(this);
    });
    let opening!: Promise<void>;
    await act(async () => {
      opening =
        kind === "pdf"
          ? lifecycle!.chooseFile(new File(["C"], "C.pdf", { type: "application/pdf" }))
          : lifecycle!.openProject("b");
      await starting;
    });
    const edited = {
      ...harnessSession!,
      pageLabelOverrides: { 1: "Latest completed edit" },
    };
    act(() => setHarnessSession!(edited));
    await act(async () => {
      release();
      await opening;
    });
    expect((await loadSavedProject("a")).session.pageLabelOverrides[1]).toBe(
      "Latest completed edit",
    );
  },
);

it("publishes an earlier exit revision for a newer exit transaction", async () => {
  await seedRecoverySession();
  await renderLifecycleHarness();
  await act(async () => {
    await lifecycle!.continueRecovery();
  });
  const db = await openDB("plan-measure", 1);
  const blocker = db.transaction(["sessions", "pdfs"], "readwrite");
  let released = false;
  const pump = (): void => {
    void blocker
      .objectStore("sessions")
      .get("active-v2")
      .then(() => {
        if (!released) pump();
      });
  };
  pump();
  const exitSave = vi.spyOn(persistenceService, "beginSessionMetadataSaveOnPageExit");
  const a = {
    ...harnessSession!,
    settings: { ...harnessSession!.settings, showLabels: false },
  };
  act(() => setHarnessSession!(a));
  act(() => window.dispatchEvent(new Event("beforeunload")));
  act(() => window.dispatchEvent(new Event("beforeunload")));
  expect(exitSave).toHaveBeenCalledTimes(1);
  const b = { ...a, settings: { ...a.settings, showMeasurements: false } };
  act(() => setHarnessSession!(b));
  act(() => window.dispatchEvent(new Event("beforeunload")));
  await act(async () => {
    released = true;
    await blocker.done;
    await Promise.all(exitSave.mock.results.map((result) => result.value));
  });
  db.close();
  expect((await loadSavedSession())!.session).toEqual(b);
  expect(lifecycle!.saveStatusStore.getSnapshot().state).toBe("saved");
  expect(lifecycle!.autosaveUnavailable).toBe(false);
});

it("reports a failed latest exit save without claiming it was saved", async () => {
  await seedRecoverySession();
  await renderLifecycleHarness();
  await act(async () => {
    await lifecycle!.continueRecovery();
  });
  vi.spyOn(persistenceService, "beginSessionMetadataSaveOnPageExit").mockRejectedValue(
    new Error("Storage failed"),
  );
  const a = {
    ...harnessSession!,
    settings: { ...harnessSession!.settings, showLabels: false },
  };
  act(() => setHarnessSession!(a));
  await act(async () => {
    window.dispatchEvent(new Event("beforeunload"));
  });
  expect(lifecycle!.saveStatusStore.getSnapshot().state).toBe("failed");
  expect(lifecycle!.canRetryAutosave).toBe(true);
  expect((await loadSavedSession())!.session.settings.showLabels).toBe(true);
});

it("keeps external writes protected when a page-exit save supersedes this tab's queue", async () => {
  await seedRecoverySession();
  await renderLifecycleHarness();
  await act(async () => {
    await lifecycle!.continueRecovery();
  });
  const saved = (await loadSavedSession())!;
  const external = {
    ...saved.session,
    pageLabelOverrides: { 1: "Other tab's changes" },
  };
  await persistenceService.saveSessionMetadata(external, saved.revision, saved.pdfBlob);
  const edited = {
    ...harnessSession!,
    pageLabelOverrides: { 1: "This tab's changes" },
  };
  act(() => setHarnessSession!(edited));
  act(() => {
    window.dispatchEvent(new Event("beforeunload"));
  });
  await flushUntil(() => lifecycle!.saveStatusStore.getSnapshot().state === "conflict");
  expect((await loadSavedSession())!.session).toEqual(external);
  expect(harnessSession).toBe(edited);
  expect(lifecycle!.saveStatusStore.getSnapshot().state).toBe("conflict");
  expect(lifecycle!.canRetryAutosave).toBe(false);
});

describe("discarding a saved session that cannot be used", () => {
  async function corruptActiveSession() {
    const db = await openDB("plan-measure", 1);
    const record = await db.get("sessions", "active-v2");
    await db.put("sessions", { ...record, serialized: "{ not a session" });
    db.close();
  }

  async function renderWithUnreadableSession() {
    await seedRecoverySession();
    await corruptActiveSession();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await renderLifecycleHarness();
    expect(lifecycle!.recoveryIssue).not.toBeNull();
    expect(lifecycle!.recovery).toBeNull();
  }

  it("removes the unreadable session, its project copy and the recovery prompt", async () => {
    await renderWithUnreadableSession();
    act(() => lifecycle!.showDiscardRecoveryConfirmation());
    expect(lifecycle!.confirmDiscardRecovery).toBe(true);

    await act(async () => {
      await lifecycle!.discardRecovery();
    });

    expect(lifecycle!.recoveryIssue).toBeNull();
    expect(lifecycle!.confirmDiscardRecovery).toBe(false);
    expect(lifecycle!.activeProjectId).toBeNull();
    expect(lifecycleErrors).toEqual([]);
    expect(harnessSession).toBeNull();
    expect(await loadSavedSession()).toBeNull();
    expect(await listSavedProjects()).toEqual([]);
  });

  it("keeps the saved data and reports an error when the discard fails", async () => {
    await renderWithUnreadableSession();
    const failure = new DOMException("Disk error", "UnknownError");
    vi.spyOn(persistenceService, "discardSavedSession").mockRejectedValueOnce(failure);

    await act(async () => {
      await lifecycle!.discardRecovery();
    });

    expect(console.error).toHaveBeenCalledWith("Could not discard the saved session.", failure);
    expect(lifecycleErrors).toContain("The saved session could not be discarded.");
    expect(lifecycle!.recoveryIssue).not.toBeNull();
    await expect(loadSavedSession()).rejects.toThrow();

    // A second attempt can still succeed.
    await act(async () => {
      await lifecycle!.discardRecovery();
    });
    expect(lifecycle!.recoveryIssue).toBeNull();
    expect(await loadSavedSession()).toBeNull();
  });

  it("does not discard a session that another tab replaced after this tab read it", async () => {
    await renderWithUnreadableSession();
    const stale = await loadSavedSession().catch((error: unknown) => error);
    expect(stale).toBeInstanceOf(persistenceService.PersistenceLoadError);
    const unreadableRevision = (stale as persistenceService.PersistenceLoadError).revision;
    const otherTab = createEmptySession({ name: "other-tab.pdf", size: 3, lastModified: 5 }, 1);
    await replaceSavedSession(
      otherTab,
      new Blob(["pdf"], { type: "application/pdf" }),
      unreadableRevision,
    );

    await act(async () => {
      await lifecycle!.discardRecovery();
    });

    expect(lifecycleErrors).toContain("The saved session could not be discarded.");
    expect((await loadSavedSession())!.session.pdf.name).toBe("other-tab.pdf");
  });

  it("explains the failure instead of discarding when the saved session's revision is unknown", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(persistenceService, "loadSavedSession").mockRejectedValueOnce(
      new DOMException("Storage unavailable", "SecurityError"),
    );
    const discard = vi.spyOn(persistenceService, "discardSavedSession");
    await renderLifecycleHarness();
    expect(lifecycle!.recoveryIssue).not.toBeNull();

    await act(async () => {
      await lifecycle!.discardRecovery();
    });

    expect(discard).not.toHaveBeenCalled();
    expect(lifecycleErrors).toContain("The saved session could not be discarded.");
    expect(lifecycle!.recoveryIssue).not.toBeNull();
  });
});

describe("persisted undo history", () => {
  const wait = (ms: number) => flushTimers(ms);

  async function hideTab() {
    act(() => {
      Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await flushTimers(100);
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
  }

  /** Recovers the seeded plan, makes one undoable edit and flushes its history to storage. */
  async function editAndStoreHistory() {
    await seedRecoverySession();
    await renderLifecycleHarness("scales", true);
    await act(async () => {
      await lifecycle!.continueRecovery();
    });
    act(() => historyCommands!.addClassificationDimension("trade", "Trade"));
    await wait(450);
    await hideTab();
    const saved = (await loadSavedSession())!;
    return { saved, projectId: lifecycle!.activeProjectId! };
  }

  async function remount() {
    act(() => root?.unmount());
    container?.remove();
    root = null;
    container = null;
    lifecycle = null;
    historyCommands = null;
    await renderLifecycleHarness("scales", true);
  }

  async function storedKeys() {
    const transaction = await persistenceService.openSessionsTransaction("readonly");
    return (await transaction.objectStore("sessions").getAllKeys()).filter((key) =>
      key.startsWith("undo-history"),
    );
  }

  it("stores the stacks after a confirmed save and brings them back when the plan is recovered", async () => {
    const { saved, projectId } = await editAndStoreHistory();
    expect(historyCommands!.canUndo).toBe(true);
    await expect(loadUndoHistory(projectId, saved.revision, saved.session)).resolves.toMatchObject({
      undo: [expect.anything()],
      redo: [],
    });

    await remount();
    await act(async () => {
      await lifecycle!.continueRecovery();
    });
    await wait(50);

    expect(historyCommands!.canUndo).toBe(true);
    expect(historyCommands!.canRedo).toBe(false);
    act(() => historyCommands!.undo());
    expect(harnessSession!.classificationCatalog.dimensions).toHaveLength(0);
  });

  it("brings the redo steps back too", async () => {
    await editAndStoreHistory();
    act(() => historyCommands!.undo());
    await wait(450);
    await hideTab();

    const load = vi.spyOn(undoHistoryStorage, "loadUndoHistory");
    await remount();
    await act(async () => {
      await lifecycle!.continueRecovery();
    });
    await wait(50);

    expect(load).toHaveBeenCalledOnce();
    expect(historyCommands!.canUndo).toBe(false);
    expect(historyCommands!.canRedo).toBe(true);
  });

  it("does not bring the history back when the recovered plan needs repair", async () => {
    const { saved } = await editAndStoreHistory();
    await remount();
    vi.spyOn(persistenceService, "loadSavedSession").mockResolvedValueOnce({
      ...saved,
      repairNeeded: {
        classificationNames: false,
        incompatibleMeasurementIds: ["invalid-polygon"],
      },
    });
    const load = vi.spyOn(undoHistoryStorage, "loadUndoHistory");
    await remount();

    await act(async () => {
      await lifecycle!.continueRecovery();
    });
    await wait(50);

    expect(load).not.toHaveBeenCalled();
    expect(historyCommands!.canUndo).toBe(false);
  });

  it("does not bring the history back when the plan is opened from the library", async () => {
    const { saved, projectId } = await editAndStoreHistory();
    await act(async () => {
      await lifecycle!.closeProject();
    });
    expect(await storedKeys()).toEqual([]);
    const load = vi.spyOn(undoHistoryStorage, "loadUndoHistory");

    await act(async () => {
      await lifecycle!.openProject(projectId);
    });
    await wait(50);

    expect(load).not.toHaveBeenCalled();
    expect(historyCommands!.canUndo).toBe(false);
    await expect(loadUndoHistory(projectId, saved.revision, saved.session)).resolves.toBeNull();
  });

  it("empties the stored history and the stacks when the project is closed", async () => {
    await editAndStoreHistory();
    expect(await storedKeys()).not.toEqual([]);

    await act(async () => {
      await lifecycle!.closeProject();
    });

    expect(await storedKeys()).toEqual([]);
    expect(historyCommands!.canUndo).toBe(false);
  });

  it("never lets a failed history write touch the save status", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(undoHistoryStorage, "writeUndoHistory").mockResolvedValue(false);
    await editAndStoreHistory();

    expect(lifecycle!.saveStatusStore.getSnapshot().state).toBe("saved");
    expect(lifecycle!.autosaveUnavailable).toBe(false);
  });
});

describe("quota-exceeded errors and close prompts", () => {
  afterEach(() => {
    resetAppPreferences();
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });
  });

  function triggerImmediateSave() {
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "hidden",
    });
    document.dispatchEvent(new Event("visibilitychange"));
  }

  it.each([
    ["QuotaExceededError", new DOMException("Full", "QuotaExceededError")],
    ["NS_ERROR_DOM_QUOTA_REACHED", new DOMException("Full", "NS_ERROR_DOM_QUOTA_REACHED")],
    [
      "wrapped cause QuotaExceededError",
      new Error("IndexedDB write aborted", {
        cause: new DOMException("Full", "QuotaExceededError"),
      }),
    ],
  ])("surfaces an actionable storage-full warning for %s", async (_label, failure) => {
    await seedRecoverySession();
    await renderLifecycleHarness();
    await act(async () => {
      await lifecycle!.continueRecovery();
    });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(persistenceService, "saveSessionMetadata").mockRejectedValueOnce(failure);

    const edited = {
      ...harnessSession!,
      settings: { ...harnessSession!.settings, displayUnit: "mm" as const },
    };
    act(() => setHarnessSession!(edited));
    act(() => triggerImmediateSave());
    await flushUntil(() => lifecycle!.autosaveFailed);

    expect(lifecycle!.saveStatusStore.getSnapshot().state).toBe("failed");
    expect(lifecycle!.canRetryAutosave).toBe(true);
    expect(lifecycle!.autosaveWarning).toBe(
      "Browser storage is full. Export a backup or delete saved projects to free space.",
    );
  });

  it("mentions storage full when opening a new PDF hits QuotaExceededError and keeps the open project", async () => {
    await seedRecoverySession();
    await renderLifecycleHarness();
    await act(async () => {
      await lifecycle!.continueRecovery();
    });
    const openProjectSession = harnessSession!;
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(persistenceService, "replaceSavedSession").mockRejectedValueOnce(
      new DOMException("Full", "QuotaExceededError"),
    );

    await act(async () => {
      await lifecycle!.chooseFile(new File(["pdf"], "Next.pdf", { type: "application/pdf" }));
    });

    expect(harnessSession).toBe(openProjectSession);
    expect(latestLifecycleError).toBe(
      "Browser storage is full, so the new PDF could not be saved. Export a backup or delete saved projects to free space. The current project remains open.",
    );
  });

  it.each(["failed", "unavailable", "conflict", "repair-required", "memory-only"] as const)(
    "warns before closing when confirmBeforeClosing is enabled in %s state",
    async (state) => {
      setAppPreference("confirmBeforeClosing", true);
      vi.spyOn(console, "error").mockImplementation(() => undefined);

      if (state === "unavailable") {
        vi.spyOn(persistenceService, "replaceSavedSession").mockRejectedValueOnce(
          new DOMException("Unavailable", "SecurityError"),
        );
        await renderLifecycleHarness();
        await act(async () => {
          await lifecycle!.chooseFile(new File(["pdf"], "plan.pdf", { type: "application/pdf" }));
        });
        expect(lifecycle!.saveStatusStore.getSnapshot().state).toBe("unavailable");
      } else if (state === "memory-only") {
        vi.spyOn(persistenceService, "loadSavedSession").mockRejectedValueOnce(
          new DOMException("Unreadable", "SecurityError"),
        );
        await renderLifecycleHarness();
        act(() => lifecycle!.continueWithoutRecovery());
        await act(async () => {
          await lifecycle!.chooseFile(new File(["pdf"], "plan.pdf", { type: "application/pdf" }));
        });
        expect(lifecycle!.hasUnsavedMemoryProject()).toBe(true);
      } else {
        await seedRecoverySession();
        await renderLifecycleHarness();
        await act(async () => {
          await lifecycle!.continueRecovery();
        });
        if (state === "failed") {
          vi.spyOn(persistenceService, "saveSessionMetadata").mockRejectedValueOnce(
            new DOMException("Full", "QuotaExceededError"),
          );
          const edited = {
            ...harnessSession!,
            settings: { ...harnessSession!.settings, displayUnit: "mm" as const },
          };
          act(() => setHarnessSession!(edited));
          act(() => triggerImmediateSave());
          await flushUntil(() => lifecycle!.saveStatusStore.getSnapshot().state === "failed");
        } else if (state === "conflict") {
          const saved = (await loadSavedSession())!;
          await persistenceService.saveSessionMetadata(
            { ...saved.session, settings: { ...saved.session.settings, showLabels: false } },
            saved.revision,
            saved.pdfBlob,
          );
          const edited = {
            ...harnessSession!,
            settings: { ...harnessSession!.settings, displayUnit: "mm" as const },
          };
          act(() => setHarnessSession!(edited));
          act(() => triggerImmediateSave());
          await flushUntil(() => lifecycle!.saveStatusStore.getSnapshot().state === "conflict");
        } else {
          const invalid = {
            ...harnessSession!,
            pdf: { ...harnessSession!.pdf, size: Number.NaN },
          };
          act(() => setHarnessSession!(invalid));
          expect(lifecycle!.saveStatusStore.getSnapshot().state).toBe("repair-required");
        }
      }

      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
    },
  );
});

describe("deterministic debounce, retry guards and non-quota warnings", () => {
  afterEach(() => resetAppPreferences());

  async function openSavedPlan() {
    await seedRecoverySession();
    await renderLifecycleHarness();
    await act(async () => {
      await lifecycle!.continueRecovery();
    });
    const saved = (await loadSavedSession())!;
    return saved;
  }

  it("resets the debounce timer on rapid edits and ignores visibilitychange back to visible", async () => {
    setAppPreference("autosaveDelayMs", 300);
    const saved = await openSavedPlan();
    const save = vi.spyOn(persistenceService, "saveSessionMetadata");

    const edit1 = {
      ...saved.session,
      settings: { ...saved.session.settings, displayUnit: "mm" as const },
    };
    const edit2 = { ...edit1, settings: { ...edit1.settings, displayUnit: "cm" as const } };

    act(() => setHarnessSession!(edit1));
    await flushTimers(150);
    expect(save).not.toHaveBeenCalled();

    act(() => setHarnessSession!(edit2));
    await flushTimers(200);
    expect(save).not.toHaveBeenCalled();

    await flushTimers(100);
    expect(save).toHaveBeenCalledOnce();
    expect(save.mock.calls[0]![0]).toEqual(edit2);
    expect((await loadSavedSession())?.session).toEqual(edit2);

    const edit3 = { ...edit2, settings: { ...edit2.settings, showLabels: false } };
    act(() => setHarnessSession!(edit3));
    act(() => {
      Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(save).toHaveBeenCalledOnce();

    await flushTimers(300);
    expect(save).toHaveBeenCalledTimes(2);
    expect((await loadSavedSession())?.session).toEqual(edit3);
  });

  it("reports non-quota autosave failure text, respects confirmBeforeClosing=false while failed, and guards retryAutosave", async () => {
    setAppPreference("confirmBeforeClosing", false);
    const saved = await openSavedPlan();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const save = vi
      .spyOn(persistenceService, "saveSessionMetadata")
      .mockRejectedValueOnce(new DOMException("Disk I/O", "UnknownError"));

    const edited = {
      ...saved.session,
      settings: { ...saved.session.settings, displayUnit: "mm" as const },
    };
    act(() => setHarnessSession!(edited));
    await flushTimers(350);

    expect(lifecycle!.saveStatusStore.getSnapshot().state).toBe("failed");
    expect(lifecycle!.autosaveFailed).toBe(true);
    expect(lifecycle!.canRetryAutosave).toBe(true);
    expect(lifecycle!.autosaveWarning).toBe(
      "Autosave unavailable. Retry or export before leaving.",
    );

    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);

    await act(async () => {
      await lifecycle!.retryAutosave();
    });
    expect(save).toHaveBeenCalledTimes(2);
    expect(lifecycle!.saveStatusStore.getSnapshot().state).toBe("saved");

    // Healthy state: retryAutosave is a no-op.
    await act(async () => {
      await lifecycle!.retryAutosave();
    });
    expect(save).toHaveBeenCalledTimes(2);

    // Repair-required state: retryAutosave is a no-op.
    act(() =>
      setHarnessSession!({
        ...edited,
        pdf: { ...edited.pdf, size: Number.NaN },
      }),
    );
    expect(lifecycle!.canRetryAutosave).toBe(false);
    await act(async () => {
      await lifecycle!.retryAutosave();
    });
    expect(save).toHaveBeenCalledTimes(2);
  });
});

describe("lifecycle error recovery, cancellation, repair guards and StrictMode", () => {
  it("reports continueRecovery and closeProject storage failures while keeping autosave active", async () => {
    await seedRecoverySession();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const copySpy = vi
      .spyOn(persistenceService, "preparePdfSnapshot")
      .mockRejectedValueOnce(new DOMException("Read error", "UnknownError"));

    await renderLifecycleHarness();
    await act(async () => {
      await lifecycle!.continueRecovery();
    });
    expect(latestLifecycleError).toBe(
      "This project could not be opened. Its saved copy has been kept on this device.",
    );
    expect(lifecycle!.recovery).not.toBeNull();
    copySpy.mockRestore();

    await act(async () => {
      await lifecycle!.continueRecovery();
    });
    expect(lifecycle!.activePdf).not.toBeNull();

    vi.spyOn(persistenceService, "closeActiveSession").mockRejectedValueOnce(
      new DOMException("Close blocked", "UnknownError"),
    );
    await act(async () => {
      await lifecycle!.closeProject();
    });
    expect(latestLifecycleError).toBe("The project could not be closed.");
    expect(harnessSession).not.toBeNull();

    const edited = {
      ...harnessSession!,
      settings: { ...harnessSession!.settings, displayUnit: "mm" as const },
    };
    act(() => setHarnessSession!(edited));
    await flushTimers(350);
    expect((await loadSavedSession())?.session).toEqual(edited);
  });

  it("blocks chooseFile, importProject, openSampleProject, and closeProject when repairs are required", async () => {
    await seedRecoverySession();
    await renderLifecycleHarness();
    await act(async () => {
      await lifecycle!.continueRecovery();
    });
    const invalid = {
      ...harnessSession!,
      pages: {
        ...harnessSession!.pages,
        1: {
          ...harnessSession!.pages[1]!,
          measurements: [
            {
              id: "broken-line",
              name: "Broken line",
              type: "line" as const,
              calibrationId: "missing-scale",
              points: [
                { x: 0, y: 0 },
                { x: 1, y: 1 },
              ] as [{ x: number; y: number }, { x: number; y: number }],
              classificationValueIds: [],
              visible: true,
            },
          ],
        },
      },
    };
    act(() => setHarnessSession!(invalid));
    expect(isSessionPersistable(harnessSession!)).toBe(false);

    const projectSession = createEmptySession(
      { name: "Imported.pdf", size: 3, lastModified: 2 },
      1,
    );
    const projectFile = new File(
      [await createProjectFile(projectSession, new Blob(["pdf"], { type: "application/pdf" }))],
      "imported.planmeasure",
      { type: "application/octet-stream" },
    );
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(projectFile, { status: 200 })),
    );

    await act(async () => {
      await lifecycle!.chooseFile(new File(["other"], "Other.pdf", { type: "application/pdf" }));
      await lifecycle!.importProject(projectFile);
      await lifecycle!.openSampleProject();
      await lifecycle!.closeProject();
    });

    expect(harnessSession).toBe(invalid);
    expect(lifecycleErrors).toEqual([
      "Repair this project before opening another one. Your unsaved changes have been kept.",
      "Repair this project before opening another one. Your unsaved changes have been kept.",
      "Repair this project before opening another one. Your unsaved changes have been kept.",
      "Repair this project before opening another one. Your unsaved changes have been kept.",
    ]);
  });

  it("destroys superseded or unmounted pending PDF loads without late saves", async () => {
    // 1. Unmount mid-load
    const destroyUnmounted = vi.fn(async () => undefined);
    let resolveUnmounted!: (value: LoadedPdf) => void;
    const loadSpy = vi.spyOn(pdfService, "loadPdf").mockImplementationOnce(
      () =>
        new Promise<LoadedPdf>((resolve) => {
          resolveUnmounted = resolve;
        }),
    );
    const replaceSpy = vi.spyOn(persistenceService, "replaceSavedSession");

    await renderLifecycleHarness();
    let inFlight!: Promise<void>;
    act(() => {
      inFlight = lifecycle!.chooseFile(new File(["a"], "Pending.pdf", { type: "application/pdf" }));
    });
    await flushUntil(() => Boolean(resolveUnmounted));

    act(() => root?.unmount());
    root = null;
    await act(async () => {
      resolveUnmounted({
        document: { numPages: 1 } as LoadedPdf["document"],
        loadingTask: { destroy: destroyUnmounted } as unknown as LoadedPdf["loadingTask"],
        pageLabels: null,
      });
      await inFlight;
    });
    expect(destroyUnmounted).toHaveBeenCalledOnce();
    expect(replaceSpy).not.toHaveBeenCalled();

    // 2. Newer PDF load finishes before older PDF load
    await resetPersistenceForTests();
    loadSpy.mockReset();
    replaceSpy.mockClear();

    const destroyOld = vi.fn(async () => undefined);
    const destroyNew = vi.fn(async () => undefined);
    let resolveOld!: (value: LoadedPdf) => void;
    loadSpy
      .mockImplementationOnce(
        () =>
          new Promise<LoadedPdf>((resolve) => {
            resolveOld = resolve;
          }),
      )
      .mockImplementationOnce(async () => ({
        document: { numPages: 1 } as LoadedPdf["document"],
        loadingTask: { destroy: destroyNew } as unknown as LoadedPdf["loadingTask"],
        pageLabels: null,
      }));

    await renderLifecycleHarness();
    let oldLoad!: Promise<void>;
    act(() => {
      oldLoad = lifecycle!.chooseFile(new File(["old"], "Old.pdf", { type: "application/pdf" }));
    });
    await flushUntil(() => Boolean(resolveOld));

    await act(async () => {
      await lifecycle!.chooseFile(new File(["new"], "New.pdf", { type: "application/pdf" }));
    });
    expect(harnessSession?.pdf.name).toBe("New.pdf");

    await act(async () => {
      resolveOld({
        document: { numPages: 1 } as LoadedPdf["document"],
        loadingTask: { destroy: destroyOld } as unknown as LoadedPdf["loadingTask"],
        pageLabels: null,
      });
      await oldLoad;
    });

    expect(destroyOld).toHaveBeenCalledOnce();
    expect(destroyNew).not.toHaveBeenCalled();
    expect(harnessSession?.pdf.name).toBe("New.pdf");
    expect(replaceSpy).toHaveBeenCalledOnce();
    expect((await loadSavedSession())?.session.pdf.name).toBe("New.pdf");
  });

  it("handles discardUnsavedProject confirmation for importProject and openSampleProject, including edits while open", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(persistenceService, "loadSavedSession").mockRejectedValueOnce(
      new DOMException("Unreadable", "SecurityError"),
    );
    await renderLifecycleHarness();
    act(() => lifecycle!.continueWithoutRecovery());
    await act(async () => {
      await lifecycle!.chooseFile(new File(["mem"], "Memory.pdf", { type: "application/pdf" }));
    });
    expect(lifecycle!.hasUnsavedMemoryProject()).toBe(true);

    const importedSession = createEmptySession({ name: "Import.pdf", size: 3, lastModified: 2 }, 1);
    const importBlob = await createProjectFile(
      importedSession,
      new Blob(["imp"], { type: "application/pdf" }),
    );
    const importFile = new File([importBlob], "import.planmeasure", {
      type: "application/octet-stream",
    });

    await act(async () => {
      await lifecycle!.importProject(importFile);
    });
    expect(replacementPromptPayload?.discardUnsavedProject).toBe(true);
    act(() =>
      lifecycle!.cancelPdfReplacement({
        type: "replacePdf",
        payload: replacementPromptPayload!,
      }),
    );
    expect(harnessSession?.pdf.name).toBe("Memory.pdf");

    const sampleSession = createEmptySession({ name: "Sample.pdf", size: 3, lastModified: 3 }, 1);
    const sampleBlob = await createProjectFile(
      sampleSession,
      new Blob(["smp"], { type: "application/pdf" }),
    );
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        blob: async () => sampleBlob,
      }),
    );

    await act(async () => {
      await lifecycle!.openSampleProject();
    });
    expect(replacementPromptPayload?.fileName).toBe("Sample.pdf");
    expect(replacementPromptPayload?.discardUnsavedProject).toBe(true);

    // Edit in-memory project while confirmation dialog is open: first confirm re-prompts so the new edit is not silently lost.
    const promptsBeforeEditConfirm = replacementPromptCount;
    act(() =>
      setHarnessSession!({
        ...harnessSession!,
        settings: { ...harnessSession!.settings, showLabels: false },
      }),
    );
    const confirmPayload = replacementPromptPayload!;
    act(() =>
      lifecycle!.confirmPdfReplacement({
        type: "replacePdf",
        payload: confirmPayload,
      }),
    );
    await flushUntil(() => replacementPromptCount === promptsBeforeEditConfirm + 1);
    expect(harnessSession?.pdf.name).toBe("Memory.pdf");

    // Second confirmation with the refreshed prompt discards the edited memory project.
    const refreshedPayload = replacementPromptPayload!;
    act(() =>
      lifecycle!.confirmPdfReplacement({
        type: "replacePdf",
        payload: refreshedPayload,
      }),
    );
    await flushUntil(() => harnessSession?.pdf.name === "Sample.pdf");
    expect(harnessSession?.pdf.name).toBe("Sample.pdf");
  });

  it("handles page-count mismatch, PDF snapshot failure, wrong IDs, list failure, and StrictMode", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await renderLifecycleHarness();

    // 1. Page-count mismatch on import destroys loaded PDF and reports error.
    const mismatchSession = createEmptySession(
      { name: "Mismatch.pdf", size: 3, lastModified: 1 },
      1,
    );
    const mismatchFile = new File(
      [await createProjectFile(mismatchSession, new Blob(["pdf"], { type: "application/pdf" }))],
      "mismatch.planmeasure",
      { type: "application/octet-stream" },
    );
    const destroyMismatch = vi.fn(async () => undefined);
    vi.spyOn(pdfService, "loadPdf").mockResolvedValueOnce({
      document: { numPages: 3 } as LoadedPdf["document"],
      loadingTask: { destroy: destroyMismatch } as unknown as LoadedPdf["loadingTask"],
      pageLabels: null,
    });
    await act(async () => {
      await lifecycle!.importProject(mismatchFile);
    });
    expect(latestLifecycleError).toBe("The project PDF does not match its saved page count.");
    expect(destroyMismatch).toHaveBeenCalledOnce();

    // 2. Open valid project, then verify wrong replacement pdfId and PDF snapshot failure.
    await act(async () => {
      await lifecycle!.chooseFile(new File(["base"], "Base.pdf", { type: "application/pdf" }));
    });
    act(() => {
      lifecycle!.confirmPdfReplacement({
        type: "replacePdf",
        payload: { pdfId: "wrong-id", fileName: "X.pdf", recoveryProtected: false },
      });
      lifecycle!.cancelPdfReplacement({
        type: "replacePdf",
        payload: { pdfId: "wrong-id", fileName: "X.pdf", recoveryProtected: false },
      });
    });
    expect(harnessSession?.pdf.name).toBe("Base.pdf");

    vi.spyOn(persistenceService, "preparePdfSnapshot").mockRejectedValueOnce(
      new Error("Copy failed"),
    );
    await act(async () => {
      await lifecycle!.chooseFile(new File(["next"], "Next.pdf", { type: "application/pdf" }));
    });
    expect(latestLifecycleError).toBe("The PDF could not be opened. Try another file.");
    expect(harnessSession?.pdf.name).toBe("Base.pdf");

    // 3. Export a non-open saved project, unknown projectId in discardProject, and refreshSavedProjects failure.
    const otherSession = createEmptySession({ name: "Other.pdf", size: 3, lastModified: 2 }, 1);
    await replaceSavedSession(
      otherSession,
      new Blob(["oth"], { type: "application/pdf" }),
      (await loadSavedSession())!.revision,
      "other-project",
    );
    const downloads: Blob[] = [];
    vi.stubGlobal(
      "URL",
      Object.assign(class extends URL {}, {
        createObjectURL: (blob: Blob) => {
          downloads.push(blob);
          return "blob:other-project";
        },
        revokeObjectURL: vi.fn(),
      }),
    );
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    await act(async () => {
      await lifecycle!.exportProject("other-project");
    });
    expect(downloads).toHaveLength(1);
    expect((await readProjectFile(downloads[0]!)).session.pdf.name).toBe("Other.pdf");

    await act(async () => {
      await lifecycle!.discardProject("non-existent-id");
    });
    expect(latestLifecycleError).toBe("The project could not be discarded.");

    vi.spyOn(persistenceService, "listSavedProjects").mockRejectedValueOnce(
      new Error("List failed"),
    );
    await expect(lifecycle!.refreshSavedProjects()).rejects.toThrow("List failed");

    // 4. Mount inside React StrictMode cleanly.
    act(() => root?.unmount());
    container?.remove();
    await resetPersistenceForTests();
    lifecycle = null;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    const publish = (
      currentLifecycle: ReturnType<typeof usePdfSessionLifecycle>,
      updateSession: (session: CurrentSession) => void,
    ) => {
      lifecycle = currentLifecycle;
      setHarnessSession = updateSession;
    };
    await act(async () => {
      root!.render(
        createElement(
          StrictMode,
          null,
          createElement(LifecycleHarness, { publish, recoveredStartupWorkspace: "scales" }),
        ),
      );
    });
    await flushUntil(() => Boolean(lifecycle?.recoveryChecked));
    await act(async () => {
      await lifecycle!.chooseFile(new File(["strict"], "Strict.pdf", { type: "application/pdf" }));
    });
    expect(harnessSession?.pdf.name).toBe("Strict.pdf");
  });
});
