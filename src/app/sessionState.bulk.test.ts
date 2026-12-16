import { describe, expect, it } from "vitest";
import { deepFreeze } from "../test/deepFreeze";
import { createEmptySession, sessionReducer, type BulkMeasurementCommand } from "./sessionState";

function fixture(archived = false) {
  const session = createEmptySession({ name: "plan.pdf", size: 1, lastModified: 1 }, 2);
  session.classificationCatalog.dimensions = [
    {
      id: "trade",
      name: "Trade",
      archived,
      values: [
        { id: "old", name: "Old", archived: true },
        { id: "new", name: "New", archived: false },
      ],
    },
    {
      id: "floor",
      name: "Floor",
      archived: false,
      values: [{ id: "ground", name: "Ground", archived: false }],
    },
  ];
  for (const page of Object.values(session.pages)) {
    page.calibrations = [
      {
        id: page.pageNumber === 1 ? "scale" : "destination",
        name: "Scale",
        mode: "uniform",
        start: { x: 0, y: 0 },
        end: { x: 10, y: 0 },
        referenceDistanceMm: 1000,
      },
    ];
    page.activeCalibrationId = page.calibrations[0]!.id;
    page.measurements = [
      {
        id: `line-${page.pageNumber}`,
        name: "Line",
        type: "line",
        calibrationId: page.activeCalibrationId,
        points: [
          { x: 1, y: 2 },
          { x: 10, y: 20 },
        ],
        visible: page.pageNumber === 1,
        note: "Keep",
        classificationValueIds: page.pageNumber === 1 ? ["old", "ground"] : ["ground"],
      },
    ];
  }
  session.pages[1]!.measurements.push({ ...session.pages[1]!.measurements[0]!, id: "unselected" });
  return deepFreeze({ session, error: null });
}

function bulk(
  state: ReturnType<typeof fixture>,
  operation: BulkMeasurementCommand["operation"],
  measurementIds = ["line-1", "line-2"],
) {
  return sessionReducer(state, { type: "EDIT_MEASUREMENTS", measurementIds, operation });
}

describe("bulk measurement edits", () => {
  it("changes visibility across pages, preserving unselected measurements and geometry", () => {
    const state = fixture();
    const result = bulk(state, { type: "visibility", visible: false });
    expect(result.error).toBeNull();
    for (const page of Object.values(result.session!.pages)) {
      expect(page.measurements[0]).toEqual({
        ...state.session.pages[page.pageNumber]!.measurements[0],
        visible: false,
      });
    }
    expect(result.session!.pages[1]!.measurements[1]).toBe(state.session.pages[1]!.measurements[1]);
    expect(
      bulk({ session: result.session!, error: null }, { type: "visibility", visible: false })
        .session,
    ).toBe(result.session);
  });

  it("replaces only the chosen dimension and removes mixed or archived assignments", () => {
    const state = fixture();
    const assigned = bulk(state, { type: "classification", dimensionId: "trade", valueId: "new" });
    for (const page of Object.values(assigned.session!.pages))
      expect(page.measurements[0]!.classificationValueIds).toEqual(["ground", "new"]);
    const removed = bulk(state, { type: "classification", dimensionId: "trade", valueId: null });
    for (const page of Object.values(removed.session!.pages))
      expect(page.measurements[0]!.classificationValueIds).toEqual(["ground"]);

    expect(
      bulk(fixture(true), { type: "classification", dimensionId: "trade", valueId: null }).error,
    ).toBeNull();
  });

  it("deletes selected measurements across pages, preserving scales and other measurements", () => {
    const state = fixture();
    const result = bulk(state, { type: "delete" });
    expect(result.session!.pages[1]!.measurements.map((measurement) => measurement.id)).toEqual([
      "unselected",
    ]);
    expect(result.session!.pages[2]!.measurements).toEqual([]);
    expect(result.session!.pages[1]!.calibrations).toBe(state.session.pages[1]!.calibrations);
  });

  it.each([
    [
      { type: "classification", dimensionId: "trade", valueId: "old" },
      "The classification value is no longer available.",
    ],
    [
      { type: "classification", dimensionId: "missing", valueId: null },
      "The classification dimension is no longer available.",
    ],
  ] as const)("rejects invalid classification edits atomically: %s", (operation, error) => {
    const state = fixture();
    const result = bulk(state, operation);
    expect(result.error).toBe(error);
    expect(result.session).toBe(state.session);
  });

  it("rejects stale selections without partial edits and treats empty selections as no-ops", () => {
    const state = fixture();
    const result = bulk(state, { type: "delete" }, ["line-1", "missing"]);
    expect(result.error).toBe("One or more selected measurements are no longer available.");
    expect(result.session).toBe(state.session);
    expect(bulk(state, { type: "delete" }, [])).toBe(state);
  });
});

