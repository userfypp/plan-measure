// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { afterPageLoad, preloadWhenIdle } from "./idlePreload";

const originalConnection = Object.getOwnPropertyDescriptor(window.navigator, "connection");
const originalRequestIdleCallback = Object.getOwnPropertyDescriptor(window, "requestIdleCallback");
const originalCancelIdleCallback = Object.getOwnPropertyDescriptor(window, "cancelIdleCallback");

function restoreProperty(target: object, key: string, descriptor: PropertyDescriptor | undefined) {
  if (descriptor) Object.defineProperty(target, key, descriptor);
  else delete (target as Record<string, unknown>)[key];
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  restoreProperty(window.navigator, "connection", originalConnection);
  restoreProperty(window, "requestIdleCallback", originalRequestIdleCallback);
  restoreProperty(window, "cancelIdleCallback", originalCancelIdleCallback);
});

it("runs after the page load event, or immediately when it already fired", () => {
  const readyState = Object.getOwnPropertyDescriptor(document, "readyState");
  try {
    Object.defineProperty(document, "readyState", { value: "loading", configurable: true });
    const callback = vi.fn();
    afterPageLoad(callback);
    expect(callback).not.toHaveBeenCalled();
    window.dispatchEvent(new Event("load"));
    expect(callback).toHaveBeenCalledOnce();
    window.dispatchEvent(new Event("load"));
    expect(callback).toHaveBeenCalledOnce();

    Object.defineProperty(document, "readyState", { value: "complete", configurable: true });
    const immediate = vi.fn();
    afterPageLoad(immediate);
    expect(immediate).toHaveBeenCalledOnce();
  } finally {
    if (readyState) Object.defineProperty(document, "readyState", readyState);
    else delete (document as unknown as Record<string, unknown>).readyState;
  }
});

it("runs preloads one at a time and continues after a failure", async () => {
  vi.useFakeTimers();
  const order: string[] = [];
  const cancel = preloadWhenIdle([
    () => (order.push("a"), Promise.reject(new Error("offline"))),
    () => (order.push("b"), Promise.resolve()),
  ]);
  expect(order).toEqual([]);
  await vi.advanceTimersByTimeAsync(1000);
  expect(order).toEqual(["a"]);
  await vi.advanceTimersByTimeAsync(1000);
  expect(order).toEqual(["a", "b"]);
  cancel();
});

it("stops scheduling once cancelled and clears the active timeout", async () => {
  vi.useFakeTimers();
  const clearTimeoutSpy = vi.spyOn(window, "clearTimeout");
  const task = vi.fn(() => Promise.resolve());
  const cancel = preloadWhenIdle([task]);
  expect(vi.getTimerCount()).toBe(1);
  cancel();
  expect(clearTimeoutSpy).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
  await vi.advanceTimersByTimeAsync(5000);
  expect(task).not.toHaveBeenCalled();
});

it("skips scheduling when navigator.connection.saveData is true", async () => {
  vi.useFakeTimers();
  Object.defineProperty(window.navigator, "connection", {
    configurable: true,
    value: { saveData: true },
  });
  const idleSpy = vi.fn();
  Object.defineProperty(window, "requestIdleCallback", {
    configurable: true,
    value: idleSpy,
  });
  const task = vi.fn(() => Promise.resolve());
  const cancel = preloadWhenIdle([task]);
  await vi.advanceTimersByTimeAsync(5000);
  expect(idleSpy).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
  expect(task).not.toHaveBeenCalled();
  cancel();
});

it("uses requestIdleCallback sequentially and calls cancelIdleCallback on cancel", async () => {
  const callbacks: Array<() => void> = [];
  const cancelIdle = vi.fn();
  const requestIdle = vi.fn((cb: () => void) => {
    callbacks.push(cb);
    return callbacks.length;
  });
  Object.defineProperty(window, "requestIdleCallback", {
    configurable: true,
    value: requestIdle,
  });
  Object.defineProperty(window, "cancelIdleCallback", {
    configurable: true,
    value: cancelIdle,
  });

  const order: string[] = [];
  const cancel = preloadWhenIdle([
    () => (order.push("first"), Promise.resolve()),
    () => (order.push("second"), Promise.resolve()),
  ]);
  expect(requestIdle).toHaveBeenCalledTimes(1);
  callbacks[0]?.();
  await Promise.resolve();
  await Promise.resolve();
  expect(order).toEqual(["first"]);
  expect(requestIdle).toHaveBeenCalledTimes(2);

  cancel();
  expect(cancelIdle).toHaveBeenCalledWith(2);
  callbacks[1]?.();
  await Promise.resolve();
  expect(order).toEqual(["first"]);
});
