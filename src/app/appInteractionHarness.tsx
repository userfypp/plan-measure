import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, vi } from "vitest";
import type { CurrentSession, PageCalibration } from "../types/domain";
import { createPageCalibrationFromRatio } from "../features/calibration/ratioCalibration";
import { preloadCustomRatioDialog } from "../features/calibration/ScalesWorkspace";
import { getMeasurementCalibration } from "../utils/calibration";
import { lineLengthMm } from "../utils/geometry";
import { createEmptySession, sessionReducer, type SessionCommandResult } from "./sessionState";
import { App } from "./App";
import { type SaveStatusStore } from "./saveStatus";
import { stubDialogMethods, stubMatchMedia } from "../test/domTestUtils";
import { ThemeProvider } from "./themeState";
const lifecycleHarness = vi.hoisted(() => ({
  saveStatusStore: undefined as SaveStatusStore | undefined,
  autosaveFailed: false,
  canRetryAutosave: true,
  projectOperationPending: false,
  retryAutosave: vi.fn(),
  exportProject: vi.fn(),
  autosave: vi.fn(),
  measurementRenders: vi.fn(),
  initialSession: null as CurrentSession | null,
  latestSession: null as CurrentSession | null,
  loadSession: null as ((session: CurrentSession) => void) | null,
}));

vi.mock("./usePdfSessionLifecycle", async () => {
  const { useEffect } = await import("react");
  return {
    usePdfSessionLifecycle: (options: {
      session: CurrentSession | null;
      loadSession: (session: CurrentSession) => void;
    }) => {
      const { session, loadSession } = options;
      useEffect(() => {
        if (session) lifecycleHarness.autosave(session);
      }, [session]);
      lifecycleHarness.latestSession = session;
      lifecycleHarness.loadSession = loadSession;
      useEffect(() => {
        if (!session && lifecycleHarness.initialSession) {
          loadSession(lifecycleHarness.initialSession);
        }
      }, [loadSession, session]);
      return {
        saveStatusStore: lifecycleHarness.saveStatusStore,
        activePdf: { document: {} },
        recovery: null,
        savedProjects: [],
        recoveryChecked: true,
        recoveryIssue: null,
        confirmDiscardRecovery: false,
        loading: false,
        autosaveWarning: lifecycleHarness.autosaveFailed ? "Autosave stopped" : null,
        autosaveFailed: lifecycleHarness.autosaveFailed,
        canRetryAutosave: lifecycleHarness.canRetryAutosave,
        projectOperationPending: lifecycleHarness.projectOperationPending,
        retryAutosave: lifecycleHarness.retryAutosave,
        exportProject: lifecycleHarness.exportProject,
        autosaveUnavailable: false,
        chooseFile: () => undefined,
        openProject: () => undefined,
        refreshSavedProjects: async () => [],
        continueRecovery: () => undefined,
        discardRecovery: () => undefined,
        discardProject: async () => undefined,
        continueWithoutRecovery: () => undefined,
        showDiscardRecoveryConfirmation: () => undefined,
        hideDiscardRecoveryConfirmation: () => undefined,
        dismissAutosaveWarning: () => undefined,
        confirmPdfReplacement: () => undefined,
        cancelPdfReplacement: () => undefined,
      };
    },
  };
});

