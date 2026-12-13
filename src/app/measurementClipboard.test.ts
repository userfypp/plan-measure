import { afterEach, describe, expect, it, vi } from "vitest";
import type { Measurement } from "../types/domain";
import {
  DUPLICATE_OFFSET_PX,
  reloadAppPreferencesFromStorage,
  resetAppPreferences,
  setAppPreference,
} from "../utils/appPreferences";
import {
  canDuplicateMeasurement,
  isMeasurementClipboardActionBlocked,
  MEASUREMENT_DUPLICATE_OFFSET_SCREEN_PX,
  measurementClipboardFitsPage,
  pasteMeasurementsClipboard,
  registerMeasurementClipboardInvalidation,
  samePageDuplicateOffset,
} from "./measurementClipboard";
import {
  createEmptySession,
  initialSessionState,
  sessionReducer,
  type PasteMeasurementCommand,
  type SessionCommandResult,
} from "./sessionState";

const measurement: Measurement = {
  id: "source",
  type: "line",
  name: "Source",
  calibrationId: "scale-1",
  points: [
    { x: 0, y: 0 },
    { x: 10, y: 0 },
  ],
  classificationValueIds: ["trade-value"],
  visible: true,
};

/** Pastes a single-measurement clipboard through the production path, one command per copy. */
function pasteMeasurementClipboard({
  pasteMeasurement,
  selectMeasurement,
  ...options
}: Omit<
  Parameters<typeof pasteMeasurementsClipboard>[0],
  "pasteMeasurements" | "selectMeasurements"
> & {
  pasteMeasurement: (command: PasteMeasurementCommand) => boolean;
  selectMeasurement: (measurementId: string) => void;
}): string | null {
  const ids = pasteMeasurementsClipboard({
    ...options,
    pasteMeasurements: (commands) => commands.every((command) => pasteMeasurement(command)),
    selectMeasurements: (selected) => selected.forEach((id) => selectMeasurement(id)),
  });
  return ids?.[0] ?? null;
}

