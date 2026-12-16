// @vitest-environment jsdom
import {
  canvas,
  container,
  createPdfDocument,
  createPdfPage,
  konvaCapture,
  mountViewer,
  sessionProbe,
  stageCursor,
  workspaceProbe,
} from "./viewerRenderHarness";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PageState, Point, ViewTransform } from "../../types/domain";
import { resetAppPreferences, setAppPreference } from "../../utils/appPreferences";
import { pageToScreen } from "../../utils/coordinates";
import { computeAuthoringCapability } from "./AuthoringCapability";
import { createCalibratedSession, konvaPointerEvent } from "./viewerTestUtils";

const start = { x: 40, y: 60 };
const end = { x: 180, y: 150 };
const transform = () => konvaCapture.annotationLayers.at(-1)!.transform as ViewTransform;
const measurements = () => sessionProbe!.session!.pages[1]!.measurements;

async function pointer(handler: "onClick" | "onMouseMove", point: Point, detail = 1) {
  const event = konvaPointerEvent(pageToScreen(point, transform()));
  const dispatch = konvaCapture.stages.at(-1)![handler] as (event: unknown) => void;
  await act(async () => dispatch({ ...event, evt: { ...event.evt, detail } }));
}
const click = (point: Point, detail = 1) => pointer("onClick", point, detail);
async function press(key: string) {
  const viewer = container.querySelector<HTMLElement>("[data-dialog-focus-fallback]")!;
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
  await act(async () => {
    viewer.focus();
    viewer.dispatchEvent(event);
  });
  return event;
}

async function setup(calibrated = true) {
  const session = createCalibratedSession(1, { calibrated });
  const pdf = createPdfDocument({ 1: createPdfPage().page }).document;
  const page = session.pages[1]!;
  await mountViewer(pdf, { page });
  await act(async () => sessionProbe!.loadSession(session));
  return { pdf, page };
}

afterEach(() => resetAppPreferences());

describe.each([true, false])("Finish on double-click: %s", (enabled) => {
  it.each(["polyline", "polygon", "cloud"] as const)(
    "treats a second %s click as finish only when enabled",
    async (tool) => {
      setAppPreference("finishOnDoubleClick", enabled);
      await setup();
      await act(async () => workspaceProbe!.chooseTool(tool));
      const vertices = [start, { x: 180, y: 60 }, end];
      for (const point of vertices) await click(point);
      expect(measurements()).toHaveLength(0);
      // Browser click detail 2 repeats the final point; never store it twice.
      await click(end, 2);
      if (!enabled) {
        expect(measurements()).toHaveLength(0);
        expect(workspaceProbe!.draft?.points).toHaveLength(3);
        await press("Enter");
      }
      expect(workspaceProbe!.draft).toBeNull();
      expect(measurements()).toHaveLength(1);
      expect(measurements()[0]!.type).toBe(tool);
      expect(measurements()[0]!.points).toEqual(
        vertices.map(({ x, y }) => ({ x: expect.closeTo(x), y: expect.closeTo(y) })),
      );
    },
  );

  it.each(["line", "rectangle", "ellipse", "count"] as const)(
    "still places the second point for %s",
    async (tool) => {
      setAppPreference("finishOnDoubleClick", enabled);
      await setup();
      await act(async () => workspaceProbe!.chooseTool(tool));
      const nearby = { x: start.x + 2, y: start.y + 2 };
      await click(start);
      await click(nearby, 2);
      expect(workspaceProbe!.draft).toBeNull();
      expect(measurements()).toHaveLength(1);
      const [measurement] = measurements();
      expect(measurement!.type).toBe(tool);
      expect(measurement!.points).toHaveLength(tool === "line" || tool === "count" ? 2 : 4);
      expect(measurement!.points).toContainEqual({
        x: expect.closeTo(nearby.x),
        y: expect.closeTo(nearby.y),
      });
    },
  );
});

it("rejects an unscaled Line, retaining the draft and leaving selection and history untouched", async () => {
  await setup(false);
  await act(async () => workspaceProbe!.chooseTool("line"));
  await click(start);
  const draft = workspaceProbe!.draft;
  expect(draft).toMatchObject({ type: "path", measurementType: "line" });
  await click(end);
  expect(container.querySelector('[data-testid="viewer-error"]')?.textContent).toBe(
    "Select a valid scale before creating measurements.",
  );
  expect(workspaceProbe!.draft).toBe(draft);
  expect(measurements()).toHaveLength(0);
  expect(sessionProbe!.canUndo).toBe(false);
  expect(workspaceProbe!.selectedMeasurementId).toBeNull();
});

