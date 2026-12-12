import { describe, expect, it } from "vitest";
import type { PageState } from "../types/domain";
import {
  defaultCalibrationName,
  findPageCalibration,
  getActiveCalibration,
  getCalibrationReference,
  getMeasurementCalibration,
  getMeasuringCalibration,
  isCloudMeasured,
  isValidCalibrationForAuthoring,
  isValidCalibrationReferenceEdit,
  replaceCalibrationReferencePoints,
} from "./calibration";

const page: PageState = {
  pageNumber: 1,
  calibrations: [
    {
      id: "scale-1",
      name: "Main plan",
      mode: "uniform",
      start: { x: 0, y: 0 },
      end: { x: 10, y: 0 },
      referenceDistanceMm: 1000,
    },
    {
      id: "scale-2",
      name: "Detail A",
      mode: "uniform",
      start: { x: 0, y: 0 },
      end: { x: 10, y: 0 },
      referenceDistanceMm: 5000,
    },
  ],
  activeCalibrationId: "scale-1",
  nextCalibrationNumber: 3,
  measurements: [],
  nextMeasurementNumber: {
    line: 1,
    polyline: 1,
    polygon: 1,
    rectangle: 1,
    ellipse: 1,
    cloud: 1,
    count: 1,
  },
};

describe("page calibration resolution", () => {
  it("resolves a measurement by its stored calibration ID instead of the active scale", () => {
    const measurement = {
      id: "line-1",
      type: "line" as const,
      name: "Detail measurement",
      calibrationId: "scale-2",
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
      ] as [{ x: number; y: number }, { x: number; y: number }],
    };

    expect(getActiveCalibration(page)?.id).toBe("scale-1");
    expect(getMeasurementCalibration(page, measurement)?.id).toBe("scale-2");
  });
});

describe("revision cloud measuring scale", () => {
  const cloudPoints = [
    { x: 0, y: 0 },
    { x: 10, y: 0 },
    { x: 0, y: 10 },
  ];
  const scaledCloud = {
    id: "cloud-1",
    type: "cloud" as const,
    name: "Cloud 1",
    calibrationId: "scale-2",
    points: cloudPoints,
  };
  const freeCloud = { ...scaledCloud, id: "cloud-2", calibrationId: null };
  const polygon = { ...scaledCloud, id: "polygon-1", type: "polygon" as const };
  const scale = page.calibrations[1]!;

  it("measures a cloud only when the project measures clouds and the cloud has a scale", () => {
    expect(isCloudMeasured(scaledCloud, scale, true)).toBe(true);
    expect(isCloudMeasured(scaledCloud, scale, false)).toBe(false);
    expect(isCloudMeasured(freeCloud, null, true)).toBe(false);
    expect(isCloudMeasured(freeCloud, null, false)).toBe(false);
  });

  it("never treats other types as measured clouds", () => {
    expect(isCloudMeasured(polygon, scale, true)).toBe(false);
  });

  it("gives clouds their measuring scale only when they are measured", () => {
    expect(getMeasuringCalibration(page, scaledCloud, true)?.id).toBe("scale-2");
    expect(getMeasuringCalibration(page, scaledCloud, false)).toBeNull();
    expect(getMeasuringCalibration(page, freeCloud, true)).toBeNull();
  });

  it("leaves the scale of every other type to the stored calibration", () => {
    expect(getMeasuringCalibration(page, polygon, false)?.id).toBe("scale-2");
    expect(getMeasuringCalibration(page, polygon, true)?.id).toBe("scale-2");
  });
});

describe("calibration helpers and reference edits", () => {
  const validXy: PageState["calibrations"][number] = {
    id: "xy-1",
    name: "X/Y grid",
    mode: "xy",
    xReference: {
      start: { x: 0, y: 0 },
      end: { x: 10, y: 0 },
      referenceDistanceMm: 2000,
    },
    yReference: {
      start: { x: 0, y: 0 },
      end: { x: 0, y: 10 },
      referenceDistanceMm: 1000,
    },
  };

  it("formats default calibration names and finds calibrations by ID", () => {
    expect(defaultCalibrationName({ nextCalibrationNumber: 1 })).toBe("Scale 1");
    expect(defaultCalibrationName(page)).toBe("Scale 3");
    expect(findPageCalibration(page, null)).toBeNull();
    expect(findPageCalibration(page, "missing")).toBeNull();
    expect(findPageCalibration(page, "scale-2")?.name).toBe("Detail A");
  });

  it("validates uniform and X/Y calibrations for authoring and reference edits", () => {
    const uniform = page.calibrations[0]!;
    expect(isValidCalibrationForAuthoring(uniform)).toBe(true);
    expect(isValidCalibrationForAuthoring(validXy)).toBe(true);

    const tiltedXy: PageState["calibrations"][number] = {
      ...validXy,
      xReference: {
        start: { x: 0, y: 0 },
        end: { x: 10, y: 10 },
        referenceDistanceMm: 2000,
      },
    };
    expect(isValidCalibrationForAuthoring(tiltedXy)).toBe(false);
    expect(isValidCalibrationReferenceEdit(uniform, "uniform")).toBe(true);
    expect(isValidCalibrationReferenceEdit(uniform, "x")).toBe(false);
    expect(isValidCalibrationReferenceEdit(validXy, "uniform")).toBe(false);
    expect(isValidCalibrationReferenceEdit(validXy, "x")).toBe(true);
    expect(isValidCalibrationReferenceEdit(validXy, "y")).toBe(true);
    expect(isValidCalibrationReferenceEdit(tiltedXy, "x")).toBe(false);
    expect(isValidCalibrationReferenceEdit(tiltedXy, "y")).toBe(false);
  });

  it("extracts and replaces reference endpoints without mutating the source calibration", () => {
    const uniform = page.calibrations[0]!;
    expect(getCalibrationReference(uniform, "uniform")?.referenceDistanceMm).toBe(1000);
    expect(getCalibrationReference(uniform, "x")).toBeNull();
    expect(getCalibrationReference(validXy, "x")?.referenceDistanceMm).toBe(2000);
    expect(getCalibrationReference(validXy, "y")?.referenceDistanceMm).toBe(1000);
    expect(getCalibrationReference(validXy, "uniform")).toBeNull();

    const movedUniform = replaceCalibrationReferencePoints(uniform, "uniform", [
      { x: 5, y: 5 },
      { x: 25, y: 5 },
    ]);
    expect(movedUniform).toMatchObject({
      mode: "uniform",
      start: { x: 5, y: 5 },
      end: { x: 25, y: 5 },
    });
    expect(uniform.mode === "uniform" && uniform.start).toEqual({ x: 0, y: 0 });
    expect(
      replaceCalibrationReferencePoints(uniform, "x", [
        { x: 0, y: 0 },
        { x: 1, y: 0 },
      ]),
    ).toBeNull();

    const movedY = replaceCalibrationReferencePoints(validXy, "y", [
      { x: 2, y: 4 },
      { x: 2, y: 24 },
    ]);
    expect(movedY).toMatchObject({
      mode: "xy",
      xReference: validXy.xReference,
      yReference: { start: { x: 2, y: 4 }, end: { x: 2, y: 24 }, referenceDistanceMm: 1000 },
    });
    expect(
      replaceCalibrationReferencePoints(validXy, "uniform", [
        { x: 0, y: 0 },
        { x: 1, y: 0 },
      ]),
    ).toBeNull();
  });
});