describe("measurement clipboard orchestration", () => {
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
        { x: 0, y: 10 },
      ],
    ],
  ] as const)("allows a valid %s to be duplicated on its calibrated page", (type, points) => {
    const candidate: Measurement = {
      ...measurement,
      type,
      points: points.map((point) => ({ ...point })),
    };
    const page = {
      calibrations: [
        {
          id: "scale-1",
          name: "Scale 1",
          mode: "uniform" as const,
          start: { x: 0, y: 0 },
          end: { x: 10, y: 0 },
          referenceDistanceMm: 1000,
        },
      ],
    };

    expect(canDuplicateMeasurement(page, candidate)).toBe(true);
  });

  it("disables duplication for repair-required Polygon geometry and a missing source scale", () => {
    const page = {
      calibrations: [
        {
          id: "scale-1",
          name: "Scale 1",
          mode: "uniform" as const,
          start: { x: 0, y: 0 },
          end: { x: 10, y: 0 },
          referenceDistanceMm: 1000,
        },
      ],
    };
    const repairRequired: Measurement = {
      ...measurement,
      type: "polygon",
      points: [
        { x: 0, y: 0 },
        { x: 4, y: 4 },
        { x: 0, y: 4 },
        { x: 4, y: 0 },
      ],
    };

    expect(canDuplicateMeasurement(page, repairRequired)).toBe(false);
    expect(canDuplicateMeasurement(page, { ...measurement, calibrationId: "missing-scale" })).toBe(
      false,
    );
  });

  it("allows duplicating a cloud without a scale, like a count, but not a line without one", () => {
    const page = { calibrations: [] };
    const points = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 0, y: 10 },
    ];

    expect(
      canDuplicateMeasurement(page, { ...measurement, type: "cloud", calibrationId: null, points }),
    ).toBe(true);
    expect(canDuplicateMeasurement(page, { ...measurement, calibrationId: "missing-scale" })).toBe(
      false,
    );
  });

  it.each([
    [
      "line",
      [
        { x: 10, y: 10 },
        { x: 30, y: 10 },
      ],
    ],
    [
      "polyline",
      [
        { x: 10, y: 10 },
        { x: 30, y: 10 },
        { x: 30, y: 25 },
      ],
    ],
    [
      "polygon",
      [
        { x: 10, y: 10 },
        { x: 30, y: 10 },
        { x: 30, y: 25 },
        { x: 10, y: 25 },
      ],
    ],
    [
      "rectangle",
      [
        { x: 10, y: 10 },
        { x: 30, y: 10 },
        { x: 30, y: 25 },
        { x: 10, y: 25 },
      ],
    ],
    [
      "ellipse",
      [
        { x: 10, y: 10 },
        { x: 30, y: 10 },
        { x: 30, y: 25 },
        { x: 10, y: 25 },
      ],
    ],
    [
      "cloud",
      [
        { x: 10, y: 10 },
        { x: 30, y: 10 },
        { x: 30, y: 25 },
        { x: 10, y: 25 },
      ],
    ],
    [
      "count",
      [
        { x: 10, y: 10 },
        { x: 25, y: 20 },
      ],
    ],
  ] as const)(
    "offsets same-page %s paste by a screen-space-consistent translation without changing metadata",
    (type, points) => {
      const source = (
        type === "count"
          ? {
              ...measurement,
              type: "count",
              name: "Preserved",
              calibrationId: null,
              classificationValueIds: ["archived-value"],
              points: points.map((point) => ({ ...point })),
            }
          : {
              ...measurement,
              type,
              name: "Preserved",
              calibrationId: "source-scale",
              classificationValueIds: ["archived-value"],
              points: points.map((point) => ({ ...point })),
            }
      ) as Measurement;
      const sourceBefore = structuredClone(source);
      const pasteMeasurement = vi
        .fn<(command: PasteMeasurementCommand) => boolean>()
        .mockReturnValue(true);
      const selectMeasurement = vi.fn();

      pasteMeasurementClipboard({
        clipboard: { sourcePageNumber: 1, measurement: source },
        pageNumber: 1,
        destinationBounds: { width: 100, height: 100, rotation: 0 },
        destinationZoom: 2,
        pasteMeasurement,
        selectMeasurement,
        createId: () => `${type}-copy`,
      });

      const command = pasteMeasurement.mock.calls[0]![0];
      const delta = MEASUREMENT_DUPLICATE_OFFSET_SCREEN_PX / 2;
      expect(command.measurement).toEqual({
        ...sourceBefore,
        points: sourceBefore.points.map((point) => ({ x: point.x + delta, y: point.y + delta })),
      });
      expect(
        command.measurement.points.slice(1).map((point, index) => ({
          x: point.x - command.measurement.points[index]!.x,
          y: point.y - command.measurement.points[index]!.y,
        })),
      ).toEqual(
        sourceBefore.points.slice(1).map((point, index) => ({
          x: point.x - sourceBefore.points[index]!.x,
          y: point.y - sourceBefore.points[index]!.y,
        })),
      );
      expect(source).toEqual(sourceBefore);
      expect(selectMeasurement).toHaveBeenCalledWith(`${type}-copy`);
    },
  );

  it("uses up-left at page bounds and otherwise preserves the original position", () => {
    const bounds = { width: 100, height: 100, rotation: 0 } as const;
    const nearBottomRight: Measurement = {
      ...measurement,
      points: [
        { x: 85, y: 85 },
        { x: 95, y: 90 },
      ],
    };
    expect(samePageDuplicateOffset([nearBottomRight], bounds, 1)).toBe(
      -MEASUREMENT_DUPLICATE_OFFSET_SCREEN_PX,
    );

    const spanningPage: Measurement = {
      ...measurement,
      points: [
        { x: 0, y: 0 },
        { x: 100, y: 100 },
      ],
    };
    expect(samePageDuplicateOffset([spanningPage], bounds, 1)).toBe(0);
  });

  it("offsets by the preferred screen distance and defaults to the standard one", () => {
    const bounds = { width: 100, height: 100, rotation: 0 } as const;
    const source: Measurement = {
      ...measurement,
      points: [
        { x: 30, y: 30 },
        { x: 40, y: 40 },
      ],
    };
    setAppPreference("duplicateOffset", "large");
    expect(samePageDuplicateOffset([source], bounds, 2)).toBe(12);
    resetAppPreferences();
    expect(samePageDuplicateOffset([source], bounds, 2)).toBe(
      MEASUREMENT_DUPLICATE_OFFSET_SCREEN_PX / 2,
    );
    expect(DUPLICATE_OFFSET_PX.normal).toBe(MEASUREMENT_DUPLICATE_OFFSET_SCREEN_PX);
  });

  it("keeps the visual offset constant across zoom levels and accepts exact page boundaries", () => {
    const bounds = { width: 100, height: 100, rotation: 90 } as const;
    for (const zoom of [0.5, 1, 2, 4]) {
      const source: Measurement = {
        ...measurement,
        points: [
          { x: 30, y: 30 },
          { x: 60, y: 60 },
        ],
      };
      const pageDelta = samePageDuplicateOffset([source], bounds, zoom);
      expect(pageDelta * zoom).toBe(MEASUREMENT_DUPLICATE_OFFSET_SCREEN_PX);
    }

    const boundarySource: Measurement = {
      ...measurement,
      points: [
        { x: 10, y: 10 },
        { x: 88, y: 88 },
      ],
    };
    const boundaryDelta = samePageDuplicateOffset([boundarySource], bounds, 1);
    expect(boundarySource.points[1]!.x + boundaryDelta).toBe(100);
    expect(boundarySource.points[1]!.y + boundaryDelta).toBe(100);
  });

  it("invokes the existing paste path, selects the new measurement, and cascades repeated Duplicate", () => {
    const ids = ["copy-1", "copy-2"];
    const pasteMeasurement = vi
      .fn<(command: PasteMeasurementCommand) => boolean>()
      .mockReturnValue(true);
    const selectMeasurement = vi.fn();
    const createId = () => ids.shift()!;
    const bounds = { width: 100, height: 100, rotation: 0 } as const;
    const sourceBefore = structuredClone(measurement);

    pasteMeasurementClipboard({
      clipboard: { sourcePageNumber: 1, measurement },
      pageNumber: 1,
      destinationBounds: bounds,
      destinationZoom: 1,
      pasteMeasurement,
      selectMeasurement,
      createId,
    });
    const firstCommand = pasteMeasurement.mock.calls[0]![0];
    expect(firstCommand).toMatchObject({
      pageNumber: 1,
      id: "copy-1",
      sourcePageNumber: 1,
    });
    expect(selectMeasurement).toHaveBeenCalledWith("copy-1");
    const firstCopy: Measurement = { ...firstCommand.measurement, id: firstCommand.id };
    pasteMeasurementClipboard({
      clipboard: { sourcePageNumber: 1, measurement: firstCopy },
      pageNumber: 1,
      destinationBounds: bounds,
      destinationZoom: 1,
      pasteMeasurement,
      selectMeasurement,
      createId,
    });

    const secondCommand = pasteMeasurement.mock.calls[1]![0];
    expect(firstCommand.measurement.points[0]).toEqual({ x: 12, y: 12 });
    expect(secondCommand.measurement.points[0]).toEqual({ x: 24, y: 24 });
    expect(firstCommand.measurement).toMatchObject({
      name: measurement.name,
      calibrationId: measurement.calibrationId,
      classificationValueIds: measurement.classificationValueIds,
    });
    expect(secondCommand.measurement).toMatchObject({
      name: measurement.name,
      calibrationId: measurement.calibrationId,
      classificationValueIds: measurement.classificationValueIds,
    });
    expect(measurement).toEqual(sourceBefore);
    expect(selectMeasurement.mock.calls.map(([id]) => id)).toEqual(["copy-1", "copy-2"]);
  });

  it("blocks paste during transient drawing/calibration workflows and all clipboard actions during vertex edits", () => {
    const idle = {
      measurementEditActive: false,
      draftActive: false,
      calibrationFlowActive: false,
      calibrationCandidateActive: false,
      calibrationReferenceEditActive: false,
    };
    expect(isMeasurementClipboardActionBlocked("copy-measurement", idle)).toBe(false);
    expect(isMeasurementClipboardActionBlocked("paste-measurement", idle)).toBe(false);
    expect(
      isMeasurementClipboardActionBlocked("copy-measurement", {
        ...idle,
        measurementEditActive: true,
      }),
    ).toBe(true);
    for (const key of [
      "draftActive",
      "calibrationFlowActive",
      "calibrationCandidateActive",
      "calibrationReferenceEditActive",
    ] as const) {
      expect(
        isMeasurementClipboardActionBlocked("paste-measurement", { ...idle, [key]: true }),
      ).toBe(true);
    }
  });

  it("invalidates the application clipboard for native copy/cut and window blur", () => {
    const documentTarget = new EventTarget();
    const windowTarget = new EventTarget();
    const clearClipboard = vi.fn();
    let applicationCopyInProgress = false;
    const unregister = registerMeasurementClipboardInvalidation({
      documentTarget,
      windowTarget,
      applicationCopyInProgress: () => applicationCopyInProgress,
      clearClipboard,
    });

    documentTarget.dispatchEvent(new Event("copy"));
    documentTarget.dispatchEvent(new Event("cut"));
    expect(clearClipboard).toHaveBeenCalledTimes(2);

    applicationCopyInProgress = true;
    documentTarget.dispatchEvent(new Event("copy"));
    expect(clearClipboard).toHaveBeenCalledTimes(2);

    windowTarget.dispatchEvent(new Event("blur"));
    expect(clearClipboard).toHaveBeenCalledTimes(3);

    unregister();
    documentTarget.dispatchEvent(new Event("copy"));
    windowTarget.dispatchEvent(new Event("blur"));
    expect(clearClipboard).toHaveBeenCalledTimes(3);
  });

  it("requires preserved cross-page geometry to fit the loaded destination page", () => {
    const clipboard = { sourcePageNumber: 1, measurement };
    expect(measurementClipboardFitsPage(clipboard, 1, null)).toBe(true);
    expect(measurementClipboardFitsPage(clipboard, 2, null)).toBe(false);
    expect(measurementClipboardFitsPage(clipboard, 2, { width: 10, height: 10, rotation: 0 })).toBe(
      true,
    );
    expect(measurementClipboardFitsPage(clipboard, 2, { width: 9, height: 10, rotation: 0 })).toBe(
      false,
    );
  });

  it("selects the newly pasted measurement and returns its unique ID", () => {
    const pasteMeasurement = vi
      .fn<(command: PasteMeasurementCommand) => boolean>()
      .mockReturnValue(true);
    const selectMeasurement = vi.fn();

    const id = pasteMeasurementClipboard({
      clipboard: { sourcePageNumber: 1, measurement },
      pageNumber: 2,
      destinationBounds: { width: 100, height: 100, rotation: 0 },
      destinationZoom: 0.25,
      pasteMeasurement,
      selectMeasurement,
      createId: () => "copy-1",
    });

    expect(id).toBe("copy-1");
    expect(pasteMeasurement).toHaveBeenCalledWith({
      pageNumber: 2,
      id: "copy-1",
      sourcePageNumber: 1,
      measurement,
    });
    expect(selectMeasurement).toHaveBeenCalledWith("copy-1");
  });

  it("does not change selection when paste is rejected", () => {
    const selectMeasurement = vi.fn();

    expect(
      pasteMeasurementClipboard({
        clipboard: { sourcePageNumber: 1, measurement },
        pageNumber: 2,
        pasteMeasurement: () => false,
        selectMeasurement,
        createId: () => "rejected-copy",
      }),
    ).toBeNull();
    expect(selectMeasurement).not.toHaveBeenCalled();
  });

  it("requests a fresh ID for every repeated paste", () => {
    const ids = ["copy-1", "copy-2"];
    const pasteMeasurement = vi
      .fn<(command: PasteMeasurementCommand) => boolean>()
      .mockReturnValue(true);
    const selectMeasurement = vi.fn();
    const createId = vi.fn(() => ids.shift()!);

    for (let index = 0; index < 2; index += 1) {
      pasteMeasurementClipboard({
        clipboard: { sourcePageNumber: 1, measurement },
        pageNumber: 1,
        pasteMeasurement,
        selectMeasurement,
        createId,
      });
    }

    expect(createId).toHaveBeenCalledTimes(2);
    expect(pasteMeasurement.mock.calls.map(([command]) => command.id)).toEqual([
      "copy-1",
      "copy-2",
    ]);
    expect(selectMeasurement.mock.calls.map(([id]) => id)).toEqual(["copy-1", "copy-2"]);
  });

  it("keeps repeated keyboard-style paste as one predictable offset from the copied snapshot", () => {
    const pasteMeasurement = vi
      .fn<(command: PasteMeasurementCommand) => boolean>()
      .mockReturnValue(true);
    const selectMeasurement = vi.fn();
    const ids = ["copy-1", "copy-2"];
    const clipboard = { sourcePageNumber: 1, measurement };

    for (let index = 0; index < 2; index += 1) {
      pasteMeasurementClipboard({
        clipboard,
        pageNumber: 1,
        destinationBounds: { width: 100, height: 100, rotation: 0 },
        destinationZoom: 1,
        pasteMeasurement,
        selectMeasurement,
        createId: () => ids.shift()!,
      });
    }

    expect(pasteMeasurement.mock.calls[0]![0].measurement.points).toEqual(
      pasteMeasurement.mock.calls[1]![0].measurement.points,
    );
    expect(pasteMeasurement.mock.calls[0]![0].measurement.points[0]).toEqual({ x: 12, y: 12 });
  });
});

