// @vitest-environment jsdom
import {
  canvas,
  controlledRenderTask,
  drawImage,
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

afterEach(() => act(() => resetAppPreferences()));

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

it.each([false, true])(
  "preempts an obsolete PDF.js frame and still sharpens after cancelling deltas (%s)",
  async (netZero) => {
    const { step, wheel, frames, pdf } = await start(0);
    const stale = controlledRenderTask(false);
    pdf.render.mockReturnValueOnce(stale.task);
    await step();
    const priorWidth = canvas().style.width;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(90);
    });
    expect(pdf.render).toHaveBeenCalledTimes(2);
    expect(drawImage).toHaveBeenCalledTimes(1);

    await act(async () => {
      wheel(-100);
      // PDF.js can already be in this frame's queue, before Konva applies the new zoom.
      expect(stale.cancel).toHaveBeenCalledOnce();
      if (netZero) wheel(100);
      frames.flush();
    });
    expect(canvas().style.width === priorWidth).toBe(netZero);
    await act(async () => stale.resolve());
    expect(drawImage).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(89);
    });
    expect(pdf.render).toHaveBeenCalledTimes(2);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(pdf.render).toHaveBeenCalledTimes(3);
    expect(drawImage).toHaveBeenCalledTimes(2);
    expect(drawImage.mock.calls[1]![0]).toBe(pdf.render.mock.calls[2]![0].canvas);
  },
);

it("does not start a sharp render while the next wheel step is queued", async () => {
  setAppPreference("renderDelayMs", 50);
  const { step, wheel, frames, pdf } = await start(0);
  await step();
  await act(async () => {
    vi.advanceTimersByTime(49);
    wheel(-100);
    await vi.advanceTimersByTimeAsync(501);
  });
  expect(pdf.render).toHaveBeenCalledTimes(1);
  await act(async () => frames.flush());
  await act(async () => {
    await vi.advanceTimersByTimeAsync(50);
  });
  expect(pdf.render).toHaveBeenCalledTimes(2);
});

it("invalidates the prior PDF timer in the wheel frame, before React effect cleanup", async () => {
  setAppPreference("renderDelayMs", 50);
  const { step, wheel, frames, pdf } = await start(0);
  await step();
  await act(async () => {
    vi.advanceTimersByTime(49);
    wheel(-100);
    frames.flush();
    // The target has changed, but React has not yet cleaned up the old effect.
    vi.advanceTimersByTime(1);
    expect(pdf.render).toHaveBeenCalledTimes(1);
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(50);
  });
  expect(pdf.render).toHaveBeenCalledTimes(2);
  expect(drawImage).toHaveBeenCalledTimes(2);
  expect(drawImage.mock.calls[1]![0]).toBe(pdf.render.mock.calls[1]![0].canvas);
});

it("does not interrupt the sharp render when already at the wheel zoom limit", async () => {
  setAppPreference("maxZoom", 4);
  const { step, wheel, frames, pdf } = await start(0);
  const current = controlledRenderTask();
  pdf.render.mockReturnValueOnce(current.task);
  await step(-10000);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(90);
  });
  expect(pdf.render).toHaveBeenCalledTimes(2);
  await act(async () => {
    wheel(-100);
    frames.flush();
  });
  expect(current.cancel).not.toHaveBeenCalled();
  await act(async () => current.resolve());
  expect(drawImage.mock.calls[1]![0]).toBe(pdf.render.mock.calls[1]![0].canvas);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(150);
  });
  expect(pdf.render).toHaveBeenCalledTimes(2);
});

it("cancels a superseded detail frame and redraws only the final detail", async () => {
  const { step, wheel, frames, pdf } = await start(0);
  const stale = controlledRenderTask(false);
  const current = controlledRenderTask();
  pdf.render.mockReturnValueOnce(current.task).mockReturnValueOnce(stale.task);
  await step(-2150);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(90);
  });
  await act(async () => vi.dynamicImportSettled());
  expect(pdf.render.mock.calls[2]![0].transform).toBeDefined();
  await act(async () => current.resolve());
  await act(async () => {
    wheel(-100);
    expect(stale.cancel).toHaveBeenCalledOnce();
    frames.flush();
  });
  await act(async () => stale.resolve());
  expect(drawImage).toHaveBeenCalledTimes(2);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(90);
  });
  await act(async () => vi.dynamicImportSettled());
  expect(pdf.render.mock.calls[3]![0].transform).toBeDefined();
  expect(drawImage).toHaveBeenCalledTimes(3);
  expect(drawImage.mock.calls[2]![0]).toBe(pdf.render.mock.calls[3]![0].canvas);
});

it("commits one updated stage per wheel step, without repainting to retain the transform", async () => {
  const { step } = await start(0);
  const initial = transform();
  const renders = konvaCapture.stages.length;
  await step();
  expect(transform().zoom).toBeCloseTo(initial.zoom * Math.exp(0.2));
  expect(parseFloat(canvas().style.width)).toBeCloseTo(transform().zoom * 600);
  expect(konvaCapture.stages.length - renders).toBe(1);
});

it.each([false, true])(
  "keeps the annotation cache when another wheel input is queued before the previous idle deadline (net zero: %s)",
  async (netZero) => {
    const { step, wheel, frames, group } = await start();
    await step();
    expect(group.cache).toHaveBeenCalledOnce();
    await act(async () => {
      vi.advanceTimersByTime(119);
      wheel(-100);
      if (netZero) wheel(100);
      // The next animation frame is still queued on a busy renderer.
      vi.advanceTimersByTime(20);
    });
    expect(group.clearCache).not.toHaveBeenCalled();
    expect(listening()).toBe(false);
    await act(async () => frames.flush());
    await act(async () => {
      vi.advanceTimersByTime(119);
    });
    expect(group.clearCache).not.toHaveBeenCalled();
    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    expect(group.clearCache).toHaveBeenCalledOnce();
    expect(listening()).toBe(true);
  },
);

it("releases the wheel cache when the queued frame is suspended in a hidden tab", async () => {
  const { step, wheel, group } = await start();
  await step();
  await act(async () => {
    vi.advanceTimersByTime(119);
    wheel(-100);
    vi.advanceTimersByTime(20);
  });
  expect(group.clearCache).not.toHaveBeenCalled();
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  await act(async () => document.dispatchEvent(new Event("visibilitychange")));
  expect(group.clearCache).toHaveBeenCalledOnce();
  expect(listening()).toBe(true);
});
