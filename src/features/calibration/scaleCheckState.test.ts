import { it, expect, vi } from "vitest";
import { createScaleCheckStore } from "./scaleCheckState";

it("publishes only active checks and invalidates the result when selecting another span", () => {
  const store = createScaleCheckStore();
  const listener = vi.fn();
  const stop = store.subscribe(listener);
  const start = { x: 1, y: 2 },
    end = { x: 12, y: 2 };
  store.select([start, end]);
  store.complete(1);
  store.clear();
  expect(listener).not.toHaveBeenCalled();
  const scope = {
    pageNumber: 3,
    workspaceVersion: 4,
    activeCalibrationId: "a",
    calibration: {
      id: "a",
      name: "Floor",
      mode: "uniform" as const,
      start,
      end,
      referenceDistanceMm: 110,
    },
  };
  store.begin(scope);
  store.complete(22);
  expect(listener).toHaveBeenCalledTimes(1);
  expect(store.getSnapshot()).toEqual({ ...scope, points: null, referenceDistanceMm: null });
  store.select([start, end]);
  store.complete(120);
  expect(store.getSnapshot()).toEqual({ ...scope, points: [start, end], referenceDistanceMm: 120 });
  store.select([end, start]);
  expect(store.getSnapshot()).toEqual({
    ...scope,
    points: [end, start],
    referenceDistanceMm: null,
  });
  store.clear();
  expect(store.getSnapshot()).toBeNull();
  expect(listener).toHaveBeenCalledTimes(5);
  stop();
  store.begin(scope);
  expect(listener).toHaveBeenCalledTimes(5);
});