describe("multiple measurement clipboard", () => {
  it("uses one shared offset at edges and selects all copies after atomic acceptance", () => {
    const first = {
      ...measurement,
      points: [
        { x: 30, y: 30 },
        { x: 40, y: 40 },
      ],
    };
    const second = {
      ...measurement,
      id: "second",
      points: [
        { x: 85, y: 85 },
        { x: 95, y: 90 },
      ],
    };
    const pasteMeasurements = vi.fn<(commands: readonly PasteMeasurementCommand[]) => boolean>(
      () => true,
    );
    const selectMeasurements = vi.fn();
    let id = 0;
    expect(
      pasteMeasurementsClipboard({
        clipboard: { sourcePageNumber: 1, measurement: first, measurements: [first, second] },
        pageNumber: 1,
        destinationBounds: { width: 100, height: 100, rotation: 0 },
        destinationZoom: 1,
        pasteMeasurements,
        selectMeasurements,
        createId: () => `copy-${++id}`,
      }),
    ).toEqual(["copy-1", "copy-2"]);
    const commands = pasteMeasurements.mock.calls[0]![0];
    expect(commands.map((command) => command.measurement.points[0])).toEqual([
      { x: 18, y: 18 },
      { x: 73, y: 73 },
    ]);
    expect(selectMeasurements).toHaveBeenCalledWith(["copy-1", "copy-2"]);
    expect(first.points[0]).toEqual({ x: 30, y: 30 });
  });

  it("preserves the arrangement when neither common offset fits, and selection on rejection", () => {
    const second = {
      ...measurement,
      id: "second",
      points: [
        { x: 90, y: 90 },
        { x: 100, y: 100 },
      ],
    };
    const sources = [measurement, second];
    const pasteMeasurements = vi.fn<(commands: readonly PasteMeasurementCommand[]) => boolean>(
      () => false,
    );
    const selectMeasurements = vi.fn();
    expect(
      pasteMeasurementsClipboard({
        clipboard: { sourcePageNumber: 1, measurement, measurements: sources },
        pageNumber: 1,
        destinationBounds: { width: 100, height: 100, rotation: 0 },
        destinationZoom: 1,
        pasteMeasurements,
        selectMeasurements,
      }),
    ).toBeNull();
    expect(
      pasteMeasurements.mock.calls[0]![0].map((command) => command.measurement.points),
    ).toEqual(sources.map((source) => source.points));
    expect(selectMeasurements).not.toHaveBeenCalled();
  });

  it("checks every copied geometry against another page and preserves cross-page coordinates", () => {
    const second = {
      ...measurement,
      id: "second",
      points: [
        { x: 40, y: 40 },
        { x: 50, y: 50 },
      ],
    };
    const clipboard = { sourcePageNumber: 1, measurement, measurements: [measurement, second] };
    expect(measurementClipboardFitsPage(clipboard, 2, { width: 20, height: 20, rotation: 0 })).toBe(
      false,
    );
    const pasteMeasurements = vi.fn<(commands: readonly PasteMeasurementCommand[]) => boolean>(
      () => true,
    );
    pasteMeasurementsClipboard({
      clipboard,
      pageNumber: 2,
      pasteMeasurements,
      selectMeasurements: vi.fn(),
    });
    expect(
      pasteMeasurements.mock.calls[0]![0].map((command) => command.measurement.points),
    ).toEqual([measurement.points, second.points]);
  });
});