describe("atomic measurement geometry batches", () => {
  it.each(["PASTE_MEASUREMENTS", "UPDATE_MEASUREMENTS"] as const)("ignores an empty %s", (type) => {
    const state = fixture();
    expect(sessionReducer(state, { type, commands: [] })).toBe(state);
  });

  it("only replaces changed rows and copies their points, even in a mixed batch", () => {
    const state = fixture();
    const [first, second] = state.session.pages[1]!.measurements;
    const commands = [first!, second!].map(({ id, points }) => ({
      id,
      pageNumber: 1,
      points: structuredClone(points),
    }));
    commands[1]!.points[0]!.x = 99;
    const result = sessionReducer(state, { type: "UPDATE_MEASUREMENTS", commands });
    expect(result.error).toBeNull();
    const rows = result.session!.pages[1]!.measurements;
    expect(rows[0]).toBe(first);
    expect(rows[1]).toEqual({ ...second, points: commands[1]!.points });
    expect(sessionReducer(result, { type: "UPDATE_MEASUREMENTS", commands })).toBe(result);
    commands[1]!.points[0]!.x = -1;
    expect(rows[1]!.points[0]!.x).toBe(99);
  });

  it("binds a pasted batch to the destination scale, not the source scale", () => {
    const state = fixture();
    const commands = state.session.pages[1]!.measurements.map((measurement, index) => ({
      measurement,
      pageNumber: 2,
      sourcePageNumber: 1,
      id: "copy-" + index,
    }));
    const result = sessionReducer(state, { type: "PASTE_MEASUREMENTS", commands });
    expect(result.error).toBeNull();
    expect(result.session!.pages[1]).toBe(state.session.pages[1]);
    expect(
      result
        .session!.pages[2]!.measurements.slice(1)
        .map(({ id, calibrationId }) => [id, calibrationId]),
    ).toEqual([
      ["copy-0", "destination"],
      ["copy-1", "destination"],
    ]);
  });

  it("updates all points together, preserves metadata, and rejects invalid or missing members", () => {
    const state = fixture();
    const original = state.session.pages[1]!.measurements;
    const commands = original.map((measurement) => ({
      pageNumber: 1,
      id: measurement.id,
      points: measurement.points.map((point) => ({ x: point.x + 5, y: point.y + 8 })),
    }));
    const moved = sessionReducer(state, { type: "UPDATE_MEASUREMENTS", commands });
    expect(moved.error).toBeNull();
    moved.session!.pages[1]!.measurements.forEach((measurement, index) => {
      expect(measurement).toEqual({ ...original[index], points: commands[index]!.points });
    });
    expect(moved.session!.pages[2]).toBe(state.session.pages[2]);
    for (const invalid of [
      { ...commands[1]!, id: "missing" },
      { ...commands[1]!, pageNumber: 2 },
      {
        ...commands[1]!,
        points: [
          { x: NaN, y: 0 },
          { x: 2, y: 3 },
        ],
      },
      { ...commands[1]!, id: commands[0]!.id },
    ]) {
      const rejected = sessionReducer(state, {
        type: "UPDATE_MEASUREMENTS",
        commands: [commands[0]!, invalid],
      });
      expect(rejected.session).toBe(state.session);
      expect(rejected.error).toBe("The selected measurements can no longer be moved together.");
    }
    expect(sessionReducer(moved, { type: "UPDATE_MEASUREMENTS", commands }).session).toBe(
      moved.session,
    );
  });

  it("pastes the entire batch or none and preserves the per-measurement scales", () => {
    const state = fixture();
    const commands = state.session.pages[1]!.measurements.map((measurement, index) => ({
      pageNumber: 1,
      sourcePageNumber: 1,
      id: `copy-${index}`,
      measurement,
    }));
    const pasted = sessionReducer(state, { type: "PASTE_MEASUREMENTS", commands });
    expect(pasted.error).toBeNull();
    expect(pasted.session!.pages[1]!.measurements).toHaveLength(4);
    expect(
      pasted
        .session!.pages[1]!.measurements.slice(2)
        .map((measurement) => measurement.calibrationId),
    ).toEqual(["scale", "scale"]);
    for (const [invalid, error] of [
      [
        { ...commands[1]!, id: commands[0]!.id },
        "Measurement IDs must be unique across the session.",
      ],
      [{ ...commands[1]!, id: "line-2" }, "Measurement IDs must be unique across the session."],
      [
        {
          ...commands[1]!,
          measurement: {
            ...commands[1]!.measurement,
            type: "line" as const,
            calibrationId: "missing",
          },
        },
        "The copied measurement's scale is no longer available.",
      ],
      [{ ...commands[1]!, sourcePageNumber: 2 }, "Copy measurements from a single page at a time."],
      [{ ...commands[1]!, pageNumber: 2 }, "Copy measurements from a single page at a time."],
    ] as const) {
      const rejected = sessionReducer(state, {
        type: "PASTE_MEASUREMENTS",
        commands: [commands[0]!, invalid],
      });
      expect(rejected.session).toBe(state.session);
      expect(rejected.error).toBe(error);
    }
  });
});
