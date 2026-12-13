import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SYMBOL_SEARCH_UNAVAILABLE,
  createSymbolSearch,
  type SymbolSearchCallbacks,
} from "./symbolSearch";
import type { GrayImage, SymbolMatchResult, findSymbolMatches } from "./templateMatch";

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

afterEach(() => {
  MockWorker.instances = [];
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.doUnmock("./templateMatch");
  vi.resetModules();
});

describe("createSymbolSearch client", () => {
  function setup() {
    vi.stubGlobal("Worker", MockWorker);
    const callbacks: SymbolSearchCallbacks = {
      onProgress: vi.fn(),
      onResult: vi.fn(),
      onError: vi.fn(),
    };
    const data = new Uint8Array([10, 20, 30, 40]);
    const image: GrayImage = { data, width: 2, height: 2 };
    const client = createSymbolSearch(image, callbacks);
    const worker = MockWorker.instances[0]!;
    return { client, callbacks, worker, buffer: data.buffer };
  }

  it("transfers image buffer on init, sends search requests, and routes responses", () => {
    const { client, callbacks, worker, buffer } = setup();

    expect(worker.postMessage).toHaveBeenCalledTimes(1);
    expect(worker.postMessage.mock.calls[0]).toEqual([
      { type: "init", image: { data: expect.any(Uint8Array), width: 2, height: 2 } },
      [buffer],
    ]);

    const box = { x: 1, y: 2, width: 10, height: 12 };
    client.search(box, false);
    expect(worker.postMessage).toHaveBeenNthCalledWith(2, {
      type: "search",
      box,
      orientations: false,
    });

    worker.onmessage?.({ data: { type: "progress", fraction: 0.42 } } as MessageEvent);
    expect(callbacks.onProgress).toHaveBeenCalledWith(0.42);

    const result: SymbolMatchResult = {
      matches: [{ x: 4, y: 5, width: 10, height: 12, score: 0.91 }],
    };
    worker.onmessage?.({ data: { type: "result", result } } as MessageEvent);
    expect(callbacks.onResult).toHaveBeenCalledWith(result);

    worker.onmessage?.({ data: { type: "error", message: "Search failed" } } as MessageEvent);
    expect(callbacks.onError).toHaveBeenCalledWith("Search failed");

    worker.onerror?.(new Event("error"));
    expect(callbacks.onError).toHaveBeenLastCalledWith(SYMBOL_SEARCH_UNAVAILABLE);

    client.terminate();
    expect(worker.terminate).toHaveBeenCalledOnce();
  });
});

describe("symbolMatch.worker", () => {
  async function loadWorker(findImpl: typeof findSymbolMatches) {
    vi.resetModules();
    let onMessage!: (event: MessageEvent) => void;
    const postMessage = vi.fn();
    vi.stubGlobal("addEventListener", (_type: string, listener: (event: MessageEvent) => void) => {
      onMessage = listener;
    });
    vi.stubGlobal("postMessage", postMessage);
    vi.doMock("./templateMatch", async (importOriginal) => ({
      ...(await importOriginal<typeof import("./templateMatch")>()),
      findSymbolMatches: findImpl,
    }));
    await import("./symbolMatch.worker");
    return { onMessage, postMessage };
  }

  it("rejects search before init, forwards box and orientations, and maps errors", async () => {
    const findSpy = vi.fn<typeof findSymbolMatches>((_image, _box, options) => {
      options?.onProgress?.(0.25);
      return { matches: [{ x: 3, y: 4, width: 5, height: 6, score: 0.99 }] };
    });
    const { onMessage, postMessage } = await loadWorker(findSpy);

    const box = { x: 2, y: 3, width: 12, height: 14 };
    onMessage({ data: { type: "search", box, orientations: false } } as MessageEvent);
    expect(postMessage).toHaveBeenCalledWith({
      type: "error",
      message: "The page was not loaded for the search.",
    });

    postMessage.mockClear();
    const image: GrayImage = { data: new Uint8Array(16), width: 4, height: 4 };
    onMessage({ data: { type: "init", image } } as MessageEvent);
    onMessage({ data: { type: "search", box, orientations: true } } as MessageEvent);

    expect(findSpy).toHaveBeenCalledWith(
      image,
      box,
      expect.objectContaining({ orientations: true }),
    );
    expect(postMessage).toHaveBeenCalledWith({ type: "progress", fraction: 0.25 });
    expect(postMessage).toHaveBeenCalledWith({
      type: "result",
      result: { matches: [{ x: 3, y: 4, width: 5, height: 6, score: 0.99 }] },
    });

    findSpy.mockImplementationOnce(() => {
      throw new Error("boom");
    });
    postMessage.mockClear();
    onMessage({ data: { type: "search", box, orientations: false } } as MessageEvent);
    expect(postMessage).toHaveBeenCalledWith({
      type: "error",
      message: "The search could not finish.",
    });
  });
});
