import { describe, expect, it } from "vitest";
import { deepFreeze } from "../test/deepFreeze";
import type { MeasurementType, Point, SessionSettings } from "../types/domain";
import { createEmptySession, sessionReducer, type SessionAction } from "./sessionState";

const a = { x: 0, y: 0 };
const b = { x: 10, y: 0 };
const c = { x: 10, y: 10 };
const d = { x: 0, y: 10 };
const box = [a, b, c, d];
const paths = {
  line: [a, b],
  polyline: [a, b, c],
  polygon: box,
  rectangle: box,
  ellipse: box,
  cloud: box,
  count: [a],
} satisfies Record<MeasurementType, Point[]>;

function fixture() {
  const session = createEmptySession({ name: "plan.pdf", size: 1, lastModified: 1 }, 1);
  const page = session.pages[1]!;
  page.calibrations = [
    { id: "s", name: "Scale", mode: "uniform", start: a, end: b, referenceDistanceMm: 100 },
  ];
  page.activeCalibrationId = "s";
  page.measurements = Object.entries(paths).map(([id, points]) => ({
    id,
    name: id,
    points,
    visible: true,
    classificationValueIds: id === "line" ? ["wall", "floor"] : [],
    ...(id === "count"
      ? { type: "count" as const, calibrationId: null }
      : { type: id as Exclude<MeasurementType, "count">, calibrationId: "s" }),
  }));
  page.measurements.push({
    type: "count",
    id: "other-count",
    name: "Second",
    points: [c],
    visible: true,
    calibrationId: null,
    classificationValueIds: [],
  });
  session.classificationCatalog.dimensions = [
    {
      id: "trade",
      name: "Trade",
      archived: false,
      values: [
        { id: "wall", name: "Wall", archived: false },
        { id: "door", name: "Door", archived: false },
      ],
    },
    {
      id: "storey",
      name: "Storey",
      archived: false,
      values: [{ id: "floor", name: "First", archived: false }],
    },
  ];
  return deepFreeze({ session, error: null });
}

const state = fixture();
const page = state.session.pages[1]!;
function unchanged(action: SessionAction, error: string | null) {
  const result = sessionReducer(state, deepFreeze(action));
  expect(result.session, action.type).toBe(state.session);
  expect(result.error, action.type).toBe(error);
  if (error === null) {
    expect(result, action.type).toBe(state);
    const recovered = sessionReducer({ ...state, error: "stale" }, action);
    expect(recovered.session, action.type).toBe(state.session);
    expect(recovered.error, action.type).toBeNull();
  }
}

const invalidPaths: [MeasurementType, string, Point[]][] = [
  ["line", "too short", [a]],
  ["line", "too long", [a, b, c]],
  ["polyline", "too short", [a]],
  ["polygon", "too short", [a, b]],
  ["cloud", "too short", [a, b]],
  ["count", "empty", []],
  ["polygon", "explicit closing point", [...box, a]],
  ["polygon", "self-intersection", [a, c, d, b]],
  ["cloud", "self-intersection", [a, c, d, b]],
];
for (const type of ["rectangle", "ellipse"] as const) {
  invalidPaths.push(
    [type, "too short", [a, b, c]],
    [type, "too long", [...box, { x: 2, y: 4 }]],
    [type, "skew", [a, b, { x: 12, y: 10 }, d]],
  );
}
for (const type of Object.keys(paths) as MeasurementType[]) {
  invalidPaths.push([type, "NaN", [...paths[type].slice(0, -1), { x: NaN, y: 1 }]]);
  if (type !== "count")
    invalidPaths.push([type, "repeated vertex", [a, a, ...paths[type].slice(2)]]);
}

