import type {
  MeasurementDecimalPlaces,
  MeasurementDisplayUnit,
  PageCalibration,
  Point,
} from "../../types/domain";
import { areEffectivelyIdentical, measurementResultsMm } from "../../utils/geometry";
import { formatDisplayNumber, formatLinearValue } from "../../utils/format";

export function scaleCheckResult(
  points: [Point, Point],
  calibration: PageCalibration,
  realMm: number,
) {
  if (!Number.isFinite(realMm))
    throw new RangeError("Enter a valid distance that is not excessively large.");
  if (realMm <= 0) throw new RangeError("Enter a distance greater than zero.");
  if (areEffectivelyIdentical(...points))
    throw new RangeError("Choose two distinct calibration points.");
  const measuredMm = measurementResultsMm({ type: "line", points }, calibration).lengthMm!;
  const differenceMm = measuredMm - realMm;
  const percentage = (differenceMm / realMm) * 100;
  // Beyond safe integer precision, a percentage cannot convey a reliable comparison.
  const percentageDifference =
    Number.isFinite(percentage) && Math.abs(percentage) <= Number.MAX_SAFE_INTEGER
      ? percentage
      : null;
  return { measuredMm, realMm, differenceMm, percentageDifference };
}

export function formatScaleCheckResult(
  result: ReturnType<typeof scaleCheckResult>,
  unit: MeasurementDisplayUnit,
  decimals: MeasurementDecimalPlaces,
) {
  const formattedDifference = formatLinearValue(Math.abs(result.differenceMm), unit, decimals);
  const differenceSign = !/[1-9]/.test(formattedDifference)
    ? ""
    : result.differenceMm > 0
      ? "+"
      : result.differenceMm < 0
        ? "−"
        : "";
  const percentage = result.percentageDifference;
  const formattedPercentage =
    percentage === null ? null : formatDisplayNumber(Math.abs(percentage), decimals);
  const percentageSign =
    percentage === null || formattedPercentage === null || !/[1-9]/.test(formattedPercentage)
      ? ""
      : percentage > 0
        ? "+"
        : percentage < 0
          ? "−"
          : "";
  return {
    measured: formatLinearValue(result.measuredMm, unit, decimals),
    real: formatLinearValue(result.realMm, unit, decimals),
    difference: `${differenceSign}${formattedDifference}`,
    percentage:
      formattedPercentage === null
        ? "Unavailable: real distance is too small for a reliable percentage."
        : `${percentageSign}${formattedPercentage}%`,
  };
}
