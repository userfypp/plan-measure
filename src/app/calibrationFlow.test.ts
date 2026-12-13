import { describe, expect, it } from "vitest";
import {
  beginCalibrationFlow,
  completeCalibration,
  completeXReference,
  confirmCalibration,
  selectCalibrationReference,
} from "./calibrationFlow";
import { createEmptySession, initialSessionState, sessionReducer } from "./sessionState";

const xPoints = [
  { x: 10, y: 20 },
  { x: 110, y: 22 },
] as const;

const yPoints = [
  { x: 40, y: 30 },
  { x: 42, y: 150 },
] as const;

function loadedState() {
  return {
    ...initialSessionState,
    session: createEmptySession({ name: "plan.pdf", size: 100, lastModified: 1 }, 1),
  };
}

describe("calibration flow", () => {
  it("transitions a new X/Y calibration from X to Y and completes exactly once", () => {
    const started = beginCalibrationFlow(1, null, "xy");
    expect(started.phase).toBe("x");

    const xSelection = selectCalibrationReference(started, [xPoints[0], xPoints[1]]);
    expect(xSelection.phase).toBe("x");

    const afterX = confirmCalibration(started, xSelection, 1000);
    expect(afterX.kind).toBe("select-y");
    if (afterX.kind !== "select-y") throw new Error("Expected the Y selection phase.");
    expect(afterX.flow.phase).toBe("y");
    expect(afterX.flow.calibrationId).toBeNull();
    expect(afterX.flow).not.toHaveProperty("name");
    expect(afterX.flow.xReference).toEqual({
      start: xPoints[0],
      end: xPoints[1],
      referenceDistanceMm: 1000,
    });

    const ySelection = selectCalibrationReference(afterX.flow, [yPoints[0], yPoints[1]]);
    expect(ySelection.phase).toBe("y");
    expect(ySelection.xReference).toEqual(afterX.flow.xReference);

    const completed = confirmCalibration(afterX.flow, ySelection, 2000);
    expect(completed.kind).toBe("complete");
    if (completed.kind !== "complete") throw new Error("Expected a complete calibration.");
    expect(completed.calibration).toEqual({
      mode: "xy",
      xReference: {
        start: xPoints[0],
        end: xPoints[1],
        referenceDistanceMm: 1000,
      },
      yReference: {
        start: yPoints[0],
        end: yPoints[1],
        referenceDistanceMm: 2000,
      },
    });

    const state = sessionReducer(loadedState(), {
      type: "ADD_CALIBRATION",
      pageNumber: 1,
      id: "xy-scale",
      name: "Survey",
      calibration: completed.calibration,
    });
    const page = state.session!.pages[1]!;
    expect(page.calibrations).toHaveLength(1);
    expect(page.calibrations[0]).toMatchObject({ id: "xy-scale", name: "Survey", mode: "xy" });
    expect(page.activeCalibrationId).toBe("xy-scale");
  });

  it("does not create a partial PageCalibration after confirming only X", () => {
    const started = beginCalibrationFlow(1, null, "xy");
    const xSelection = selectCalibrationReference(started, [xPoints[0], xPoints[1]]);
    const afterX = confirmCalibration(started, xSelection, 1000);

    expect(afterX.kind).toBe("select-y");
    expect(loadedState().session!.pages[1]!.calibrations).toHaveLength(0);
  });

  it("keeps Uniform as a one-reference flow", () => {
    const started = beginCalibrationFlow(1, null, "uniform");
    expect(started.phase).toBe("uniform");
    const selection = selectCalibrationReference(started, [xPoints[0], xPoints[1]]);
    const completed = confirmCalibration(started, selection, 1000);

    expect(completed.kind).toBe("complete");
    if (completed.kind !== "complete") throw new Error("Expected a complete calibration.");
    expect(completed.calibration).toMatchObject({ mode: "uniform", referenceDistanceMm: 1000 });
  });

  it("recalibrates an X/Y calibration in place after the X→Y transition", () => {
    const state = sessionReducer(loadedState(), {
      type: "ADD_CALIBRATION",
      pageNumber: 1,
      id: "existing-xy",
      name: "Existing XY",
      calibration: {
        mode: "xy",
        xReference: { start: xPoints[0], end: xPoints[1], referenceDistanceMm: 1000 },
        yReference: { start: yPoints[0], end: yPoints[1], referenceDistanceMm: 2000 },
      },
    });
    const started = beginCalibrationFlow(1, "existing-xy", "xy");
    const afterX = confirmCalibration(
      started,
      selectCalibrationReference(started, [xPoints[0], xPoints[1]]),
      1500,
    );
    expect(afterX.kind).toBe("select-y");
    if (afterX.kind !== "select-y") throw new Error("Expected the Y selection phase.");

    const completed = confirmCalibration(
      afterX.flow,
      selectCalibrationReference(afterX.flow, [yPoints[0], yPoints[1]]),
      2500,
    );
    expect(completed.kind).toBe("complete");
    if (completed.kind !== "complete") throw new Error("Expected a complete calibration.");

    const recalibrated = sessionReducer(state, {
      type: "RECALIBRATE_CALIBRATION",
      pageNumber: 1,
      calibrationId: "existing-xy",
      calibration: completed.calibration,
    });
    const page = recalibrated.session!.pages[1]!;
    expect(page.calibrations).toHaveLength(1);
    expect(page.calibrations[0]).toMatchObject({
      id: "existing-xy",
      name: "Existing XY",
      mode: "xy",
      xReference: {
        start: xPoints[0],
        end: xPoints[1],
        referenceDistanceMm: 1500,
      },
      yReference: {
        start: yPoints[0],
        end: yPoints[1],
        referenceDistanceMm: 2500,
      },
    });
  });

  it("throws when completeXReference or completeCalibration is called in an invalid phase", () => {
    const uniformFlow = beginCalibrationFlow(1, null, "uniform");
    expect(() => completeXReference(uniformFlow, [xPoints[0], xPoints[1]], 1000)).toThrow(
      "An X reference can only complete the X phase of an X/Y flow.",
    );

    const xyStart = beginCalibrationFlow(1, null, "xy");
    expect(() => completeCalibration(xyStart, [yPoints[0], yPoints[1]], 1000)).toThrow(
      "Calibration is not ready to be completed.",
    );

    const yPhaseFlow = completeXReference(xyStart, [xPoints[0], xPoints[1]], 1000);
    expect(() => completeXReference(yPhaseFlow, [yPoints[0], yPoints[1]], 1000)).toThrow(
      "An X reference can only complete the X phase of an X/Y flow.",
    );

    const missingXRef = { ...yPhaseFlow, xReference: undefined };
    expect(() => completeCalibration(missingXRef, [yPoints[0], yPoints[1]], 1000)).toThrow(
      "Calibration is not ready to be completed.",
    );
  });
});