describe("measurement vertex rules", () => {
  it.each(invalidPaths)("rejects %s: %s in every geometry command", (id, _reason, points) => {
    const original = page.measurements.find((item) => item.id === id)!;
    const update = { pageNumber: 1, id, points };
    const copy = {
      pageNumber: 1,
      id: "new",
      sourcePageNumber: 1,
      measurement: { ...original, points },
    };
    const error = `${id === "ellipse" ? "An" : "A"} ${id} has an invalid set of vertices.`;
    unchanged(
      { type: "ADD_MEASUREMENT", pageNumber: 1, id: "new", measurementType: id, points },
      error,
    );
    unchanged({ type: "UPDATE_MEASUREMENT", ...update }, error);
    unchanged(
      { type: "UPDATE_MEASUREMENTS", commands: [update] },
      "The selected measurements can no longer be moved together.",
    );
    unchanged({ type: "PASTE_MEASUREMENT", ...copy }, `The copied ${id} is no longer valid.`);
    unchanged(
      { type: "PASTE_MEASUREMENTS", commands: [copy] },
      `The copied ${id} is no longer valid.`,
    );
  });

  it("allows count items at coincident positions", () => {
    const result = sessionReducer(state, {
      type: "UPDATE_MEASUREMENT",
      id: "count",
      pageNumber: 1,
      points: [a, a],
    });
    expect(result.error).toBeNull();
    expect(result.session!.pages[1]!.measurements.find((m) => m.id === "count")!.points).toEqual([
      a,
      a,
    ]);
  });

  it.each(["ADD_MEASUREMENT", "UPDATE_MEASUREMENT", "PASTE_MEASUREMENT"] as const)(
    "isolates %s from later edits to the caller's array and points",
    (type) => {
      const points = [{ ...a }, { ...c }];
      const id = type === "UPDATE_MEASUREMENT" ? "line" : "copy";
      const command = { pageNumber: 1, id };
      const result = sessionReducer(
        state,
        type === "ADD_MEASUREMENT"
          ? { type, ...command, measurementType: "line", points }
          : type === "UPDATE_MEASUREMENT"
            ? { type, ...command, points }
            : {
                type,
                ...command,
                sourcePageNumber: 1,
                measurement: { ...page.measurements[0]!, points },
              },
      );
      expect(result.error).toBeNull();
      points[0]!.x = 42;
      points.pop();
      expect(result.session!.pages[1]!.measurements.find((m) => m.id === id)!.points).toEqual([
        a,
        c,
      ]);
    },
  );
});

