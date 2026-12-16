// @vitest-environment jsdom
import {
  canvas,
  createPdfDocument,
  createPdfPage,
  konvaCapture,
  mountViewer,
  observer,
  pageGroupNode,
  root,
  stageContent,
  workspaceProbe,
} from "./viewerRenderHarness";
import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import type { ViewTransform } from "../../types/domain";
import { resetAppPreferences, setAppPreference } from "../../utils/appPreferences";
import {
  createCalibratedSession,
  installManualAnimationFrames,
  konvaPointerEvent,
} from "./viewerTestUtils";

const annotations = () => konvaCapture.annotationLayers.at(-1)!;
const transform = () => annotations().transform as ViewTransform;
const listening = () => konvaCapture.layers.at(-2)!.listening;

async function start(count = 200) {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  const frames = installManualAnimationFrames();
  const pdf = createPdfPage();
  const page = createCalibratedSession().pages[1]!;
  page.measurements = Array.from({ length: count }, (_, index) => ({
    type: "line",
    id: "line-" + index,
    name: "Line " + index,
    visible: true,
    calibrationId: "scale-1",
    classificationValueIds: [],
    points: [
      { x: 10, y: index },
      { x: 120, y: index },
    ],
  }));
  await mountViewer(createPdfDocument({ 1: pdf.page }).document, { page });
  function wheel(deltaY = -200) {
    const handler = konvaCapture.stages.at(-1)!.onWheel as (event: unknown) => void;
    const event = konvaPointerEvent({ x: 500, y: 350 }, { deltaY });
    handler(event);
    expect(event.evt.preventDefault).toHaveBeenCalledOnce();
  }
  async function step(deltaY?: number) {
    await act(async () => {
      wheel(deltaY);
      frames.flush();
    });
  }
  return { step, wheel, frames, pdf, group: pageGroupNode() };
}

afterEach(() => resetAppPreferences());

it("clamps extreme wheel input to 10% and the configured maximum", async () => {
  setAppPreference("maxZoom", 4);
  const { step } = await start(0);
  await step(10000);
  expect(transform().zoom).toBe(0.1);
  await step(-10000);
  expect(transform().zoom).toBe(4);
  expect(canvas().style.width).toBe("2400px");
});

it("caches a complete page for a dense wheel gesture, then restores hits before pointerdown", async () => {
  const { step, group } = await start();
  const initial = transform();
  const layer = konvaCapture.layers.at(-2)!.node as { draw: ReturnType<typeof vi.fn> };
  await step();
  expect(group.cache).toHaveBeenCalledExactlyOnceWith({
    x: 0,
    y: 0,
    width: 600,
    height: 800,
    pixelRatio: initial.zoom,
  });
  expect(listening()).toBe(false);
  expect(annotations().isPanning).toBe(true);
  expect(transform()).toEqual(initial);
  expect(parseFloat(canvas().style.width)).toBeCloseTo(600 * initial.zoom * Math.exp(0.2));
  layer.draw.mockClear();
  const hit = vi.fn(() => ({
    listening: listening(),
    zoom: transform().zoom,
    drawn: layer.draw.mock.calls.length > 0,
  }));
  const target = stageContent();
  target.addEventListener("pointerdown", hit);
  await act(async () => {
    target.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true }));
  });
  expect(hit).toHaveReturnedWith({
    listening: true,
    zoom: expect.closeTo(initial.zoom * Math.exp(0.2)),
    drawn: true,
  });
  expect(group.clearCache).toHaveBeenCalledOnce();
  expect(annotations().isPanning).toBe(false);
});

it.each([
  [199, "fit-page", false],
  [200, "actual", true],
  [200, "fit-page", true],
] as const)(
  "settles %i measurements at %s after the last wheel frame",
  async (count, mode, deferred) => {
    setAppPreference("defaultZoom", mode);
    const { step, group } = await start(count);
    const zoom = transform().zoom;
    await step();
    expect(group.cache).toHaveBeenCalledTimes(deferred && mode === "fit-page" ? 1 : 0);
    expect(transform().zoom).toBeCloseTo(deferred ? zoom : zoom * Math.exp(0.2));
    await act(async () => {
      vi.advanceTimersByTime(100);
    });
    await step();
    await act(async () => {
      vi.advanceTimersByTime(119);
    });
    // A clipped page cannot use a bitmap of the mounted subset: keep culling live.
    if (deferred && mode === "actual") {
      expect(group.cache).not.toHaveBeenCalled();
      expect((annotations().cullTransform as ViewTransform).zoom).toBeCloseTo(zoom * Math.exp(0.4));
    }
    expect(transform().zoom).toBeCloseTo(deferred ? zoom : zoom * Math.exp(0.4));
    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    expect(transform().zoom).toBeCloseTo(zoom * Math.exp(0.4));
    expect(annotations().isPanning).toBe(false);
    expect(listening()).toBe(true);
  },
);

it("releases the bitmap, queued frame, raster timer and resize observer on unmount", async () => {
  const { step, wheel, group, pdf, frames } = await start();
  const disconnect = vi.spyOn(observer(), "disconnect");
  await step();
  wheel();
  const frame = vi.mocked(window.requestAnimationFrame).mock.results.at(-1)!.value;
  expect(group.cache).toHaveBeenCalledOnce();
  await act(async () => root.render(null));
  expect(disconnect).toHaveBeenCalledOnce();
  expect(window.cancelAnimationFrame).toHaveBeenCalledWith(frame);
  expect(group.clearCache).toHaveBeenCalledOnce();
  await act(async () => {
    frames.flush();
    vi.advanceTimersByTime(2000);
  });
  expect(pdf.render).toHaveBeenCalledOnce();
});

it.each(["blur", "hidden"])(
  "ends pan and cancels outstanding edits exactly once on %s",
  async (loss) => {
    await start(1);
    await act(async () => workspaceProbe!.chooseTool("hand"));
    const down = konvaCapture.stages.at(-1)!.onMouseDown as (event: unknown) => void;
    await act(async () => down(konvaPointerEvent({ x: 500, y: 300 })));
    expect(annotations().isPanning).toBe(true);
    const whole = vi.fn(),
      vertex = vi.fn(),
      reference = vi.fn();
    const layer = annotations();
    (layer.onWholeMeasurementDragCancellationChange as (id: string, cancel: () => void) => void)(
      "line-0",
      whole,
    );
    (
      layer.onVertexDragCancellationChange as (
        id: string,
        owner: object,
        cancel: () => void,
      ) => void
    )("line-0", {}, vertex);
    (
      layer.onCalibrationReferenceDragCancellationChange as (
        owner: object,
        cancel: () => void,
      ) => void
    )({}, reference);
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    const notify = () => document.dispatchEvent(new Event("visibilitychange"));
    await act(async () => {
      notify();
    });
    for (const cancel of [whole, vertex, reference]) expect(cancel).not.toHaveBeenCalled();
    if (loss === "hidden") visibility.mockReturnValue("hidden");
    const loseFocus = () =>
      loss === "hidden" ? notify() : window.dispatchEvent(new Event("blur"));
    await act(async () => {
      loseFocus();
      loseFocus();
    });
    for (const cancel of [whole, vertex, reference]) expect(cancel).toHaveBeenCalledOnce();
    expect(annotations().isPanning).toBe(false);
  },
);
