import { PROJECT_FILE_EXTENSIONS } from "../services/projectFileExtensions";
import {
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { MODULE_RELOAD_REQUIRED, retryableImport } from "./retryableImport";
import { recoverableLazy } from "./recoverableLazy";
import { afterPageLoad, preloadWhenIdle } from "./idlePreload";
import type { AppUpdate } from "./serviceWorkerRegistration";
import { loadViewerModule } from "./viewerModule";
import { preloadViewerDock } from "./ViewerDockContainer";
import { preloadSettingsDialog } from "./SettingsButton";
import { preloadPageBrowser } from "./ViewerShell";
import { AppProvider, useAppState } from "./state";
import { SessionProvider, useSessionState } from "./sessionState";
import { WorkspaceProvider, useWorkspaceState } from "./workspaceState";
import { OverlayProvider, useOverlayState } from "./overlayState";
import { OverlayHost } from "./OverlayHost";
import { PasswordPromptHost } from "./PdfPasswordPromptHost";
import { AppShell, LoadingOverlay } from "./AppShell";
import { SaveStatusIndicator } from "./SaveStatusIndicator";
import { EmptyWorkspaceState, WorkspaceShell } from "./WorkspaceShell";
import { WorkspacePanel } from "./WorkspacePanel";
import { CalibrateShortcut } from "./CalibrateShortcut";
import { ThemeShortcut } from "./ThemeShortcut";
import { useShortcutsNotice } from "./useShortcutsNotice";
import { preloadPdfRuntime, usePdfSessionLifecycle } from "./usePdfSessionLifecycle";
import { usePdfPageLabels } from "./usePdfPageLabels";
import { useFileDropZone } from "./useFileDropZone";
import { useAppPreferenceSetters } from "./useAppPreferenceSetters";
import { setSelectedCountItem } from "../features/measurements/countItemFocus";
import { useMeasurementShortcuts } from "./useMeasurementShortcuts";
import { useAppShortcuts } from "./useAppShortcuts";
import { useCalibrationActions } from "./useCalibrationActions";
import { Modal } from "../components/Modal";
import { Button, ConfirmationDialog } from "../components/ui";
import type { MeasurementDeleteRequest } from "../features/measurements/MeasurementPanel";
import type { AuthoringCapability } from "../features/viewer/AuthoringCapability";
import { confirmCalibration, selectCalibrationReference } from "./calibrationFlow";
import type { AreaMeasurementType, LogicalPageBounds } from "../types/domain";
import { isBlockingOverlayOpen, useShortcutHandlers } from "../utils/shortcuts/dispatcher";
import {
  defaultCalibrationName,
  findPageCalibration,
  getActiveCalibration,
  isValidCalibrationReferenceEdit,
} from "../utils/calibration";
import {
  canDuplicateMeasurement,
  isMeasurementClipboardActionBlocked,
  pasteMeasurementsClipboard,
  registerMeasurementClipboardInvalidation,
} from "./measurementClipboard";
import { isAlignedXyReference, isAreaMeasurement, isAreaMeasurementType } from "../utils/geometry";
import { readClassificationDeleteConfirmationPreference } from "./classificationDeletePreference";
import { readMeasurementDeleteConfirmationPreference } from "./measurementDeletePreference";
import { readScaleDeleteConfirmationPreference } from "./scaleDeletePreference";
import { readRecoveredPlanStartupWorkspacePreference } from "./recoveredPlanStartupPreference";
import { readKeyboardAuthoringPreference } from "./keyboardAuthoringPreference";
import { createScaleCheckStore } from "../features/calibration/scaleCheckState";
import {
  calibrationReferenceEditPreview,
  getAddCountItemsDisabledReason,
  getMeasurementToolDisabledReason,
  getPrecisionAuthoringDisabledReason,
  getPreviewPage,
  getPreviewPages,
  getSelectedMeasurement,
  getSelectedMeasurements,
  getToolAvailability,
} from "./appDerivations";
import styles from "./App.module.css";

const PdfViewer = recoverableLazy(
  // The dock ships in the viewer chunk: resolving both means it mounts without suspending.
  () =>
    Promise.all([loadViewerModule(), preloadViewerDock()]).then(([module]) => ({
      default: module.PdfViewer,
    })),
  "viewer",
);

const loadToolRail = retryableImport(() => import("./ToolRail"));
const ToolRail = recoverableLazy(
  () => loadToolRail().then((module) => ({ default: module.ToolRail })),
  "tool rail",
);

const loadContextToolbar = retryableImport(() => import("./ContextToolbar"));
const ContextToolbar = recoverableLazy(
  () => loadContextToolbar().then((module) => ({ default: module.ContextToolbar })),
  "toolbar",
);

const loadScaleCheck = retryableImport(() => import("../features/calibration/ScaleCheckPanel"));
const ScaleCheckPanel = recoverableLazy(
  () => loadScaleCheck().then((module) => ({ default: module.ScaleCheckPanel })),
  "scale check",
  "direct",
);

const loadMeasurementPanel = retryableImport(
  () => import("../features/measurements/MeasurementPanel"),
);
const MeasurementPanel = recoverableLazy(
  () => loadMeasurementPanel().then((module) => ({ default: module.MeasurementPanel })),
  "measurements",
);

const loadScalesWorkspace = retryableImport(
  () => import("../features/calibration/ScalesWorkspace"),
);
const ScalesWorkspace = recoverableLazy(
  () => loadScalesWorkspace().then((module) => ({ default: module.ScalesWorkspace })),
  "scales",
  "direct",
);

const loadTakeoff = retryableImport(() => import("../features/measurements/TakeoffWorkspace"));
const TakeoffWorkspace = recoverableLazy(
  () => loadTakeoff().then((module) => ({ default: module.TakeoffWorkspace })),
  "takeoff",
  "direct",
);

const loadMeasurementDetails = retryableImport(
  () => import("../features/measurements/MeasurementDetails"),
);
const MeasurementDetails = recoverableLazy(
  () => loadMeasurementDetails().then((module) => ({ default: module.MeasurementDetails })),
  "measurement details",
  "direct",
);

const loadProjectLibrary = retryableImport(() => import("./ProjectLibraryDialog"));
const ProjectLibraryDialog = recoverableLazy(
  () => loadProjectLibrary().then((module) => ({ default: module.ProjectLibraryDialog })),
  "project library",
  "direct",
);

const TakeoffClassificationsDialog = recoverableLazy(
  retryableImport(() => import("./TakeoffClassificationsDialog")),
  "Takeoff & Classifications",
  "direct",
);

const loadCalibrationDialog = retryableImport(
  () => import("../features/calibration/CalibrationDialog"),
);
const CalibrationDialog = recoverableLazy(
  () => loadCalibrationDialog().then((module) => ({ default: module.CalibrationDialog })),
  "scale dialog",
  "direct",
);

const loadViewerContextMenu = retryableImport(() => import("../features/viewer/ViewerContextMenu"));
const ViewerContextMenuLayer = recoverableLazy(
  () => loadViewerContextMenu().then((module) => ({ default: module.ViewerContextMenuLayer })),
  "context menu",
  "direct",
);

const editorPreloads = [
  PdfViewer.preload,
  ToolRail.preload,
  MeasurementPanel.preload,
  ContextToolbar.preload,
];

function prepareEditorAfterFirstPage(canPrepareDialog: () => boolean) {
  if (import.meta.env.MODE === "test") return;
  return preloadWhenIdle([
    preloadPageBrowser,
    MeasurementDetails.preload,
    () => loadMeasurementPanel().then((module) => module.preloadMeasurementFilters()),
    CalibrationDialog.preload,
    async () => {
      // Keep these larger dialogs behind the first raster and common controls,
      // and yield to any new foreground raster.
      if (canPrepareDialog()) await TakeoffClassificationsDialog.preload();
    },
    async () => {
      if (canPrepareDialog()) await loadExportDialog();
    },
  ]);
}

const loadExportDialog = retryableImport(() => import("../features/export/ExportDialog"));

type ExportDialogComponent = typeof import("../features/export/ExportDialog").ExportDialog;
type CalibrationInputUnit =
  import("../features/calibration/CalibrationDialog").CalibrationInputUnit;

export function App() {
  return (
    <AppProvider>
      <SessionProvider>
        <WorkspaceProvider>
          <OverlayProvider>
            <PlanispanApp />
          </OverlayProvider>
        </WorkspaceProvider>
      </SessionProvider>
    </AppProvider>
  );
}

function PlanispanApp() {
  const { state: appState, setError, clearError, dismissError } = useAppState();
  const {
    session,
    canUndo,
    canRedo,
    undo,
    redo,
    loadSession,
    clearSession,
    updatePage,
    addCalibration,
    recalibrateCalibration,
    renameCalibration,
    deleteCalibration,
    updateCalibration,
    pasteMeasurements,
    setPolygonCutouts,
    moveCountItem,
    removeCountItem,
    renameCountItem,
    renameMeasurement,
    setMeasurementNote,
    setMeasurementColor,
    setMeasurementLabelOffset,
    setMeasurementVisibility,
    deleteMeasurement,
    editMeasurements,
    addClassificationDimension,
    applyClassificationTemplate,
    setClassificationValueRates,
    renameClassificationDimension,
    deleteClassificationDimension,
    archiveClassificationDimension,
    restoreClassificationDimension,
    addClassificationValue,
    renameClassificationValue,
    deleteClassificationValue,
    archiveClassificationValue,
    restoreClassificationValue,
    assignClassificationValue,
    removeClassificationValue,
    updateSettings,
    getUndoHistory,
    restoreUndoHistory,
  } = useSessionState();
  const {
    requestDeleteClassification,
    requestReplacePdf,
    closeDialog,
    requestRecalibration: openRecalibrationConfirmation,
    requestSetScaleRatio: openSetScaleRatioConfirmation,
    requestSaveCalibrationReferenceEdit: openCalibrationReferenceEditConfirmation,
    requestDeleteMeasurement: openDeleteMeasurementConfirmation,
    requestDeleteScale: openDeleteScaleConfirmation,
    closeConfirmation,
    closeAllOverlays,
  } = useOverlayState();
  const {
    activeTool,
    draft,
    selectedMeasurementId,
    selectedMeasurementIds,
    measurementClipboard,
    calibrationFlow,
    calibrationCandidate,
    calibrationReferenceEdit,
    workspaceModule,
    measurementDetailsOpen,
    workspaceVersion,
    resetWorkspace,
    pageChanged,
    chooseTool: chooseWorkspaceTool,
    selectMeasurement: selectWorkspaceMeasurement,
    selectMeasurements: selectWorkspaceMeasurements,
    clearSelection,
    reconcileSelection,
    copyMeasurements,
    copyScale,
    clearMeasurementClipboard,
    startDraft,
    clearDraft,
    startCalibration,
    updateCalibrationCandidate,
    advanceCalibrationStep,
    cancelCalibration: cancelWorkspaceCalibration,
    completeCalibration,
    startReferenceEdit,
    updateReferenceEdit,
    cancelReferenceEdit,
    confirmReferenceEdit,
    openMeasurementDetails,
    closeMeasurementDetails,
    setWorkspaceModule,
  } = useWorkspaceState();
  const [scaleCheckStore] = useState(createScaleCheckStore);
  const [scaleCheckLoaded, setScaleCheckLoaded] = useState(false);
  useLayoutEffect(() => {
    const check = scaleCheckStore.getSnapshot();
    if (!check) return;
    const page = session?.pages[session.currentPage];
    const valid =
      page &&
      check.pageNumber === page.pageNumber &&
      check.activeCalibrationId === page.activeCalibrationId &&
      check.workspaceVersion === workspaceVersion &&
      page.calibrations.includes(check.calibration);
    if (!valid || (!check.points && activeTool !== "calibrate")) {
      scaleCheckStore.clear();
      if (activeTool === "calibrate" && !calibrationFlow && !calibrationReferenceEdit) {
        clearDraft();
        chooseWorkspaceTool("select");
      }
    }
  }, [
    session,
    workspaceVersion,
    activeTool,
    calibrationFlow,
    calibrationReferenceEdit,
    clearDraft,
    chooseWorkspaceTool,
    scaleCheckStore,
  ]);
  useEffect(() => {
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape" || !scaleCheckStore.getSnapshot()) return;
      scaleCheckStore.clear();
      clearDraft();
      chooseWorkspaceTool("select");
    }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [scaleCheckStore, clearDraft, chooseWorkspaceTool]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const projectFileInputRef = useRef<HTMLInputElement>(null);
  const applicationCopyRef = useRef(false);
  const activeMeasurementEditIdRef = useRef<string | null>(null);
  const viewerPageZoomRef = useRef<{ pageNumber: number; zoom: number } | null>(null);
  const [activeMeasurementEditId, setActiveMeasurementEditId] = useState<string | null>(null);
  // Session-only: the Y step and later scales open on the unit last confirmed.
  const [calibrationUnit, setCalibrationUnit] = useState<CalibrationInputUnit>("m");
  const [exportDialogOpen, setExportDialogOpen] = useState(false);
  const [review, setReview] = useState({ version: -1, request: 0 });
  const reviewRequest = review.version === workspaceVersion ? review.request : 0;
  const [ExportDialog, setExportDialog] = useState<ExportDialogComponent | null>(null);
  const classificationRates = session?.classificationRates;
  // The currency can only be cleared while no price depends on it.
  const projectHasPrices = useMemo(
    () => classificationRates?.some((entry) => entry.price !== null) ?? false,
    [classificationRates],
  );
  const openExportDialog = useCallback(() => {
    if (ExportDialog) {
      setExportDialogOpen(true);
      return;
    }
    // Load on demand before mounting: a new Suspense fallback would delay its
    // first successful commit even when this small chunk is already downloaded.
    void loadExportDialog().then(
      ({ ExportDialog: component }) => {
        setExportDialog(() => component);
        setExportDialogOpen(true);
      },
      (error) => {
        setError(
          `Could not load export. ${
            error instanceof Error && error.message === MODULE_RELOAD_REQUIRED
              ? "Reload the page"
              : "Check your connection and click Export"
          } to try again.`,
        );
      },
    );
  }, [ExportDialog, setError]);
  const [projectLibraryOpen, setProjectLibraryOpen] = useState(false);
  const [studioLaunch, setStudioLaunch] = useState<{
    tab: "takeoff" | "classifications" | "templates";
    dimensionId?: string | null;
  } | null>(null);
  const [pendingDiscardProjectId, setPendingDiscardProjectId] = useState<string | null>(null);
  const [confirmingCloseProject, setConfirmingCloseProject] = useState(false);
  const [keyboardAuthoringEnabled, setKeyboardAuthoringEnabledState] = useState(
    readKeyboardAuthoringPreference,
  );
  const [confirmMeasurementDeletion, setConfirmMeasurementDeletionState] = useState(
    readMeasurementDeleteConfirmationPreference,
  );
  const [confirmValueDeletion, setConfirmValueDeletionState] = useState(() =>
    readClassificationDeleteConfirmationPreference("value"),
  );
  const [confirmDimensionDeletion, setConfirmDimensionDeletionState] = useState(() =>
    readClassificationDeleteConfirmationPreference("dimension"),
  );
  const [confirmScaleDeletion, setConfirmScaleDeletionState] = useState(
    readScaleDeleteConfirmationPreference,
  );
  const [recoveredPlanStartupWorkspace, setRecoveredPlanStartupWorkspaceState] = useState(
    readRecoveredPlanStartupWorkspacePreference,
  );
  const [authoringCapability, setAuthoringCapability] = useState<AuthoringCapability | null>(null);
  const authoringCapabilityRef = useRef<AuthoringCapability | null>(null);
  const handleAuthoringCapabilityChange = useCallback((capability: AuthoringCapability) => {
    authoringCapabilityRef.current = capability;
    setAuthoringCapability(capability);
  }, []);
  const [viewerPageBounds, setViewerPageBounds] = useState<{
    pageNumber: number;
    bounds: LogicalPageBounds;
  } | null>(null);

  useShortcutHandlers((action, event) => {
    if (action !== "edit.undo" && action !== "edit.redo") return false;
    if (isBlockingOverlayOpen()) return false;
    event.preventDefault();
    if (action === "edit.redo") redo();
    else undo();
    return true;
  });

  const focusViewer = useCallback(() => {
    window.requestAnimationFrame(() => {
      document
        .querySelector<HTMLElement>("[data-dialog-focus-fallback]")
        ?.focus({ preventScroll: true });
    });
  }, []);

  const focusMeasurementRow = useCallback((measurementId: string) => {
    window.requestAnimationFrame(() => {
      const row = Array.from(
        document.querySelectorAll<HTMLElement>(
          '[data-measurement-id][data-measurement-control="selection"]',
        ),
      ).find(
        (candidate) =>
          candidate.dataset.measurementId === measurementId && !candidate.closest("[hidden]"),
      );
      if (row && !row.closest("[hidden]")) {
        row.focus({ preventScroll: true });
        if (document.activeElement === row) return;
      }
      document
        .querySelector<HTMLElement>("[data-dialog-focus-fallback]")
        ?.focus({ preventScroll: true });
    });
  }, []);

  const focusMeasurementDetails = useCallback(() => {
    // The panel is a lazy chunk, normally fetched while idle; wait for it if it is not here yet.
    void MeasurementDetails.preload().then(
      () => {
        window.requestAnimationFrame(() => {
          document
            .querySelector<HTMLElement>("[data-measurement-details-back]")
            ?.focus({ preventScroll: true });
        });
      },
      () => undefined,
    );
  }, []);

  const [confirmAutosaveReload, setConfirmAutosaveReload] = useState(false);

  const {
    activePdf,
    savedProjects,
    activeProjectId,
    linkedFileName,
    recoveryChecked,
    recoveryIssue,
    confirmDiscardRecovery,
    loading,
    projectOperationPending,
    saveStatusStore,
    autosaveWarning,
    tabWarningVisible,
    autosaveUnavailable,
    autosaveFailed,
    canRetryAutosave,
    retryAutosave,
    chooseFile,
    importProject,
    openSampleProject,
    exportProject,
    openProject,
    hasUnsavedMemoryProject,
    canReloadForUpdate,
    refreshSavedProjects,
    discardRecovery,
    discardProject,
    closeProject,
    continueWithoutRecovery,
    showDiscardRecoveryConfirmation,
    hideDiscardRecoveryConfirmation,
    dismissAutosaveWarning,
    confirmPdfReplacement,
    cancelPdfReplacement,
  } = usePdfSessionLifecycle({
    session,
    loadSession,
    clearSession,
    getUndoHistory,
    restoreUndoHistory,
    resetWorkspace,
    recoveredStartupWorkspace: recoveredPlanStartupWorkspace,
    cancelWorkspaceCalibration,
    cancelReferenceEdit,
    requestReplacePdf,
    closeDialog,
    closeConfirmation,
    closeAllOverlays,
    setError,
  });
  const [update, setUpdate] = useState<AppUpdate | null>(null);
  useEffect(() => {
    if (import.meta.env.MODE !== "production") return;
    const controller = new AbortController();
    afterPageLoad(() =>
      preloadWhenIdle([
        () =>
          import("./serviceWorkerRegistration").then(({ registerServiceWorker }) =>
            registerServiceWorker(setUpdate, controller.signal),
          ),
      ]),
    );
    return () => controller.abort();
  }, []);
  const shortcutsNotice = useShortcutsNotice({
    recoveryChecked,
    quiet: recoveryChecked && !recoveryIssue && !loading,
    hasSavedProjects: savedProjects.length > 0,
  });

  const { labels: sourcePageLabels, pending: sourcePageLabelsPending } =
    usePdfPageLabels(activePdf);

  const planOpen = Boolean(activePdf);
  useEffect(() => {
    // The start screen also offers settings and the project library, so fetch them first; then
    // the viewer and PDF.js, so opening a plan neither downloads them nor shows a loading state.
    if (import.meta.env.MODE === "test" || loading || planOpen) return;
    return preloadWhenIdle([
      ProjectLibraryDialog.preload,
      preloadSettingsDialog,
      ...editorPreloads,
      preloadPdfRuntime,
    ]);
  }, [loading, planOpen]);

  const {
    setKeyboardAuthoringEnabled,
    setConfirmMeasurementDeletion,
    setConfirmValueDeletion,
    setConfirmDimensionDeletion,
    setConfirmScaleDeletion,
    setRecoveredPlanStartupWorkspace,
  } = useAppPreferenceSetters({
    setKeyboardAuthoringEnabledState,
    setConfirmMeasurementDeletionState,
    setConfirmValueDeletionState,
    setConfirmDimensionDeletionState,
    setConfirmScaleDeletionState,
    setRecoveredPlanStartupWorkspaceState,
  });

  const performMeasurementDelete = useCallback(
    (request: MeasurementDeleteRequest) => {
      const page = session?.pages[request.pageNumber];
      const measurement = page?.measurements.find(
        (candidate) => candidate.id === request.measurementId,
      );
      if (!session || session.currentPage !== request.pageNumber || !page || !measurement) return;
      deleteMeasurement(page.pageNumber, measurement.id);
      if (selectedMeasurementId === measurement.id) clearSelection();
      focusViewer();
    },
    [clearSelection, deleteMeasurement, focusViewer, selectedMeasurementId, session],
  );

  const requestMeasurementDelete = useCallback(
    (request: MeasurementDeleteRequest) => {
      const page = session?.pages[request.pageNumber];
      const measurement = page?.measurements.find(
        (candidate) => candidate.id === request.measurementId,
      );
      if (!page || !measurement) return;
      if (!confirmMeasurementDeletion) {
        performMeasurementDelete({
          pageNumber: page.pageNumber,
          measurementId: measurement.id,
          measurementName: measurement.name,
        });
        return;
      }
      openDeleteMeasurementConfirmation({
        pageNumber: page.pageNumber,
        measurementId: measurement.id,
        measurementName: measurement.name,
      });
    },
    [
      confirmMeasurementDeletion,
      openDeleteMeasurementConfirmation,
      performMeasurementDelete,
      session,
    ],
  );

  // Give PDF.js the network first on a cold open. Starting all the editor's
  // imports at once competes with the runtime that kicks off the PDF worker.
  // The editor can still load while that worker starts and parses the plan.
  useEffect(() => {
    if (!loading || activePdf) return;
    let cancelled = false;
    const preloadEditor = () => {
      if (cancelled) return;
      for (const preload of editorPreloads) void preload().catch(() => undefined);
    };
    void preloadPdfRuntime().then(preloadEditor, preloadEditor);
    return () => {
      cancelled = true;
    };
  }, [loading, activePdf]);

  const sampleLinkHandledRef = useRef(false);
  useEffect(() => {
    if (sampleLinkHandledRef.current || !recoveryChecked || loading || projectOperationPending)
      return;
    sampleLinkHandledRef.current = true;
    const params = new URLSearchParams(window.location.search);
    if (params.get("sample") !== "1") return;
    params.delete("sample");
    const query = params.toString();
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`,
    );
    if (!session && !recoveryIssue) void openSampleProject();
  }, [
    recoveryChecked,
    loading,
    projectOperationPending,
    session,
    recoveryIssue,
    openSampleProject,
  ]);

  useEffect(() => {
    reconcileSelection(
      Object.values(session?.pages ?? {}).flatMap((page) =>
        page.measurements.map((measurement) => measurement.id),
      ),
    );
  }, [session?.pages, reconcileSelection]);

  const requestSelectedMeasurementsDelete = useCallback(() => {
    if (!session || selectedMeasurementIds.length === 0) return;
    const payload = {
      measurementIds: [...selectedMeasurementIds],
    };
    if (confirmMeasurementDeletion) openDeleteMeasurementConfirmation(payload);
    else if (
      editMeasurements({
        measurementIds: payload.measurementIds,
        operation: { type: "delete" },
      })
    )
      clearSelection();
  }, [
    session,
    selectedMeasurementIds,
    confirmMeasurementDeletion,
    openDeleteMeasurementConfirmation,
    editMeasurements,
    clearSelection,
  ]);

  const setGroupVisibility = useCallback(
    (measurementIds: string[], visible: boolean) => {
      editMeasurements({ measurementIds, operation: { type: "visibility", visible } });
    },
    [editMeasurements],
  );

  const selectMeasurementFromPanel = useCallback(
    (pageNumber: number, measurementId: string, additive = false) => {
      if (!additive && session?.currentPage !== pageNumber) {
        if (
          draft ||
          calibrationFlow ||
          calibrationCandidate ||
          calibrationReferenceEdit ||
          activeMeasurementEditIdRef.current !== null
        ) {
          setError(
            "Finish or cancel the current measurement or scale workflow before switching pages.",
          );
          return;
        }
        scaleCheckStore.clear();
        pageChanged();
        updatePage(pageNumber);
      }
      // Re-selecting the same count is a no-op in the workspace, but leaves item mode.
      setSelectedCountItem(null);
      selectWorkspaceMeasurement(measurementId, additive);
      clearError();
    },
    [
      calibrationCandidate,
      calibrationFlow,
      calibrationReferenceEdit,
      clearError,
      draft,
      pageChanged,
      selectWorkspaceMeasurement,
      session?.currentPage,
      scaleCheckStore,
      setError,
      updatePage,
    ],
  );

  const handlePageChange = useCallback(
    (pageNumber: number) => {
      scaleCheckStore.clear();
      pageChanged();
      closeConfirmation();
      clearError();
      updatePage(pageNumber);
    },
    [clearError, closeConfirmation, pageChanged, updatePage, scaleCheckStore],
  );

  const handleViewerPageBoundsChange = useCallback(
    (pageNumber: number, bounds: LogicalPageBounds | null) => {
      setViewerPageBounds((current) =>
        bounds ? { pageNumber, bounds } : current?.pageNumber === pageNumber ? null : current,
      );
    },
    [],
  );

  const handleMeasurementEditActiveChange = useCallback(
    (measurementId: string, active: boolean) => {
      if (active) {
        activeMeasurementEditIdRef.current = measurementId;
        setActiveMeasurementEditId(measurementId);
        return;
      }
      if (activeMeasurementEditIdRef.current !== measurementId) return;
      activeMeasurementEditIdRef.current = null;
      setActiveMeasurementEditId(null);
    },
    [],
  );

  const handleViewerViewZoomChange = useCallback((pageNumber: number, zoom: number | null) => {
    if (zoom !== null) {
      viewerPageZoomRef.current = { pageNumber, zoom };
      return;
    }
    if (viewerPageZoomRef.current?.pageNumber === pageNumber) {
      viewerPageZoomRef.current = null;
    }
  }, []);

  useMeasurementShortcuts({
    copyMeasurements,
    calibrationCandidate,
    calibrationFlow,
    calibrationReferenceEdit,
    draft,
    measurementClipboard,
    pasteMeasurements,
    requestMeasurementDelete,
    requestSelectedMeasurementsDelete,
    selectWorkspaceMeasurements,
    selectedMeasurementId,
    selectedMeasurementIds,
    session,
    setError,
    viewerPageBounds,
    activeMeasurementEditIdRef,
    viewerPageZoomRef,
    applicationCopyRef,
  });

  const openProjectLibrary = () => {
    setProjectLibraryOpen(true);
    void refreshSavedProjects();
  };
  useAppShortcuts({
    hasProject: Boolean(session),
    workspaceModule,
    openExportDialog,
    openProjectLibrary,
    openClassifications: () => setStudioLaunch({ tab: "classifications" }),
    setWorkspaceModule,
  });

  useEffect(() => {
    return registerMeasurementClipboardInvalidation({
      documentTarget: document,
      windowTarget: window,
      applicationCopyInProgress: () => applicationCopyRef.current,
      clearClipboard: clearMeasurementClipboard,
    });
  }, [clearMeasurementClipboard]);

  const { dragActive, handleDragEnter, handleDragOver, handleDragLeave, handleDrop } =
    useFileDropZone(chooseFile, importProject);

  const currentPage = session?.pages[session.currentPage];
  const calibrationCandidatePage = calibrationCandidate
    ? (session?.pages[calibrationCandidate.pageNumber] ?? null)
    : null;
  const calibrationCandidateTarget =
    calibrationCandidatePage && calibrationCandidate?.calibrationId
      ? findPageCalibration(calibrationCandidatePage, calibrationCandidate.calibrationId)
      : null;
  const calibrationReferencePreview = calibrationReferenceEdit
    ? calibrationReferenceEditPreview(session, calibrationReferenceEdit)
    : null;
  const calibrationReferenceEditIsValid = Boolean(
    calibrationReferencePreview &&
    calibrationReferenceEdit &&
    isValidCalibrationReferenceEdit(
      calibrationReferencePreview,
      calibrationReferenceEdit.reference,
    ),
  );
  const previewPage = getPreviewPage(
    currentPage,
    calibrationReferenceEdit,
    calibrationReferencePreview,
    calibrationReferenceEditIsValid,
  );
  const previewPages = getPreviewPages(session, currentPage, previewPage);
  const activePageCalibration = currentPage ? getActiveCalibration(currentPage) : null;
  const activeCalibration = activePageCalibration;
  const selectedMeasurements = getSelectedMeasurements(session, selectedMeasurementIds);
  const selectedMeasurement = getSelectedMeasurement(currentPage, selectedMeasurementId);
  useEffect(() => {
    if (!measurementDetailsOpen || selectedMeasurement) return;
    closeMeasurementDetails();
    focusViewer();
  }, [closeMeasurementDetails, focusViewer, measurementDetailsOpen, selectedMeasurement]);
  const measurementEditActive = activeMeasurementEditId !== null;
  const summaryExportBlocked = Boolean(
    draft ||
    measurementEditActive ||
    calibrationFlow ||
    calibrationCandidate ||
    calibrationReferenceEdit,
  );
  const openTakeoffMeasurement = useCallback(
    (pageNumber: number, measurementId: string) => {
      if (
        summaryExportBlocked ||
        !session?.pages[pageNumber]?.measurements.some(
          (measurement) => measurement.id === measurementId,
        )
      )
        return;
      chooseWorkspaceTool("select");
      selectMeasurementFromPanel(pageNumber, measurementId);
      openMeasurementDetails();
      focusMeasurementDetails();
    },
    [
      summaryExportBlocked,
      session,
      chooseWorkspaceTool,
      selectMeasurementFromPanel,
      openMeasurementDetails,
      focusMeasurementDetails,
    ],
  );
  const currentPageSelectedMeasurements =
    currentPage?.measurements.filter((measurement) =>
      selectedMeasurementIds.includes(measurement.id),
    ) ?? [];
  const duplicateDisabled =
    !currentPage ||
    currentPageSelectedMeasurements.length === 0 ||
    currentPageSelectedMeasurements.length !== selectedMeasurementIds.length ||
    currentPageSelectedMeasurements.some(
      (measurement) => !canDuplicateMeasurement(currentPage, measurement),
    ) ||
    isMeasurementClipboardActionBlocked("paste-measurement", {
      measurementEditActive,
      draftActive: Boolean(draft),
      calibrationFlowActive: Boolean(calibrationFlow),
      calibrationCandidateActive: Boolean(calibrationCandidate),
      calibrationReferenceEditActive: Boolean(calibrationReferenceEdit),
    });

  function duplicateSelectedMeasurements() {
    if (!currentPage || duplicateDisabled || activeMeasurementEditIdRef.current !== null) return;
    const destinationBounds =
      viewerPageBounds?.pageNumber === currentPage.pageNumber ? viewerPageBounds.bounds : null;
    const destinationZoom =
      viewerPageZoomRef.current?.pageNumber === currentPage.pageNumber
        ? viewerPageZoomRef.current.zoom
        : null;
    pasteMeasurementsClipboard({
      clipboard: {
        sourcePageNumber: currentPage.pageNumber,
        measurement: currentPageSelectedMeasurements[0]!,
        measurements: currentPageSelectedMeasurements,
      },
      pageNumber: currentPage.pageNumber,
      destinationBounds,
      destinationZoom,
      pasteMeasurements,
      selectMeasurements: selectWorkspaceMeasurements,
    });
  }
  const calibrationActionsDisabled = Boolean(calibrationFlow || calibrationReferenceEdit);
  const precisionAuthoringBlocked = authoringCapability?.available !== true;
  const {
    chooseTool,
    cancelCalibration,
    beginNewCalibration,
    addStandardScalePreset,
    addCustomRatioScale,
    setScaleRatio,
    requestRecalibration,
    requestScaleDelete,
    assignClassification,
    beginCalibrationReferenceEdit,
    updateCalibrationReferenceEdit,
    cancelCalibrationReferenceEdit,
    requestCalibrationReferenceEditSave,
    handleOverlayConfirmationConfirm,
  } = useCalibrationActions({
    scaleCheckStore,
    calibrationReferenceEdit,
    calibrationFlow,
    session,
    setError,
    precisionAuthoringBlocked,
    clearDraft,
    selectedMeasurementId,
    chooseWorkspaceTool,
    clearError,
    cancelWorkspaceCalibration,
    focusViewer,
    authoringCapabilityRef,
    startCalibration,
    currentPage,
    viewerPageBounds,
    addCalibration,
    openSetScaleRatioConfirmation,
    recalibrateCalibration,
    openRecalibrationConfirmation,
    removeClassificationValue,
    assignClassificationValue,
    startReferenceEdit,
    closeConfirmation,
    clearSelection,
    updateReferenceEdit,
    cancelReferenceEdit,
    updateCalibration,
    confirmReferenceEdit,
    openCalibrationReferenceEditConfirmation,
    setConfirmDimensionDeletion,
    deleteClassificationDimension,
    setConfirmValueDeletion,
    deleteClassificationValue,
    setConfirmMeasurementDeletion,
    editMeasurements,
    performMeasurementDelete,
    confirmScaleDeletion,
    setConfirmScaleDeletion,
    openDeleteScaleConfirmation,
    deleteCalibration,
  });
  const precisionAuthoringDisabledReason = getPrecisionAuthoringDisabledReason(authoringCapability);
  const primaryToolsLocked = Boolean(calibrationFlow || calibrationReferenceEdit);
  const primaryToolLockReason = calibrationReferenceEdit
    ? "Finish or cancel the scale reference edit first"
    : "Finish or cancel calibration first";
  const canCreateMeasurements =
    Boolean(activeCalibration) && !primaryToolsLocked && !precisionAuthoringBlocked;
  const measurementToolDisabledReason = getMeasurementToolDisabledReason(
    primaryToolsLocked,
    primaryToolLockReason,
    precisionAuthoringBlocked,
    precisionAuthoringDisabledReason,
  );
  const toolAvailability = getToolAvailability(
    primaryToolsLocked,
    primaryToolLockReason,
    canCreateMeasurements,
    measurementToolDisabledReason,
    precisionAuthoringBlocked,
    precisionAuthoringDisabledReason,
  );
  const addCountItemsDisabledReason = getAddCountItemsDisabledReason(
    selectedMeasurement,
    primaryToolsLocked,
    primaryToolLockReason,
    precisionAuthoringBlocked,
    precisionAuthoringDisabledReason,
    measurementEditActive,
  );
  function beginAddingCountItems() {
    if (selectedMeasurement?.type !== "count" || addCountItemsDisabledReason) return;
    selectWorkspaceMeasurement(selectedMeasurement.id);
    closeMeasurementDetails();
    chooseTool("count");
    focusViewer();
  }
  const [cutoutShape, setCutoutShape] = useState<AreaMeasurementType>("polygon");
  const polygonCutoutDisabledReason =
    selectedMeasurement && isAreaMeasurementType(selectedMeasurement.type)
      ? primaryToolsLocked
        ? primaryToolLockReason
        : precisionAuthoringBlocked
          ? precisionAuthoringDisabledReason
          : measurementEditActive
            ? "Finish editing geometry first."
            : !selectedMeasurement.visible
              ? "Show this measurement to subtract area."
              : undefined
      : undefined;
  function beginAreaCutout(shape?: AreaMeasurementType) {
    if (
      !selectedMeasurement ||
      !isAreaMeasurementType(selectedMeasurement.type) ||
      polygonCutoutDisabledReason
    )
      return;
    const nextShape = shape ?? cutoutShape;
    if (shape && shape !== cutoutShape) setCutoutShape(shape);
    selectWorkspaceMeasurement(selectedMeasurement.id);
    closeMeasurementDetails();
    chooseWorkspaceTool(nextShape, { keepSelection: true });
    startDraft({
      type: "path",
      measurementType: nextShape,
      points: [],
      cutoutTargetId: selectedMeasurement.id,
    });
    focusViewer();
  }
  function switchCutoutShape(shape: AreaMeasurementType) {
    setCutoutShape(shape);
    if (draft?.type !== "path" || !draft.cutoutTargetId) return;
    if (draft.measurementType === shape && activeTool === shape) return;
    chooseWorkspaceTool(shape, { keepSelection: true });
    startDraft({
      type: "path",
      measurementType: shape,
      points: [],
      cutoutTargetId: draft.cutoutTargetId,
    });
    focusViewer();
  }
  function deleteSelectedMeasurements() {
    if (!currentPage) return;
    if (!selectedMeasurement) {
      requestSelectedMeasurementsDelete();
      return;
    }
    requestMeasurementDelete({
      pageNumber: currentPage.pageNumber,
      measurementId: selectedMeasurement.id,
      measurementName: selectedMeasurement.name,
    });
  }
  // Shared by Details and the toolbar of a picked count item.
  function moveCountItemTo(itemIndex: number, targetId: string) {
    if (!currentPage || selectedMeasurement?.type !== "count") return;
    if (
      !moveCountItem({
        pageNumber: currentPage.pageNumber,
        sourceId: selectedMeasurement.id,
        targetId,
        itemIndex,
      })
    )
      return;
    if (selectedMeasurement.points.length === 1) {
      chooseTool("select");
      selectWorkspaceMeasurement(targetId);
      focusMeasurementDetails();
    }
  }
  function removeCountItemAt(index: number) {
    if (!currentPage || selectedMeasurement?.type !== "count") return;
    removeCountItem({
      pageNumber: currentPage.pageNumber,
      id: selectedMeasurement.id,
      itemIndex: index,
    });
  }
  function renameCountItemAt(index: number, name: string) {
    if (!currentPage || selectedMeasurement?.type !== "count") return;
    renameCountItem({
      pageNumber: currentPage.pageNumber,
      id: selectedMeasurement.id,
      itemIndex: index,
      name,
    });
  }
  const calibrationDialog =
    calibrationCandidate && session && calibrationCandidatePage ? (
      <Suspense fallback={null}>
        <CalibrationDialog
          initialName={
            calibrationCandidateTarget?.name ?? defaultCalibrationName(calibrationCandidatePage)
          }
          initialUnit={calibrationUnit}
          title={calibrationCandidateTarget ? "Recalibrate scale" : "Add scale"}
          referenceLabel={
            calibrationCandidate.phase === "x"
              ? "horizontal X"
              : calibrationCandidate.phase === "y"
                ? "vertical Y"
                : undefined
          }
          step={
            calibrationCandidate.mode === "xy"
              ? { current: calibrationCandidate.phase === "x" ? 1 : 2, total: 2 }
              : undefined
          }
          // A new scale is named once, in its last step, after its distances.
          includeName={!calibrationCandidate.calibrationId && calibrationCandidate.phase !== "x"}
          confirmLabel={calibrationCandidate.phase === "x" ? "Next: Y reference" : undefined}
          onCancel={() => {
            cancelCalibration();
          }}
          onConfirm={({ name, referenceDistanceMm, unit }) => {
            if (session.currentPage !== calibrationCandidate.pageNumber) {
              cancelCalibration();
              return;
            }
            if (!calibrationFlow) {
              cancelCalibration();
              return;
            }
            setCalibrationUnit(unit);
            const calibrationName = calibrationCandidateTarget?.name ?? name;
            const confirmation = confirmCalibration(
              calibrationFlow,
              calibrationCandidate,
              referenceDistanceMm,
            );
            if (confirmation.kind === "select-y") {
              advanceCalibrationStep(confirmation.flow);
              chooseTool("calibrate");
              focusViewer();
              return;
            }
            const calibration = confirmation.calibration;
            if (calibrationCandidate.calibrationId) {
              if (!calibrationCandidateTarget) {
                setError("The scale to recalibrate is no longer available.");
              } else {
                recalibrateCalibration({
                  pageNumber: calibrationCandidate.pageNumber,
                  calibrationId: calibrationCandidateTarget.id,
                  calibration,
                });
              }
            } else {
              addCalibration({
                pageNumber: calibrationCandidate.pageNumber,
                id: crypto.randomUUID(),
                name: calibrationName,
                calibration,
              });
            }
            completeCalibration();
            clearDraft();
            chooseWorkspaceTool("select");
            focusViewer();
          }}
        />
      </Suspense>
    ) : null;

  const classificationDisabled = Boolean(
    calibrationFlow || calibrationCandidate || calibrationReferenceEdit,
  );
  const classificationHandlers = session
    ? {
        onSetValueRates: (
          valueId: string,
          derivation: Parameters<typeof setClassificationValueRates>[1],
          price: Parameters<typeof setClassificationValueRates>[2],
          newCurrency: string | null,
          wastePercent?: number,
          slopeFactor?: number,
        ) => {
          if (!setClassificationValueRates(valueId, derivation, price, wastePercent, slopeFactor))
            return false;
          if (newCurrency) updateSettings({ currency: newCurrency });
          return true;
        },
        onCreateDimension: (name: string) => addClassificationDimension(crypto.randomUUID(), name),
        onApplyTemplate: applyClassificationTemplate,
        onRenameDimension: renameClassificationDimension,
        onDeleteDimension: (dimensionId: string) => {
          const dimension = session.classificationCatalog.dimensions.find(
            (item) => item.id === dimensionId,
          );
          if (dimension && !confirmDimensionDeletion) {
            deleteClassificationDimension(dimensionId);
          } else if (dimension) {
            requestDeleteClassification({
              target: "dimension",
              dimensionId,
              name: dimension.name,
            });
          }
        },
        onArchiveDimension: archiveClassificationDimension,
        onRestoreDimension: restoreClassificationDimension,
        onCreateValue: (dimensionId: string, name: string) =>
          addClassificationValue(dimensionId, crypto.randomUUID(), name),
        onRenameValue: renameClassificationValue,
        onDeleteValue: (dimensionId: string, valueId: string) => {
          const value = session.classificationCatalog.dimensions
            .find((item) => item.id === dimensionId)
            ?.values.find((item) => item.id === valueId);
          if (value && !confirmValueDeletion) {
            deleteClassificationValue(dimensionId, valueId);
          } else if (value) {
            requestDeleteClassification({
              target: "value",
              dimensionId,
              valueId,
              name: value.name,
            });
          }
        },
        onArchiveValue: archiveClassificationValue,
        onRestoreValue: restoreClassificationValue,
      }
    : null;

  return (
    <>
      <AppShell
        interactionBlocked={loading}
        saveStatus={
          session && activePdf && saveStatusStore ? (
            <SaveStatusIndicator
              store={saveStatusStore}
              pending={projectOperationPending}
              canRetry={canRetryAutosave}
              linkedFileName={linkedFileName}
              onSaveToFile={
                linkedFileName !== null ||
                "showSaveFilePicker" in window ||
                "__TAURI_INTERNALS__" in window
                  ? () => void exportProject(undefined, true)
                  : undefined
              }
              onExport={() => void exportProject()}
              onRetry={() => void retryAutosave()}
              onReload={() => setConfirmAutosaveReload(true)}
            />
          ) : undefined
        }
        documentName={session && activePdf ? session.pdf.name : null}
        canExport={Boolean(session && activePdf)}
        savedProjectCount={savedProjects.length}
        canUndo={canUndo}
        canRedo={canRedo}
        measurementDecimalPlaces={session?.settings.measurementDecimalPlaces ?? null}
        viewSettings={
          session
            ? {
                displayUnit: session.settings.displayUnit,
                areaDisplay: session.settings.areaDisplay,
                showLabels: session.settings.showLabels,
                showMeasurements: session.settings.showMeasurements,
                showCalibration: session.settings.showCalibration,
                labelClassificationDimensionId: session.settings.labelClassificationDimensionId,
                measureClouds: session.settings.measureClouds,
                defaultMeasurementFilters: session.settings.defaultMeasurementFilters,
                currency: session.settings.currency,
              }
            : null
        }
        classificationDimensions={session?.classificationCatalog.dimensions}
        projectHasPrices={projectHasPrices}
        keyboardAuthoringEnabled={keyboardAuthoringEnabled}
        confirmMeasurementDeletion={confirmMeasurementDeletion}
        confirmValueDeletion={confirmValueDeletion}
        confirmDimensionDeletion={confirmDimensionDeletion}
        confirmScaleDeletion={confirmScaleDeletion}
        recoveredPlanStartupWorkspace={recoveredPlanStartupWorkspace}
        onExport={openExportDialog}
        onPrepareExport={() => {
          void loadExportDialog().catch(() => undefined);
        }}
        onOpenProjects={openProjectLibrary}
        onPrepareProjects={() => {
          void ProjectLibraryDialog.preload().catch(() => undefined);
        }}
        onCloseProject={() => {
          if (hasUnsavedMemoryProject()) setConfirmingCloseProject(true);
          else void closeProject();
        }}
        onUndo={undo}
        onRedo={redo}
        onViewSettingsChange={updateSettings}
        onMeasurementDecimalPlacesChange={(measurementDecimalPlaces) =>
          updateSettings({ measurementDecimalPlaces })
        }
        onKeyboardAuthoringEnabledChange={setKeyboardAuthoringEnabled}
        onConfirmMeasurementDeletionChange={setConfirmMeasurementDeletion}
        onConfirmValueDeletionChange={setConfirmValueDeletion}
        onConfirmDimensionDeletionChange={setConfirmDimensionDeletion}
        onConfirmScaleDeletionChange={setConfirmScaleDeletion}
        onRecoveredPlanStartupWorkspaceChange={setRecoveredPlanStartupWorkspace}
        errorNotifications={appState.errorNotifications}
        onDismissError={dismissError}
        statusMessage={autosaveWarning}
        statusAutoDismiss={!tabWarningVisible}
        statusTone="warning"
        statusActions={
          autosaveFailed ? (
            <>
              {canRetryAutosave && (
                <Button
                  variant="secondary"
                  size="compact"
                  disabled={projectOperationPending}
                  onClick={() => void retryAutosave()}
                >
                  Retry saving
                </Button>
              )}
              <Button
                variant="secondary"
                size="compact"
                disabled={projectOperationPending}
                onClick={() => void exportProject()}
              >
                Export project
              </Button>
              <Button
                variant="secondary"
                size="compact"
                disabled={projectOperationPending}
                onClick={() => setConfirmAutosaveReload(true)}
              >
                Reload saved projects
              </Button>
            </>
          ) : undefined
        }
        onDismissStatus={
          autosaveWarning && !autosaveUnavailable ? dismissAutosaveWarning : undefined
        }
        noticeMessage={shortcutsNotice.message}
        noticeActions={
          shortcutsNotice.message ? (
            <Button variant="ghost" size="compact" onClick={shortcutsNotice.review}>
              Review
            </Button>
          ) : undefined
        }
        onDismissNotice={shortcutsNotice.dismiss}
        updateNotice={
          update && (
            <update.Notice
              key={update.id}
              worker={update.worker}
              store={saveStatusStore}
              projectOpen={Boolean(session)}
              blocked={
                !recoveryChecked || loading || projectOperationPending || summaryExportBlocked
              }
              canReload={canReloadForUpdate}
              reload={() => window.location.reload()}
              dismiss={() => setUpdate(null)}
            />
          )
        }
      >
        {confirmAutosaveReload && (
          <ConfirmationDialog
            open
            title="Reload saved projects?"
            description="Reloading closes this session and discards edits that have not been saved. Export your project first to keep a copy of these edits."
            confirmLabel="Reload saved projects"
            cancelLabel="Keep editing"
            onCancel={() => setConfirmAutosaveReload(false)}
            onConfirm={() => window.location.reload()}
          />
        )}
        <input
          ref={fileInputRef}
          className={styles.hiddenInput}
          type="file"
          tabIndex={-1}
          accept="application/pdf,.pdf"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void chooseFile(file);
            event.target.value = "";
          }}
        />
        <input
          ref={projectFileInputRef}
          className={styles.hiddenInput}
          type="file"
          tabIndex={-1}
          accept={PROJECT_FILE_EXTENSIONS.join(",")}
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) {
              setProjectLibraryOpen(false);
              void importProject(file);
            }
            event.target.value = "";
          }}
        />
        {session && activePdf && currentPage && previewPage ? (
          <WorkspaceShell
            keyboardAuthoringEnabled={keyboardAuthoringEnabled}
            dragActive={dragActive}
            onDragEnter={handleDragEnter}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            revealWorkspaceRequest={reviewRequest}
            pdfDocument={activePdf.document}
            sourcePageLabels={sourcePageLabels}
            sourcePageLabelsPending={sourcePageLabelsPending}
            logicalPageBounds={
              viewerPageBounds?.pageNumber === currentPage.pageNumber
                ? viewerPageBounds.bounds
                : null
            }
            workspacePanel={
              <>
                <CalibrateShortcut
                  disabled={calibrationActionsDisabled}
                  onAddScale={beginNewCalibration}
                />
                <WorkspacePanel
                  onPrepareModules={() => {
                    void TakeoffWorkspace.preload().catch(() => undefined);
                    void ScalesWorkspace.preload().catch(() => undefined);
                  }}
                  measurements={
                    <Suspense fallback={null}>
                      <MeasurementPanel
                        key={workspaceVersion}
                        page={previewPage}
                        pages={previewPages ?? session.pages}
                        pageLabelOverrides={session.pageLabelOverrides}
                        sourcePageLabels={sourcePageLabels}
                        selectedMeasurementId={selectedMeasurementId}
                        selectedMeasurementIds={selectedMeasurementIds}
                        onSelectMeasurement={selectMeasurementFromPanel}
                        onSetMeasurementVisibility={setMeasurementVisibility}
                        onSetMeasurementsVisibility={setGroupVisibility}
                      />
                    </Suspense>
                  }
                  takeoff={
                    <Suspense fallback={null}>
                      <TakeoffWorkspace
                        key={workspaceVersion}
                        reviewExcludedRequest={reviewRequest}
                        pages={previewPages ?? session.pages}
                        catalog={session.classificationCatalog}
                        classificationRates={session.classificationRates}
                        currency={session.settings.currency}
                        onOpenMeasurement={openTakeoffMeasurement}
                        onOpenStudio={(tab = "takeoff", dimensionId = null) =>
                          setStudioLaunch({ tab, dimensionId })
                        }
                        navigationBlocked={summaryExportBlocked}
                        displayUnit={session.settings.displayUnit}
                        decimalPlaces={session.settings.measurementDecimalPlaces}
                        areaDisplay={session.settings.areaDisplay}
                        measureClouds={session.settings.measureClouds}
                        pageLabelOverrides={session.pageLabelOverrides}
                        sourcePageLabels={sourcePageLabels}
                      />
                    </Suspense>
                  }
                  scales={
                    <Suspense fallback={null}>
                      <ScalesWorkspace
                        page={currentPage}
                        displayUnit={session.settings.displayUnit}
                        actionsDisabled={calibrationActionsDisabled}
                        onCheckScale={(calibration) => {
                          if (calibrationActionsDisabled || measurementEditActive || draft) return;
                          setScaleCheckLoaded(true);
                          scaleCheckStore.begin({
                            pageNumber: currentPage.pageNumber,
                            activeCalibrationId: currentPage.activeCalibrationId,
                            workspaceVersion,
                            calibration,
                          });
                          clearDraft();
                          chooseWorkspaceTool("calibrate");
                          clearError();
                          focusViewer();
                        }}
                        onAddScale={beginNewCalibration}
                        onAddCustomRatioScale={addCustomRatioScale}
                        onAddPresetScale={addStandardScalePreset}
                        onSetRatio={setScaleRatio}
                        onRenameScale={(calibrationId, name) =>
                          renameCalibration({
                            pageNumber: currentPage.pageNumber,
                            calibrationId,
                            name,
                          })
                        }
                        onRecalibrate={requestRecalibration}
                        onEditReference={beginCalibrationReferenceEdit}
                        onCopyScale={(calibration) =>
                          copyScale(currentPage.pageNumber, calibration)
                        }
                        onDeleteScale={(calibration) =>
                          requestScaleDelete(currentPage.pageNumber, calibration)
                        }
                      />
                    </Suspense>
                  }
                  details={
                    selectedMeasurement ? (
                      <Suspense fallback={null}>
                        <MeasurementDetails
                          key={selectedMeasurement.id}
                          page={previewPage}
                          measurement={selectedMeasurement}
                          displayUnit={session.settings.displayUnit}
                          areaDisplay={session.settings.areaDisplay}
                          measureClouds={session.settings.measureClouds}
                          measurementDecimalPlaces={session.settings.measurementDecimalPlaces}
                          catalog={session.classificationCatalog}
                          returnModule={workspaceModule}
                          assignmentDisabled={Boolean(
                            calibrationFlow || calibrationCandidate || calibrationReferenceEdit,
                          )}
                          onBack={() => {
                            closeMeasurementDetails();
                            focusMeasurementRow(selectedMeasurement.id);
                          }}
                          onSaveNote={(note) =>
                            setMeasurementNote(currentPage.pageNumber, selectedMeasurement.id, note)
                          }
                          onChangeColor={(color) =>
                            setMeasurementColor(
                              currentPage.pageNumber,
                              selectedMeasurement.id,
                              color,
                            )
                          }
                          onResetLabelPosition={() =>
                            setMeasurementLabelOffset(
                              currentPage.pageNumber,
                              selectedMeasurement.id,
                              null,
                            )
                          }
                          onAssignClassification={assignClassification}
                          onAddCountItems={beginAddingCountItems}
                          addCountItemsDisabledReason={addCountItemsDisabledReason}
                          onStartPolygonCutout={beginAreaCutout}
                          polygonCutoutDisabledReason={polygonCutoutDisabledReason}
                          onRemovePolygonCutout={(index) => {
                            if (!isAreaMeasurement(selectedMeasurement)) return;
                            setPolygonCutouts({
                              pageNumber: currentPage.pageNumber,
                              id: selectedMeasurement.id,
                              cutouts: (selectedMeasurement.cutouts ?? []).filter(
                                (_, i) => i !== index,
                              ),
                            });
                          }}
                          onMoveCountItem={moveCountItemTo}
                          onRemoveCountItem={removeCountItemAt}
                          onRenameCountItem={renameCountItemAt}
                          onDelete={() =>
                            requestMeasurementDelete({
                              pageNumber: currentPage.pageNumber,
                              measurementId: selectedMeasurement.id,
                              measurementName: selectedMeasurement.name,
                            })
                          }
                        />
                      </Suspense>
                    ) : null
                  }
                />
              </>
            }
            authoringIntentScopeKey={`${currentPage.pageNumber}:${workspaceVersion}:${selectedMeasurementId ?? ""}`}
            toolRail={
              <Suspense fallback={null}>
                <ToolRail toolAvailability={toolAvailability} onChooseTool={chooseTool} />
              </Suspense>
            }
            contextToolbar={
              <Suspense fallback={null}>
                <ContextToolbar
                  selectedMeasurementId={selectedMeasurement?.id ?? null}
                  selectedMeasurementName={selectedMeasurement?.name ?? null}
                  selectedMeasurements={selectedMeasurements}
                  classificationCatalog={session.classificationCatalog}
                  onEditSelectedMeasurements={editMeasurements}
                  onAddCountItems={beginAddingCountItems}
                  addCountItemsDisabledReason={addCountItemsDisabledReason}
                  onStartPolygonCutout={beginAreaCutout}
                  onSwitchCutoutShape={switchCutoutShape}
                  polygonCutoutDisabledReason={polygonCutoutDisabledReason}
                  onMoveItem={moveCountItemTo}
                  onClearMeasurementSelection={() => {
                    clearSelection();
                    focusViewer();
                  }}
                  duplicateDisabled={duplicateDisabled}
                  referenceEditValid={calibrationReferenceEditIsValid}
                  measurementEditActive={measurementEditActive}
                  calibrationDialogOpen={Boolean(calibrationCandidate)}
                  onDeleteSelectedMeasurement={deleteSelectedMeasurements}
                  onDuplicateSelectedMeasurement={duplicateSelectedMeasurements}
                  onRenameSelectedMeasurement={(name) => {
                    if (selectedMeasurement) {
                      renameMeasurement(currentPage.pageNumber, selectedMeasurement.id, name);
                    }
                  }}
                  onOpenMeasurementDetails={() => {
                    openMeasurementDetails();
                    focusMeasurementDetails();
                  }}
                  onCloseMeasurementDetails={() => {
                    closeMeasurementDetails();
                    if (selectedMeasurement) focusMeasurementRow(selectedMeasurement.id);
                  }}
                  onExitDrawingTool={() => {
                    chooseWorkspaceTool("select", {
                      keepSelection: draft?.type === "path" && Boolean(draft.cutoutTargetId),
                    });
                    focusViewer();
                  }}
                  onCancelCalibration={cancelCalibration}
                  onCancelReferenceEdit={cancelCalibrationReferenceEdit}
                  onSaveReferenceEdit={requestCalibrationReferenceEditSave}
                />
              </Suspense>
            }
            viewerOverlay={calibrationDialog}
            viewerTransientOverlay={
              scaleCheckLoaded ? (
                <Suspense fallback={null}>
                  <ScaleCheckPanel store={scaleCheckStore} />
                </Suspense>
              ) : null
            }
            viewer={
              <Suspense
                fallback={
                  <div className={styles.viewerLoading} role="status">
                    Loading viewer…
                  </div>
                }
              >
                {/* Page navigation reuses the stage; replacing the project releases its handlers and caches. */}
                <PdfViewer
                  key={workspaceVersion}
                  keyboardAuthoringEnabled={keyboardAuthoringEnabled}
                  document={activePdf.document}
                  page={previewPage}
                  onPageChange={handlePageChange}
                  onPageBoundsChange={handleViewerPageBoundsChange}
                  onViewZoomChange={handleViewerViewZoomChange}
                  prepareEditorAfterFirstPage={loading ? undefined : prepareEditorAfterFirstPage}
                  activeMeasurementEditId={activeMeasurementEditId}
                  onMeasurementEditActiveChange={handleMeasurementEditActiveChange}
                  onChooseTool={chooseTool}
                  onSwitchCutoutShape={switchCutoutShape}
                  scaleCheckStore={scaleCheckStore}
                  onCalibrationCandidate={(points) => {
                    if (scaleCheckStore.getSnapshot()) {
                      scaleCheckStore.select(points);
                      return;
                    }
                    const flow = calibrationFlow;
                    if (!flow) return;
                    const phase = flow.phase;
                    if (phase === "x" && !isAlignedXyReference(points[0], points[1], "x")) {
                      chooseTool("calibrate");
                      setError(
                        "X reference must be nearly horizontal. Place both points along the horizontal reference.",
                      );
                      return;
                    }
                    if (phase === "y" && !isAlignedXyReference(points[0], points[1], "y")) {
                      chooseTool("calibrate");
                      setError(
                        "Y reference must be nearly vertical. Place both points along the vertical reference.",
                      );
                      return;
                    }
                    updateCalibrationCandidate(selectCalibrationReference(flow, points));
                  }}
                  onCalibrationCancel={cancelCalibration}
                  calibrationReferenceEdit={
                    calibrationReferenceEdit?.pageNumber === currentPage.pageNumber
                      ? {
                          calibrationId: calibrationReferenceEdit.calibrationId,
                          reference: calibrationReferenceEdit.reference,
                          points: calibrationReferenceEdit.points,
                          valid: calibrationReferenceEditIsValid,
                        }
                      : null
                  }
                  measurementEditingBlocked={Boolean(calibrationFlow || calibrationCandidate)}
                  onCalibrationReferencePointsChange={updateCalibrationReferenceEdit}
                  onCalibrationReferenceEditCancel={cancelCalibrationReferenceEdit}
                  onCalibrationReferenceEditSave={requestCalibrationReferenceEditSave}
                />
              </Suspense>
            }
            onAuthoringCapabilityChange={handleAuthoringCapabilityChange}
          />
        ) : (
          <WorkspaceShell
            keyboardAuthoringEnabled={keyboardAuthoringEnabled}
            isEmpty
            dragActive={dragActive}
            onDragEnter={handleDragEnter}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            emptyState={
              <EmptyWorkspaceState
                onOpenPdf={() => fileInputRef.current?.click()}
                onOpenSample={openSampleProject}
                disabled={!recoveryChecked || loading || projectOperationPending}
                projects={recoveryChecked ? savedProjects : []}
                onOpenProject={(projectId) => void openProject(projectId)}
                onShowAllProjects={() => setProjectLibraryOpen(true)}
              />
            }
          />
        )}

        {session && currentPage && (
          <Suspense fallback={null}>
            <ViewerContextMenuLayer
              selectedMeasurements={selectedMeasurements}
              viewerPageBounds={viewerPageBounds}
              getViewerZoom={(pageNumber) =>
                viewerPageZoomRef.current?.pageNumber === pageNumber
                  ? viewerPageZoomRef.current.zoom
                  : null
              }
              markApplicationCopy={() => {
                applicationCopyRef.current = true;
                queueMicrotask(() => {
                  applicationCopyRef.current = false;
                });
              }}
              measurementEditActive={measurementEditActive}
              duplicateDisabled={duplicateDisabled}
              canSubtractArea={!polygonCutoutDisabledReason}
              onFocusViewer={focusViewer}
              onOpenDetails={() => {
                openMeasurementDetails();
                focusMeasurementDetails();
              }}
              onDuplicate={duplicateSelectedMeasurements}
              onSubtractArea={beginAreaCutout}
              onDelete={deleteSelectedMeasurements}
            />
          </Suspense>
        )}

        {!recoveryChecked && <LoadingOverlay>Checking for a saved session…</LoadingOverlay>}

        {recoveryIssue && !session && (
          <Modal
            title="Saved session unavailable"
            actions={
              confirmDiscardRecovery ? (
                <>
                  <Button variant="ghost" size="compact" onClick={hideDiscardRecoveryConfirmation}>
                    Cancel
                  </Button>
                  <Button variant="danger" size="compact" onClick={() => void discardRecovery()}>
                    Discard saved session
                  </Button>
                </>
              ) : (
                <>
                  <Button variant="secondary" size="compact" onClick={continueWithoutRecovery}>
                    Continue without recovery
                  </Button>
                  <Button
                    variant="dangerSecondary"
                    size="compact"
                    onClick={showDiscardRecoveryConfirmation}
                  >
                    Discard saved session
                  </Button>
                </>
              )
            }
          >
            {confirmDiscardRecovery ? (
              <p>The unreadable saved session and its local PDF will be permanently removed.</p>
            ) : (
              <p>{recoveryIssue}</p>
            )}
          </Modal>
        )}

        <OverlayHost
          onDialogConfirm={confirmPdfReplacement}
          onDialogCancel={cancelPdfReplacement}
          onConfirmationConfirm={handleOverlayConfirmationConfirm}
        />

        {confirmingCloseProject && (
          <ConfirmationDialog
            open
            intent="destructive"
            title="Discard unsaved project?"
            description="Closing will discard this project, which exists only in memory because it could not be saved. Cancel and export it first if you want to keep a copy."
            confirmLabel="Discard and close"
            onCancel={() => setConfirmingCloseProject(false)}
            onConfirm={() => {
              setConfirmingCloseProject(false);
              void closeProject({ discardUnsavedProject: true });
            }}
          />
        )}

        {projectLibraryOpen && (
          <Suspense fallback={null}>
            <ProjectLibraryDialog
              open
              projects={savedProjects}
              currentSessionLoaded={Boolean(session && activePdf)}
              activeProjectId={activeProjectId}
              opening={loading || projectOperationPending}
              pendingDiscardProjectId={pendingDiscardProjectId}
              discardsCurrentProject={hasUnsavedMemoryProject()}
              onOpenProject={(projectId, options) => {
                setPendingDiscardProjectId(null);
                setProjectLibraryOpen(false);
                if (session && activePdf && activeProjectId === projectId) {
                  return;
                }
                void openProject(projectId, options);
              }}
              onOpenPdf={() => {
                setPendingDiscardProjectId(null);
                setProjectLibraryOpen(false);
                fileInputRef.current?.click();
              }}
              onImportProject={(file, handle) => {
                if (file) {
                  setProjectLibraryOpen(false);
                  void importProject(file, handle);
                } else {
                  projectFileInputRef.current?.click();
                }
              }}
              onExportProject={(projectId) => void exportProject(projectId)}
              onRequestDiscard={setPendingDiscardProjectId}
              onCancelDiscard={() => setPendingDiscardProjectId(null)}
              onConfirmDiscard={(projectId) => {
                setPendingDiscardProjectId(null);
                if (!session) setProjectLibraryOpen(true);
                void discardProject(projectId);
              }}
              onClose={() => {
                setPendingDiscardProjectId(null);
                setProjectLibraryOpen(false);
              }}
            />
          </Suspense>
        )}

        {studioLaunch && session && classificationHandlers && (
          <Suspense fallback={null}>
            <TakeoffClassificationsDialog
              initialTab={studioLaunch.tab}
              initialDimensionId={studioLaunch.dimensionId}
              pages={previewPages ?? session.pages}
              catalog={session.classificationCatalog}
              rates={session.classificationRates}
              currency={session.settings.currency}
              displayUnit={session.settings.displayUnit}
              decimalPlaces={session.settings.measurementDecimalPlaces}
              areaDisplay={session.settings.areaDisplay}
              measureClouds={session.settings.measureClouds}
              pageLabelOverrides={session.pageLabelOverrides}
              sourcePageLabels={sourcePageLabels}
              disabled={classificationDisabled}
              navigationBlocked={summaryExportBlocked}
              onOpenMeasurement={openTakeoffMeasurement}
              onClose={() => setStudioLaunch(null)}
              {...classificationHandlers}
            />
          </Suspense>
        )}

        {exportDialogOpen && session && ExportDialog && (
          <ExportDialog
            session={session}
            summaryBlocked={summaryExportBlocked}
            onReviewMeasurements={() => {
              setExportDialogOpen(false);
              setWorkspaceModule("takeoff");
              setReview({ version: workspaceVersion, request: reviewRequest + 1 });
            }}
            pageLabels={sourcePageLabels}
            onExportAnnotatedPdf={
              activePdf
                ? async () => {
                    const { downloadAnnotatedPdf } =
                      await import("../features/export/annotatedPdf");
                    await downloadAnnotatedPdf(session, activePdf.document);
                  }
                : undefined
            }
            onClose={() => setExportDialogOpen(false)}
          />
        )}
      </AppShell>
      <ThemeShortcut />
      <PasswordPromptHost />
      {loading && <LoadingOverlay>Loading PDF…</LoadingOverlay>}
    </>
  );
}
