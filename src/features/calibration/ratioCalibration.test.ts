import { describe, expect, it } from "vitest";
import {
  calibrationScaleX,
  calibrationScaleY,
  lineLengthMm,
  millimetresPerPageUnit,
  polygonResultsMm,
} from "../../utils/geometry";
import { scaleByRatio, toMillimetres } from "../../utils/units";
import { createStandardScalePreset, STANDARD_SCALE_PRESET_RATIOS } from "./standardScalePresets";
import {
  createPageCalibrationFromRatio,
  copyCalibrationToPage,
  fitCalibrationReferencesToPage,
  isValidScaleRatioDenominator,
  scaleRatioSpecFromCalibration,
} from "./ratioCalibration";

describe("ratio calibration", () => {
  it("copies an existing Uniform calibration's exact scale factor with fresh page references", () => {
    const calibration = {
      id: "uniform-source",
      name: "Source",
      mode: "uniform" as const,
      start: { x: 8, y: 4 },
      end: { x: 48, y: 4 },
      referenceDistanceMm: 812.345,
    };
    const copied = copyCalibrationToPage(calibration);

    expect(copied).toEqual({
      mode: "uniform",
      start: { x: 0, y: 0 },
      end: { x: 72, y: 0 },
      referenceDistanceMm: (812.345 / 40) * 72,
    });
    expect(millimetresPerPageUnit(copied)).toBe(millimetresPerPageUnit(calibration));
  });

  it("copies X and Y scale factors independently", () => {
    const calibration = {
      id: "xy-source",
      name: "Source XY",
      mode: "xy" as const,
      xReference: {
        start: { x: 2, y: 3 },
        end: { x: 82, y: 3 },
        referenceDistanceMm: 1600,
      },
      yReference: {
        start: { x: 4, y: 5 },
        end: { x: 4, y: 45 },
        referenceDistanceMm: 1100,
      },
    };
    const copied = copyCalibrationToPage(calibration);

    expect(copied).toMatchObject({
      mode: "xy",
      xReference: {
        start: { x: 0, y: 0 },
        end: { x: 72, y: 0 },
        referenceDistanceMm: 1440,
      },
      yReference: {
        start: { x: 0, y: 0 },
        end: { x: 0, y: 72 },
        referenceDistanceMm: 1980,
      },
    });
    const copiedPageCalibration = { ...copied, id: "copy", name: "Copy" };
    expect(calibrationScaleX(copiedPageCalibration)).toBe(calibrationScaleX(calibration));
    expect(calibrationScaleY(copiedPageCalibration)).toBe(calibrationScaleY(calibration));
  });

  it.each([
    [
      "Uniform",
      {
        id: "uniform-extreme",
        name: "Extreme",
        mode: "uniform" as const,
        start: { x: 0, y: 0 },
        end: { x: 1, y: 0 },
        referenceDistanceMm: 1e308,
      },
    ],
    [
      "XY",
      {
        id: "xy-extreme",
        name: "Extreme XY",
        mode: "xy" as const,
        xReference: { start: { x: 0, y: 0 }, end: { x: 1, y: 0 }, referenceDistanceMm: 1e308 },
        yReference: { start: { x: 0, y: 0 }, end: { x: 0, y: 1 }, referenceDistanceMm: 1e308 },
      },
    ],
  ])("copies an extreme %s scale factor to a page without overflowing", (_mode, calibration) => {
    const copied = { ...copyCalibrationToPage(calibration), id: "copy", name: "Copy" };
    const fitted = {
      ...fitCalibrationReferencesToPage(copied, { width: 595, height: 842 }),
      id: "fitted",
      name: "Fitted",
    };

    for (const result of [copied, fitted]) {
      expect(calibrationScaleX(result) / 1e308).toBeCloseTo(1, 12);
      expect(calibrationScaleY(result) / 1e308).toBeCloseTo(1, 12);
    }
  });

  it.each([1, 20, 50, 60, 62.5, 62.5125, 100, 100.125])(
    "creates canonical Uniform calibration for 1:%s",
    (denominator) => {
      const calibration = createPageCalibrationFromRatio({ mode: "uniform", denominator });

      expect(calibration).toEqual({
        mode: "uniform",
        start: { x: 0, y: 0 },
        end: { x: 72, y: 0 },
        referenceDistanceMm: toMillimetres(denominator, "in"),
      });
      expect(millimetresPerPageUnit(calibration)).toBeCloseTo(
        scaleByRatio(denominator, 127, 360),
        13,
      );
    },
  );

  it("keeps the canonical 1:60 reference exactly at 1524 mm", () => {
    expect(
      createPageCalibrationFromRatio({ mode: "uniform", denominator: 60 }).referenceDistanceMm,
    ).toBe(1524);
  });

  it("keeps a reference whose scale is not finite instead of collapsing it", () => {
    const uniform = {
      mode: "uniform" as const,
      start: { x: 0, y: 0 },
      end: { x: 1, y: 0 },
      referenceDistanceMm: Infinity,
    };
    expect(fitCalibrationReferencesToPage(uniform, { width: 595, height: 842 })).toEqual(uniform);

    const xy = {
      mode: "xy" as const,
      xReference: { start: { x: 0, y: 0 }, end: { x: 1, y: 0 }, referenceDistanceMm: Infinity },
      yReference: { start: { x: 0, y: 0 }, end: { x: 0, y: 1 }, referenceDistanceMm: 1000 },
    };
    expect(fitCalibrationReferencesToPage(xy, { width: 595, height: 842 })).toEqual(xy);
  });

  it.each([
    null,
    { width: 0, height: 100 },
    { width: 100, height: -1 },
    { width: NaN, height: 100 },
    { width: 100, height: Infinity },
  ])("leaves references untouched without usable page bounds: %j", (bounds) => {
    const source = createPageCalibrationFromRatio({ mode: "uniform", denominator: 25 });
    const before = structuredClone(source);
    expect(fitCalibrationReferencesToPage(source, bounds)).toEqual(before);
    expect(source).toEqual(before);
  });

  it("caps each axis separately at 72 points when only the page height is short", () => {
    const source = {
      mode: "xy" as const,
      xReference: { start: { x: 1, y: 2 }, end: { x: 11, y: 2 }, referenceDistanceMm: 1000 },
      yReference: { start: { x: 1, y: 2 }, end: { x: 1, y: 7 }, referenceDistanceMm: 250 },
    };
    expect(fitCalibrationReferencesToPage(source, { width: 200, height: 50 })).toEqual({
      mode: "xy",
      xReference: { start: { x: 20, y: 5 }, end: { x: 92, y: 5 }, referenceDistanceMm: 7200 },
      yReference: { start: { x: 20, y: 5 }, end: { x: 20, y: 45 }, referenceDistanceMm: 2000 },
    });
  });

  it("fits a ratio reference inside a small page without changing its scale", () => {
    const calibration = createPageCalibrationFromRatio({ mode: "uniform", denominator: 60 });
    const fitted = fitCalibrationReferencesToPage(calibration, { width: 50, height: 50 });

    expect(fitted).toMatchObject({
      mode: "uniform",
      start: { x: 5, y: 5 },
      end: { x: 45, y: 5 },
    });
    expect(fitted.referenceDistanceMm).toBe(1524 * (40 / 72));
    expect(millimetresPerPageUnit(fitted)).toBe(millimetresPerPageUnit(calibration));
  });

  it("fits both ratio references inside a small page and preserves independent axis scales", () => {
    const calibration = {
      id: "xy-small-page",
      name: "XY small page",
      ...createPageCalibrationFromRatio({
        mode: "xy",
        xDenominator: 70,
        yDenominator: 30,
      }),
    };
    const fitted = fitCalibrationReferencesToPage(calibration, { width: 50, height: 40 });

    expect(fitted).toMatchObject({
      mode: "xy",
      xReference: { start: { x: 5, y: 4 }, end: { x: 45, y: 4 } },
      yReference: { start: { x: 5, y: 4 }, end: { x: 5, y: 36 } },
    });
    const fittedPageCalibration = { ...fitted, id: "fitted", name: "Fitted" };
    expect(calibrationScaleX(fittedPageCalibration)).toBe(calibrationScaleX(calibration));
    expect(calibrationScaleY(fittedPageCalibration)).toBe(calibrationScaleY(calibration));
  });

  it.each(STANDARD_SCALE_PRESET_RATIOS)(
    "makes preset 1:%s converge exactly on the shared ratio helper",
    (denominator) => {
      expect(createStandardScalePreset(denominator)).toEqual(
        createPageCalibrationFromRatio({ mode: "uniform", denominator }),
      );
    },
  );

  it("creates independent canonical X and Y references without swapping axes", () => {
    const calibration = {
      id: "xy-ratio",
      name: "X/Y ratio",
      ...createPageCalibrationFromRatio({ mode: "xy", xDenominator: 70, yDenominator: 30 }),
    };

    expect(calibration.xReference).toEqual({
      start: { x: 0, y: 0 },
      end: { x: 72, y: 0 },
      referenceDistanceMm: 1778,
    });
    expect(calibration.yReference).toEqual({
      start: { x: 0, y: 0 },
      end: { x: 0, y: 72 },
      referenceDistanceMm: 762,
    });
    expect(calibrationScaleX(calibration)).toBeCloseTo(scaleByRatio(70, 127, 360), 13);
    expect(calibrationScaleY(calibration)).toBeCloseTo(scaleByRatio(30, 127, 360), 13);
  });

  it("derives a clean effective ratio from non-canonical Uniform reference points", () => {
    const denominator = 65.345;
    const pageDistance = 40;
    const calibration = {
      id: "point-uniform",
      name: "Point calibrated",
      mode: "uniform" as const,
      start: { x: 13, y: 7 },
      end: { x: 53, y: 7 },
      referenceDistanceMm: pageDistance * scaleByRatio(denominator, 127, 360),
    };

    expect(scaleRatioSpecFromCalibration(calibration)).toEqual({
      mode: "uniform",
      denominator: 65.345,
    });
  });

  it("derives X/Y ratios independently from effective axis factors", () => {
    const calibration = {
      id: "point-xy",
      name: "Point X/Y",
      mode: "xy" as const,
      xReference: {
        start: { x: 5, y: 9 },
        end: { x: 45, y: 9 },
        referenceDistanceMm: 40 * scaleByRatio(70, 127, 360),
      },
      yReference: {
        start: { x: 11, y: 3 },
        end: { x: 11, y: 53 },
        referenceDistanceMm: 50 * scaleByRatio(30, 127, 360),
      },
    };

    expect(scaleRatioSpecFromCalibration(calibration)).toEqual({
      mode: "xy",
      xDenominator: 70,
      yDenominator: 30,
    });
  });

  it("feeds existing X/Y geometry math for horizontal, vertical, diagonal, perimeter, and area", () => {
    const calibration = {
      id: "xy-ratio",
      name: "X/Y ratio",
      ...createPageCalibrationFromRatio({ mode: "xy", xDenominator: 70, yDenominator: 30 }),
    };
    const pageUnitsPerMillimetre = scaleByRatio(1, 360, 127);
    const width = 60 * pageUnitsPerMillimetre;
    const height = 40 * pageUnitsPerMillimetre;

    expect(
      lineLengthMm(
        [
          { x: 0, y: 0 },
          { x: width, y: 0 },
        ],
        calibration,
      ),
    ).toBeCloseTo(4200, 10);
    expect(
      lineLengthMm(
        [
          { x: 0, y: 0 },
          { x: 0, y: height },
        ],
        calibration,
      ),
    ).toBeCloseTo(1200, 10);
    expect(
      lineLengthMm(
        [
          { x: 0, y: 0 },
          { x: width, y: height },
        ],
        calibration,
      ),
    ).toBeCloseTo(Math.hypot(4200, 1200), 10);

    const polygon = polygonResultsMm(
      {
        points: [
          { x: 0, y: 0 },
          { x: width, y: 0 },
          { x: width, y: height },
          { x: 0, y: height },
        ],
      },
      calibration,
    );
    expect(polygon.perimeterMm).toBeCloseTo(10_800, 9);
    expect(polygon.areaMm2).toBeCloseTo(5_040_000, 7);
  });

  it.each([
    ["zero", 0],
    ["negative", -1],
    ["NaN", Number.NaN],
    ["positive infinity", Number.POSITIVE_INFINITY],
    ["negative infinity", Number.NEGATIVE_INFINITY],
    ["overflow", Number.MAX_VALUE],
    ["underflow", Number.MIN_VALUE],
  ])("rejects %s denominator", (_case, denominator) => {
    expect(isValidScaleRatioDenominator(denominator)).toBe(false);
    expect(() => createPageCalibrationFromRatio({ mode: "uniform", denominator })).toThrow(
      RangeError,
    );
  });

  it.each([0.5, 1, 1.5, 60, 62.5, 100.125])(
    "accepts finite positive decimal denominator %s",
    (denominator) => {
      expect(isValidScaleRatioDenominator(denominator)).toBe(true);
    },
  );

  it("rejects either invalid X/Y denominator independently", () => {
    expect(() =>
      createPageCalibrationFromRatio({ mode: "xy", xDenominator: 0, yDenominator: 30 }),
    ).toThrow(RangeError);
    expect(() =>
      createPageCalibrationFromRatio({
        mode: "xy",
        xDenominator: 70,
        yDenominator: Number.MAX_VALUE,
      }),
    ).toThrow(RangeError);
    expect(() =>
      createPageCalibrationFromRatio({ mode: "xy", xDenominator: 0, yDenominator: 0 }),
    ).toThrow(RangeError);
  });
});
