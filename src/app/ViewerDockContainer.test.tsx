// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ViewerNavigationModel } from "../features/viewer/ViewerNavigation";
import { stubMatchMedia } from "../test/domTestUtils";
import type { CalibrationFlow } from "./calibrationFlow";
import type { CalibrationReferenceEdit } from "./calibrationReferenceEdit";
import { SessionProvider, useSessionState } from "./sessionState";
import { AppProvider } from "./state";
import { ViewerDockContainer } from "./ViewerDockContainer";
import { WorkspaceProvider, useWorkspaceState } from "./workspaceState";

type SessionContextValue = ReturnType<typeof useSessionState>;
type WorkspaceContextValue = ReturnType<typeof useWorkspaceState>;

type CapturedDockProps = {
  copiedScaleName: string | null;
  pageNavigationDisabled: boolean;
  scaleSwitchDisabled: boolean;
  scaleApplyDisabled: boolean;
  onApplyCopiedScale: () => void;
  onPreparePages?: () => void;
  onScaleChange: (calibrationId: string) => void;
  onSetPageLabelOverride: (label: string) => void;
  onRemovePageLabelOverride: () => void;
  onSettingsChange: (patch: Record<string, unknown>) => void;
};

const mocks = vi.hoisted(() => ({
  dockProps: null as CapturedDockProps | null,
  sessionOverride: null as Partial<SessionContextValue> | null,
  workspaceOverride: null as Partial<WorkspaceContextValue> | null,
}));

vi.mock("./viewerModule", () => ({
  loadViewerModule: vi.fn(async () => ({
    ViewerDock: (props: CapturedDockProps) => {
      mocks.dockProps = props;
      return (
        <div
          data-testid="mock-viewer-dock"
          data-copied-scale={props.copiedScaleName ?? ""}
          data-nav-disabled={String(props.pageNavigationDisabled)}
          data-scale-switch-disabled={String(props.scaleSwitchDisabled)}
          data-scale-apply-disabled={String(props.scaleApplyDisabled)}
        />
      );
    },
  })),
}));

vi.mock("./sessionState", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./sessionState")>();
  return {
    ...actual,
    useSessionState: () => {
      if (mocks.sessionOverride) return mocks.sessionOverride as SessionContextValue;
      return actual.useSessionState();
    },
  };
});

vi.mock("./workspaceState", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./workspaceState")>();
  return {
    ...actual,
    useWorkspaceState: () => {
      if (mocks.workspaceOverride) return mocks.workspaceOverride as WorkspaceContextValue;
      return actual.useWorkspaceState();
    },
  };
});

let root: Root;
let container: HTMLDivElement;

const navigation: ViewerNavigationModel = {
  pageNumber: 2,
  pageCount: 3,
  zoom: 1.5,
  onPageChange: vi.fn(),
  onZoomIn: vi.fn(),
  onZoomOut: vi.fn(),
  onFit: vi.fn(),
};

function createSessionOverride(
  overrides: Partial<SessionContextValue> = {},
): Partial<SessionContextValue> {
  return {
    session: {
      schemaVersion: 20,
      pdf: { name: "plan.pdf", size: 4096, lastModified: 1 },
      pageCount: 3,
      currentPage: 2,
      pages: {
        2: {
          pageNumber: 2,
          calibrations: [
            {
              id: "cal-2",
              name: "Page 2 Scale",
              mode: "uniform",
              start: { x: 0, y: 0 },
              end: { x: 100, y: 0 },
              referenceDistanceMm: 1000,
            },
          ],
          activeCalibrationId: "cal-2",
          nextCalibrationNumber: 2,
          measurements: [],
          nextMeasurementNumber: {
            line: 1,
            polyline: 1,
            polygon: 1,
            rectangle: 1,
            ellipse: 1,
            cloud: 1,
            count: 1,
          },
        },
      },
      pageLabelOverrides: {},
      settings: {
        displayUnit: "m",
        areaDisplay: "auto",
        showLabels: true,
        showMeasurements: true,
        showCalibration: false,
        labelClassificationDimensionId: null,
        measureClouds: false,
        defaultMeasurementFilters: null,
        currency: null,
        csvExport: { columnOverrides: {} },
        measurementDecimalPlaces: 2,
      },
      classificationCatalog: { dimensions: [] },
      classificationRates: [],
    },
    addCalibration: vi.fn(),
    setActiveCalibration: vi.fn(),
    setPageLabelOverride: vi.fn(),
    removePageLabelOverride: vi.fn(),
    updateSettings: vi.fn(),
    ...overrides,
  };
}

function createWorkspaceOverride(
  overrides: Partial<WorkspaceContextValue> = {},
): Partial<WorkspaceContextValue> {
  return {
    draft: null,
    calibrationFlow: null,
    calibrationReferenceEdit: null,
    scaleClipboard: null,
    ...overrides,
  };
}

