import { describe, expect, it } from "vitest";
import { getMeasurementCalibration } from "../utils/calibration";
import { lineLengthMm } from "../utils/geometry";
import { getDrawingKeyboardAction } from "../utils/keyboard";
import { createPageCalibrationFromRatio } from "../features/calibration/ratioCalibration";
import { deserializeSessionForRecovery, serializeSession } from "../services/persistenceCodec";
import {
  createEmptySession,
  initialSessionState,
  sessionReducer,
  type SessionCommandResult,
} from "./sessionState";

type SessionDomainState = SessionCommandResult;

function loadedState(): SessionDomainState {
  return {
    ...initialSessionState,
    session: createEmptySession({ name: "plan.pdf", size: 100, lastModified: 1 }, 2),
  };
}

function addScale(
  state: SessionDomainState,
  id: string,
  name: string,
  referenceDistanceMm = 1000,
): SessionDomainState {
  return sessionReducer(state, {
    type: "ADD_CALIBRATION",
    pageNumber: 1,
    id,
    name,
    calibration: {
      mode: "uniform",
      start: { x: 0, y: 0 },
      end: { x: 10, y: 0 },
      referenceDistanceMm,
    },
  });
}

function addXyScale(
  state: SessionDomainState,
  id: string,
  name: string,
  xMm = 100,
  yMm = 200,
): SessionDomainState {
  return sessionReducer(state, {
    type: "ADD_CALIBRATION",
    pageNumber: 1,
    id,
    name,
    calibration: {
      mode: "xy",
      xReference: { start: { x: 0, y: 0 }, end: { x: 10, y: 1 }, referenceDistanceMm: xMm },
      yReference: { start: { x: 0, y: 0 }, end: { x: 1, y: 10 }, referenceDistanceMm: yMm },
    },
  });
}

