import { afterEach, describe, expect, it, vi } from "vitest";
import type { GrayImage } from "../symbolCount/templateMatch";
import type { PlanDiffImage, PlanDiffPalette } from "./planDiff";
import {
  PLAN_DIFF_UNAVAILABLE,
  createPlanDiff,
  type PlanDiffCallbacks,
} from "./planDiffWorkerClient";

class MockWorker {
  static instances: MockWorker[] = [];
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  postMessage = vi.fn();
  terminate = vi.fn();

  constructor(
    readonly url: URL | string,
    readonly options?: WorkerOptions,
  ) {
    MockWorker.instances.push(this);
  }
}

const palette: PlanDiffPalette = {
  paper: [255, 255, 255],
  common: [40, 40, 40],
  added: [0, 180, 0],
  removed: [200, 0, 0],
};

afterEach(() => {
  MockWorker.instances = [];
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.doUnmock("./planDiff");
  vi.resetModules();
});

describe("createPlanDiff client", () => {
  function setup() {
    vi.stubGlobal("Worker", MockWorker);
    const callbacks: PlanDiffCallbacks = {
      onResult: vi.fn(),
      onError: vi.fn(),
    };
    const current: GrayImage = { data: new Uint8Array([1, 2, 3, 4]), width: 2, height: 2 };
    const other: GrayImage = { data: new Uint8Array([5, 6, 7, 8]), width: 2, height: 2 };
    const client = createPlanDiff(current, other, callbacks);
    const worker = MockWorker.instances[0]!;
    return {
      client,
      callbacks,
      worker,
      transfers: [current.data.buffer, other.data.buffer],
    };
  }

  it("transfers both image buffers on init, sends diff requests, and routes responses", () => {
    const { client, callbacks, worker, transfers } = setup();

    expect(worker.postMessage).toHaveBeenCalledTimes(1);
    expect(worker.postMessage.mock.calls[0]).toEqual([
      {
        type: "init",
        current: { data: expect.any(Uint8Array), width: 2, height: 2 },
        other: { data: expect.any(Uint8Array), width: 2, height: 2 },
      },
      transfers,
    ]);

    client.diff(12, -5, palette);
    expect(worker.postMessage).toHaveBeenNthCalledWith(2, {
      type: "diff",
      dx: 12,
      dy: -5,
      palette,
    });

    const image: PlanDiffImage = {
      width: 2,
      height: 2,
      rgba: new Uint8ClampedArray(16),
    };
    worker.onmessage?.({ data: { type: "result", image } } as MessageEvent);
    expect(callbacks.onResult).toHaveBeenCalledWith(image);

    worker.onmessage?.({ data: { type: "error", message: "Diff failed" } } as MessageEvent);
    expect(callbacks.onError).toHaveBeenCalledWith("Diff failed");

    worker.onerror?.(new Event("error"));
    expect(callbacks.onError).toHaveBeenLastCalledWith(PLAN_DIFF_UNAVAILABLE);

    client.terminate();
    expect(worker.terminate).toHaveBeenCalledOnce();
  });
});

describe("planDiff.worker", () => {
  async function loadWorker(diffImpl: (...args: unknown[]) => unknown) {
    vi.resetModules();
    let onMessage!: (event: MessageEvent) => void;
    const postMessage = vi.fn();
    vi.stubGlobal("addEventListener", (_type: string, listener: (event: MessageEvent) => void) => {
      onMessage = listener;
    });
    vi.stubGlobal("postMessage", postMessage);
    vi.doMock("./planDiff", async (importOriginal) => ({
      ...(await importOriginal<typeof import("./planDiff")>()),
      diffPlans: diffImpl,
    }));
    await import("./planDiff.worker");
    return { onMessage, postMessage };
  }

  it("rejects diff before init, forwards offsets and palette, transfers output rgba, and maps errors", async () => {
    const outRgba = new Uint8ClampedArray(16);
    const diffSpy = vi.fn(() => ({ width: 2, height: 2, rgba: outRgba }));
    const { onMessage, postMessage } = await loadWorker(diffSpy);

    onMessage({ data: { type: "diff", dx: 4, dy: -2, palette } } as MessageEvent);
    expect(postMessage).toHaveBeenCalledWith(
      { type: "error", message: "The pages were not loaded for the comparison." },
      { transfer: [] },
    );

    postMessage.mockClear();
    const current: GrayImage = { data: new Uint8Array(4), width: 2, height: 2 };
    const other: GrayImage = { data: new Uint8Array(4), width: 2, height: 2 };
    onMessage({ data: { type: "init", current, other } } as MessageEvent);
    onMessage({ data: { type: "diff", dx: 7, dy: -3, palette } } as MessageEvent);

    expect(diffSpy).toHaveBeenCalledWith(current, other, 7, -3, palette);
    expect(postMessage).toHaveBeenCalledWith(
      { type: "result", image: { width: 2, height: 2, rgba: outRgba } },
      { transfer: [outRgba.buffer] },
    );

    diffSpy.mockImplementationOnce(() => {
      throw new Error("boom");
    });
    postMessage.mockClear();
    onMessage({ data: { type: "diff", dx: 0, dy: 0, palette } } as MessageEvent);
    expect(postMessage).toHaveBeenCalledWith(
      { type: "error", message: "The comparison could not finish." },
      { transfer: [] },
    );
  });
});
