import { describe, expect, it } from "vitest";
import type { CurrentSession, Measurement, PathMeasurementType } from "../types/domain";
import { measurementResultsMm } from "../utils/geometry";
import { translateMeasurementPoints } from "../features/viewer/measurementDrag";
import {
  createEmptySession,
  initialSessionState,
  sessionReducer,
  type SessionCommandResult,
} from "./sessionState";

function session(): CurrentSession {
  return createEmptySession({ name: "plan.pdf", size: 100, lastModified: 1 }, 2);
}

describe("SessionState", () => {
  describe("count item names", () => {
    function countState(): SessionCommandResult {
      const state: SessionCommandResult = { session: session(), error: null };
      const base = {
        type: "count" as const,
        calibrationId: null,
        classificationValueIds: [],
        visible: true,
      };
      state.session!.pages[1]!.measurements = [
        {
          ...base,
          id: "source",
          name: "Doors",
          points: [
            { x: 0, y: 0 },
            { x: 1, y: 1 },
            { x: 2, y: 2 },
          ],
          itemNames: ["Entrance", "", "Back"],
        },
        { ...base, id: "target", name: "Windows", points: [{ x: 9, y: 9 }] },
      ];
      return state;
    }
    const names = (state: SessionCommandResult, id: string) => {
      const measurement = state.session!.pages[1]!.measurements.find((item) => item.id === id)!;
      return "itemNames" in measurement ? measurement.itemNames : undefined;
    };

    it("renames an item, clears it with a blank name, and drops the field when none is left", () => {
      const renamed = sessionReducer(countState(), {
        type: "RENAME_COUNT_ITEM",
        pageNumber: 1,
        id: "source",
        itemIndex: 1,
        name: "  Side  ",
      });
      expect(renamed.error).toBeNull();
      expect(names(renamed, "source")).toEqual(["Entrance", "Side", "Back"]);

      let cleared = renamed;
      for (const itemIndex of [0, 1, 2]) {
        cleared = sessionReducer(cleared, {
          type: "RENAME_COUNT_ITEM",
          pageNumber: 1,
          id: "source",
          itemIndex,
          name: " ",
        });
      }
      expect(names(cleared, "source")).toBeUndefined();
    });

    it("keeps the same session when the name does not change and rejects a missing item", () => {
      const state = countState();
      const same = sessionReducer(state, {
        type: "RENAME_COUNT_ITEM",
        pageNumber: 1,
        id: "source",
        itemIndex: 0,
        name: "Entrance",
      });
      expect(same.session).toBe(state.session);
      const missing = sessionReducer(state, {
        type: "RENAME_COUNT_ITEM",
        pageNumber: 1,
        id: "source",
        itemIndex: 3,
        name: "Nope",
      });
      expect(missing.error).toBe("The selected count item is no longer available.");
    });

    it("removes an item together with its name and keeps the last item", () => {
      const removed = sessionReducer(countState(), {
        type: "REMOVE_COUNT_ITEM",
        pageNumber: 1,
        id: "source",
        itemIndex: 0,
      });
      expect(removed.session!.pages[1]!.measurements[0]!.points).toEqual([
        { x: 1, y: 1 },
        { x: 2, y: 2 },
      ]);
      expect(names(removed, "source")).toEqual(["", "Back"]);

      const last = sessionReducer(countState(), {
        type: "REMOVE_COUNT_ITEM",
        pageNumber: 1,
        id: "target",
        itemIndex: 0,
      });
      expect(last.error).toBe("A count needs at least one item.");
    });

    it("carries the name along when the item moves to another count", () => {
      const moved = sessionReducer(countState(), {
        type: "MOVE_COUNT_ITEM",
        pageNumber: 1,
        sourceId: "source",
        targetId: "target",
        itemIndex: 2,
      });
      expect(moved.error).toBeNull();
      expect(names(moved, "source")).toEqual(["Entrance"]);
      expect(names(moved, "target")).toEqual(["", "Back"]);
    });
  });

  it("resets the label classification when its dimension is deleted", () => {
    const state: SessionCommandResult = { session: session(), error: null };
    state.session!.classificationCatalog.dimensions = [
      { id: "trade", name: "Trade", archived: false, values: [] },
      { id: "phase", name: "Phase", archived: false, values: [] },
    ];
    state.session!.settings.labelClassificationDimensionId = "trade";

    const other = sessionReducer(state, { type: "DELETE_CLASSIFICATION_DIMENSION", id: "phase" });
    expect(other.session?.settings.labelClassificationDimensionId).toBe("trade");
    const deleted = sessionReducer(other, { type: "DELETE_CLASSIFICATION_DIMENSION", id: "trade" });
    expect(deleted.session?.settings.labelClassificationDimensionId).toBeNull();
  });

  it("creates a schema 20 session with empty page-label overrides and existing defaults", () => {
    const created = session();

    expect(created.schemaVersion).toBe(20);
    expect(created.pageLabelOverrides).toEqual({});
    expect(created.settings.measurementDecimalPlaces).toBe(2);
    expect(created.settings.areaDisplay).toBe("auto");
    expect(created.settings.csvExport).toEqual({ columnOverrides: {} });
  });

  it("starts without a persistent session or command error", () => {
    expect(initialSessionState).toEqual({ session: null, error: null });
  });

  it("loads a CurrentSession snapshot and clears the previous command error", () => {
    const loaded = sessionReducer(
      { session: null, error: "stale error" },
      { type: "LOAD_SESSION", session: session() },
    );

    expect(loaded.session?.schemaVersion).toBe(20);
    expect(loaded.session?.pageCount).toBe(2);
    expect(loaded.error).toBeNull();
  });

  it("updates persistent pages, measurements, calibrations, settings, and currentPage", () => {
    let state = sessionReducer(initialSessionState, {
      type: "LOAD_SESSION",
      session: session(),
    });
    state = sessionReducer(state, {
      type: "ADD_CALIBRATION",
      pageNumber: 1,
      id: "scale-1",
      name: "Main plan",
      calibration: {
        mode: "uniform",
        start: { x: 0, y: 0 },
        end: { x: 10, y: 0 },
        referenceDistanceMm: 1000,
      },
    });
    state = sessionReducer(state, {
      type: "ADD_MEASUREMENT",
      pageNumber: 1,
      id: "line-1",
      measurementType: "line",
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
      ],
    });
    state = sessionReducer(state, {
      type: "UPDATE_MEASUREMENT",
      pageNumber: 1,
      id: "line-1",
      points: [
        { x: 0, y: 0 },
        { x: 20, y: 0 },
      ],
    });
    state = sessionReducer(state, {
      type: "UPDATE_SETTINGS",
      settings: {
        displayUnit: "ft-in",
        areaDisplay: "ac",
        showLabels: false,
        measurementDecimalPlaces: 6,
        csvExport: { columnOverrides: { name: false } },
      },
    });
    state = sessionReducer(state, { type: "UPDATE_PAGE", pageNumber: 2 });

    expect(state.session?.currentPage).toBe(2);
    expect(state.session?.settings).toMatchObject({
      displayUnit: "ft-in",
      areaDisplay: "ac",
      showLabels: false,
      measurementDecimalPlaces: 6,
    });
    expect(state.session?.pages[1]?.measurements[0]?.points).toEqual([
      { x: 0, y: 0 },
      { x: 20, y: 0 },
    ]);
    expect(state.session).not.toHaveProperty("selectedMeasurementId");
    expect(state.session).not.toHaveProperty("activeTool");
    expect(state.session?.schemaVersion).toBe(20);
    expect(state.session?.settings.csvExport).toEqual({
      columnOverrides: { name: false },
    });
  });

  it("sets and clears an optional measurement note", () => {
    let state = sessionReducer(initialSessionState, { type: "LOAD_SESSION", session: session() });
    state = sessionReducer(state, {
      type: "ADD_CALIBRATION",
      pageNumber: 1,
      id: "scale-1",
      name: "Main plan",
      calibration: {
        mode: "uniform",
        start: { x: 0, y: 0 },
        end: { x: 10, y: 0 },
        referenceDistanceMm: 1000,
      },
    });
    state = sessionReducer(state, {
      type: "ADD_MEASUREMENT",
      pageNumber: 1,
      id: "line-1",
      measurementType: "line",
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
      ],
    });
    state = sessionReducer(state, {
      type: "SET_MEASUREMENT_NOTE",
      pageNumber: 1,
      id: "line-1",
      note: "  Confirm wall finish.  ",
    });

    expect(state.session?.pages[1]?.measurements[0]?.note).toBe("Confirm wall finish.");
    state = sessionReducer(state, {
      type: "SET_MEASUREMENT_NOTE",
      pageNumber: 1,
      id: "line-1",
      note: "   ",
    });
    expect(state.session?.pages[1]?.measurements[0]).not.toHaveProperty("note");
  });

  it("sets, trims, removes, and preserves independent page-label overrides immutably", () => {
    const original = session();
    let state: SessionCommandResult = { session: original, error: null };

    state = sessionReducer(state, {
      type: "SET_PAGE_LABEL_OVERRIDE",
      pageNumber: 2,
      label: "Second",
    });
    const afterSecond = state.session!;
    state = sessionReducer(state, {
      type: "SET_PAGE_LABEL_OVERRIDE",
      pageNumber: 1,
      label: "  A-101  ",
    });
    const afterFirst = state.session!;

    expect(original.pageLabelOverrides).toEqual({});
    expect(afterSecond).not.toBe(original);
    expect(afterSecond.pageLabelOverrides).toEqual({ 2: "Second" });
    expect(afterFirst).not.toBe(afterSecond);
    expect(afterFirst.pageLabelOverrides).toEqual({ 1: "A-101", 2: "Second" });

    state = sessionReducer(state, {
      type: "SET_PAGE_LABEL_OVERRIDE",
      pageNumber: 1,
      label: "   ",
    });
    expect(state.session?.pageLabelOverrides).toEqual({ 2: "Second" });
  });

  it("treats removal of a missing override as a semantic no-op", () => {
    const original = session();
    const state = sessionReducer(
      { session: original, error: "stale" },
      { type: "REMOVE_PAGE_LABEL_OVERRIDE", pageNumber: 1 },
    );

    expect(state.session).toBe(original);
    expect(state.session?.pageLabelOverrides).toEqual({});
    expect(state.error).toBeNull();
  });

  it("rejects out-of-range pages and control characters without mutating page-label overrides", () => {
    const original = session();
    for (const [action, error] of [
      [{ type: "SET_PAGE_LABEL_OVERRIDE" as const, pageNumber: 0, label: "A" }, "page"],
      [{ type: "SET_PAGE_LABEL_OVERRIDE" as const, pageNumber: 3, label: "A" }, "page"],
      [{ type: "SET_PAGE_LABEL_OVERRIDE" as const, pageNumber: 1, label: "A\nB" }, "label"],
      [{ type: "SET_PAGE_LABEL_OVERRIDE" as const, pageNumber: 1, label: "A\tB" }, "label"],
      [{ type: "SET_PAGE_LABEL_OVERRIDE" as const, pageNumber: 1, label: "A\u007fB" }, "label"],
    ] as const) {
      const state = sessionReducer({ session: original, error: null }, action);
      expect(state.session).toBe(original);
      expect(state.session?.pageLabelOverrides).toEqual({});
      expect(state.error).toBe(
        error === "page"
          ? "The selected page is no longer available."
          : "Page labels must be single-line text without control characters.",
      );
    }
  });

  it("keeps the authoritative measurement points when an update is invalid", () => {
    let state = sessionReducer(initialSessionState, {
      type: "LOAD_SESSION",
      session: session(),
    });
    state = sessionReducer(state, {
      type: "ADD_CALIBRATION",
      pageNumber: 1,
      id: "scale-1",
      name: "Main plan",
      calibration: {
        mode: "uniform",
        start: { x: 0, y: 0 },
        end: { x: 10, y: 0 },
        referenceDistanceMm: 1000,
      },
    });
    state = sessionReducer(state, {
      type: "ADD_MEASUREMENT",
      pageNumber: 1,
      id: "line-1",
      measurementType: "line",
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
      ],
    });

    state = sessionReducer(state, {
      type: "UPDATE_MEASUREMENT",
      pageNumber: 1,
      id: "line-1",
      points: [
        { x: 0, y: 0 },
        { x: 0, y: 0 },
      ],
    });

    expect(state.session?.pages[1]?.measurements[0]?.points).toEqual([
      { x: 0, y: 0 },
      { x: 10, y: 0 },
    ]);
  });

  it("keeps the previous Polygon geometry when a vertex edit would create a crossing", () => {
    let state = sessionReducer(initialSessionState, {
      type: "LOAD_SESSION",
      session: session(),
    });
    state = sessionReducer(state, {
      type: "ADD_CALIBRATION",
      pageNumber: 1,
      id: "scale-1",
      name: "Main plan",
      calibration: {
        mode: "uniform",
        start: { x: 0, y: 0 },
        end: { x: 10, y: 0 },
        referenceDistanceMm: 1000,
      },
    });
    const originalPoints = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
      { x: 0, y: 10 },
    ];
    state = sessionReducer(state, {
      type: "ADD_MEASUREMENT",
      pageNumber: 1,
      id: "polygon-1",
      measurementType: "polygon",
      points: originalPoints,
    });

    state = sessionReducer(state, {
      type: "UPDATE_MEASUREMENT",
      pageNumber: 1,
      id: "polygon-1",
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: -5, y: 5 },
        { x: 0, y: 10 },
      ],
    });

    expect(state.session?.pages[1]?.measurements[0]?.points).toEqual(originalPoints);
  });

  it.each([
    [
      "line",
      [
        { x: 10, y: 15 },
        { x: 35, y: 28 },
      ],
    ],
    [
      "polyline",
      [
        { x: 10, y: 15 },
        { x: 35, y: 28 },
        { x: 44, y: 50 },
      ],
    ],
    [
      "polygon",
      [
        { x: 10, y: 15 },
        { x: 40, y: 15 },
        { x: 44, y: 50 },
        { x: 14, y: 45 },
      ],
    ],
  ] as const)(
    "translates only %s points while preserving metadata and measured values",
    (type, points) => {
      const current = session();
      const calibration = {
        id: "scale-1",
        name: "Main plan",
        mode: "uniform" as const,
        start: { x: 0, y: 0 },
        end: { x: 10, y: 0 },
        referenceDistanceMm: 1000,
      };
      current.pages[1]!.calibrations = [calibration];
      current.pages[1]!.activeCalibrationId = calibration.id;
      current.classificationCatalog.dimensions = [
        {
          id: "trade",
          name: "Trade",
          archived: false,
          values: [{ id: "electrical", name: "Electrical", archived: false }],
        },
      ];
      const source: Measurement = {
        id: `${type}-move`,
        type: type as PathMeasurementType,
        name: "Preserved name",
        calibrationId: calibration.id,
        points: points.map((point) => ({ ...point })),
        classificationValueIds: ["electrical"],
        visible: false,
      };
      current.pages[1]!.measurements = [source];
      const countersBefore = structuredClone(current.pages[1]!.nextMeasurementNumber);
      const beforeResults = measurementResultsMm(source, calibration);
      const movedPoints = translateMeasurementPoints(source.points, { x: 17.5, y: 9.25 });

      const result = sessionReducer(
        { session: current, error: null },
        { type: "UPDATE_MEASUREMENT", pageNumber: 1, id: source.id, points: movedPoints },
      );
      const moved = result.session?.pages[1]?.measurements[0];

      expect(moved).toEqual({ ...source, points: movedPoints });
      expect(result.session?.pages[1]?.nextMeasurementNumber).toEqual(countersBefore);
      expect(measurementResultsMm(moved!, calibration)).toEqual(beforeResults);
    },
  );

  it("does not let rigid translation bypass historical repair-required Polygon validity", () => {
    const current = session();
    const invalidPoints = [
      { x: 10, y: 10 },
      { x: 30, y: 30 },
      { x: 10, y: 30 },
      { x: 30, y: 10 },
    ];
    current.pages[1]!.measurements = [
      {
        id: "repair-required",
        type: "polygon",
        name: "Historical polygon",
        calibrationId: "legacy-scale",
        points: invalidPoints,
        classificationValueIds: [],
        visible: true,
      },
    ];

    const result = sessionReducer(
      { session: current, error: null },
      {
        type: "UPDATE_MEASUREMENT",
        pageNumber: 1,
        id: "repair-required",
        points: translateMeasurementPoints(invalidPoints, { x: 5, y: 7 }),
      },
    );

    expect(result.session?.pages[1]?.measurements[0]?.points).toEqual(invalidPoints);
  });

  it("creates visible measurements and toggles only the requested measurement", () => {
    let state = sessionReducer(initialSessionState, {
      type: "LOAD_SESSION",
      session: session(),
    });
    state = sessionReducer(state, {
      type: "ADD_CALIBRATION",
      pageNumber: 1,
      id: "scale-1",
      name: "Main plan",
      calibration: {
        mode: "uniform",
        start: { x: 0, y: 0 },
        end: { x: 10, y: 0 },
        referenceDistanceMm: 1000,
      },
    });
    for (const id of ["line-1", "line-2"]) {
      state = sessionReducer(state, {
        type: "ADD_MEASUREMENT",
        pageNumber: 1,
        id,
        measurementType: "line",
        points: [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
        ],
      });
    }

    expect(state.session?.pages[1]?.measurements.map((measurement) => measurement.visible)).toEqual(
      [true, true],
    );
    state = sessionReducer(state, {
      type: "SET_MEASUREMENT_VISIBILITY",
      pageNumber: 1,
      id: "line-1",
      visible: false,
    });
    expect(state.session?.pages[1]?.measurements.map((measurement) => measurement.visible)).toEqual(
      [false, true],
    );
    state = sessionReducer(state, {
      type: "SET_MEASUREMENT_VISIBILITY",
      pageNumber: 1,
      id: "line-1",
      visible: true,
    });
    expect(state.session?.pages[1]?.measurements.map((measurement) => measurement.visible)).toEqual(
      [true, true],
    );
  });

  it("updates a page's measurement visibility atomically in bulk", () => {
    let state = sessionReducer(initialSessionState, {
      type: "LOAD_SESSION",
      session: session(),
    });
    for (const pageNumber of [1, 2]) {
      state = sessionReducer(state, {
        type: "ADD_CALIBRATION",
        pageNumber,
        id: `scale-${pageNumber}`,
        name: `Scale ${pageNumber}`,
        calibration: {
          mode: "uniform",
          start: { x: 0, y: 0 },
          end: { x: 10, y: 0 },
          referenceDistanceMm: 1000,
        },
      });
    }
    for (const [pageNumber, id] of [
      [1, "line-1"],
      [1, "line-2"],
      [1, "line-3"],
      [2, "line-other-page"],
    ] as const) {
      state = sessionReducer(state, {
        type: "ADD_MEASUREMENT",
        pageNumber,
        id,
        measurementType: "line",
        points: [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
        ],
      });
    }
    const before = state.session;
    state = sessionReducer(state, {
      type: "SET_MEASUREMENTS_VISIBILITY",
      pageNumber: 1,
      measurementIds: ["line-1", "line-2", "line-1"],
      visible: false,
    });

    expect(state.error).toBeNull();
    expect(state.session?.pages[1]?.measurements.map((measurement) => measurement.visible)).toEqual(
      [false, false, true],
    );
    expect(state.session?.pages[2]?.measurements[0]?.visible).toBe(true);
    expect(state.session?.pages[1]?.measurements[0]).toMatchObject({
      points: before?.pages[1]?.measurements[0]?.points,
      calibrationId: before?.pages[1]?.measurements[0]?.calibrationId,
      classificationValueIds: before?.pages[1]?.measurements[0]?.classificationValueIds,
      name: before?.pages[1]?.measurements[0]?.name,
    });

    const shown = sessionReducer(state, {
      type: "SET_MEASUREMENTS_VISIBILITY",
      pageNumber: 1,
      measurementIds: ["line-1", "line-2"],
      visible: true,
    });
    expect(shown.session?.pages[1]?.measurements.map((measurement) => measurement.visible)).toEqual(
      [true, true, true],
    );

    const noOp = sessionReducer(shown, {
      type: "SET_MEASUREMENTS_VISIBILITY",
      pageNumber: 1,
      measurementIds: [],
      visible: false,
    });
    expect(noOp.session).toBe(shown.session);
    expect(noOp.error).toBeNull();

    const alreadyVisible = sessionReducer(shown, {
      type: "SET_MEASUREMENTS_VISIBILITY",
      pageNumber: 1,
      measurementIds: ["line-1", "line-2"],
      visible: true,
    });
    expect(alreadyVisible.session).toBe(shown.session);
    expect(alreadyVisible.error).toBeNull();

    const rejected = sessionReducer(shown, {
      type: "SET_MEASUREMENTS_VISIBILITY",
      pageNumber: 1,
      measurementIds: ["line-1", "line-missing"],
      visible: false,
    });
    expect(rejected.session).toBe(shown.session);
    expect(rejected.error).toBe("One or more selected measurements are no longer available.");
  });

  it("keeps individual visibility preferences when the global master changes", () => {
    let state = sessionReducer(initialSessionState, {
      type: "LOAD_SESSION",
      session: session(),
    });
    state = sessionReducer(state, {
      type: "ADD_CALIBRATION",
      pageNumber: 1,
      id: "scale-1",
      name: "Main plan",
      calibration: {
        mode: "uniform",
        start: { x: 0, y: 0 },
        end: { x: 10, y: 0 },
        referenceDistanceMm: 1000,
      },
    });
    state = sessionReducer(state, {
      type: "ADD_MEASUREMENT",
      pageNumber: 1,
      id: "line-1",
      measurementType: "line",
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
      ],
    });
    state = sessionReducer(state, {
      type: "SET_MEASUREMENT_VISIBILITY",
      pageNumber: 1,
      id: "line-1",
      visible: false,
    });
    state = sessionReducer(state, {
      type: "UPDATE_SETTINGS",
      settings: { showMeasurements: false },
    });
    state = sessionReducer(state, {
      type: "UPDATE_SETTINGS",
      settings: { showMeasurements: true },
    });

    expect(state.session?.settings.showMeasurements).toBe(true);
    expect(state.session?.pages[1]?.measurements[0]?.visible).toBe(false);
  });

  it("does not partially mutate when a visibility target is missing", () => {
    const state = sessionReducer(initialSessionState, {
      type: "LOAD_SESSION",
      session: session(),
    });
    const missingMeasurement = sessionReducer(state, {
      type: "SET_MEASUREMENT_VISIBILITY",
      pageNumber: 1,
      id: "missing",
      visible: false,
    });
    const missingPage = sessionReducer(state, {
      type: "SET_MEASUREMENT_VISIBILITY",
      pageNumber: 99,
      id: "missing",
      visible: false,
    });

    expect(missingMeasurement.session).toBe(state.session);
    expect(missingPage.session).toBe(state.session);
    expect(missingMeasurement.error).toBe("The selected measurement is no longer available.");
    expect(missingPage.error).toBe("The selected measurement is no longer available.");
  });

  it("clears the persistent session without restoring interaction state", () => {
    const state = sessionReducer(
      { session: session(), error: "a command error" },
      { type: "CLEAR_SESSION" },
    );

    expect(state).toEqual(initialSessionState);
  });

  it("rejects duplicate measurement IDs across different pages", () => {
    let state = sessionReducer(initialSessionState, { type: "LOAD_SESSION", session: session() });
    for (const pageNumber of [1, 2]) {
      state = sessionReducer(state, {
        type: "ADD_CALIBRATION",
        pageNumber,
        id: `scale-${pageNumber}`,
        name: `Scale ${pageNumber}`,
        calibration: {
          mode: "uniform",
          start: { x: 0, y: 0 },
          end: { x: 10, y: 0 },
          referenceDistanceMm: 1000,
        },
      });
    }
    state = sessionReducer(state, {
      type: "ADD_MEASUREMENT",
      pageNumber: 1,
      id: "shared-id",
      measurementType: "line",
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
      ],
    });
    const rejected = sessionReducer(state, {
      type: "ADD_MEASUREMENT",
      pageNumber: 2,
      id: "shared-id",
      measurementType: "line",
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
      ],
    });

    expect(rejected.session).toBe(state.session);
    expect(rejected.session?.pages[2]?.measurements).toHaveLength(0);
    expect(rejected.error).toBe("Measurement IDs must be unique across the session.");
  });

  it.each([
    [
      "line",
      [
        { x: 0, y: 0 },
        { x: 4, y: 0 },
      ],
    ],
    [
      "polyline",
      [
        { x: 0, y: 0 },
        { x: 3, y: 0 },
        { x: 3, y: 4 },
      ],
    ],
    [
      "polygon",
      [
        { x: 0, y: 0 },
        { x: 4, y: 0 },
        { x: 4, y: 3 },
        { x: 0, y: 3 },
      ],
    ],
  ] as const)("pastes a %s with a new ID while preserving its content", (type, points) => {
    let state = sessionReducer(initialSessionState, { type: "LOAD_SESSION", session: session() });
    state = sessionReducer(state, {
      type: "ADD_CALIBRATION",
      pageNumber: 1,
      id: "scale-source",
      name: "Source scale",
      calibration: {
        mode: "uniform",
        start: { x: 0, y: 0 },
        end: { x: 10, y: 0 },
        referenceDistanceMm: 1000,
      },
    });
    state.session!.classificationCatalog.dimensions = [
      {
        id: "trade",
        name: "Trade",
        archived: true,
        values: [{ id: "electrical", name: "Electrical", archived: true }],
      },
    ];
    const source = {
      id: `${type}-source`,
      type,
      name: "Preserved name",
      calibrationId: "scale-source",
      points: points.map((point) => ({ ...point })),
      classificationValueIds: ["electrical"],
      visible: false,
    };
    state.session!.pages[1]!.measurements.push(source);
    const sourceBefore = structuredClone(source);
    const catalogBefore = structuredClone(state.session!.classificationCatalog);

    const pasted = sessionReducer(state, {
      type: "PASTE_MEASUREMENT",
      pageNumber: 1,
      id: `${type}-copy`,
      sourcePageNumber: 1,
      measurement: source,
    });

    expect(pasted.error).toBeNull();
    expect(pasted.session!.pages[1]!.measurements.at(-1)).toEqual({
      ...sourceBefore,
      id: `${type}-copy`,
      visible: true,
    });
    expect(source).toEqual(sourceBefore);
    expect(pasted.session!.classificationCatalog).toEqual(catalogBefore);
    expect(pasted.session!.pages[1]!.nextMeasurementNumber[type]).toBe(1);
    expect(pasted.session!.pages[1]!.measurements.at(-1)!.visible).toBe(true);
  });

  it("keeps the source scale on same-page paste even when another scale is active", () => {
    let state = sessionReducer(initialSessionState, { type: "LOAD_SESSION", session: session() });
    for (const [id, distance] of [
      ["source-scale", 1000],
      ["active-scale", 5000],
    ] as const) {
      state = sessionReducer(state, {
        type: "ADD_CALIBRATION",
        pageNumber: 1,
        id,
        name: id,
        calibration: {
          mode: "uniform",
          start: { x: 0, y: 0 },
          end: { x: 10, y: 0 },
          referenceDistanceMm: distance,
        },
      });
    }
    const source = {
      id: "source",
      type: "line" as const,
      name: "Source",
      calibrationId: "source-scale",
      points: [
        { x: 0, y: 0 },
        { x: 5, y: 0 },
      ],
      classificationValueIds: [],
      visible: true,
    };
    state.session!.pages[1]!.measurements.push(source);

    const pasted = sessionReducer(state, {
      type: "PASTE_MEASUREMENT",
      pageNumber: 1,
      id: "same-page-copy",
      sourcePageNumber: 1,
      measurement: source,
    });

    expect(pasted.session!.pages[1]!.activeCalibrationId).toBe("active-scale");
    expect(pasted.session!.pages[1]!.measurements.at(-1)!.calibrationId).toBe("source-scale");

    let withoutSourceScale = sessionReducer(state, {
      type: "DELETE_MEASUREMENT",
      pageNumber: 1,
      id: source.id,
    });
    withoutSourceScale = sessionReducer(withoutSourceScale, {
      type: "DELETE_CALIBRATION",
      pageNumber: 1,
      calibrationId: "source-scale",
    });
    const rejected = sessionReducer(withoutSourceScale, {
      type: "PASTE_MEASUREMENT",
      pageNumber: 1,
      id: "missing-source-scale-copy",
      sourcePageNumber: 1,
      measurement: source,
    });
    expect(rejected.session).toBe(withoutSourceScale.session);
    expect(rejected.error).toBe("The copied measurement's scale is no longer available.");
  });

  it.each([
    [
      "line",
      [
        { x: 1, y: 2 },
        { x: 6, y: 2 },
      ],
    ],
    [
      "polyline",
      [
        { x: 1, y: 2 },
        { x: 6, y: 2 },
        { x: 6, y: 7 },
      ],
    ],
    [
      "polygon",
      [
        { x: 1, y: 2 },
        { x: 6, y: 2 },
        { x: 6, y: 7 },
        { x: 1, y: 7 },
      ],
    ],
  ] as const)("binds a cross-page %s to the destination active scale", (type, points) => {
    let state = sessionReducer(initialSessionState, { type: "LOAD_SESSION", session: session() });
    for (const [pageNumber, id, distance] of [
      [1, "source-scale", 1000],
      [2, "destination-scale", 2500],
    ] as const) {
      state = sessionReducer(state, {
        type: "ADD_CALIBRATION",
        pageNumber,
        id,
        name: id,
        calibration: {
          mode: "uniform",
          start: { x: 0, y: 0 },
          end: { x: 10, y: 0 },
          referenceDistanceMm: distance,
        },
      });
    }
    const source = {
      id: `${type}-source`,
      type,
      name: "Cross-page source",
      calibrationId: "source-scale",
      points: points.map((point) => ({ ...point })),
      classificationValueIds: [],
      visible: true,
    };
    state.session!.pages[1]!.measurements.push(source);

    const pasted = sessionReducer(state, {
      type: "PASTE_MEASUREMENT",
      pageNumber: 2,
      id: `${type}-cross-page-copy`,
      sourcePageNumber: 1,
      measurement: source,
    });

    expect(pasted.error).toBeNull();
    expect(pasted.session!.pages[2]!.measurements[0]).toMatchObject({
      id: `${type}-cross-page-copy`,
      type,
      calibrationId: "destination-scale",
      name: "Cross-page source",
      points: source.points,
    });
    expect(pasted.session!.pages[2]!.nextMeasurementNumber[type]).toBe(1);
  });

  it("rejects cross-page paste when the destination has no active scale", () => {
    let state = sessionReducer(initialSessionState, { type: "LOAD_SESSION", session: session() });
    for (const [pageNumber, id, distance] of [
      [1, "source-scale", 1000],
      [2, "destination-scale", 2500],
    ] as const) {
      state = sessionReducer(state, {
        type: "ADD_CALIBRATION",
        pageNumber,
        id,
        name: id,
        calibration: {
          mode: "uniform",
          start: { x: 0, y: 0 },
          end: { x: 10, y: 0 },
          referenceDistanceMm: distance,
        },
      });
    }
    const source = {
      id: "source",
      type: "line" as const,
      name: "Cross-page source",
      calibrationId: "source-scale",
      points: [
        { x: 1, y: 2 },
        { x: 6, y: 2 },
      ],
      classificationValueIds: [],
      visible: true,
    };
    state.session!.pages[1]!.measurements.push(source);

    const pasted = sessionReducer(state, {
      type: "PASTE_MEASUREMENT",
      pageNumber: 2,
      id: "cross-page-copy",
      sourcePageNumber: 1,
      measurement: source,
    });
    expect(pasted.error).toBeNull();
    expect(pasted.session!.pages[2]!.measurements[0]).toMatchObject({
      id: "cross-page-copy",
      calibrationId: "destination-scale",
      name: "Cross-page source",
      points: source.points,
    });

    const withoutDestinationScale = structuredClone(state.session!);
    withoutDestinationScale.pages[2]!.calibrations = [];
    withoutDestinationScale.pages[2]!.activeCalibrationId = null;
    const rejected = sessionReducer(
      { session: withoutDestinationScale, error: null },
      {
        type: "PASTE_MEASUREMENT",
        pageNumber: 2,
        id: "rejected-copy",
        sourcePageNumber: 1,
        measurement: source,
      },
    );
    expect(rejected.session).toBe(withoutDestinationScale);
    expect(rejected.session!.pages[2]!.measurements).toEqual([]);
    expect(rejected.error).toBe("Select a valid scale on this page before pasting measurements.");
  });

  it("creates independent repeated pastes and rejects duplicate IDs without mutating the source", () => {
    let state = sessionReducer(initialSessionState, { type: "LOAD_SESSION", session: session() });
    state = sessionReducer(state, {
      type: "ADD_CALIBRATION",
      pageNumber: 1,
      id: "scale-1",
      name: "Scale 1",
      calibration: {
        mode: "uniform",
        start: { x: 0, y: 0 },
        end: { x: 10, y: 0 },
        referenceDistanceMm: 1000,
      },
    });
    const source = {
      id: "source",
      type: "polyline" as const,
      name: "Repeated",
      calibrationId: "scale-1",
      points: [
        { x: 0, y: 0 },
        { x: 4, y: 0 },
        { x: 4, y: 3 },
      ],
      classificationValueIds: [],
      visible: true,
    };
    state.session!.pages[1]!.measurements.push(source);
    for (const id of ["copy-1", "copy-2"]) {
      state = sessionReducer(state, {
        type: "PASTE_MEASUREMENT",
        pageNumber: 1,
        id,
        sourcePageNumber: 1,
        measurement: source,
      });
    }
    const [first, second] = state.session!.pages[1]!.measurements.slice(1);
    first!.points[0]!.x = 99;
    first!.classificationValueIds.push("local-only");
    expect(second!.points[0]!.x).toBe(0);
    expect(second!.classificationValueIds).toEqual([]);
    expect(source.points[0]!.x).toBe(0);

    const rejected = sessionReducer(state, {
      type: "PASTE_MEASUREMENT",
      pageNumber: 1,
      id: "copy-2",
      sourcePageNumber: 1,
      measurement: source,
    });
    expect(rejected.session).toBe(state.session);
    expect(rejected.error).toBe("Measurement IDs must be unique across the session.");
  });

  it("does not duplicate repair-only invalid polygon geometry", () => {
    let state = sessionReducer(initialSessionState, { type: "LOAD_SESSION", session: session() });
    state = sessionReducer(state, {
      type: "ADD_CALIBRATION",
      pageNumber: 1,
      id: "scale-1",
      name: "Scale 1",
      calibration: {
        mode: "uniform",
        start: { x: 0, y: 0 },
        end: { x: 10, y: 0 },
        referenceDistanceMm: 1000,
      },
    });
    const historicalCrossingPolygon = {
      id: "historical-crossing-polygon",
      type: "polygon" as const,
      name: "Historical crossing polygon",
      calibrationId: "scale-1",
      points: [
        { x: 0, y: 0 },
        { x: 4, y: 4 },
        { x: 0, y: 4 },
        { x: 4, y: 0 },
      ],
      classificationValueIds: [],
      visible: true,
    };

    const pasted = sessionReducer(state, {
      type: "PASTE_MEASUREMENT",
      pageNumber: 1,
      id: "invalid-copy",
      sourcePageNumber: 1,
      measurement: historicalCrossingPolygon,
    });

    expect(pasted.session).toBe(state.session);
    expect(pasted.session!.pages[1]!.measurements).toEqual([]);
    expect(pasted.error).toBe("The copied polygon is no longer valid.");
  });

  it("renames and reassigns existing calibrations by ID without changing geometry", () => {
    let state = sessionReducer(initialSessionState, {
      type: "LOAD_SESSION",
      session: session(),
    });
    state = sessionReducer(state, {
      type: "ADD_CALIBRATION",
      pageNumber: 1,
      id: "scale-1",
      name: "Main plan",
      calibration: {
        mode: "uniform",
        start: { x: 0, y: 0 },
        end: { x: 10, y: 0 },
        referenceDistanceMm: 1000,
      },
    });
    state = sessionReducer(state, {
      type: "ADD_CALIBRATION",
      pageNumber: 1,
      id: "scale-2",
      name: "Detail",
      calibration: {
        mode: "uniform",
        start: { x: 0, y: 0 },
        end: { x: 20, y: 0 },
        referenceDistanceMm: 1000,
      },
    });
    state = sessionReducer(state, {
      type: "ADD_MEASUREMENT",
      pageNumber: 1,
      id: "line-1",
      measurementType: "line",
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
      ],
    });
    const originalCalibration = state.session?.pages[1]?.calibrations[0];

    state = sessionReducer(state, {
      type: "RENAME_CALIBRATION",
      pageNumber: 1,
      calibrationId: "scale-1",
      name: "Renamed",
    });
    state = sessionReducer(state, {
      type: "ASSIGN_MEASUREMENT_CALIBRATION",
      pageNumber: 1,
      measurementId: "line-1",
      calibrationId: "scale-2",
    });

    expect(state.session?.pages[1]?.calibrations[0]?.name).toBe("Renamed");
    expect(state.session?.pages[1]?.calibrations[0]).toMatchObject({
      start: originalCalibration?.mode === "uniform" ? originalCalibration.start : undefined,
      end: originalCalibration?.mode === "uniform" ? originalCalibration.end : undefined,
      referenceDistanceMm:
        originalCalibration?.mode === "uniform"
          ? originalCalibration.referenceDistanceMm
          : undefined,
    });
    expect(state.session?.pages[1]?.measurements[0]?.calibrationId).toBe("scale-2");
    expect(state.session?.pages[1]?.measurements[0]?.points).toEqual([
      { x: 0, y: 0 },
      { x: 10, y: 0 },
    ]);
  });

  it("trims scale renames, allows duplicate names, and preserves calibration identity and links", () => {
    let state = sessionReducer(initialSessionState, {
      type: "LOAD_SESSION",
      session: session(),
    });
    state = sessionReducer(state, {
      type: "ADD_CALIBRATION",
      pageNumber: 1,
      id: "scale-1",
      name: "Main plan",
      calibration: {
        mode: "uniform",
        start: { x: 1, y: 2 },
        end: { x: 11, y: 2 },
        referenceDistanceMm: 1250,
      },
    });
    state = sessionReducer(state, {
      type: "ADD_MEASUREMENT",
      pageNumber: 1,
      id: "line-1",
      measurementType: "line",
      points: [
        { x: 1, y: 2 },
        { x: 6, y: 2 },
      ],
    });
    state = sessionReducer(state, {
      type: "ADD_CALIBRATION",
      pageNumber: 1,
      id: "scale-2",
      name: "Detail",
      calibration: {
        mode: "uniform",
        start: { x: 0, y: 0 },
        end: { x: 20, y: 0 },
        referenceDistanceMm: 5000,
      },
    });
    state = sessionReducer(state, {
      type: "SET_ACTIVE_CALIBRATION",
      pageNumber: 1,
      calibrationId: "scale-1",
    });
    const before = structuredClone(state.session!.pages[1]!.calibrations[0]!);

    state = sessionReducer(state, {
      type: "RENAME_CALIBRATION",
      pageNumber: 1,
      calibrationId: "scale-1",
      name: "  Detail  ",
    });

    const page = state.session!.pages[1]!;
    expect(page.calibrations.map((calibration) => calibration.name)).toEqual(["Detail", "Detail"]);
    expect(page.calibrations[0]).toEqual({ ...before, name: "Detail" });
    expect(page.activeCalibrationId).toBe("scale-1");
    expect(page.measurements[0]!.calibrationId).toBe("scale-1");
    expect(page.measurements[0]!.points).toEqual([
      { x: 1, y: 2 },
      { x: 6, y: 2 },
    ]);
  });

  it("only deletes an unused calibration and keeps the active ID valid", () => {
    let state = sessionReducer(initialSessionState, {
      type: "LOAD_SESSION",
      session: session(),
    });
    for (const [id, name, endX] of [
      ["scale-1", "Main plan", 10],
      ["scale-2", "Detail", 20],
    ] as const) {
      state = sessionReducer(state, {
        type: "ADD_CALIBRATION",
        pageNumber: 1,
        id,
        name,
        calibration: {
          mode: "uniform",
          start: { x: 0, y: 0 },
          end: { x: endX, y: 0 },
          referenceDistanceMm: 1000,
        },
      });
    }

    const blocked = sessionReducer(state, {
      type: "ADD_MEASUREMENT",
      pageNumber: 1,
      id: "line-1",
      measurementType: "line",
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
      ],
    });
    const refused = sessionReducer(blocked, {
      type: "DELETE_CALIBRATION",
      pageNumber: 1,
      calibrationId: "scale-2",
    });
    expect(refused.session?.pages[1]?.calibrations).toHaveLength(2);
    expect(refused.error).toBe("Cannot delete a scale that is used by measurements.");

    const deleted = sessionReducer(
      { ...refused, error: null },
      { type: "DELETE_CALIBRATION", pageNumber: 1, calibrationId: "scale-1" },
    );
    expect(deleted.session?.pages[1]?.calibrations.map((calibration) => calibration.id)).toEqual([
      "scale-2",
    ]);
    expect(deleted.session?.pages[1]?.activeCalibrationId).toBe("scale-2");
  });

  describe("revision clouds without a scale", () => {
    const cloudPoints = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
      { x: 0, y: 10 },
    ];
    const scale = {
      mode: "uniform" as const,
      start: { x: 0, y: 0 },
      end: { x: 10, y: 0 },
      referenceDistanceMm: 1000,
    };

    function withScale(state: SessionCommandResult, pageNumber: number, id: string) {
      return sessionReducer(state, {
        type: "ADD_CALIBRATION",
        pageNumber,
        id,
        name: id,
        calibration: scale,
      });
    }

    it("creates sessions that do not measure clouds as rectangles and updates the setting", () => {
      let state = sessionReducer(initialSessionState, { type: "LOAD_SESSION", session: session() });
      expect(state.session?.settings.measureClouds).toBe(false);

      state = sessionReducer(state, {
        type: "UPDATE_SETTINGS",
        settings: { measureClouds: true },
      });
      expect(state.session?.settings.measureClouds).toBe(true);
      expect(state.session?.settings.areaDisplay).toBe("auto");
      expect(state.error).toBeNull();
    });

    it("adds a cloud to a page without scales with a null calibration", () => {
      const state = sessionReducer(
        { session: session(), error: null },
        {
          type: "ADD_MEASUREMENT",
          pageNumber: 1,
          id: "cloud-1",
          measurementType: "cloud",
          points: cloudPoints,
        },
      );

      expect(state.error).toBeNull();
      expect(state.session?.pages[1]?.calibrations).toEqual([]);
      expect(state.session?.pages[1]?.measurements).toEqual([
        {
          id: "cloud-1",
          type: "cloud",
          name: "Cloud 1",
          calibrationId: null,
          points: cloudPoints,
          classificationValueIds: [],
          visible: true,
        },
      ]);
      expect(state.session?.pages[1]?.nextMeasurementNumber.cloud).toBe(2);
    });

    it("gives a new cloud the active scale when the page has one", () => {
      let state = withScale({ session: session(), error: null }, 1, "scale-1");
      state = sessionReducer(state, {
        type: "ADD_MEASUREMENT",
        pageNumber: 1,
        id: "cloud-1",
        measurementType: "cloud",
        points: cloudPoints,
      });

      expect(state.session?.pages[1]?.measurements[0]).toMatchObject({ calibrationId: "scale-1" });
    });

    it.each([
      [
        "line",
        [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
        ],
      ],
      [
        "polyline",
        [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
          { x: 10, y: 10 },
        ],
      ],
      [
        "polygon",
        [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
          { x: 10, y: 10 },
        ],
      ],
      ["rectangle", cloudPoints],
      ["ellipse", cloudPoints],
    ] as const)("still rejects a %s on a page without scales", (measurementType, points) => {
      const initial = { session: session(), error: null };
      const rejected = sessionReducer(initial, {
        type: "ADD_MEASUREMENT",
        pageNumber: 1,
        id: "shape-1",
        measurementType,
        points: [...points],
      });

      expect(rejected.error).toBe("Select a valid scale before creating measurements.");
      expect(rejected.session).toBe(initial.session);
      expect(rejected.session?.pages[1]?.measurements).toEqual([]);
    });

    it("pastes a cloud without a scale on its own page keeping the null calibration", () => {
      let state = sessionReducer(
        { session: session(), error: null },
        {
          type: "ADD_MEASUREMENT",
          pageNumber: 1,
          id: "cloud-1",
          measurementType: "cloud",
          points: cloudPoints,
        },
      );
      state = withScale(state, 1, "scale-1");
      const source = state.session!.pages[1]!.measurements[0]!;

      const pasted = sessionReducer(state, {
        type: "PASTE_MEASUREMENT",
        pageNumber: 1,
        id: "cloud-copy",
        sourcePageNumber: 1,
        measurement: source,
      });

      expect(pasted.error).toBeNull();
      expect(pasted.session?.pages[1]?.measurements.at(-1)).toMatchObject({
        id: "cloud-copy",
        type: "cloud",
        calibrationId: null,
      });
    });

    it("pastes a cloud on another page, adopting its active scale or none", () => {
      let state = sessionReducer(
        { session: session(), error: null },
        {
          type: "ADD_MEASUREMENT",
          pageNumber: 1,
          id: "cloud-1",
          measurementType: "cloud",
          points: cloudPoints,
        },
      );
      const source = state.session!.pages[1]!.measurements[0]!;
      const withoutScale = sessionReducer(state, {
        type: "PASTE_MEASUREMENT",
        pageNumber: 2,
        id: "cloud-copy-1",
        sourcePageNumber: 1,
        measurement: source,
      });
      expect(withoutScale.error).toBeNull();
      expect(withoutScale.session?.pages[2]?.measurements[0]).toMatchObject({
        id: "cloud-copy-1",
        calibrationId: null,
      });

      state = withScale(state, 2, "scale-2");
      const withScaleOnTarget = sessionReducer(state, {
        type: "PASTE_MEASUREMENT",
        pageNumber: 2,
        id: "cloud-copy-2",
        sourcePageNumber: 1,
        measurement: source,
      });
      expect(withScaleOnTarget.error).toBeNull();
      expect(withScaleOnTarget.session?.pages[2]?.measurements[0]).toMatchObject({
        id: "cloud-copy-2",
        calibrationId: "scale-2",
      });
    });

    it("keeps rejecting a same-page paste of a cloud whose scale no longer exists", () => {
      const state = { session: session(), error: null } as SessionCommandResult;
      const orphan: Measurement = {
        id: "cloud-orphan",
        type: "cloud",
        name: "Cloud orphan",
        calibrationId: "missing-scale",
        points: cloudPoints,
        classificationValueIds: [],
        visible: true,
      } as unknown as Measurement;

      const rejected = sessionReducer(state, {
        type: "PASTE_MEASUREMENT",
        pageNumber: 1,
        id: "cloud-copy",
        sourcePageNumber: 1,
        measurement: orphan,
      });

      expect(rejected.session).toBe(state.session);
      expect(rejected.error).toBe("The copied measurement's scale is no longer available.");
    });

    it("keeps rejecting a paste of a line without a calibration on the same page", () => {
      const state = { session: session(), error: null } as SessionCommandResult;
      const line = {
        id: "line-orphan",
        type: "line",
        name: "Line orphan",
        calibrationId: null,
        points: [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
        ],
        classificationValueIds: [],
        visible: true,
      } as unknown as Measurement;

      const rejected = sessionReducer(state, {
        type: "PASTE_MEASUREMENT",
        pageNumber: 1,
        id: "line-copy",
        sourcePageNumber: 1,
        measurement: line,
      });

      expect(rejected.session).toBe(state.session);
      expect(rejected.error).toBe("The copied measurement's scale is no longer available.");
    });

    it("deleting a scale never touches clouds without one, and they can be assigned a scale later", () => {
      let state = sessionReducer(
        { session: session(), error: null },
        {
          type: "ADD_MEASUREMENT",
          pageNumber: 1,
          id: "cloud-1",
          measurementType: "cloud",
          points: cloudPoints,
        },
      );
      state = withScale(state, 1, "scale-1");

      const deleted = sessionReducer(state, {
        type: "DELETE_CALIBRATION",
        pageNumber: 1,
        calibrationId: "scale-1",
      });
      expect(deleted.error).toBeNull();
      expect(deleted.session?.pages[1]?.calibrations).toEqual([]);
      expect(deleted.session?.pages[1]?.measurements).toHaveLength(1);
      expect(deleted.session?.pages[1]?.measurements[0]).toMatchObject({ calibrationId: null });

      const assigned = sessionReducer(state, {
        type: "ASSIGN_MEASUREMENT_CALIBRATION",
        pageNumber: 1,
        measurementId: "cloud-1",
        calibrationId: "scale-1",
      });
      expect(assigned.error).toBeNull();
      expect(assigned.session?.pages[1]?.measurements[0]).toMatchObject({
        calibrationId: "scale-1",
      });
      const blocked = sessionReducer(assigned, {
        type: "DELETE_CALIBRATION",
        pageNumber: 1,
        calibrationId: "scale-1",
      });
      expect(blocked.error).toBe("Cannot delete a scale that is used by measurements.");
    });
  });

  describe("classification rates and currency", () => {
    const wall = { source: "length", factorMm: 2700 } as const;
    const slab = { source: "area", factorMm: 150 } as const;
    const wallPrice = { amount: 25, basis: "derived", unit: "m²" } as const;

    function ratesState(): SessionCommandResult {
      const created = session();
      created.classificationCatalog.dimensions = [
        {
          id: "element",
          name: "Element",
          archived: false,
          values: [
            { id: "wall", name: "Wall", archived: false },
            { id: "slab", name: "Slab", archived: false },
          ],
        },
        {
          id: "finish",
          name: "Finish",
          archived: false,
          values: [{ id: "paint", name: "Paint", archived: false }],
        },
      ];
      return { session: created, error: null };
    }

    function withRates(
      state: SessionCommandResult,
      valueId: string,
      derivation: CurrentSession["classificationRates"][number]["derivation"],
      price: CurrentSession["classificationRates"][number]["price"],
    ) {
      return sessionReducer(state, {
        type: "SET_CLASSIFICATION_VALUE_RATES",
        valueId,
        derivation,
        price,
      });
    }

    it("starts without a currency or rates", () => {
      expect(session().settings.currency).toBeNull();
      expect(session().classificationRates).toEqual([]);
    });

    it("stores rates in catalogue order whatever the order they were set in", () => {
      let state = withRates(ratesState(), "paint", null, { ...wallPrice, basis: "area" });
      state = withRates(state, "slab", slab, null);
      state = withRates(state, "wall", wall, wallPrice);

      expect(state.error).toBeNull();
      expect(state.session!.classificationRates).toStrictEqual([
        { valueId: "wall", derivation: wall, price: wallPrice },
        { valueId: "slab", derivation: slab, price: null },
        { valueId: "paint", derivation: null, price: { ...wallPrice, basis: "area" } },
      ]);
    });

    it("keeps the same state when the rates do not change and removes them when both are null", () => {
      const state = withRates(ratesState(), "wall", wall, wallPrice);

      const same = withRates(state, "wall", { ...wall }, { ...wallPrice });
      expect(same.session).toBe(state.session);
      expect(same.error).toBeNull();

      const changed = withRates(state, "wall", { ...wall, factorMm: 2800 }, wallPrice);
      expect(changed.session!.classificationRates[0]!.derivation!.factorMm).toBe(2800);

      const removed = withRates(state, "wall", null, null);
      expect(removed.session!.classificationRates).toEqual([]);
      expect(withRates(removed, "wall", null, null).session).toBe(removed.session);
    });

    it.each([
      ["an unknown value", "gone", wall, null],
      ["a dimension", "element", wall, null],
      ["a zero factor", "wall", { ...wall, factorMm: 0 }, null],
      ["a negative price", "wall", null, { ...wallPrice, amount: -1 }],
      ["a derived price without a derivation", "wall", null, wallPrice],
      ["a unit that does not fit the basis", "wall", null, { ...wallPrice, basis: "count" }],
    ] as const)("rejects rates with %s", (_name, valueId, derivation, price) => {
      const state = ratesState();
      const result = withRates(state, valueId, derivation as never, price as never);
      expect(result.session).toBe(state.session);
      expect(result.error).toBe("The classification rates are invalid.");
    });

    it("drops a value's rates when the value is deleted and keeps the array otherwise", () => {
      let state = withRates(ratesState(), "wall", wall, wallPrice);
      state = withRates(state, "paint", null, { ...wallPrice, basis: "area" });
      const rates = state.session!.classificationRates;

      const unrelated = sessionReducer(state, {
        type: "DELETE_CLASSIFICATION_VALUE",
        dimensionId: "element",
        id: "slab",
      });
      expect(unrelated.session!.classificationRates).toBe(rates);

      const deleted = sessionReducer(state, {
        type: "DELETE_CLASSIFICATION_VALUE",
        dimensionId: "element",
        id: "wall",
      });
      expect(deleted.session!.classificationRates.map(({ valueId }) => valueId)).toEqual(["paint"]);
    });

    it("drops the rates of every value of a deleted dimension", () => {
      let state = withRates(ratesState(), "wall", wall, wallPrice);
      state = withRates(state, "slab", slab, null);
      state = withRates(state, "paint", null, { ...wallPrice, basis: "area" });

      const deleted = sessionReducer(state, {
        type: "DELETE_CLASSIFICATION_DIMENSION",
        id: "element",
      });

      expect(deleted.session!.classificationRates.map(({ valueId }) => valueId)).toEqual(["paint"]);
    });

    it("keeps archived values' rates", () => {
      const state = withRates(ratesState(), "wall", wall, wallPrice);
      const archived = sessionReducer(state, {
        type: "ARCHIVE_CLASSIFICATION_VALUE",
        dimensionId: "element",
        id: "wall",
      });
      expect(archived.session!.classificationRates).toBe(state.session!.classificationRates);
    });

    it.each(["EUR", null])("sets the currency to %s", (currency) => {
      const state = sessionReducer(ratesState(), {
        type: "UPDATE_SETTINGS",
        settings: { currency },
      });
      expect(state.error).toBeNull();
      expect(state.session!.settings.currency).toBe(currency);
    });

    it.each(["eur", "EURO", "", "€", "E1R"])("rejects the currency %j", (currency) => {
      const state = ratesState();
      const result = sessionReducer(state, { type: "UPDATE_SETTINGS", settings: { currency } });
      expect(result.session).toBe(state.session);
      expect(result.error).toBe("The currency is invalid.");
    });

    it("rejects an undefined currency and leaves other settings updates alone", () => {
      const state = ratesState();
      const result = sessionReducer(state, {
        type: "UPDATE_SETTINGS",
        settings: { currency: undefined },
      });
      expect(result.session).toBe(state.session);
      expect(result.error).toBe("The currency is invalid.");

      const other = sessionReducer(state, {
        type: "UPDATE_SETTINGS",
        settings: { showLabels: false },
      });
      expect(other.error).toBeNull();
      expect(other.session!.settings.currency).toBeNull();
    });
  });
});