describe("session domain reducer", () => {
  it("rejects programmatic measurement creation without a valid active calibration", () => {
    const initial = loadedState();
    const lineResult = sessionReducer(initial, {
      type: "ADD_MEASUREMENT",
      pageNumber: 1,
      id: "line-1",
      measurementType: "line",
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
      ],
    });
    expect(lineResult.session).toBe(initial.session);
    expect(lineResult.error).toBe("Select a valid scale before creating measurements.");

    const polygonResult = sessionReducer(initial, {
      type: "ADD_MEASUREMENT",
      pageNumber: 1,
      id: "polygon-1",
      measurementType: "polygon",
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 10, y: 10 },
      ],
    });
    expect(polygonResult.session).toBe(initial.session);
    expect(polygonResult.error).toBe("Select a valid scale before creating measurements.");
  });

  it("creates consecutive Line measurements", () => {
    let state = addScale(loadedState(), "scale-1", "Scale 1");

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
      type: "ADD_MEASUREMENT",
      pageNumber: 1,
      id: "line-2",
      measurementType: "line",
      points: [
        { x: 20, y: 20 },
        { x: 30, y: 20 },
      ],
    });
    const page = state.session!.pages[1]!;
    expect(page.measurements.map((measurement) => measurement.name)).toEqual(["Line 1", "Line 2"]);
    expect(page.nextMeasurementNumber.line).toBe(3);
  });

  it("creates consecutive Polygon measurements", () => {
    let state = addScale(loadedState(), "scale-1", "Scale 1");

    state = sessionReducer(state, {
      type: "ADD_MEASUREMENT",
      pageNumber: 1,
      id: "polygon-1",
      measurementType: "polygon",
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 10, y: 10 },
      ],
    });
    state = sessionReducer(state, {
      type: "ADD_MEASUREMENT",
      pageNumber: 1,
      id: "polygon-2",
      measurementType: "polygon",
      points: [
        { x: 20, y: 20 },
        { x: 30, y: 20 },
        { x: 30, y: 30 },
      ],
    });
    const page = state.session!.pages[1]!;
    expect(page.measurements.map((measurement) => measurement.name)).toEqual([
      "Polygon 1",
      "Polygon 2",
    ]);
    expect(page.nextMeasurementNumber.polygon).toBe(3);
  });

  it("rejects completion of a self-intersecting Polygon", () => {
    const state = sessionReducer(addScale(loadedState(), "scale-1", "Scale 1"), {
      type: "ADD_MEASUREMENT",
      pageNumber: 1,
      id: "bow-tie",
      measurementType: "polygon",
      points: [
        { x: 0, y: 0 },
        { x: 4, y: 4 },
        { x: 0, y: 4 },
        { x: 4, y: 0 },
      ],
    });

    expect(state.session!.pages[1]!.measurements).toEqual([]);
    expect(state.error).toBe("A polygon has an invalid set of vertices.");
  });

  it("accepts Polygon completion with a diagonal closing edge", () => {
    let state = addScale(loadedState(), "scale-1", "Scale 1");
    state = sessionReducer(state, {
      type: "ADD_MEASUREMENT",
      pageNumber: 1,
      id: "orthogonal-polygon",
      measurementType: "polygon",
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 10, y: 10 },
        { x: 4, y: 10 },
        { x: 4, y: 3 },
      ],
    });

    expect(state.session!.pages[1]!.measurements).toContainEqual(
      expect.objectContaining({ id: "orthogonal-polygon", type: "polygon" }),
    );
    expect(state.session!.pages[1]!.measurements[0]!.points).toEqual([
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
      { x: 4, y: 10 },
      { x: 4, y: 3 },
    ]);
  });

  it("completes a Polyline with Enter and creates it with an independent generic counter", () => {
    let state = addScale(loadedState(), "scale-1", "Scale 1");
    const draft = {
      type: "path" as const,
      measurementType: "polyline" as const,
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 10, y: 10 },
      ],
    };
    expect(getDrawingKeyboardAction("Enter", "polyline", draft)).toBe("complete-path");
    state = sessionReducer(state, {
      type: "ADD_MEASUREMENT",
      pageNumber: 1,
      id: "polyline-1",
      measurementType: "polyline",
      points: draft.points,
    });

    const page = state.session!.pages[1]!;
    expect(page.measurements[0]).toMatchObject({ type: "polyline", name: "Polyline 1" });
    expect(page.nextMeasurementNumber).toEqual({
      line: 1,
      polyline: 2,
      polygon: 1,
      rectangle: 1,
      ellipse: 1,
      cloud: 1,
      count: 1,
    });
  });

  it("creates the first calibration and makes it active", () => {
    const state = addScale(loadedState(), "scale-1", "Main plan");
    const page = state.session?.pages[1];
    expect(page?.calibrations).toEqual([
      expect.objectContaining({ id: "scale-1", name: "Main plan", referenceDistanceMm: 1000 }),
    ]);
    expect(page?.activeCalibrationId).toBe("scale-1");
    expect(page?.nextCalibrationNumber).toBe(2);
  });

  it("treats a custom ratio scale as a normal calibration through activation, measurement binding, rename, point edit, and recalibration", () => {
    let state = loadedState();
    state = sessionReducer(state, {
      type: "ADD_CALIBRATION",
      pageNumber: 1,
      id: "custom-60",
      name: "Scale 1",
      calibration: createPageCalibrationFromRatio({ mode: "uniform", denominator: 60 }),
    });
    expect(state.session!.pages[1]!.activeCalibrationId).toBe("custom-60");

    state = sessionReducer(state, {
      type: "ADD_MEASUREMENT",
      pageNumber: 1,
      id: "line-custom",
      measurementType: "line",
      points: [
        { x: 0, y: 0 },
        { x: 72, y: 0 },
      ],
    });
    expect(state.session!.pages[1]!.measurements[0]!.calibrationId).toBe("custom-60");

    state = sessionReducer(state, {
      type: "RENAME_CALIBRATION",
      pageNumber: 1,
      calibrationId: "custom-60",
      name: "Custom detail",
    });
    state = sessionReducer(state, {
      type: "UPDATE_CALIBRATION_REFERENCE_POINTS",
      pageNumber: 1,
      calibrationId: "custom-60",
      reference: "uniform",
      points: [
        { x: 5, y: 5 },
        { x: 77, y: 5 },
      ],
    });
    expect(state.session!.pages[1]!.calibrations[0]).toMatchObject({
      id: "custom-60",
      name: "Custom detail",
      mode: "uniform",
      start: { x: 5, y: 5 },
      end: { x: 77, y: 5 },
      referenceDistanceMm: 1524,
    });

    state = sessionReducer(state, {
      type: "RECALIBRATE_CALIBRATION",
      pageNumber: 1,
      calibrationId: "custom-60",
      calibration: {
        mode: "uniform",
        start: { x: 10, y: 10 },
        end: { x: 110, y: 10 },
        referenceDistanceMm: 5000,
      },
    });
    expect(state.session!.pages[1]!.calibrations[0]).toEqual({
      id: "custom-60",
      name: "Custom detail",
      mode: "uniform",
      start: { x: 10, y: 10 },
      end: { x: 110, y: 10 },
      referenceDistanceMm: 5000,
    });
    expect(state.session!.pages[1]!.measurements[0]!.calibrationId).toBe("custom-60");
  });

  it.each([
    createPageCalibrationFromRatio({ mode: "uniform", denominator: 50 }),
    createPageCalibrationFromRatio({ mode: "xy", xDenominator: 50, yDenominator: 100 }),
  ])(
    "keeps the session unchanged when a scale is recalibrated with its current $mode geometry",
    (calibration) => {
      const loaded = sessionReducer(loadedState(), {
        type: "ADD_CALIBRATION",
        pageNumber: 1,
        id: "scale",
        name: "Scale",
        calibration,
      });

      const saved = sessionReducer(loaded, {
        type: "RECALIBRATE_CALIBRATION",
        pageNumber: 1,
        calibrationId: "scale",
        calibration: structuredClone(calibration),
      });

      expect(saved.session).toBe(loaded.session);
      expect(saved.error).toBeNull();
    },
  );

  it("creates a second calibration without changing the first and makes it active", () => {
    let state = addScale(loadedState(), "scale-1", "Main plan");
    state = addScale(state, "scale-2", "Detail A", 5000);
    const page = state.session!.pages[1]!;
    expect(page.calibrations).toHaveLength(2);
    expect(page.calibrations[0]).toMatchObject({
      id: "scale-1",
      name: "Main plan",
      referenceDistanceMm: 1000,
    });
    expect(page.calibrations[1]).toMatchObject({
      id: "scale-2",
      name: "Detail A",
      referenceDistanceMm: 5000,
    });
    expect(page.activeCalibrationId).toBe("scale-2");
  });

  it("creates an X/Y calibration and binds new measurements to it", () => {
    let state = addScale(loadedState(), "uniform", "Main plan");
    state = addXyScale(state, "xy", "Scanned detail");
    state = sessionReducer(state, {
      type: "ADD_MEASUREMENT",
      pageNumber: 1,
      id: "xy-line",
      measurementType: "line",
      points: [
        { x: 0, y: 0 },
        { x: 3, y: 4 },
      ],
    });
    const page = state.session!.pages[1]!;
    expect(page.activeCalibrationId).toBe("xy");
    expect(page.calibrations[1]).toMatchObject({ id: "xy", mode: "xy" });
    expect(page.measurements[0]!.calibrationId).toBe("xy");
    expect(
      lineLengthMm(
        page.measurements[0]!.points,
        getMeasurementCalibration(page, page.measurements[0]!)!,
      ),
    ).toBeCloseTo(Math.hypot(30, 80));
  });

  it("binds new measurements to the active calibration and keeps existing links on scale changes", () => {
    let state = addScale(loadedState(), "scale-1", "Scale 1");
    state = sessionReducer(state, {
      type: "ADD_MEASUREMENT",
      pageNumber: 1,
      id: "line-a",
      measurementType: "line",
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
      ],
    });
    state = addScale(state, "scale-2", "Scale 2", 5000);
    state = sessionReducer(state, {
      type: "SET_ACTIVE_CALIBRATION",
      pageNumber: 1,
      calibrationId: "scale-1",
    });
    expect(state.session!.pages[1]!.measurements[0]!.calibrationId).toBe("scale-1");

    state = sessionReducer(state, {
      type: "SET_ACTIVE_CALIBRATION",
      pageNumber: 1,
      calibrationId: "scale-2",
    });
    state = sessionReducer(state, {
      type: "ADD_MEASUREMENT",
      pageNumber: 1,
      id: "line-b",
      measurementType: "line",
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
      ],
    });
    expect(
      state.session!.pages[1]!.measurements.map((measurement) => measurement.calibrationId),
    ).toEqual(["scale-1", "scale-2"]);
  });

  it("recalibrates only measurements linked to that calibration while preserving its ID", () => {
    let state = addScale(loadedState(), "scale-1", "Main plan");
    state = sessionReducer(state, {
      type: "ADD_MEASUREMENT",
      pageNumber: 1,
      id: "line-a",
      measurementType: "line",
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
      ],
    });
    state = addScale(state, "scale-2", "Detail A", 5000);
    state = sessionReducer(state, {
      type: "ADD_MEASUREMENT",
      pageNumber: 1,
      id: "line-b",
      measurementType: "line",
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
      ],
    });

    const pageBefore = state.session!.pages[1]!;
    const measurementA = pageBefore.measurements[0]!;
    const measurementB = pageBefore.measurements[1]!;
    const beforeA = lineLengthMm(
      measurementA.points as [{ x: number; y: number }, { x: number; y: number }],
      getMeasurementCalibration(pageBefore, measurementA)!,
    );
    const beforeB = lineLengthMm(
      measurementB.points as [{ x: number; y: number }, { x: number; y: number }],
      getMeasurementCalibration(pageBefore, measurementB)!,
    );

    state = sessionReducer(state, {
      type: "RECALIBRATE_CALIBRATION",
      pageNumber: 1,
      calibrationId: "scale-1",
      calibration: {
        mode: "uniform",
        start: { x: 0, y: 0 },
        end: { x: 10, y: 0 },
        referenceDistanceMm: 2000,
      },
    });

    const pageAfter = state.session!.pages[1]!;
    const afterA = lineLengthMm(
      pageAfter.measurements[0]!.points as [{ x: number; y: number }, { x: number; y: number }],
      getMeasurementCalibration(pageAfter, pageAfter.measurements[0]!)!,
    );
    const afterB = lineLengthMm(
      pageAfter.measurements[1]!.points as [{ x: number; y: number }, { x: number; y: number }],
      getMeasurementCalibration(pageAfter, pageAfter.measurements[1]!)!,
    );
    expect(pageAfter.calibrations[0]).toMatchObject({
      id: "scale-1",
      name: "Main plan",
    });
    expect(pageAfter.measurements.map((measurement) => measurement.calibrationId)).toEqual([
      "scale-1",
      "scale-2",
    ]);
    expect(afterA).toBe(beforeA * 2);
    expect(afterB).toBe(beforeB);
  });

  it("replaces a point-calibrated Uniform scale with canonical ratio references while preserving identity", () => {
    let state = addScale(loadedState(), "scale-1", "Main plan");
    const ratioCalibration = createPageCalibrationFromRatio({ mode: "uniform", denominator: 60 });

    state = sessionReducer(state, {
      type: "RECALIBRATE_CALIBRATION",
      pageNumber: 1,
      calibrationId: "scale-1",
      calibration: ratioCalibration,
    });

    expect(state.error).toBeNull();
    expect(state.session!.pages[1]!.calibrations[0]).toEqual({
      id: "scale-1",
      name: "Main plan",
      ...ratioCalibration,
    });
  });

  it("recalibrates X/Y in place and changes only its linked measurement results", () => {
    let state = addScale(loadedState(), "uniform", "Main plan");
    state = sessionReducer(state, {
      type: "ADD_MEASUREMENT",
      pageNumber: 1,
      id: "uniform-line",
      measurementType: "line",
      points: [
        { x: 0, y: 0 },
        { x: 3, y: 4 },
      ],
    });
    state = addXyScale(state, "xy", "Scanned detail");
    state = sessionReducer(state, {
      type: "ADD_MEASUREMENT",
      pageNumber: 1,
      id: "xy-line",
      measurementType: "line",
      points: [
        { x: 0, y: 0 },
        { x: 3, y: 4 },
      ],
    });
    const before = state.session!.pages[1]!;
    const beforeUniform = lineLengthMm(
      before.measurements[0]!.points,
      getMeasurementCalibration(before, before.measurements[0]!)!,
    );
    const beforeXy = lineLengthMm(
      before.measurements[1]!.points,
      getMeasurementCalibration(before, before.measurements[1]!)!,
    );
    state = sessionReducer(state, {
      type: "RECALIBRATE_CALIBRATION",
      pageNumber: 1,
      calibrationId: "xy",
      calibration: {
        mode: "xy",
        xReference: { start: { x: 0, y: 0 }, end: { x: 10, y: 1 }, referenceDistanceMm: 200 },
        yReference: { start: { x: 0, y: 0 }, end: { x: 1, y: 10 }, referenceDistanceMm: 400 },
      },
    });
    const after = state.session!.pages[1]!;
    expect(after.calibrations[1]).toMatchObject({
      id: "xy",
      mode: "xy",
      name: "Scanned detail",
    });
    expect(
      lineLengthMm(
        after.measurements[0]!.points,
        getMeasurementCalibration(after, after.measurements[0]!)!,
      ),
    ).toBe(beforeUniform);
    expect(
      lineLengthMm(
        after.measurements[1]!.points,
        getMeasurementCalibration(after, after.measurements[1]!)!,
      ),
    ).toBe(beforeXy * 2);
  });

  it("replaces point-calibrated X/Y references from ratios without swapping axes or changing identity", () => {
    let state = addXyScale(loadedState(), "xy", "Survey correction");
    const ratioCalibration = createPageCalibrationFromRatio({
      mode: "xy",
      xDenominator: 80,
      yDenominator: 40,
    });

    state = sessionReducer(state, {
      type: "RECALIBRATE_CALIBRATION",
      pageNumber: 1,
      calibrationId: "xy",
      calibration: ratioCalibration,
    });

    expect(state.error).toBeNull();
    expect(state.session!.pages[1]!.calibrations[0]).toEqual({
      id: "xy",
      name: "Survey correction",
      ...ratioCalibration,
    });
  });

  it("creates measurements with persistent page-local counters", () => {
    let state = addScale(loadedState(), "scale-1", "Scale 1");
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
    state = sessionReducer(state, { type: "DELETE_MEASUREMENT", pageNumber: 1, id: "line-1" });
    state = sessionReducer(state, {
      type: "ADD_MEASUREMENT",
      pageNumber: 1,
      id: "line-2",
      measurementType: "line",
      points: [
        { x: 0, y: 0 },
        { x: 20, y: 0 },
      ],
    });
    expect(state.session?.pages[1]?.measurements[0]?.name).toBe("Line 2");
  });

  it("trims scale and measurement names and retains the last valid measurement name", () => {
    let state = addScale(loadedState(), "scale-1", "  Main plan  ");
    expect(state.session?.pages[1]?.calibrations[0]?.name).toBe("Main plan");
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
      type: "RENAME_MEASUREMENT",
      pageNumber: 1,
      id: "line-1",
      name: "  Hallway  ",
    });
    expect(state.session?.pages[1]?.measurements[0]?.name).toBe("Hallway");
    state = sessionReducer(state, {
      type: "RENAME_MEASUREMENT",
      pageNumber: 1,
      id: "line-1",
      name: "   ",
    });
    expect(state.session?.pages[1]?.measurements[0]?.name).toBe("Hallway");
    expect(state.error).toBe("Measurement name cannot be empty.");
    const recovered = deserializeSessionForRecovery(serializeSession(state.session!)).session;
    expect(recovered.pages[1]?.measurements[0]?.name).toBe("Hallway");
  });

  it("sets the color of a cloud, ignoring other types and colors outside the palette", () => {
    let state = addScale(loadedState(), "scale-1", "Main plan");
    const ring = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 0, y: 10 },
    ];
    state = sessionReducer(state, {
      type: "ADD_MEASUREMENT",
      pageNumber: 1,
      id: "cloud-1",
      measurementType: "cloud",
      points: ring,
    });
    state = sessionReducer(state, {
      type: "ADD_MEASUREMENT",
      pageNumber: 1,
      id: "polygon-1",
      measurementType: "polygon",
      points: ring,
    });
    const find = (id: string) =>
      state.session!.pages[1]!.measurements.find((item) => item.id === id)!;
    expect(find("cloud-1")).not.toHaveProperty("color");

    const colored = sessionReducer(state, {
      type: "SET_MEASUREMENT_COLOR",
      pageNumber: 1,
      id: "cloud-1",
      color: "#2e9e4f",
    });
    expect(
      colored.session!.pages[1]!.measurements.find((item) => item.id === "cloud-1"),
    ).toMatchObject({
      color: "#2e9e4f",
    });
    const recovered = deserializeSessionForRecovery(serializeSession(colored.session!)).session;
    expect(recovered.pages[1]!.measurements[0]).toMatchObject({ color: "#2e9e4f" });

    // Unknown colors and non-cloud types leave the state untouched.
    for (const [id, color] of [
      ["cloud-1", "#123456"],
      ["polygon-1", "#2e9e4f"],
    ] as const) {
      expect(
        sessionReducer(colored, { type: "SET_MEASUREMENT_COLOR", pageNumber: 1, id, color }),
      ).toBe(colored);
    }
    // Choosing the current color again does not create a new session.
    const same = sessionReducer(colored, {
      type: "SET_MEASUREMENT_COLOR",
      pageNumber: 1,
      id: "cloud-1",
      color: "#2e9e4f",
    });
    expect(same.session).toBe(colored.session);
    // The default red counts as the current color of an uncolored cloud.
    expect(
      sessionReducer(state, {
        type: "SET_MEASUREMENT_COLOR",
        pageNumber: 1,
        id: "cloud-1",
        color: "#d92d20",
      }).session,
    ).toBe(state.session);
  });

  it("rejects invalid calibration data and duplicate calibration IDs in domain state", () => {
    const empty = loadedState();
    const identicalPoints = sessionReducer(empty, {
      type: "ADD_CALIBRATION",
      pageNumber: 1,
      id: "scale-1",
      name: "Scale 1",
      calibration: {
        mode: "uniform",
        start: { x: 10, y: 10 },
        end: { x: 10, y: 10 },
        referenceDistanceMm: 1000,
      },
    });
    expect(identicalPoints.session).toBe(empty.session);
    expect(identicalPoints.error).toBe(
      "Scale requires a unique ID, two distinct points, and a valid distance greater than zero.",
    );

    const infiniteDistance = sessionReducer(empty, {
      type: "ADD_CALIBRATION",
      pageNumber: 1,
      id: "scale-1",
      name: "Scale 1",
      calibration: {
        mode: "uniform",
        start: { x: 0, y: 0 },
        end: { x: 10, y: 0 },
        referenceDistanceMm: Number.POSITIVE_INFINITY,
      },
    });
    expect(infiniteDistance.session).toBe(empty.session);
    expect(infiniteDistance.error).toBe(
      "Scale requires a unique ID, two distinct points, and a valid distance greater than zero.",
    );

    let state = addScale(loadedState(), "scale-1", "Scale 1");
    state = sessionReducer(state, {
      type: "ADD_CALIBRATION",
      pageNumber: 1,
      id: "scale-1",
      name: "Another scale",
      calibration: {
        mode: "uniform",
        start: { x: 0, y: 0 },
        end: { x: 10, y: 0 },
        referenceDistanceMm: 1000,
      },
    });
    expect(state.session?.pages[1]?.calibrations).toHaveLength(1);
    expect(state.error).toBe(
      "Scale requires a unique ID, two distinct points, and a valid distance greater than zero.",
    );
  });

  it("updates valid uniform reference points without changing IDs, links, or geometry", () => {
    let state = addScale(loadedState(), "scale-1", "Scale 1", 1000);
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
    const before = lineLengthMm(
      state.session!.pages[1]!.measurements[0]!.points,
      state.session!.pages[1]!.calibrations[0]!,
    );

    state = sessionReducer(state, {
      type: "UPDATE_CALIBRATION_REFERENCE_POINTS",
      pageNumber: 1,
      calibrationId: "scale-1",
      reference: "uniform",
      points: [
        { x: 0, y: 0 },
        { x: 20, y: 0 },
      ],
    });
    const page = state.session!.pages[1]!;
    expect(page.calibrations[0]).toMatchObject({ id: "scale-1", name: "Scale 1" });
    expect(page.measurements[0]).toMatchObject({ calibrationId: "scale-1" });
    expect(page.measurements[0]!.points).toEqual([
      { x: 0, y: 0 },
      { x: 10, y: 0 },
    ]);
    expect(lineLengthMm(page.measurements[0]!.points, page.calibrations[0]!)).toBe(before / 2);
  });

  it("rejects an invalid uniform, X, or Y reference update", () => {
    const uniform = addScale(loadedState(), "uniform", "Uniform");
    const invalidUniform = sessionReducer(uniform, {
      type: "UPDATE_CALIBRATION_REFERENCE_POINTS",
      pageNumber: 1,
      calibrationId: "uniform",
      reference: "uniform",
      points: [
        { x: 1, y: 1 },
        { x: 1, y: 1 },
      ],
    });
    expect(invalidUniform.session).toBe(uniform.session);
    expect(invalidUniform.error).toBe(
      "Scale reference requires distinct points and a valid uniform, X, or Y orientation.",
    );

    const xy = addXyScale(loadedState(), "xy", "X/Y");
    const invalidX = sessionReducer(xy, {
      type: "UPDATE_CALIBRATION_REFERENCE_POINTS",
      pageNumber: 1,
      calibrationId: "xy",
      reference: "x",
      points: [
        { x: 0, y: 0 },
        { x: 0, y: 10 },
      ],
    });
    const invalidY = sessionReducer(xy, {
      type: "UPDATE_CALIBRATION_REFERENCE_POINTS",
      pageNumber: 1,
      calibrationId: "xy",
      reference: "y",
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
      ],
    });
    expect(invalidX.session).toBe(xy.session);
    expect(invalidX.error).toBe(
      "Scale reference requires distinct points and a valid uniform, X, or Y orientation.",
    );
    expect(invalidY.session).toBe(xy.session);
    expect(invalidY.error).toBe(
      "Scale reference requires distinct points and a valid uniform, X, or Y orientation.",
    );
  });

  it.each(["x", "y"] as const)(
    "rejects diagonal %s references in creation, recalibration, and editing",
    (axis) => {
      const state = addXyScale(loadedState(), "xy", "X/Y");
      const existing = state.session!.pages[1]!.calibrations[0]!;
      if (existing.mode !== "xy") throw new Error("Expected X/Y scale.");
      const points = [
        { x: 0, y: 0 },
        axis === "x" ? { x: 100, y: 50 } : { x: 50, y: 100 },
      ] as const;
      const calibration = {
        ...existing,
        [axis === "x" ? "xReference" : "yReference"]: {
          start: points[0],
          end: points[1],
          referenceDistanceMm: 1000,
        },
      };
      const created = sessionReducer(state, {
        type: "ADD_CALIBRATION",
        pageNumber: 1,
        id: "new-xy",
        name: "New X/Y",
        calibration,
      });
      const recalibrated = sessionReducer(state, {
        type: "RECALIBRATE_CALIBRATION",
        pageNumber: 1,
        calibrationId: "xy",
        calibration,
      });
      const edited = sessionReducer(state, {
        type: "UPDATE_CALIBRATION_REFERENCE_POINTS",
        pageNumber: 1,
        calibrationId: "xy",
        reference: axis,
        points: [points[0], points[1]],
      });
      for (const result of [created, recalibrated, edited])
        expect(result.session).toBe(state.session);
      expect(created.error).toBe(
        "Scale requires a unique ID, two distinct points, and a valid distance greater than zero.",
      );
      expect(recalibrated.error).toBe(
        "Scale requires two distinct points and a valid distance greater than zero.",
      );
      expect(edited.error).toBe(
        "Scale reference requires distinct points and a valid uniform, X, or Y orientation.",
      );
    },
  );

  it("preserves saved diagonal calibrations and permits correcting one axis independently", () => {
    const state = addXyScale(loadedState(), "xy", "X/Y");
    const calibration = state.session!.pages[1]!.calibrations[0]!;
    if (calibration.mode !== "xy") throw new Error("Expected X/Y scale.");
    calibration.xReference.end = { x: 100, y: 50 };
    calibration.yReference.end = { x: 50, y: 100 };
    const before = lineLengthMm(
      [
        { x: 0, y: 0 },
        { x: 100, y: 50 },
      ],
      calibration,
    );
    const recovered = deserializeSessionForRecovery(serializeSession(state.session!));
    expect(recovered.repairNeeded).toEqual({
      classificationNames: false,
      incompatibleMeasurementIds: [],
    });
    const restored = sessionReducer(initialSessionState, {
      type: "LOAD_SESSION",
      session: recovered.session,
    });
    expect(restored.session).toEqual(state.session);
    expect(
      lineLengthMm(
        [
          { x: 0, y: 0 },
          { x: 100, y: 50 },
        ],
        restored.session!.pages[1]!.calibrations[0]!,
      ),
    ).toBe(before);
    const edited = sessionReducer(restored, {
      type: "UPDATE_CALIBRATION_REFERENCE_POINTS",
      pageNumber: 1,
      calibrationId: "xy",
      reference: "x",
      points: [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
      ],
    });
    expect(edited.error).toBeNull();
    const corrected = edited.session!.pages[1]!.calibrations[0]!;
    if (corrected.mode !== "xy") throw new Error("Expected X/Y scale.");
    expect(corrected.xReference.end).toEqual({ x: 100, y: 0 });
    expect(corrected.yReference).toEqual(calibration.yReference);
  });

  it("updates X/Y references independently and recalculates only linked measurements", () => {
    let state = addScale(loadedState(), "uniform", "Uniform", 1000);
    state = sessionReducer(state, {
      type: "ADD_MEASUREMENT",
      pageNumber: 1,
      id: "uniform-line",
      measurementType: "line",
      points: [
        { x: 0, y: 0 },
        { x: 3, y: 4 },
      ],
    });
    state = addXyScale(state, "xy", "X/Y", 100, 200);
    state = sessionReducer(state, {
      type: "ADD_MEASUREMENT",
      pageNumber: 1,
      id: "xy-line",
      measurementType: "line",
      points: [
        { x: 0, y: 0 },
        { x: 3, y: 4 },
      ],
    });
    const before = state.session!.pages[1]!;
    const uniformBefore = lineLengthMm(before.measurements[0]!.points, before.calibrations[0]!);
    const xyBefore = lineLengthMm(before.measurements[1]!.points, before.calibrations[1]!);

    state = sessionReducer(state, {
      type: "UPDATE_CALIBRATION_REFERENCE_POINTS",
      pageNumber: 1,
      calibrationId: "xy",
      reference: "x",
      points: [
        { x: 0, y: 0 },
        { x: 20, y: 1 },
      ],
    });
    const after = state.session!.pages[1]!;
    expect(after.calibrations[1]).toMatchObject({ id: "xy", mode: "xy" });
    expect(after.measurements.map((measurement) => measurement.calibrationId)).toEqual([
      "uniform",
      "xy",
    ]);
    expect(lineLengthMm(after.measurements[0]!.points, after.calibrations[0]!)).toBe(uniformBefore);
    expect(lineLengthMm(after.measurements[1]!.points, after.calibrations[1]!)).toBeLessThan(
      xyBefore,
    );
  });

  it("updates a valid Y reference while preserving the X reference", () => {
    let state = addXyScale(loadedState(), "xy", "X/Y", 100, 200);
    state = sessionReducer(state, {
      type: "ADD_MEASUREMENT",
      pageNumber: 1,
      id: "vertical-line",
      measurementType: "line",
      points: [
        { x: 0, y: 0 },
        { x: 0, y: 4 },
      ],
    });
    const before = state.session!.pages[1]!;
    const beforeLength = lineLengthMm(before.measurements[0]!.points, before.calibrations[0]!);

    state = sessionReducer(state, {
      type: "UPDATE_CALIBRATION_REFERENCE_POINTS",
      pageNumber: 1,
      calibrationId: "xy",
      reference: "y",
      points: [
        { x: 0, y: 0 },
        { x: 1, y: 20 },
      ],
    });
    const calibration = state.session!.pages[1]!.calibrations[0]!;
    if (calibration.mode !== "xy") throw new Error("Expected an X/Y calibration.");
    expect(calibration.xReference).toEqual({
      start: { x: 0, y: 0 },
      end: { x: 10, y: 1 },
      referenceDistanceMm: 100,
    });
    expect(calibration.yReference.end).toEqual({ x: 1, y: 20 });
    expect(lineLengthMm(state.session!.pages[1]!.measurements[0]!.points, calibration)).toBe(
      beforeLength / 2,
    );
  });
});