describe("paste offset setting", () => {
  afterEach(() => {
    resetAppPreferences();
    reloadAppPreferencesFromStorage();
  });

  const bounds = { width: 1000, height: 1000, rotation: 0 } as const;
  const pastedShift = () => {
    const pasteMeasurements = vi.fn<(commands: readonly PasteMeasurementCommand[]) => boolean>(
      () => true,
    );
    pasteMeasurementsClipboard({
      clipboard: { sourcePageNumber: 1, measurement, measurements: [measurement] },
      pageNumber: 1,
      destinationBounds: bounds,
      destinationZoom: 1,
      pasteMeasurements,
      selectMeasurements: vi.fn(),
    });
    return (
      pasteMeasurements.mock.calls[0]![0][0]!.measurement.points[0]!.x - measurement.points[0]!.x
    );
  };

  it.each(["small", "normal", "large"] as const)(
    "shifts a same-page paste by the %s distance",
    (offset) => {
      setAppPreference("duplicateOffset", offset);
      expect(pastedShift()).toBe(DUPLICATE_OFFSET_PX[offset]);
    },
  );
});

describe("clipboard edge guards and sessionReducer integration", () => {
  it("returns 0 offset when bounds are null or zoom is zero, negative, or NaN", () => {
    expect(samePageDuplicateOffset([measurement], null, 1)).toBe(0);
    expect(
      samePageDuplicateOffset([measurement], { width: 100, height: 100, rotation: 0 }, 0),
    ).toBe(0);
    expect(
      samePageDuplicateOffset([measurement], { width: 100, height: 100, rotation: 0 }, -2),
    ).toBe(0);
    expect(
      samePageDuplicateOffset([measurement], { width: 100, height: 100, rotation: 0 }, Number.NaN),
    ).toBe(0);
    expect(
      samePageDuplicateOffset([measurement], { width: 100, height: 100, rotation: 0 }, Infinity),
    ).toBe(0);
  });

  it("integrates pasteMeasurementsClipboard with real sessionReducer for cross-page scale assignment and rejection", () => {
    const baseSession = createEmptySession({ name: "plan.pdf", size: 100, lastModified: 1 }, 2);
    baseSession.pages[1]!.calibrations = [
      {
        id: "scale-p1",
        name: "P1 Scale",
        mode: "uniform",
        start: { x: 0, y: 0 },
        end: { x: 10, y: 0 },
        referenceDistanceMm: 1000,
      },
    ];
    baseSession.pages[1]!.activeCalibrationId = "scale-p1";
    baseSession.pages[2]!.calibrations = [
      {
        id: "scale-p2",
        name: "P2 Scale",
        mode: "uniform",
        start: { x: 0, y: 0 },
        end: { x: 20, y: 0 },
        referenceDistanceMm: 1000,
      },
    ];
    baseSession.pages[2]!.activeCalibrationId = "scale-p2";

    let state: SessionCommandResult = { ...initialSessionState, session: baseSession };
    const selectMeasurements = vi.fn();

    // Same-page paste offsets geometry and keeps destination active calibration.
    const pastedSamePage = pasteMeasurementsClipboard({
      clipboard: {
        sourcePageNumber: 1,
        measurement: { ...measurement, calibrationId: "scale-p1" },
        measurements: [{ ...measurement, calibrationId: "scale-p1" }],
      },
      pageNumber: 1,
      destinationBounds: { width: 100, height: 100, rotation: 0 },
      destinationZoom: 2,
      pasteMeasurements: (commands) => {
        const next = sessionReducer(state, { type: "PASTE_MEASUREMENTS", commands: [...commands] });
        if (next === state) return false;
        state = next;
        return true;
      },
      selectMeasurements,
      createId: () => "copy-p1",
    });
    expect(pastedSamePage).toEqual(["copy-p1"]);
    expect(selectMeasurements).toHaveBeenCalledWith(["copy-p1"]);
    expect(state.session!.pages[1]!.measurements[0]).toMatchObject({
      id: "copy-p1",
      calibrationId: "scale-p1",
      points: [
        { x: 6, y: 6 },
        { x: 16, y: 6 },
      ],
    });

    // Cross-page paste assigns page 2's active scale without offsetting points.
    const pastedCrossPage = pasteMeasurementsClipboard({
      clipboard: {
        sourcePageNumber: 1,
        measurement: { ...measurement, calibrationId: "scale-p1" },
        measurements: [{ ...measurement, calibrationId: "scale-p1" }],
      },
      pageNumber: 2,
      destinationBounds: { width: 100, height: 100, rotation: 0 },
      destinationZoom: 1,
      pasteMeasurements: (commands) => {
        const next = sessionReducer(state, { type: "PASTE_MEASUREMENTS", commands: [...commands] });
        if (next === state) return false;
        state = next;
        return true;
      },
      selectMeasurements,
      createId: () => "copy-p2",
    });
    expect(pastedCrossPage).toEqual(["copy-p2"]);
    expect(state.session!.pages[2]!.measurements[0]).toMatchObject({
      id: "copy-p2",
      calibrationId: "scale-p2",
      points: measurement.points,
    });

    // Rejected paste onto a page lacking an active scale leaves state and selection untouched.
    const noScaleSession = structuredClone(state.session!);
    noScaleSession.pages[2]!.activeCalibrationId = null;
    noScaleSession.pages[2]!.calibrations = [];
    const rejectedState: SessionCommandResult = {
      ...initialSessionState,
      session: noScaleSession,
    };
    let currentRejectedState: SessionCommandResult = rejectedState;
    selectMeasurements.mockClear();
    const rejectedIds = pasteMeasurementsClipboard({
      clipboard: {
        sourcePageNumber: 1,
        measurement: { ...measurement, calibrationId: "scale-p1" },
        measurements: [{ ...measurement, calibrationId: "scale-p1" }],
      },
      pageNumber: 2,
      destinationBounds: { width: 100, height: 100, rotation: 0 },
      destinationZoom: 1,
      pasteMeasurements: (commands) => {
        const next = sessionReducer(currentRejectedState, {
          type: "PASTE_MEASUREMENTS",
          commands: [...commands],
        });
        currentRejectedState = next;
        return !next.error && next.session !== noScaleSession;
      },
      selectMeasurements,
      createId: () => "should-not-commit",
    });
    expect(rejectedIds).toBeNull();
    expect(currentRejectedState.session).toBe(noScaleSession);
    expect(currentRejectedState.error).toBe(
      "Select a valid scale on this page before pasting measurements.",
    );
    expect(selectMeasurements).not.toHaveBeenCalled();
  });
});