it("reads the initial zoom, applies cursor changes live, and returns to Select except for counts", async () => {
  setAppPreference("defaultZoom", "actual");
  setAppPreference("afterFinishing", "select");
  await setup();
  expect(transform().zoom).toBe(1);
  expect(canvas().style.width).toBe("600px");
  await act(async () => workspaceProbe!.chooseTool("line"));
  expect(stageCursor()).toBe("crosshair");
  await act(async () => setAppPreference("crosshairCursor", false));
  expect(stageCursor()).toBe("default");
  await click(start);
  await click(end);
  expect(workspaceProbe!.activeTool).toBe("select");
  expect(workspaceProbe!.selectedMeasurementId).toBe(measurements()[0]!.id);
  await act(async () => workspaceProbe!.chooseTool("count"));
  await click(start);
  expect(workspaceProbe!.activeTool).toBe("count");
  expect(measurements().map((m) => m.type)).toEqual(["line", "count"]);
});

it("previews calibration only within the page, drops it when precision is blocked, and lets Escape cancel the draft", async () => {
  setAppPreference("defaultZoom", "actual");
  const { pdf, page } = await setup(false);
  const cancel = vi.fn();
  await mountViewer(pdf, { page, onCalibrationCancel: cancel });
  await act(async () => workspaceProbe!.chooseTool("calibrate"));
  await pointer("onMouseMove", end);
  expect(konvaCapture.lines).toHaveLength(0);
  await click(start);
  await pointer("onMouseMove", end);
  expect(konvaCapture.lines.at(-1)).toMatchObject({ points: [40, 60, 180, 150], listening: false });
  await pointer("onMouseMove", { x: -1, y: 50 });
  expect(konvaCapture.lines.at(-1)?.points).toEqual([40, 60, 180, 150]);
  await mountViewer(pdf, {
    page,
    onCalibrationCancel: cancel,
    authoringCapability: computeAuthoringCapability({
      viewerSize: { width: 400, height: 600 },
      rightObstruction: 0,
      bottomExclusion: 0,
      finePointer: true,
    }),
  });
  konvaCapture.lines.length = 0;
  await pointer("onMouseMove", { x: 100, y: 100 });
  await click(end);
  expect(konvaCapture.lines).toHaveLength(0);
  expect(workspaceProbe!.draft).toEqual({ type: "calibrate", points: [start] });
  expect((await press("Escape")).defaultPrevented).toBe(true);
  expect(cancel).toHaveBeenCalledOnce();
  expect(workspaceProbe!.draft).toBeNull();
});

it.each([false, true])(
  "routes Escape to the calibration reference with keyboard authoring %s",
  async (keyboardAuthoringEnabled) => {
    const { pdf, page } = await setup();
    const cancel = vi.fn();
    const cancelReference = vi.fn();
    await mountViewer(pdf, {
      page,
      keyboardAuthoringEnabled,
      calibrationReferenceEdit: {
        calibrationId: "scale-1",
        reference: "uniform",
        points: [start, end],
        valid: true,
      },
      onCalibrationCancel: cancel,
      onCalibrationReferenceEditCancel: cancelReference,
    });
    expect((await press("Escape")).defaultPrevented).toBe(true);
    expect(cancelReference).toHaveBeenCalledOnce();
    expect(cancel).not.toHaveBeenCalled();
    expect(sessionProbe!.canUndo).toBe(false);
  },
);

it("consumes the pointer that cancels keyboard editing before it can hit a shape", async () => {
  const { pdf } = await setup();
  await act(async () => workspaceProbe!.chooseTool("line"));
  await click(start);
  await click(end);
  const page = sessionProbe!.session!.pages[1]!;
  const before = structuredClone(page.measurements[0]!.points);
  await mountViewer(pdf, { page });
  await act(async () => workspaceProbe!.chooseTool("select", { keepSelection: true }));
  await press("e");
  await press("ArrowRight");
  const preview = konvaCapture.annotationLayers.at(-1)!;
  expect(preview.measurementEditingBlocked).toBe(true);
  expect((preview.page as PageState).measurements[0]!.points).not.toEqual(before);
  const target = container.querySelector<HTMLElement>("[data-testid=konva-content]")!;
  const hit = vi.fn();
  target.addEventListener("pointerdown", hit);
  const down = () => new PointerEvent("pointerdown", { bubbles: true, cancelable: true });
  const cancel = down();
  await act(async () => {
    target.dispatchEvent(cancel);
  });
  expect(cancel.defaultPrevented).toBe(true);
  expect(hit).not.toHaveBeenCalled();
  expect(konvaCapture.annotationLayers.at(-1)!.measurementEditingBlocked).toBe(false);
  expect(measurements()[0]!.points).toEqual(before);
  await act(async () => {
    target.dispatchEvent(down());
  });
  expect(hit).toHaveBeenCalledOnce();
});
