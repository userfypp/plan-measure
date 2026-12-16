// @vitest-environment jsdom

import { act, useLayoutEffect, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SessionProvider, useSessionState } from "../../app/sessionState";
import { AppProvider } from "../../app/state";
import { ThemeProvider } from "../../app/themeState";
import { useWorkspaceState, WorkspaceProvider } from "../../app/workspaceState";
import type { CurrentSession, Point, ViewTransform } from "../../types/domain";
import { resetAppPreferences, setAppPreference } from "../../utils/appPreferences";
import { initialViewTransform, pageToScreen, screenToPage } from "../../utils/coordinates";
import { formatLinearValue } from "../../utils/format";
import { getSelectedCountItem, setSelectedCountItem } from "../measurements/countItemFocus";
import { PdfViewer } from "./PdfViewer";
import { AuthoringCapabilityProvider, computeAuthoringCapability } from "./AuthoringCapability";
import { ViewerNavigationProvider, type ViewerNavigationModel } from "./ViewerNavigation";
import { ViewerInteractionCommandsProvider } from "./ViewerInteractionCommands";
import { ViewerBottomExclusionProvider } from "./viewerLayout";
import {
  createCalibratedSession,
  createPdfDocument,
  createPdfPage,
  installManualAnimationFrames,
  installViewerDomDoubles,
  konvaCapture,
  konvaPointerEvent,
  lastAnnotationLayer,
  PAGE_HEIGHT,
  PAGE_WIDTH,
  resetKonvaCapture,
  stageHandler,
  VIEWER_HEIGHT,
  VIEWER_WIDTH,
} from "./viewerTestUtils";

vi.mock("pdfjs-dist", () => ({ getDocument: vi.fn(), GlobalWorkerOptions: {} }));
vi.mock("react-konva", async () => (await import("./viewerTestUtils")).createReactKonvaMock());
vi.mock("./PdfAnnotationLayer", async () =>
  (await import("./viewerTestUtils")).createAnnotationLayerMock(),
);

const noop = () => undefined;
let sessionProbe: ReturnType<typeof useSessionState> | null = null;
let workspaceProbe: ReturnType<typeof useWorkspaceState> | null = null;
let navigation: ViewerNavigationModel | null = null;
const viewZoomReports: Array<[number, number | null]> = [];

function Probes() {
  const session = useSessionState();
  const workspace = useWorkspaceState();
  useLayoutEffect(() => {
    sessionProbe = session;
    workspaceProbe = workspace;
  }, [session, workspace]);
  return null;
}

/** The real viewer, with the page taken from the session and page navigation wired up. */
function Harness({ document }: { document: PDFDocumentProxy }) {
  const { session } = useSessionState();
  const [pageNumber, setPageNumber] = useState(1);
  const page = session?.pages[pageNumber];
  if (!page) return null;
  return (
    <PdfViewer
      document={document}
      keyboardAuthoringEnabled
      page={page}
      onPageChange={setPageNumber}
      onPageBoundsChange={noop}
      onViewZoomChange={(pageNo, zoom) => viewZoomReports.push([pageNo, zoom])}
      activeMeasurementEditId={null}
      onMeasurementEditActiveChange={noop}
      onChooseTool={(tool) => workspaceProbe!.chooseTool(tool)}
      onCalibrationCandidate={noop}
      onCalibrationCancel={noop}
      calibrationReferenceEdit={null}
      measurementEditingBlocked={false}
      onCalibrationReferencePointsChange={noop}
      onCalibrationReferenceEditCancel={noop}
    />
  );
}