vi.mock("./AppShell", () => ({
  AppShell: ({
    saveStatus,
    children,
    onExport,
    statusMessage,
    statusActions,
    errorNotifications = [],
  }: {
    saveStatus?: ReactNode;
    children: ReactNode;
    onExport?: () => void;
    statusMessage?: string | null;
    statusActions?: ReactNode;
    errorNotifications?: { id: number; message: string }[];
  }) => (
    <div>
      {saveStatus}
      {onExport && <button onClick={onExport}>Open export</button>}
      {statusMessage && (
        <div role="alert">
          {statusMessage}
          {statusActions}
        </div>
      )}
      {errorNotifications.map(({ id, message }) => (
        <div key={id} role="alert">
          {message}
        </div>
      ))}
      {children}
    </div>
  ),
  LoadingOverlay: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

vi.mock("./WorkspaceShell", async () => {
  const { ViewerInteractionCommandsProvider } =
    await import("../features/viewer/ViewerInteractionCommands");
  const { useWorkspaceState } = await import("./workspaceState");
  const { useSessionState } = await import("./sessionState");
  function PendingDraftControl() {
    const { canUndo, canRedo } = useSessionState();
    const { draft, startDraft } = useWorkspaceState();
    return (
      <>
        <button
          type="button"
          onClick={() =>
            startDraft({
              type: "path",
              measurementType: "line",
              points: [{ x: 10, y: 10 }],
            })
          }
        >
          Start pending drawing
        </button>
        <output data-testid="history">{`${canUndo}:${canRedo}`}</output>
        <output data-testid="pending-draft">
          {draft ? `${draft.type}:${draft.points.length}` : ""}
        </output>
      </>
    );
  }
  return {
    WorkspaceShell: ({
      workspacePanel,
      contextToolbar,
      emptyState,
      viewer,
      viewerOverlay,
      viewerTransientOverlay,
    }: {
      workspacePanel?: ReactNode;
      contextToolbar?: ReactNode;
      emptyState?: ReactNode;
      viewer?: ReactNode;
      viewerOverlay?: ReactNode;
      viewerTransientOverlay?: ReactNode;
    }) => (
      <main>
        {workspacePanel ?? emptyState}
        <ViewerInteractionCommandsProvider>{contextToolbar}</ViewerInteractionCommandsProvider>
        {viewer}
        {viewerOverlay}
        {viewerTransientOverlay}
        <PendingDraftControl />
      </main>
    ),
    EmptyWorkspaceState: () => null,
  };
});

vi.mock("./WorkspacePanel", () => ({
  WorkspacePanel: ({
    measurements,
    scales,
    takeoff,
  }: {
    measurements: ReactNode;
    scales: ReactNode;
    takeoff: ReactNode;
  }) => (
    <aside>
      <div>{measurements}</div>
      <div>{scales}</div>
      <div>{takeoff}</div>
    </aside>
  ),
}));

vi.mock("../features/measurements/MeasurementPanel", async () => {
  const { useWorkspaceState } = await import("./workspaceState");
  return {
    MeasurementPanel: ({
      onSelectMeasurement,
    }: {
      onSelectMeasurement: (pageNumber: number, measurementId: string, additive?: boolean) => void;
    }) => {
      lifecycleHarness.measurementRenders();
      const { selectedMeasurementIds, measurementDetailsOpen } = useWorkspaceState();
      return (
        <>
          <button type="button" onClick={() => onSelectMeasurement(2, "page-two-line")}>
            Select page 2 measurement
          </button>
          <button type="button" onClick={() => onSelectMeasurement(1, "page-one-line", true)}>
            Toggle page 1 measurement
          </button>
          <button type="button" onClick={() => onSelectMeasurement(2, "page-two-line", true)}>
            Toggle page 2 measurement
          </button>
          <button type="button" onClick={() => onSelectMeasurement(1, "page-one-second", true)}>
            Toggle second page 1 measurement
          </button>
          <output data-testid="selected-measurements">{selectedMeasurementIds.join(",")}</output>
          <output data-testid="details-open">{String(measurementDetailsOpen)}</output>
        </>
      );
    },
  };
});

vi.mock("./WorkspaceDrawerContext", () => ({
  useWorkspaceDrawerPresentation: () => ({
    isNarrow: false,
    narrowVersion: 0,
    open: true,
    close: () => undefined,
    currentCapability: null,
    capabilityWithoutDrawer: null,
    canRecoverAuthoringByClosingWorkspace: false,
    precisionActionAvailable: true,
    precisionDisabledReason: "Unavailable",
    requestPrecisionAuthoring: (start: () => void) => {
      start();
      return true;
    },
  }),
}));

vi.mock("../features/viewer/PdfViewer", async () => {
  const { useState } = await import("react");
  const { PageBrowserHost } = await import("../features/pages/PageBrowserHost");
  const pdf = {
    numPages: 2,
    getPage: vi.fn().mockRejectedValue(new Error("Thumbnail unavailable in App harness")),
  } as unknown as import("pdfjs-dist").PDFDocumentProxy;
  const { useWorkspaceState } = await import("./workspaceState");
  return {
    ViewerDock: () => null,
    PdfViewer: ({
      onCalibrationCandidate,
      onPageChange,
      onChooseTool,
    }: {
      onCalibrationCandidate: (
        points: [{ x: number; y: number }, { x: number; y: number }],
      ) => void;
      onPageChange: (page: number) => void;
      onChooseTool: (tool: "hand") => void;
    }) => {
      const { chooseTool } = useWorkspaceState();
      const [pagesOpen, setPagesOpen] = useState(false);
      return (
        <>
          <button onClick={() => setPagesOpen(!pagesOpen)}>Pages</button>
          {pagesOpen && (
            <PageBrowserHost
              document={pdf}
              sourceLabels={["i", "ii"]}
              onNavigate={onPageChange}
              onClose={() => setPagesOpen(false)}
            />
          )}
          <button
            onClick={() => {
              chooseTool("select");
              onCalibrationCandidate([
                { x: 0, y: 0 },
                { x: 10, y: 20 },
              ]);
            }}
          >
            Mark check points
          </button>
          <button onClick={() => onPageChange(2)}>Next viewer page</button>
          <button onClick={() => onChooseTool("hand")}>Choose hand tool</button>
        </>
      );
    },
  };
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let restoreDialogMethods = () => {};

function buildSession(
  calibration: PageCalibration,
  { withMeasurement = false, withOtherScale = false } = {},
): CurrentSession {
  let state: SessionCommandResult = {
    session: createEmptySession({ name: "plan.pdf", size: 100, lastModified: 1 }, 1),
    error: null,
  };
  state = sessionReducer(state, {
    type: "ADD_CALIBRATION",
    pageNumber: 1,
    id: calibration.id,
    name: calibration.name,
    calibration,
  });
  if (withMeasurement) {
    state = sessionReducer(state, {
      type: "ADD_MEASUREMENT",
      pageNumber: 1,
      id: "line-1",
      measurementType: "line",
      points: [
        { x: 0, y: 0 },
        { x: 72, y: 36 },
      ],
    });
  }
  if (withOtherScale) {
    state = sessionReducer(state, {
      type: "ADD_CALIBRATION",
      pageNumber: 1,
      id: "other-scale",
      name: "Other scale",
      calibration: createPageCalibrationFromRatio({ mode: "uniform", denominator: 25 }),
    });
  }
  if (!state.session) throw new Error("Test session could not be created.");
  return state.session;
}

function uniformScale(denominator = 50): PageCalibration {
  return {
    id: "target-scale",
    name: "Ground floor",
    ...createPageCalibrationFromRatio({ mode: "uniform", denominator }),
  };
}

function xyScale(xDenominator = 70, yDenominator = 30): PageCalibration {
  return {
    id: "target-scale",
    name: "Survey correction",
    ...createPageCalibrationFromRatio({ mode: "xy", xDenominator, yDenominator }),
  };
}

function currentSession(): CurrentSession {
  if (!lifecycleHarness.latestSession) throw new Error("App session was not loaded.");
  return lifecycleHarness.latestSession;
}

function measurementLength(session: CurrentSession): number {
  const page = session.pages[1]!;
  const measurement = page.measurements.find((candidate) => candidate.id === "line-1");
  if (!measurement) throw new Error("Test measurement is missing.");
  const calibration = getMeasurementCalibration(page, measurement);
  if (!calibration) throw new Error("Test measurement calibration is missing.");
  return lineLengthMm(measurement.points, calibration);
}

function buttonByLabel(label: string): HTMLButtonElement {
  const button = container?.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  if (!button) throw new Error(`Button with label ${label} was not rendered.`);
  return button;
}

// The disclosure toggle is the button titled with the scale name.
function scaleToggle(name: string): HTMLButtonElement {
  const toggle = Array.from(
    container?.querySelectorAll<HTMLButtonElement>("button[aria-expanded]") ?? [],
  ).find((candidate) => candidate.querySelector("span[title]")?.getAttribute("title") === name);
  if (!toggle) throw new Error(`Scale toggle ${name} was not rendered.`);
  return toggle;
}

function buttonByText(text: string): HTMLButtonElement {
  const button = Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find(
    (candidate) => candidate.textContent?.trim() === text,
  );
  if (!button) throw new Error(`Button ${text} was not rendered.`);
  return button;
}

function dialogButtonByText(text: string): HTMLButtonElement {
  const dialog = document.querySelector<HTMLDialogElement>("dialog");
  const button = dialog
    ? Array.from(dialog.querySelectorAll<HTMLButtonElement>("button")).find(
        (candidate) => candidate.textContent?.trim() === text,
      )
    : undefined;
  if (!button) throw new Error(`Dialog button ${text} was not rendered.`);
  return button;
}

function setInputValue(input: HTMLInputElement, value: string) {
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function renderApp(session: CurrentSession) {
  lifecycleHarness.initialSession = session;
  lifecycleHarness.latestSession = null;
  lifecycleHarness.loadSession = null;
  await act(async () => {
    root!.render(
      <ThemeProvider>
        <App />
      </ThemeProvider>,
    );
    await Promise.resolve();
  });
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  currentSession();
}

function twoPageSession(): CurrentSession {
  return createEmptySession({ name: "plan.pdf", size: 100, lastModified: 1 }, 2);
}

function chooseScaleMenuAction(scaleName: string, prefix: string) {
  act(() => buttonByLabel(`Edit scale ${scaleName}`).click());
  const item = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')).find(
    (candidate) => candidate.textContent?.startsWith(prefix),
  );
  if (!item) throw new Error(`Scale action ${prefix} was not rendered for ${scaleName}.`);
  act(() => item.click());
}

function openSetRatio(scaleName: string) {
  act(() => scaleToggle(scaleName).click());
  chooseScaleMenuAction(scaleName, "Set ratio");
}

function saveUniformRatio(denominator: number) {
  const input = document.querySelector<HTMLInputElement>("#custom-ratio-uniform");
  if (!input) throw new Error("Uniform ratio input was not rendered.");
  setInputValue(input, String(denominator));
  act(() => buttonByText("Save scale").click());
}

function saveXyRatio(xDenominator: number, yDenominator: number) {
  const x = document.querySelector<HTMLInputElement>("#custom-ratio-x");
  const y = document.querySelector<HTMLInputElement>("#custom-ratio-y");
  if (!x || !y) throw new Error("X/Y ratio inputs were not rendered.");
  setInputValue(x, String(xDenominator));
  setInputValue(y, String(yDenominator));
  act(() => buttonByText("Save scale").click());
}

// The Custom ratio dialog is a lazy chunk; once loaded it mounts in the same commit.
beforeAll(() => preloadCustomRatioDialog());

beforeEach(() => {
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  restoreDialogMethods = stubDialogMethods();
  stubMatchMedia();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  lifecycleHarness.saveStatusStore = undefined;
  if (root) act(() => root?.unmount());
  restoreDialogMethods();
  container?.remove();
  lifecycleHarness.autosaveFailed = false;
  lifecycleHarness.canRetryAutosave = true;
  lifecycleHarness.projectOperationPending = false;
  lifecycleHarness.retryAutosave.mockReset();
  lifecycleHarness.exportProject.mockReset();
  lifecycleHarness.autosave.mockReset();
  lifecycleHarness.initialSession = null;
  lifecycleHarness.latestSession = null;
  lifecycleHarness.loadSession = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  root = null;
  container = null;
});

export {
  buildSession,
  buttonByLabel,
  buttonByText,
  chooseScaleMenuAction,
  container,
  currentSession,
  dialogButtonByText,
  lifecycleHarness,
  measurementLength,
  openSetRatio,
  renderApp,
  root,
  saveUniformRatio,
  saveXyRatio,
  scaleToggle,
  setInputValue,
  twoPageSession,
  uniformScale,
  xyScale,
};