describe("stale targets and invalid input", () => {
  it.each([
    { id: " ", pageNumber: 1 },
    { id: "absent", pageNumber: 1 },
    { id: "line", pageNumber: 2 },
  ])("rejects edits to $id on page $pageNumber", (target) => {
    const missing = "The selected measurement is no longer available.";
    unchanged({ type: "SET_MEASUREMENT_NOTE", ...target, note: "note" }, missing);
    unchanged({ type: "SET_MEASUREMENT_COLOR", ...target, color: "#2e9e4f" }, missing);
    unchanged({ type: "SET_MEASUREMENT_LABEL_OFFSET", ...target, offset: b }, missing);
    unchanged({ type: "RENAME_MEASUREMENT", ...target, name: "New" }, missing);
    unchanged({ type: "UPDATE_MEASUREMENT", ...target, points: [b, c] }, missing);
    unchanged({ type: "SET_MEASUREMENT_VISIBILITY", ...target, visible: false }, missing);
    unchanged(
      { type: "SET_POLYGON_CUTOUTS", ...target, cutouts: [] },
      "The selected area measurement is no longer available.",
    );
    unchanged(
      { type: "UPDATE_MEASUREMENTS", commands: [{ ...target, points: [b, c] }] },
      "The selected measurements can no longer be moved together.",
    );
    // Deletion is idempotent.
    unchanged({ type: "DELETE_MEASUREMENT", ...target }, null);
  });

  it.each([
    { x: NaN, y: 0 },
    { x: NaN, y: 3 },
    { x: 4, y: Infinity },
    { x: 0, y: -Infinity },
  ])("rejects a non-finite label offset ($x, $y), including a falsey NaN", (offset) =>
    unchanged(
      { type: "SET_MEASUREMENT_LABEL_OFFSET", pageNumber: 1, id: "line", offset },
      "Label offsets must have finite coordinates.",
    ),
  );

  it("copies a label offset and keeps the result for an equivalent move", () => {
    const offset = { x: 3, y: 7 };
    const command = {
      type: "SET_MEASUREMENT_LABEL_OFFSET" as const,
      pageNumber: 1,
      id: "line",
      offset,
    };
    const moved = sessionReducer(state, command);
    expect(moved.error).toBeNull();
    offset.x = NaN;
    expect(moved.session!.pages[1]!.measurements[0]!.labelOffset).toEqual({ x: 3, y: 7 });
    expect(sessionReducer(moved, { ...command, offset: { x: 3, y: 7 } })).toBe(moved);
  });

  it("does not add an undo step for unchanged points, note or label offset", () => {
    const line = { id: "line", pageNumber: 1 };
    unchanged({ type: "UPDATE_MEASUREMENT", ...line, points: structuredClone(paths.line) }, null);
    unchanged({ type: "SET_MEASUREMENT_NOTE", ...line, note: " " }, null);
    unchanged({ type: "SET_MEASUREMENT_LABEL_OFFSET", ...line, offset: { x: 0, y: 0 } }, null);
  });

  it("rejects a blank measurement id independently of geometry and scale", () => {
    unchanged(
      { type: "ADD_MEASUREMENT", id: " ", pageNumber: 1, measurementType: "line", points: [a, b] },
      "Measurement IDs cannot be empty.",
    );
    unchanged(
      {
        type: "PASTE_MEASUREMENT",
        id: " ",
        pageNumber: 1,
        sourcePageNumber: 1,
        measurement: page.measurements[0]!,
      },
      "Measurement IDs cannot be empty.",
    );
  });

  it("rejects missing destination pages", () => {
    unchanged(
      {
        type: "ADD_MEASUREMENT",
        id: "new",
        pageNumber: 2,
        measurementType: "line",
        points: [a, b],
      },
      "Select a valid scale before creating measurements.",
    );
    unchanged(
      {
        type: "PASTE_MEASUREMENT",
        id: "new",
        pageNumber: 2,
        sourcePageNumber: 1,
        measurement: page.measurements[0]!,
      },
      "Select a valid scale on this page before pasting measurements.",
    );
  });

  it("rejects a cutout on the outside boundary, even when the outside did not move", () => {
    const cutouts = [{ type: "polygon" as const, points: [a, b, c] }];
    const update = { id: "polygon", pageNumber: 1, cutouts, points: box };
    const error = "Cutouts must stay inside the area without crossing its edges or other cutouts.";
    unchanged({ type: "SET_POLYGON_CUTOUTS", ...update }, error);
    unchanged({ type: "UPDATE_MEASUREMENT", ...update }, error);
    unchanged(
      { type: "UPDATE_MEASUREMENTS", commands: [update] },
      "The selected measurements can no longer be moved together.",
    );
  });

  it.each([-1, 0.5, 1, NaN])(
    "rejects count item index %s before touching either count",
    (itemIndex) => {
      const target = { pageNumber: 1, id: "count", itemIndex };
      const error = "The selected count item is no longer available.";
      unchanged(
        {
          type: "MOVE_COUNT_ITEM",
          sourceId: "count",
          targetId: "other-count",
          itemIndex,
          pageNumber: 1,
        },
        "Choose another count on this page to move the item.",
      );
      unchanged({ type: "REMOVE_COUNT_ITEM", ...target }, error);
      unchanged({ type: "RENAME_COUNT_ITEM", ...target, name: "New" }, error);
    },
  );

  it("rejects removing the last item or moving it to itself or a non-count", () => {
    unchanged(
      { type: "REMOVE_COUNT_ITEM", id: "count", pageNumber: 1, itemIndex: 0 },
      "A count needs at least one item.",
    );
    for (const targetId of ["count", "line", "absent"])
      unchanged(
        { type: "MOVE_COUNT_ITEM", pageNumber: 1, sourceId: "count", targetId, itemIndex: 0 },
        "Choose another count on this page to move the item.",
      );
  });
});