describe("PdfViewer behavior", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (
      globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true;
    resetKonvaCapture();
    viewZoomReports.length = 0;
    sessionProbe = null;
    workspaceProbe = null;
    navigation = null;
    installViewerDomDoubles();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function mount(session: CurrentSession, pdf = createPdfDocument()) {
    await act(async () => {
      root.render(
        <ThemeProvider>
          <AppProvider>
            <SessionProvider>
              <WorkspaceProvider>
                <ViewerInteractionCommandsProvider>
                  <AuthoringCapabilityProvider
                    capability={computeAuthoringCapability({
                      viewerSize: { width: VIEWER_WIDTH, height: VIEWER_HEIGHT },
                      rightObstruction: 0,
                      bottomExclusion: 0,
                      finePointer: true,
                    })}
                  >
                    <ViewerBottomExclusionProvider bottomExclusion={0}>
                      <ViewerNavigationProvider
                        registerNavigation={(next) => {
                          navigation = next;
                        }}
                      >
                        <Probes />
                        <Harness document={pdf} />
                      </ViewerNavigationProvider>
                    </ViewerBottomExclusionProvider>
                  </AuthoringCapabilityProvider>
                </ViewerInteractionCommandsProvider>
              </WorkspaceProvider>
            </SessionProvider>
          </AppProvider>
        </ThemeProvider>,
      );
    });
    await act(async () => sessionProbe!.loadSession(session));
  }

  const transform = () => lastAnnotationLayer().transform as ViewTransform;
  const measurements = (pageNumber = 1) => sessionProbe!.session!.pages[pageNumber]!.measurements;

  async function click(point: Point) {
    await act(async () =>
      stageHandler("onClick")(konvaPointerEvent(pageToScreen(point, transform()))),
    );
  }

  async function clickWithShift(point: Point) {
    await act(async () =>
      stageHandler("onClick")(
        konvaPointerEvent(pageToScreen(point, transform()), { shiftKey: true }),
      ),
    );
  }

  async function key(name: string, init: KeyboardEventInit = {}) {
    const viewer = container.querySelector<HTMLElement>('[role="region"][tabindex="0"]')!;
    const event = new KeyboardEvent("keydown", {
      key: name,
      bubbles: true,
      cancelable: true,
      ...init,
    });
    await act(async () => {
      viewer.focus();
      viewer.dispatchEvent(event);
    });
    return event;
  }

  function expectPoints(actual: Point[], expected: Point[]) {
    expect(actual).toHaveLength(expected.length);
    expected.forEach((point, index) => {
      expect(actual[index]!.x).toBeCloseTo(point.x, 6);
      expect(actual[index]!.y).toBeCloseTo(point.y, 6);
    });
  }

  describe("drawing", () => {
    it("completes a Line on the second click with the clicked page points and the active scale", async () => {
      await mount(createCalibratedSession());
      await act(async () => workspaceProbe!.chooseTool("line"));
      await click({ x: 20, y: 30 });
      expect(measurements()).toHaveLength(0);
      expect(workspaceProbe!.draft).toMatchObject({ type: "path", measurementType: "line" });
      await click({ x: 120, y: 30 });
      expect(measurements()).toHaveLength(1);
      expect(measurements()[0]).toMatchObject({
        type: "line",
        calibrationId: "scale-1",
        name: "Line 1",
      });
      expectPoints(measurements()[0]!.points, [
        { x: 20, y: 30 },
        { x: 120, y: 30 },
      ]);
      expect(workspaceProbe!.draft).toBeNull();
      expect(workspaceProbe!.selectedMeasurementId).toBe(measurements()[0]!.id);
    });

    it("keeps a Polyline open across clicks and finishes it with Enter", async () => {
      await mount(createCalibratedSession());
      await act(async () => workspaceProbe!.chooseTool("polyline"));
      for (const point of [
        { x: 20, y: 20 },
        { x: 120, y: 20 },
        { x: 120, y: 120 },
      ])
        await click(point);
      expect(measurements()).toHaveLength(0);
      expect(workspaceProbe!.draft?.points).toHaveLength(3);
      await key("Enter");
      expect(measurements()).toHaveLength(1);
      expect(measurements()[0]).toMatchObject({
        type: "polyline",
        calibrationId: "scale-1",
        name: "Polyline 1",
      });
      expectPoints(measurements()[0]!.points, [
        { x: 20, y: 20 },
        { x: 120, y: 20 },
        { x: 120, y: 120 },
      ]);
      expect(workspaceProbe!.draft).toBeNull();
      expect(workspaceProbe!.activeTool).toBe("polyline");
    });

    it("closes a Polygon by clicking on its first vertex without duplicating it", async () => {
      await mount(createCalibratedSession());
      await act(async () => workspaceProbe!.chooseTool("polygon"));
      for (const point of [
        { x: 20, y: 20 },
        { x: 120, y: 20 },
        { x: 120, y: 120 },
      ])
        await click(point);
      expect(measurements()).toHaveLength(0);
      await click({ x: 20, y: 20 });
      expect(measurements()).toHaveLength(1);
      expect(measurements()[0]).toMatchObject({ type: "polygon", name: "Polygon 1" });
      expectPoints(measurements()[0]!.points, [
        { x: 20, y: 20 },
        { x: 120, y: 20 },
        { x: 120, y: 120 },
      ]);
      expect(workspaceProbe!.draft).toBeNull();
    });

    it("does not close a Polygon with fewer than three vertices", async () => {
      await mount(createCalibratedSession());
      await act(async () => workspaceProbe!.chooseTool("polygon"));
      await click({ x: 20, y: 20 });
      await click({ x: 120, y: 20 });
      await click({ x: 20, y: 20 });
      expect(measurements()).toHaveLength(0);
      expect(workspaceProbe!.draft?.points).toHaveLength(2);
    });

    it.each([
      ["rectangle", "Rectangle 1"],
      ["ellipse", "Ellipse 1"],
    ] as const)("completes a %s from two opposite corners", async (tool, name) => {
      await mount(createCalibratedSession());
      await act(async () => workspaceProbe!.chooseTool(tool));
      await click({ x: 20, y: 30 });
      expect(measurements()).toHaveLength(0);
      await click({ x: 120, y: 80 });
      expect(measurements()).toHaveLength(1);
      expect(measurements()[0]).toMatchObject({ type: tool, name, calibrationId: "scale-1" });
      expectPoints(measurements()[0]!.points, [
        { x: 20, y: 30 },
        { x: 120, y: 30 },
        { x: 120, y: 80 },
        { x: 20, y: 80 },
      ]);
      expect(workspaceProbe!.draft).toBeNull();
    });

    it("constrains a rectangle to a square while Shift is held", async () => {
      await mount(createCalibratedSession());
      await act(async () => workspaceProbe!.chooseTool("rectangle"));
      await click({ x: 20, y: 30 });
      await clickWithShift({ x: 120, y: 80 });
      expectPoints(measurements()[0]!.points, [
        { x: 20, y: 30 },
        { x: 120, y: 30 },
        { x: 120, y: 130 },
        { x: 20, y: 130 },
      ]);
    });

    describe("box drawing guides", () => {
      async function moveTo(point: Point, shiftKey = false) {
        await act(async () =>
          stageHandler("onMouseMove")(
            konvaPointerEvent(pageToScreen(point, transform()), { shiftKey }),
          ),
        );
      }
      const last = (list: Record<string, unknown>[], name: string, count = 1) =>
        list.filter((props) => props.name === name).slice(-count);
      const expectFlat = (actual: unknown, expected: number[]) => {
        expect(actual).toHaveLength(expected.length);
        expected.forEach((value, index) =>
          expect((actual as number[])[index]).toBeCloseTo(value, 6),
        );
      };
      const guideTexts = () => konvaCapture.texts.slice(-2).map((props) => props.text);

      it("shows the bounding box, eight square handles, center cross, axes and live dimensions for an ellipse", async () => {
        const session = createCalibratedSession();
        await mount(session);
        await act(async () => workspaceProbe!.chooseTool("ellipse"));
        await click({ x: 20, y: 30 });
        expect(last(konvaCapture.rects, "box-guide-handle", 8)).toHaveLength(0);
        await moveTo({ x: 120, y: 80 });
        const zoom = transform().zoom;

        const bounds = last(konvaCapture.lines, "box-guide-bounds")[0]!;
        expect(bounds).toMatchObject({ closed: true, listening: false });
        expectFlat(bounds.points, [20, 30, 120, 30, 120, 80, 20, 80]);
        expect(bounds.dash).toBeUndefined();
        expect(bounds.strokeWidth as number).toBeCloseTo(1 / zoom, 10);
        expect(bounds.opacity as number).toBeLessThan(1);
        const axes = [
          ...last(konvaCapture.lines, "box-guide-axis-horizontal"),
          ...last(konvaCapture.lines, "box-guide-axis-vertical"),
        ];
        expectFlat(axes[0]!.points, [20, 55, 120, 55]);
        expectFlat(axes[1]!.points, [70, 30, 70, 80]);
        expect(axes.every((axis) => (axis.opacity as number) < (bounds.opacity as number))).toBe(
          true,
        );
        const cross = last(konvaCapture.lines, "box-guide-center-cross", 2);
        expectFlat(cross[0]!.points, [70 - 4 / zoom, 55, 70 + 4 / zoom, 55]);
        expectFlat(cross[1]!.points, [70, 55 - 4 / zoom, 70, 55 + 4 / zoom]);
        const handles = last(konvaCapture.rects, "box-guide-handle", 8);
        expect(handles).toHaveLength(8);
        const centers = handles.map((handle) => [
          (handle.x as number) + (handle.width as number) / 2,
          (handle.y as number) + (handle.height as number) / 2,
        ]);
        for (const [x, y] of [
          [20, 30],
          [120, 30],
          [120, 80],
          [20, 80],
          [70, 30],
          [120, 55],
          [70, 80],
          [20, 55],
        ]) {
          expect(
            centers.some(([cx, cy]) => Math.abs(cx! - x!) < 1e-9 && Math.abs(cy! - y!) < 1e-9),
          ).toBe(true);
        }
        expect(
          handles.every((handle) => handle.width === handle.height && handle.listening === false),
        ).toBe(true);
        expect(handles[0]!.width as number).toBeCloseTo(7 / zoom, 10);

        const { displayUnit, measurementDecimalPlaces } = sessionProbe!.session!.settings;
        expect(guideTexts()).toEqual([
          formatLinearValue(10000, displayUnit, measurementDecimalPlaces),
          formatLinearValue(5000, displayUnit, measurementDecimalPlaces),
        ]);
      });

      it("keeps the guides with Shift (circle) and updates the dimensions", async () => {
        await mount(createCalibratedSession());
        await act(async () => workspaceProbe!.chooseTool("ellipse"));
        await click({ x: 20, y: 30 });
        await moveTo({ x: 120, y: 80 }, true);
        expectFlat(
          last(konvaCapture.lines, "box-guide-bounds")[0]!.points,
          [20, 30, 120, 30, 120, 130, 20, 130],
        );
        expect(last(konvaCapture.rects, "box-guide-handle", 8)).toHaveLength(8);
        const { displayUnit, measurementDecimalPlaces } = sessionProbe!.session!.settings;
        const side = formatLinearValue(10000, displayUnit, measurementDecimalPlaces);
        expect(guideTexts()).toEqual([side, side]);
      });

      it("shows page pixels without a scale and only handles and dimensions for a rectangle", async () => {
        await mount(createCalibratedSession(1, { calibrated: false }));
        await act(async () => workspaceProbe!.chooseTool("rectangle"));
        await click({ x: 20, y: 30 });
        const linesBefore = konvaCapture.lines.filter((line) =>
          String(line.name ?? "").startsWith("box-guide"),
        ).length;
        await moveTo({ x: 120, y: 80 });
        expect(
          konvaCapture.lines.filter((line) => String(line.name ?? "").startsWith("box-guide"))
            .length,
        ).toBe(linesBefore);
        expect(last(konvaCapture.rects, "box-guide-handle", 8)).toHaveLength(8);
        expect(guideTexts()).toEqual(["100 px", "50 px"]);
      });

      it("draws no guides for a degenerate box or other tools", async () => {
        await mount(createCalibratedSession());
        await act(async () => workspaceProbe!.chooseTool("ellipse"));
        await click({ x: 20, y: 30 });
        await moveTo({ x: 20, y: 80 });
        expect(
          konvaCapture.rects.filter((props) => props.name === "box-guide-handle"),
        ).toHaveLength(0);
        await act(async () => workspaceProbe!.chooseTool("polygon"));
        await click({ x: 20, y: 30 });
        await moveTo({ x: 120, y: 80 });
        expect(
          konvaCapture.rects.filter((props) => props.name === "box-guide-handle"),
        ).toHaveLength(0);
      });
    });

    it("does not complete a box with a degenerate second click", async () => {
      await mount(createCalibratedSession());
      await act(async () => workspaceProbe!.chooseTool("rectangle"));
      await click({ x: 20, y: 30 });
      await click({ x: 20, y: 90 });
      expect(measurements()).toHaveLength(0);
      expect(workspaceProbe!.draft?.points).toHaveLength(1);
    });

    it("builds a Cloud like a polygon and finishes it with Enter", async () => {
      await mount(createCalibratedSession());
      await act(async () => workspaceProbe!.chooseTool("cloud"));
      for (const point of [
        { x: 20, y: 20 },
        { x: 120, y: 20 },
        { x: 120, y: 120 },
      ])
        await click(point);
      expect(measurements()).toHaveLength(0);
      await key("Enter");
      expect(measurements()).toHaveLength(1);
      expect(measurements()[0]).toMatchObject({ type: "cloud", name: "Cloud 1" });
      expectPoints(measurements()[0]!.points, [
        { x: 20, y: 20 },
        { x: 120, y: 20 },
        { x: 120, y: 120 },
      ]);
    });

    it("creates separate Count measurements without a scale and keeps the tool armed", async () => {
      await mount(createCalibratedSession(1, { calibrated: false }));
      await act(async () => workspaceProbe!.chooseTool("count"));
      await click({ x: 50, y: 60 });
      await act(async () => workspaceProbe!.clearSelection());
      await click({ x: 150, y: 160 });
      expect(
        measurements().map(({ type, name, calibrationId }) => ({ type, name, calibrationId })),
      ).toEqual([
        { type: "count", name: "Count 1", calibrationId: null },
        { type: "count", name: "Count 2", calibrationId: null },
      ]);
      expectPoints(measurements()[1]!.points, [{ x: 150, y: 160 }]);
      expect(workspaceProbe!.activeTool).toBe("count");
    });

    it.each(["line", "polyline", "polygon", "rectangle", "ellipse", "cloud"] as const)(
      "cancels an in-progress %s with Escape and creates nothing",
      async (tool) => {
        await mount(createCalibratedSession());
        await act(async () => workspaceProbe!.chooseTool(tool));
        await click({ x: 20, y: 20 });
        if (tool === "polyline" || tool === "polygon" || tool === "cloud")
          await click({ x: 120, y: 20 });
        expect(workspaceProbe!.draft).not.toBeNull();
        await key("Escape");
        expect(workspaceProbe!.draft).toBeNull();
        expect(measurements()).toHaveLength(0);
        expect(workspaceProbe!.activeTool).toBe(tool);
        await key("Escape");
        expect(workspaceProbe!.activeTool).toBe("select");
      },
    );

    it("ignores clicks outside the page and with a non-primary button", async () => {
      await mount(createCalibratedSession());
      await act(async () => workspaceProbe!.chooseTool("polyline"));
      const outside = pageToScreen({ x: -50, y: -50 }, transform());
      await act(async () => stageHandler("onClick")(konvaPointerEvent(outside)));
      await act(async () =>
        stageHandler("onClick")(
          konvaPointerEvent(pageToScreen({ x: 40, y: 40 }, transform()), { button: 2 }),
        ),
      );
      expect(workspaceProbe!.draft).toBeNull();
    });

    it("uses the screen-to-page mapping of the current zoom for new points", async () => {
      await mount(createCalibratedSession());
      await act(async () => navigation!.onZoomIn());
      await act(async () => navigation!.onZoomIn());
      await act(async () => workspaceProbe!.chooseTool("line"));
      const screen = pageToScreen({ x: 200, y: 300 }, transform());
      expect(screenToPage(screen, transform())).toEqual({ x: 200, y: 300 });
      await click({ x: 200, y: 300 });
      await click({ x: 260, y: 300 });
      expectPoints(measurements()[0]!.points, [
        { x: 200, y: 300 },
        { x: 260, y: 300 },
      ]);
    });
  });

  describe("selection", () => {
    async function mountWithLine() {
      await mount(createCalibratedSession());
      await act(async () => workspaceProbe!.chooseTool("line"));
      await click({ x: 20, y: 20 });
      await click({ x: 120, y: 20 });
      await act(async () => workspaceProbe!.chooseTool("select"));
      return measurements()[0]!.id;
    }

    it("selects through the annotation layer and clears with a click on the empty page background", async () => {
      const id = await mountWithLine();
      await act(async () => workspaceProbe!.clearSelection());
      expect(workspaceProbe!.selectedMeasurementId).toBeNull();
      await act(async () =>
        (lastAnnotationLayer().onSelectMeasurement as (id: string) => void)(id),
      );
      expect(workspaceProbe!.selectedMeasurementId).toBe(id);
      expect(lastAnnotationLayer().selectedMeasurementId).toBe(id);
      await act(async () =>
        stageHandler("onClick")(konvaPointerEvent({ x: 5, y: 5 }, { onStage: true })),
      );
      expect(workspaceProbe!.selectedMeasurementId).toBeNull();
      expect(measurements()).toHaveLength(1);
    });

    it("leaves a picked item before clearing the count on the next Escape", async () => {
      await mount(createCalibratedSession());
      await act(async () => workspaceProbe!.chooseTool("count"));
      await click({ x: 50, y: 60 });
      const id = measurements()[0]!.id;
      await act(async () => workspaceProbe!.chooseTool("select", { keepSelection: true }));
      await act(async () => setSelectedCountItem({ measurementId: id, index: 0 }));
      await key("Escape");
      expect(getSelectedCountItem()).toBeNull();
      expect(workspaceProbe!.selectedMeasurementId).toBe(id);
      await key("Escape");
      expect(workspaceProbe!.selectedMeasurementId).toBeNull();
    });

    it("steps back one level per Escape: Details first, then the selection", async () => {
      const id = await mountWithLine();
      await act(async () => workspaceProbe!.openMeasurementDetails());
      expect(workspaceProbe!.measurementDetailsOpen).toBe(true);
      await key("Escape");
      expect(workspaceProbe!.measurementDetailsOpen).toBe(false);
      expect(workspaceProbe!.selectedMeasurementId).toBe(id);
      await key("Escape");
      expect(workspaceProbe!.selectedMeasurementId).toBeNull();
      expect(measurements()).toHaveLength(1);
    });

    it("does not deselect when a click lands on a shape instead of the background", async () => {
      const id = await mountWithLine();
      expect(workspaceProbe!.selectedMeasurementId).toBe(id);
      await act(async () => stageHandler("onClick")(konvaPointerEvent({ x: 300, y: 300 })));
      expect(workspaceProbe!.selectedMeasurementId).toBe(id);
    });

    it("supports additive multi-selection from the annotation layer", async () => {
      await mount(createCalibratedSession());
      await act(async () => workspaceProbe!.chooseTool("line"));
      await click({ x: 20, y: 20 });
      await click({ x: 120, y: 20 });
      await click({ x: 20, y: 60 });
      await click({ x: 120, y: 60 });
      const [first, second] = measurements().map((measurement) => measurement.id);
      await act(async () => workspaceProbe!.chooseTool("select"));
      const select = lastAnnotationLayer().onSelectMeasurement as (
        id: string,
        additive?: boolean,
      ) => void;
      await act(async () => select(first!));
      await act(async () => select(second!, true));
      expect(workspaceProbe!.selectedMeasurementIds).toEqual([first, second]);
    });
  });

  describe("zoom and pan", () => {
    it("zooms with the wheel around the pointer, keeping the page point under it fixed", async () => {
      const frames = installManualAnimationFrames();
      await mount(createCalibratedSession());
      const before = transform();
      const pointer = { x: 700, y: 250 };
      const anchor = screenToPage(pointer, before);
      await act(async () => stageHandler("onWheel")(konvaPointerEvent(pointer, { deltaY: -200 })));
      await act(async () => frames.flush());
      const after = transform();
      expect(after.zoom).toBeCloseTo(before.zoom * Math.exp(0.2), 6);
      const back = pageToScreen(anchor, after);
      expect(back.x).toBeCloseTo(pointer.x, 6);
      expect(back.y).toBeCloseTo(pointer.y, 6);
      expect(viewZoomReports.at(-1)).toEqual([1, after.zoom]);
    });

    it("coalesces wheel events of one frame and zooms out for positive deltas", async () => {
      const frames = installManualAnimationFrames();
      await mount(createCalibratedSession());
      const before = transform();
      await act(async () => {
        stageHandler("onWheel")(konvaPointerEvent({ x: 500, y: 350 }, { deltaY: -100 }));
        stageHandler("onWheel")(konvaPointerEvent({ x: 500, y: 350 }, { deltaY: -100 }));
      });
      await act(async () => frames.flush());
      expect(transform().zoom).toBeCloseTo(before.zoom * Math.exp(0.2), 6);
      const zoomed = transform().zoom;
      await act(async () =>
        stageHandler("onWheel")(konvaPointerEvent({ x: 500, y: 350 }, { deltaY: 300 })),
      );
      await act(async () => frames.flush());
      expect(transform().zoom).toBeCloseTo(zoomed * Math.exp(-0.3), 6);
    });

    it("scales line- and page-based wheel deltas for zoom and pan", async () => {
      const frames = installManualAnimationFrames();
      await mount(createCalibratedSession());
      const before = transform();
      await act(async () =>
        stageHandler("onWheel")(
          konvaPointerEvent({ x: 500, y: 350 }, { deltaY: -3, deltaMode: 1 }),
        ),
      );
      await act(async () => frames.flush());
      expect(transform().zoom).toBeCloseTo(before.zoom * Math.exp(0.096), 6);

      await act(async () => setAppPreference("wheelBehavior", "pan"));
      const lineStart = transform();
      await act(async () =>
        stageHandler("onWheel")(
          konvaPointerEvent({ x: 500, y: 350 }, { deltaX: 2, deltaY: -3, deltaMode: 1 }),
        ),
      );
      expect(transform().panX).toBeCloseTo(lineStart.panX - 64);
      expect(transform().panY).toBeCloseTo(lineStart.panY + 96);
      const beforePan = transform();
      await act(async () =>
        stageHandler("onWheel")(
          konvaPointerEvent({ x: 500, y: 350 }, { deltaX: 1, deltaY: 1, deltaMode: 2 }),
        ),
      );
      expect(transform().panX).toBeCloseTo(beforePan.panX - VIEWER_HEIGHT, 6);
      expect(transform().panY).toBeCloseTo(beforePan.panY - VIEWER_HEIGHT, 6);
    });

    it("pans with one finger in Hand mode, pinch-zooms with two fingers, and handles Safari trackpad gestures", async () => {
      await mount(createCalibratedSession());
      const viewport = container.querySelector<HTMLElement>('[role="region"]')!;

      const touchEvent = (
        type: string,
        touches: Array<{ identifier: number; clientX: number; clientY: number }>,
      ) => {
        const event = new Event(type, { bubbles: true, cancelable: true });
        Object.defineProperty(event, "touches", { value: touches });
        return event;
      };

      // One-finger pan works in Hand mode.
      await act(async () => workspaceProbe!.chooseTool("hand"));
      const beforePan = transform();
      await act(async () => {
        viewport.dispatchEvent(
          touchEvent("touchstart", [{ identifier: 1, clientX: 200, clientY: 200 }]),
        );
        viewport.dispatchEvent(
          touchEvent("touchmove", [{ identifier: 1, clientX: 260, clientY: 240 }]),
        );
        viewport.dispatchEvent(touchEvent("touchend", []));
      });
      expect(transform().panX).toBeCloseTo(beforePan.panX + 60, 6);
      expect(transform().panY).toBeCloseTo(beforePan.panY + 40, 6);

      // Two-finger pinch zooms around the pinch midpoint.
      const beforePinch = transform();
      await act(async () => {
        viewport.dispatchEvent(
          touchEvent("touchstart", [
            { identifier: 1, clientX: 300, clientY: 300 },
            { identifier: 2, clientX: 400, clientY: 300 },
          ]),
        );
        viewport.dispatchEvent(
          touchEvent("touchmove", [
            { identifier: 1, clientX: 250, clientY: 300 },
            { identifier: 2, clientX: 450, clientY: 300 },
          ]),
        );
        viewport.dispatchEvent(touchEvent("touchend", []));
      });
      expect(transform().zoom).toBeCloseTo(beforePinch.zoom * 2, 6);

      // Safari trackpad gesture* events zoom around the gesture pointer.
      const beforeGesture = transform();
      const gesture = (type: string, scale: number, clientX = 400, clientY = 300) => {
        const event = new Event(type, { bubbles: true, cancelable: true });
        Object.assign(event, { scale, clientX, clientY });
        return event;
      };
      await act(async () => {
        viewport.dispatchEvent(gesture("gesturestart", 1));
        viewport.dispatchEvent(gesture("gesturechange", 1.5));
        viewport.dispatchEvent(gesture("gestureend", 1.5));
      });
      expect(transform().zoom).toBeCloseTo(beforeGesture.zoom * 1.5, 6);
    });

    it("pans with the hand tool without changing zoom and stops after mouse up", async () => {
      await mount(createCalibratedSession());
      await act(async () => workspaceProbe!.chooseTool("hand"));
      const before = transform();
      await act(async () => stageHandler("onMouseDown")(konvaPointerEvent({ x: 400, y: 300 })));
      await act(async () => stageHandler("onMouseMove")(konvaPointerEvent({ x: 460, y: 340 })));
      await act(async () => stageHandler("onMouseUp")(konvaPointerEvent({ x: 460, y: 340 })));
      const panned = transform();
      expect(panned.zoom).toBe(before.zoom);
      expect(panned.panX).toBeCloseTo(before.panX + 60, 6);
      expect(panned.panY).toBeCloseTo(before.panY + 40, 6);
      await act(async () => stageHandler("onMouseMove")(konvaPointerEvent({ x: 900, y: 600 })));
      expect(transform()).toEqual(panned);
    });

    it("pans with the middle button while a drawing tool is active, calls preventDefault, and preserves selection", async () => {
      const session = createCalibratedSession();
      session.pages[1]!.measurements = [
        {
          id: "m-bg-1",
          name: "Line 1",
          type: "line",
          calibrationId: session.pages[1]!.activeCalibrationId!,
          classificationValueIds: [],
          visible: true,
          points: [
            { x: 100, y: 100 },
            { x: 200, y: 100 },
          ],
        },
      ];
      await mount(session);
      await act(async () => workspaceProbe!.selectMeasurement("m-bg-1"));
      await act(async () => workspaceProbe!.chooseTool("polyline", { keepSelection: true }));
      const before = transform();
      const downEvent = konvaPointerEvent({ x: 400, y: 300 }, { button: 1 });
      await act(async () => stageHandler("onMouseDown")(downEvent));
      expect(downEvent.evt.preventDefault).toHaveBeenCalledOnce();
      await act(async () => stageHandler("onMouseMove")(konvaPointerEvent({ x: 380, y: 310 })));
      // The browser delivers the click right after mouseup, before the timer that stops suppressing it.
      await act(async () => {
        stageHandler("onMouseUp")(konvaPointerEvent({ x: 380, y: 310 }));
        stageHandler("onClick")(konvaPointerEvent({ x: 380, y: 310 }));
      });
      expect(transform().panX).toBeCloseTo(before.panX - 20, 6);
      expect(transform().panY).toBeCloseTo(before.panY + 10, 6);
      expect(workspaceProbe!.draft).toBeNull();
      expect(workspaceProbe!.selectedMeasurementId).toBe("m-bg-1");

      // Under the select tool, clicking empty stage or page-background clears selection.
      await act(async () => workspaceProbe!.chooseTool("select"));
      expect(workspaceProbe!.selectedMeasurementId).toBe("m-bg-1");
      await act(async () =>
        stageHandler("onClick")(konvaPointerEvent({ x: 400, y: 300 }, { onStage: true })),
      );
      expect(workspaceProbe!.selectedMeasurementId).toBeNull();
    });

    it("zooms with the navigation controls and returns to the fit view", async () => {
      await mount(createCalibratedSession());
      const fit = transform();
      await act(async () => navigation!.onZoomIn());
      expect(transform().zoom).toBeCloseTo(fit.zoom * 1.25, 6);
      expect(navigation!.zoom).toBeCloseTo(fit.zoom * 1.25, 6);
      await act(async () => navigation!.onZoomOut());
      await act(async () => navigation!.onZoomOut());
      expect(transform().zoom).toBeCloseTo(fit.zoom / 1.25, 6);
      await act(async () => navigation!.onFit());
      expect(transform()).toEqual(fit);
    });

    it("zooms out at once when a lower maximum zoom is chosen", async () => {
      await mount(createCalibratedSession());
      try {
        for (let step = 0; step < 20; step += 1) await act(async () => navigation!.onZoomIn());
        expect(transform().zoom).toBe(8);
        await act(async () => setAppPreference("maxZoom", 4));
        expect(transform().zoom).toBe(4);
        expect(navigation!.zoom).toBe(4);
        await act(async () => setAppPreference("maxZoom", 16));
        expect(transform().zoom).toBe(4);
      } finally {
        resetAppPreferences();
      }
    });

    it("applies a lower maximum zoom to a fitted page", async () => {
      await mount(
        createCalibratedSession(),
        createPdfDocument({ 1: createPdfPage({ width: 50, height: 50 }) }),
      );
      try {
        expect(transform().zoom).toBe(8);
        await act(async () => setAppPreference("maxZoom", 4));
        expect(transform().zoom).toBe(4);
        expect(navigation!.zoom).toBe(4);
      } finally {
        resetAppPreferences();
      }
    });
  });

  describe("keyboard shortcuts", () => {
    const viewerLabel = () =>
      container.querySelector('[role="region"][tabindex="0"]')!.getAttribute("aria-label");

    afterEach(() => resetAppPreferences());

    it("chooses a tool from its default key, with or without Shift, and consumes the key", async () => {
      await mount(createCalibratedSession());
      expect((await key("l")).defaultPrevented).toBe(true);
      expect(workspaceProbe!.activeTool).toBe("line");
      await act(async () => workspaceProbe!.chooseTool("select"));
      await key("L", { shiftKey: true });
      expect(workspaceProbe!.activeTool).toBe("line");
      // Asking for the active tool changes nothing, but the key is still consumed.
      expect((await key("l")).defaultPrevented).toBe(true);
      expect(workspaceProbe!.activeTool).toBe("line");
      await key("v");
      expect(workspaceProbe!.activeTool).toBe("select");
    });

    it("moves a tool to the key chosen in the bindings and frees the old one", async () => {
      await mount(createCalibratedSession());
      await act(async () => setAppPreference("shortcutBindings", { "tool.line": ["Q"] }));
      await key("q");
      expect(workspaceProbe!.activeTool).toBe("line");
      await act(async () => workspaceProbe!.chooseTool("select"));
      const old = await key("l");
      expect(workspaceProbe!.activeTool).toBe("select");
      expect(old.defaultPrevented).toBe(false);
    });

    it("toggles the drawing aids and honors key repeat only for zoom", async () => {
      await mount(createCalibratedSession());
      const { snap, orthogonal } = workspaceProbe!;
      await key("s");
      expect(workspaceProbe!.snap).toBe(!snap);
      await key("o");
      expect(workspaceProbe!.orthogonal).toBe(!orthogonal);
      expect((await key("l", { isComposing: true })).defaultPrevented).toBe(false);
      expect(workspaceProbe!.activeTool).toBe("select");
      const fit = transform();
      await key("+");
      expect(transform().zoom).toBeCloseTo(fit.zoom * 1.25, 6);
      await key("=", { repeat: true });
      expect(transform().zoom).toBeCloseTo(fit.zoom * 1.25 * 1.25, 6);
      await key("-");
      expect(transform().zoom).toBeCloseTo(fit.zoom * 1.25, 6);
      await key("f");
      expect(transform()).toEqual(fit);
      await key("l", { repeat: true });
      expect(workspaceProbe!.activeTool).toBe("select");
    });

    it("zooms and fits from rebound keys", async () => {
      await mount(createCalibratedSession());
      const fit = transform();
      await act(async () =>
        setAppPreference("shortcutBindings", { "view.zoomIn": ["Z"], "view.fitPage": ["G"] }),
      );
      await key("+");
      expect(transform()).toEqual(fit);
      await key("z");
      expect(transform().zoom).toBeCloseTo(fit.zoom * 1.25, 6);
      await key("g");
      expect(transform()).toEqual(fit);
    });

    it("fits the width and shows the actual size from their keys, which can be rebound", async () => {
      await mount(createCalibratedSession());
      const page = { width: PAGE_WIDTH, height: PAGE_HEIGHT };
      const viewer = { width: VIEWER_WIDTH, height: VIEWER_HEIGHT };
      const fit = transform();
      const fitWidth = initialViewTransform("fit-width", page, viewer);
      const actual = initialViewTransform("actual", page, viewer);
      expect(fitWidth.zoom).not.toBeCloseTo(fit.zoom, 3);
      expect(actual.zoom).toBe(1);

      await key("w");
      expect(transform()).toEqual(fitWidth);
      await key("0");
      expect(transform()).toEqual(actual);
      await key("f");
      expect(transform()).toEqual(fit);
      await key("w", { repeat: true });
      expect(transform()).toEqual(fit);

      await act(async () =>
        setAppPreference("shortcutBindings", { "view.fitWidth": ["Q"], "view.actualSize": ["J"] }),
      );
      await key("w");
      await key("0");
      expect(transform()).toEqual(fit);
      await key("q");
      expect(transform()).toEqual(fitWidth);
      await key("j");
      expect(transform()).toEqual(actual);
    });

    it("ignores the keys while a modal dialog is open", async () => {
      await mount(createCalibratedSession());
      const dialog = document.createElement("dialog");
      dialog.setAttribute("open", "");
      document.body.append(dialog);
      try {
        const event = await key("l");
        expect(workspaceProbe!.activeTool).toBe("select");
        expect(event.defaultPrevented).toBe(false);
      } finally {
        dialog.remove();
      }
    });

    it("announces the tool keys in the viewer name and follows the bindings", async () => {
      await mount(createCalibratedSession());
      expect(viewerLabel()).toBe(
        "PDF viewer, page 1. Use V, H, L, M, P, R, I, K, or C to select a tool.",
      );
      await act(async () => setAppPreference("shortcutBindings", { "tool.line": ["Q"] }));
      expect(viewerLabel()).toBe(
        "PDF viewer, page 1. Use V, H, Q, M, P, R, I, K, or C to select a tool.",
      );
      await act(async () =>
        setAppPreference("shortcutBindings", {
          "tool.select": [],
          "tool.hand": [],
          "tool.line": ["Q"],
          "tool.polyline": [],
          "tool.polygon": [],
          "tool.rectangle": [],
          "tool.ellipse": [],
          "tool.cloud": [],
          "tool.count": [],
        }),
      );
      expect(viewerLabel()).toBe("PDF viewer, page 1. Use Q to select a tool.");
      await act(async () => setAppPreference("shortcutBindings", { "tool.line": [] }));
      expect(viewerLabel()).toBe(
        "PDF viewer, page 1. Use V, H, M, P, R, I, K, or C to select a tool.",
      );
    });
  });

  describe("page changes", () => {
    it("shows the requested page, resets to its fit view and reports the zoom for that page", async () => {
      const pdf = createPdfDocument({
        1: createPdfPage(),
        2: createPdfPage({ width: 400, height: 400 }),
      });
      await mount(createCalibratedSession(2), pdf);
      expect(navigation).toMatchObject({ pageNumber: 1, pageCount: 2 });
      const fitOne = transform();
      await act(async () => navigation!.onZoomIn());
      expect(transform().zoom).toBeGreaterThan(fitOne.zoom);
      await act(async () => navigation!.onPageChange(2));
      expect(navigation!.pageNumber).toBe(2);
      expect(container.querySelector('canvas[aria-label="PDF page 2"]')).not.toBeNull();
      expect(container.querySelector('canvas[aria-label="PDF page 1"]')).toBeNull();
      expect(pdf.getPage).toHaveBeenLastCalledWith(2);
      // 400x400 in 1000x700 with a 24 px margin: the height limits it.
      expect(transform().zoom).toBeCloseTo((VIEWER_HEIGHT - 48) / 400, 6);
      expect(viewZoomReports.at(-1)![0]).toBe(2);
      await act(async () => navigation!.onPageChange(1));
      expect(transform().zoom).toBeCloseTo(fitOne.zoom, 6);
    });

    it("draws on the active page only and keeps measurements of other pages intact", async () => {
      const pdf = createPdfDocument({ 1: createPdfPage(), 2: createPdfPage() });
      await mount(createCalibratedSession(2), pdf);
      await act(async () => navigation!.onPageChange(2));
      await act(async () => workspaceProbe!.chooseTool("count"));
      await click({ x: 70, y: 80 });
      expect(measurements(1)).toHaveLength(0);
      expect(measurements(2)).toHaveLength(1);
      expectPoints(measurements(2)[0]!.points, [{ x: 70, y: 80 }]);
    });
  });
});
