/* @vitest-environment jsdom */

import { expect, it, onTestFinished, vi } from "vitest";
import {
  stubDialogMethods,
  stubMediaQuery,
  stubProperty,
  stubResizeObserver,
} from "./domTestUtils";

it("delivers only to observed targets and disconnects without retaining elements", () => {
  const observers = stubResizeObserver();
  const callback = vi.fn();
  const observer = new ResizeObserver(callback);
  const a = document.createElement("div");
  const b = document.createElement("div");
  observer.observe(a);
  observer.observe(b);
  observer.unobserve(a);
  expect(() => observers[0]!.emit(1, 2, a)).toThrow("unobserved");
  observers[0]!.emit(320, 480, b);
  expect(callback).toHaveBeenCalledExactlyOnceWith(
    [
      expect.objectContaining({
        target: b,
        contentRect: expect.objectContaining({ width: 320, height: 480 }),
      }),
    ],
    observer,
  );
  observer.disconnect();
  expect(() => observers[0]!.emit(1, 2, b)).toThrow("unobserved");
});

it("restores browser globals and prototype descriptors even if they were absent", () => {
  const initial = () => [
    Object.getOwnPropertyDescriptor(window, "ResizeObserver"),
    Object.getOwnPropertyDescriptor(window, "matchMedia"),
    Object.getOwnPropertyDescriptor(Range.prototype, "getClientRects"),
    Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "showModal"),
  ];
  const saved = initial();
  // Finished hooks run after suite teardown, in reverse order.
  onTestFinished(() => {
    expect(initial()).toEqual(saved);
  });
  stubResizeObserver();
  stubMediaQuery("(any-pointer: fine)", true);
  expect(matchMedia("(any-pointer: fine)").matches).toBe(true);
  expect(matchMedia("(pointer: coarse)").matches).toBe(false);
  stubProperty(Range.prototype, "getClientRects", vi.fn());
  onTestFinished(stubDialogMethods());
  expect(initial()).not.toEqual(saved);
});