const assignment = { pageNumber: 1, measurementId: "line", dimensionId: "trade", valueId: "wall" };
const missingValue = "The classification value is no longer available.";
describe("classification command identity", () => {
  it.each([" ", "trade", "floor"])(
    "rejects id %j even if it belongs to another kind or dimension",
    (id) => {
      unchanged(
        { type: "ADD_CLASSIFICATION_DIMENSION", id, name: "New" },
        "Classification dimensions need unique IDs and names.",
      );
      unchanged(
        { type: "ADD_CLASSIFICATION_VALUE", id, dimensionId: "trade", name: "New" },
        "Classification values need unique IDs and names within a dimension.",
      );
    },
  );
  it.each(["ASSIGN_CLASSIFICATION_VALUE", "REMOVE_CLASSIFICATION_VALUE"] as const)(
    "checks all targets for %s",
    (type) => {
      for (const patch of [
        { dimensionId: "" },
        { dimensionId: "absent" },
        { valueId: "floor" },
        { valueId: "absent" },
      ])
        unchanged({ type, ...assignment, ...patch }, missingValue);
      for (const patch of [{ measurementId: " " }, { measurementId: "absent" }, { pageNumber: 2 }])
        unchanged(
          { type, ...assignment, ...patch },
          "The selected measurement is no longer available.",
        );
    },
  );
  it("neither reorders identical assignments nor removes another value", () => {
    unchanged({ type: "ASSIGN_CLASSIFICATION_VALUE", ...assignment }, null);
    unchanged({ type: "REMOVE_CLASSIFICATION_VALUE", ...assignment, valueId: "door" }, null);
  });

  it.each(["ARCHIVE_CLASSIFICATION_VALUE", "RESTORE_CLASSIFICATION_VALUE"] as const)(
    "rejects stale targets for %s",
    (type) => {
      unchanged({ type, dimensionId: "trade", id: "absent" }, missingValue);
      unchanged({ type, dimensionId: "absent", id: "wall" }, missingValue);
    },
  );
  it("does not restore an already active value or dimension twice", () => {
    unchanged({ type: "RESTORE_CLASSIFICATION_VALUE", dimensionId: "trade", id: "wall" }, null);
    unchanged({ type: "RESTORE_CLASSIFICATION_DIMENSION", id: "trade" }, null);
  });

  it("rejects stale targets and invalid rates", () => {
    unchanged(
      {
        type: "SET_CLASSIFICATION_VALUE_RATES",
        valueId: "wall",
        price: null,
        derivation: null,
        wastePercent: -1,
      },
      "The classification rates are invalid.",
    );
    unchanged(
      { type: "SET_CLASSIFICATION_VALUE_RATES", valueId: "missing", price: null, derivation: null },
      "The classification rates are invalid.",
    );
  });

  it("rejects an empty classification template", () => {
    unchanged(
      {
        type: "APPLY_CLASSIFICATION_TEMPLATE",
        policy: "keep",
        template: { dimensions: [], currency: null },
      },
      "This template is invalid.",
    );
  });
});

describe("project settings", () => {
  it.each([
    { showMeasurements: "no" },
    { showLabels: undefined },
    { showCalibration: 0 },
    { measureClouds: 1 },
    { displayUnit: "yard" },
    { areaDisplay: "ft" },
    { measurementDecimalPlaces: -1 },
    { measurementDecimalPlaces: 1.5 },
    { measurementDecimalPlaces: 9 },
    { measurementDecimalPlaces: NaN },
    { labelClassificationDimensionId: "wall" },
    { csvExport: { columnOverrides: { id: "off" } } },
    {
      defaultMeasurementFilters: {
        page: "",
        scale: "",
        visibility: "",
        classification: "",
        type: "bad",
      },
    },
    { unknown: true },
  ])("rejects the entire patch if one value is invalid: %j", (invalid) => {
    const settings = { showLabels: false, ...invalid } as Partial<SessionSettings>;
    unchanged({ type: "UPDATE_SETTINGS", settings }, "The project settings are invalid.");
  });

  it("does not replace the project snapshot when export repeats the current CSV columns", () => {
    unchanged({ type: "UPDATE_SETTINGS", settings: { csvExport: { columnOverrides: {} } } }, null);
    const changed = sessionReducer(state, {
      type: "UPDATE_SETTINGS",
      settings: { csvExport: { columnOverrides: { name: false, note: true } } },
    });
    expect(changed.session).not.toBe(state.session);
    expect(changed.session!.settings.csvExport.columnOverrides).toEqual({
      name: false,
      note: true,
    });

    const repeated = sessionReducer(changed, {
      type: "UPDATE_SETTINGS",
      settings: { csvExport: { columnOverrides: { note: true, name: false } } },
    });
    expect(repeated).toBe(changed);

    const reset = sessionReducer(repeated, {
      type: "UPDATE_SETTINGS",
      settings: { csvExport: { columnOverrides: {} }, showLabels: false },
    });
    expect(reset.session!.settings.csvExport.columnOverrides).toEqual({});
    expect(reset.session!.settings.showLabels).toBe(false);
  });

  it("accepts valid boundaries, a real dimension and project filters, retaining unrelated settings", () => {
    const settings = {
      measurementDecimalPlaces: 8,
      labelClassificationDimensionId: "trade",
      defaultMeasurementFilters: {
        page: "current",
        scale: "",
        classification: "wall",
        visibility: "",
        type: "polygon",
      },
    } as const;
    const result = sessionReducer(state, { type: "UPDATE_SETTINGS", settings });
    expect(result.error).toBeNull();
    expect(result.session!.settings).toEqual({ ...state.session.settings, ...settings });
    unchanged({ type: "UPDATE_SETTINGS", settings: {} }, null);
    unchanged({ type: "UPDATE_SETTINGS", settings: { showLabels: true } }, null);
  });
});