beforeEach(() => {
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  stubMatchMedia();
  mocks.dockProps = null;
  mocks.sessionOverride = null;
  mocks.workspaceOverride = null;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

async function renderDock(onPreparePages?: (fileBytes: number, currentPage: number) => void) {
  await act(async () => {
    root.render(
      <AppProvider>
        <ViewerDockContainer
          navigation={navigation}
          sourcePageLabels={null}
          logicalPageBounds={{ width: 200, height: 150, rotation: 0 }}
          onPreparePages={onPreparePages}
        />
      </AppProvider>,
    );
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("ViewerDockContainer", () => {
  it("renders nothing without a session or when the current page entry is missing", async () => {
    await act(async () =>
      root.render(
        <AppProvider>
          <SessionProvider>
            <WorkspaceProvider>
              <ViewerDockContainer
                navigation={{ ...navigation, pageNumber: 1, pageCount: 1 }}
                sourcePageLabels={null}
                logicalPageBounds={null}
              />
            </WorkspaceProvider>
          </SessionProvider>
        </AppProvider>,
      ),
    );
    expect(container.innerHTML).toBe("");

    mocks.sessionOverride = createSessionOverride();
    mocks.sessionOverride.session!.currentPage = 99;
    mocks.workspaceOverride = createWorkspaceOverride();
    await renderDock();
    expect(container.innerHTML).toBe("");
    expect(mocks.dockProps).toBeNull();
  });

  it("shows copiedScaleName only on a different page, fits copied scale to page bounds, and forwards onPreparePages", async () => {
    const addCalibration = vi.fn();
    mocks.sessionOverride = createSessionOverride({ addCalibration });
    const copiedCalibration = {
      id: "cal-src",
      name: "Copied 1:50",
      mode: "uniform" as const,
      start: { x: 400, y: 300 },
      end: { x: 500, y: 300 },
      referenceDistanceMm: 5000,
    };

    // Same page: copiedScaleName is suppressed and applyCopiedScale does nothing.
    mocks.workspaceOverride = createWorkspaceOverride({
      scaleClipboard: { sourcePageNumber: 2, calibration: copiedCalibration },
    });
    await renderDock();
    expect(mocks.dockProps?.copiedScaleName).toBeNull();
    act(() => mocks.dockProps!.onApplyCopiedScale());
    expect(addCalibration).not.toHaveBeenCalled();

    // No clipboard: applyCopiedScale does nothing.
    mocks.workspaceOverride = createWorkspaceOverride({ scaleClipboard: null });
    await renderDock();
    expect(mocks.dockProps?.copiedScaleName).toBeNull();
    act(() => mocks.dockProps!.onApplyCopiedScale());
    expect(addCalibration).not.toHaveBeenCalled();

    // Different page: shows name, forwards file size & currentPage, and fits points into 200x150.
    const onPreparePages = vi.fn();
    mocks.workspaceOverride = createWorkspaceOverride({
      scaleClipboard: { sourcePageNumber: 1, calibration: copiedCalibration },
    });
    await renderDock(onPreparePages);
    expect(mocks.dockProps?.copiedScaleName).toBe("Copied 1:50");
    mocks.dockProps!.onPreparePages?.();
    expect(onPreparePages).toHaveBeenCalledWith(4096, 2);

    act(() => mocks.dockProps!.onApplyCopiedScale());
    expect(addCalibration).toHaveBeenCalledTimes(1);
    const call = addCalibration.mock.calls[0]![0];
    expect(call.pageNumber).toBe(2);
    expect(call.name).toBe("Copied 1:50");
    expect(call.calibration.start.x).toBeGreaterThanOrEqual(0);
    expect(call.calibration.start.x).toBeLessThanOrEqual(200);
    expect(call.calibration.start.y).toBeLessThanOrEqual(150);
    expect(call.calibration.end.x).toBeLessThanOrEqual(200);
  });

  it("disables page navigation, scale switching, and scale application during active workflows", async () => {
    const addCalibration = vi.fn();
    mocks.sessionOverride = createSessionOverride({ addCalibration });
    const clipboard = {
      sourcePageNumber: 1,
      calibration: {
        id: "cal-1",
        name: "1:100",
        mode: "uniform" as const,
        start: { x: 10, y: 10 },
        end: { x: 110, y: 10 },
        referenceDistanceMm: 1000,
      },
    };

    const workflows: Array<Partial<WorkspaceContextValue>> = [
      {
        draft: {
          type: "path",
          measurementType: "line",
          points: [{ x: 10, y: 10 }],
        },
      },
      { calibrationFlow: { step: "picking" } as unknown as CalibrationFlow },
      {
        calibrationReferenceEdit: { calibrationId: "cal-2" } as unknown as CalibrationReferenceEdit,
      },
    ];

    for (const activeWorkflow of workflows) {
      mocks.workspaceOverride = createWorkspaceOverride({
        scaleClipboard: clipboard,
        ...activeWorkflow,
      });
      await renderDock();
      expect(mocks.dockProps?.pageNavigationDisabled).toBe(true);
      expect(mocks.dockProps?.scaleSwitchDisabled).toBe(true);
      expect(mocks.dockProps?.scaleApplyDisabled).toBe(true);
      act(() => mocks.dockProps!.onApplyCopiedScale());
      expect(addCalibration).not.toHaveBeenCalled();
    }
  });
});