describe("renaming classification dimensions and values", () => {
  function catalogState(): SessionDomainState {
    let state = loadedState();
    for (const action of [
      { type: "ADD_CLASSIFICATION_DIMENSION", id: "trade", name: "Trade" },
      { type: "ADD_CLASSIFICATION_DIMENSION", id: "level", name: "Level" },
      { type: "ADD_CLASSIFICATION_VALUE", dimensionId: "trade", id: "elec", name: "Electrical" },
      { type: "ADD_CLASSIFICATION_VALUE", dimensionId: "trade", id: "plumb", name: "Plumbing" },
      // The same name in another dimension does not clash.
      { type: "ADD_CLASSIFICATION_VALUE", dimensionId: "level", id: "l1", name: "Plumbing" },
    ] as const)
      state = sessionReducer(state, action);
    expect(state.error).toBeNull();
    return state;
  }
  const dimensionNames = (state: SessionDomainState) =>
    state.session!.classificationCatalog.dimensions.map(({ name }) => name);
  const valueNames = (state: SessionDomainState) =>
    state.session!.classificationCatalog.dimensions[0]!.values.map(({ name }) => name);
  const renameDimension = (state: SessionDomainState, id: string, name: string) =>
    sessionReducer(state, { type: "RENAME_CLASSIFICATION_DIMENSION", id, name });
  const renameValue = (state: SessionDomainState, id: string, name: string) =>
    sessionReducer(state, { type: "RENAME_CLASSIFICATION_VALUE", dimensionId: "trade", id, name });

  it("rejects a dimension name used by another dimension, whatever its case", () => {
    const state = catalogState();
    for (const name of ["Level", "level", " LEVEL ", "", "   "]) {
      const result = renameDimension(state, "trade", name);
      expect(result.session, name).toBe(state.session);
      expect(result.error, name).toBe(
        "Classification dimension names must be unique and non-empty.",
      );
    }
  });

  it("keeps the session for the same dimension name and changes it for a case-only rename", () => {
    const state = catalogState();
    const same = renameDimension(state, "trade", "  Trade ");
    expect(same.session).toBe(state.session);
    expect(same.error).toBeNull();
    const recased = renameDimension(state, "trade", "TRADE");
    expect(recased.error).toBeNull();
    expect(dimensionNames(recased)).toEqual(["TRADE", "Level"]);
  });

  it("applies the same rules to values, only within their own dimension", () => {
    const state = catalogState();
    for (const name of ["Plumbing", "plumbing", ""]) {
      const result = renameValue(state, "elec", name);
      expect(result.session, name).toBe(state.session);
      expect(result.error, name).toBe("Classification value names must be unique and non-empty.");
    }
    expect(renameValue(state, "elec", " Electrical ").session).toBe(state.session);
    expect(valueNames(renameValue(state, "elec", "electrical"))).toEqual([
      "electrical",
      "Plumbing",
    ]);
    // "Level" holds a value called Plumbing, which does not block renaming within Trade.
    expect(valueNames(renameValue(state, "plumb", "PLUMBING"))).toEqual(["Electrical", "PLUMBING"]);
  });

  it("rejects renaming a dimension or value that does not exist", () => {
    const state = catalogState();
    expect(renameDimension(state, "missing", "New").session).toBe(state.session);
    expect(renameDimension(state, "missing", "New").error).toBe(
      "Classification dimension names must be unique and non-empty.",
    );
    expect(renameValue(state, "missing", "New").session).toBe(state.session);
    expect(renameValue(state, "missing", "New").error).toBe(
      "Classification value names must be unique and non-empty.",
    );
  });
});
