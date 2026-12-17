import type {
  ClassificationCatalog,
  ClassificationValuePrice,
  ClassificationValueRates,
  LinearUnit,
  Measurement,
  MeasurementType,
  PageState,
} from "../../types/domain";
import { getMeasurementCalibration, isCloudMeasured } from "../../utils/calibration";
import {
  hasValidMeasurementPoints,
  InvalidCutoutError,
  isValidPageCalibration,
  measurementResultsMm,
  measurementPathSpecs,
  MEASUREMENT_TYPES,
} from "../../utils/geometry";
import { isValidPrice, ratesAdjustmentMultiplier } from "../../utils/classificationRates";
import {
  fromCubicMillimetres,
  fromMillimetres,
  fromSquareMillimetres,
  fromSquareMillimetresToAcres,
} from "../../utils/units";
import { effectivePageLabel } from "../../utils/pageLabels";
import { createMeasurementGroups } from "./measurementGrouping";

export type TotalQuantity =
  { kind: "absent" } | { kind: "value"; value: number } | { kind: "unavailable" };

export interface MeasurementTotalGroup {
  key: string;
  label: string;
  archived: boolean;
  measurementCount: number;
  excludedCount: number;
  length: TotalQuantity;
  perimeter: TotalQuantity;
  area: TotalQuantity;
  count: TotalQuantity;
  /** Area derived from the length or perimeter of values with a factor (height). */
  derivedArea: TotalQuantity;
  /** Volume derived from the area of values with a factor (thickness). */
  derivedVolume: TotalQuantity;
  /** Cost in units of the project currency: prices times quantities, not rounded. */
  cost: TotalQuantity;
}

export type MeasurementTotalsGrouping = "overall" | "page" | "type" | "classification";

export interface TakeoffSelection {
  includeProjectTotals?: boolean;
  breakdowns: readonly ("page" | "type")[];
  classificationDimensionIds: readonly string[];
}

interface LocatedMeasurement {
  page: PageState;
  measurement: Measurement;
}

export type TakeoffExclusionReason =
  "missing-scale" | "invalid-geometry" | "invalid-scale" | "nonfinite-result";

export interface TakeoffMeasurementSource {
  pageNumber: number;
  pageLabel: string;
  measurement: Measurement;
  exclusionReason: TakeoffExclusionReason | null;
}

interface CalculatedMeasurement {
  length: number | null;
  perimeter: number | null;
  area: number | null;
  count: number | null;
  excluded: boolean;
  exclusionReason: TakeoffExclusionReason | null;
}

const absent = (): TotalQuantity => ({ kind: "absent" });

function sumQuantity(values: readonly (number | null)[]): TotalQuantity {
  let total = 0;
  let present = false;
  for (const value of values) {
    if (value === null) continue;
    present = true;
    total += value;
    if (!Number.isFinite(total)) return { kind: "unavailable" };
  }
  return present ? { kind: "value", value: total } : absent();
}

/** Adds quantities; any unavailable makes the sum unavailable and all absent leaves it absent. */
function combineQuantities(quantities: readonly TotalQuantity[]): TotalQuantity {
  if (quantities.some((quantity) => quantity.kind === "unavailable"))
    return { kind: "unavailable" };
  const applicable = quantities.flatMap((quantity) =>
    quantity.kind === "value" ? [quantity.value] : [],
  );
  return sumQuantity(applicable);
}

interface RateIndex {
  rates: readonly ClassificationValueRates[];
  positions: ReadonlyMap<string, number>;
}

/**
 * Accumulate only the rates present in this group. A breakdown can contain thousands
 * of groups with one rate each. Scanning the whole catalog per group is quadratic.
 * Sum in original rate order, not encounter order: floating-point addition is not associative.
 */
function groupByRatedValue(
  measurements: readonly LocatedMeasurement[],
  calculated: readonly CalculatedMeasurement[],
  { rates, positions }: RateIndex,
): { rates: ClassificationValueRates; results: CalculatedMeasurement[] }[] {
  const byPosition = new Map<number, CalculatedMeasurement[]>();
  measurements.forEach(({ measurement }, index) => {
    for (const valueId of measurement.classificationValueIds) {
      const position = positions.get(valueId);
      if (position === undefined) continue;
      const results = byPosition.get(position);
      if (results) results.push(calculated[index]!);
      else byPosition.set(position, [calculated[index]!]);
    }
  });
  return [...byPosition.keys()]
    .sort((a, b) => a - b)
    .map((position) => ({ rates: rates[position]!, results: byPosition.get(position)! }));
}

/** Converts mm, mm² or mm³ (or a count) into the unit a price is quoted in. */
function toPriceUnit(value: number, unit: ClassificationValuePrice["unit"]): number {
  if (unit === "each") return value;
  if (unit === "ac") return fromSquareMillimetresToAcres(value);
  const power = unit.endsWith("²") ? 2 : unit.endsWith("³") ? 3 : 1;
  const linear = (power === 1 ? unit : unit.slice(0, -1)) as LinearUnit;
  return (
    power === 1 ? fromMillimetres : power === 2 ? fromSquareMillimetres : fromCubicMillimetres
  )(value, linear);
}

/** Amount times the quantity in the price's unit; a price that cannot be applied is unavailable. */
function priceCost(
  rates: ClassificationValueRates,
  results: readonly CalculatedMeasurement[],
  derived: TotalQuantity,
  multiplier: number,
): TotalQuantity {
  const { price } = rates;
  if (!price) return absent();
  if (!isValidPrice(price, rates.derivation)) return { kind: "unavailable" };
  const { basis } = price;
  const base = basis === "derived" ? derived : sumQuantity(results.map((result) => result[basis]));
  if (base.kind !== "value") return base;
  const adjusted = basis === "derived" ? base.value : base.value * multiplier;
  if (!Number.isFinite(adjusted)) return { kind: "unavailable" };
  const cost = price.amount * toPriceUnit(adjusted, price.unit);
  return Number.isFinite(cost) ? { kind: "value", value: cost } : { kind: "unavailable" };
}

function deriveQuantities(
  rated: readonly { rates: ClassificationValueRates; results: readonly CalculatedMeasurement[] }[],
): Pick<MeasurementTotalGroup, "derivedArea" | "derivedVolume" | "cost"> {
  const areas: TotalQuantity[] = [];
  const volumes: TotalQuantity[] = [];
  const costs: TotalQuantity[] = [];
  for (const { rates, results } of rated) {
    const multiplier = ratesAdjustmentMultiplier(rates);
    let derived = absent();
    if (rates.derivation) {
      const { source, factorMm } = rates.derivation;
      const base = sumQuantity(results.map((result) => result[source]));
      const value = base.kind === "value" ? factorMm * base.value * multiplier : NaN;
      derived =
        base.kind !== "value"
          ? base
          : Number.isFinite(value)
            ? { kind: "value", value }
            : { kind: "unavailable" };
      (source === "area" ? volumes : areas).push(derived);
    }
    costs.push(priceCost(rates, results, derived, multiplier));
  }
  return {
    derivedArea: combineQuantities(areas),
    derivedVolume: combineQuantities(volumes),
    cost: combineQuantities(costs),
  };
}

function calculateMeasurement(
  measurement: LocatedMeasurement,
  measureClouds: boolean,
): CalculatedMeasurement {
  if (measurement.measurement.type === "count") {
    const valid = hasValidMeasurementPoints("count", measurement.measurement.points);
    return {
      length: null,
      perimeter: null,
      area: null,
      count: valid ? measurement.measurement.points.length : null,
      excluded: !valid,
      exclusionReason: valid ? null : "invalid-geometry",
    };
  }
  const calibration = getMeasurementCalibration(measurement.page, measurement.measurement);
  if (
    measurement.measurement.type === "cloud" &&
    !isCloudMeasured(measurement.measurement, calibration, measureClouds)
  ) {
    // Markup, not a problem: it contributes no quantity and is not reported as excluded.
    return {
      length: null,
      perimeter: null,
      area: null,
      count: null,
      excluded: false,
      exclusionReason: null,
    };
  }
  if (!calibration)
    return {
      length: null,
      perimeter: null,
      area: null,
      count: null,
      excluded: true,
      exclusionReason: "missing-scale",
    };
  if (!hasValidMeasurementPoints(measurement.measurement.type, measurement.measurement.points)) {
    return {
      length: null,
      perimeter: null,
      area: null,
      count: null,
      excluded: true,
      exclusionReason: "invalid-geometry",
    };
  }
  try {
    const result = measurementResultsMm(measurement.measurement, calibration);
    const values = [result.lengthMm, result.perimeterMm, result.areaMm2];
    if (values.some((value) => value !== null && !Number.isFinite(value))) {
      return {
        length: null,
        perimeter: null,
        area: null,
        count: null,
        excluded: true,
        exclusionReason: "nonfinite-result",
      };
    }
    return {
      length: result.lengthMm,
      perimeter: result.perimeterMm,
      area: result.areaMm2,
      count: null,
      excluded: false,
      exclusionReason: null,
    };
  } catch (error) {
    if (error instanceof RangeError) {
      return {
        length: null,
        perimeter: null,
        area: null,
        count: null,
        excluded: true,
        exclusionReason:
          error instanceof InvalidCutoutError
            ? "invalid-geometry"
            : isValidPageCalibration(calibration)
              ? "nonfinite-result"
              : "invalid-scale",
      };
    }
    throw error;
  }
}

function aggregateGroup(
  key: string,
  label: string,
  measurements: readonly LocatedMeasurement[],
  calculationsByMeasurement: ReadonlyMap<Measurement, CalculatedMeasurement>,
  rateIndex: RateIndex,
  archived = false,
): MeasurementTotalGroup {
  const calculated = measurements.map(({ measurement }) =>
    calculationsByMeasurement.get(measurement)!,
  );
  const rated = rateIndex.rates.length
    ? groupByRatedValue(measurements, calculated, rateIndex)
    : [];
  return {
    key,
    label,
    archived,
    measurementCount: measurements.length,
    excludedCount: calculated.filter((result) => result.excluded).length,
    length: sumQuantity(calculated.map((result) => result.length)),
    perimeter: sumQuantity(calculated.map((result) => result.perimeter)),
    area: sumQuantity(calculated.map((result) => result.area)),
    count: sumQuantity(calculated.map((result) => result.count)),
    ...deriveQuantities(rated),
  };
}

export interface MeasurementTotalsResult {
  groups: MeasurementTotalGroup[];
  sourcesByGroup: ReadonlyMap<string, readonly TakeoffMeasurementSource[]>;
  excludedMeasurements: readonly TakeoffMeasurementSource[];
  measurementCount: number;
  excludedCount: number;
}

interface MeasurementTotalsOptions {
  pages: Readonly<Record<number, PageState>>;
  catalog: ClassificationCatalog;
  pageLabelOverrides: Readonly<Record<number, string>>;
  sourcePageLabels: readonly string[] | null;
  /** Whether revision clouds contribute perimeter and area (a project setting). */
  measureClouds?: boolean;
  /** Derivation factors and unit prices per classification value, in catalog order. */
  rates?: readonly ClassificationValueRates[];
}

export function createMeasurementTotals(
  options: MeasurementTotalsOptions & {
    grouping: MeasurementTotalsGrouping;
    classificationDimensionId: string | null;
  },
): MeasurementTotalsResult {
  return prepareMeasurementTotals(options)(options.grouping, options.classificationDimensionId);
}

/** Prepare geometry and source metadata once per immutable project snapshot, not per breakdown. */
export function prepareMeasurementTotals({
  pages,
  catalog,
  pageLabelOverrides,
  sourcePageLabels,
  measureClouds = false,
  rates = [],
}: MeasurementTotalsOptions) {
  // Session validation guarantees one rates entry per value ID.
  const rateIndex: RateIndex = {
    rates,
    positions: new Map(rates.map(({ valueId }, index) => [valueId, index])),
  };
  const orderedPages = Object.values(pages).sort(
    (left, right) => left.pageNumber - right.pageNumber,
  );
  const allMeasurements = orderedPages.flatMap((page) =>
    page.measurements.map((measurement) => ({ page, measurement })),
  );
  const calculationsByMeasurement = new Map<Measurement, CalculatedMeasurement>();
  const sourcesByMeasurement = new Map<Measurement, TakeoffMeasurementSource>();
  for (const entry of allMeasurements) {
    const { page, measurement } = entry;
    const calculation = calculateMeasurement(entry, measureClouds);
    calculationsByMeasurement.set(measurement, calculation);
    sourcesByMeasurement.set(measurement, {
      pageNumber: page.pageNumber,
      pageLabel:
        effectivePageLabel(page.pageNumber, pageLabelOverrides, sourcePageLabels) ||
        `Page ${page.pageNumber}`,
      measurement,
      exclusionReason: calculation.exclusionReason,
    });
  }
  const excludedMeasurements = [...sourcesByMeasurement.values()].filter(
    (source) => source.exclusionReason !== null,
  );
  const excludedCount = [...calculationsByMeasurement.values()].filter(
    (result) => result.excluded,
  ).length;

  return (
    grouping: MeasurementTotalsGrouping,
    classificationDimensionId: string | null = null,
  ): MeasurementTotalsResult => {
    const groupInputs: Array<{
      key: string;
      label: string;
      archived?: boolean;
      measurements: LocatedMeasurement[];
    }> = [];

    if (grouping === "page") {
      for (const page of orderedPages) {
        if (!page.measurements.length) continue;
        groupInputs.push({
          key: `page:${page.pageNumber}`,
          label:
            effectivePageLabel(page.pageNumber, pageLabelOverrides, sourcePageLabels) ||
            `Page ${page.pageNumber}`,
          measurements: page.measurements.map((measurement) => ({ page, measurement })),
        });
      }
    } else if (grouping === "type") {
      const types: readonly MeasurementType[] = MEASUREMENT_TYPES;
      for (const type of types) {
        const measurements = allMeasurements.filter(({ measurement }) => measurement.type === type);
        if (!measurements.length) continue;
        groupInputs.push({
          key: `type:${type}`,
          label: measurementPathSpecs[type].label,
          measurements,
        });
      }
    } else if (grouping === "classification" && classificationDimensionId) {
      const grouped = createMeasurementGroups(
        allMeasurements.map(({ measurement }) => measurement),
        catalog,
        classificationDimensionId,
      );
      const locationsById = new Map(allMeasurements.map((entry) => [entry.measurement.id, entry]));
      for (const group of grouped) {
        groupInputs.push({
          key: group.key,
          label: group.label,
          archived: group.archived,
          measurements: group.measurementIds.flatMap((id) => {
            const entry = locationsById.get(id);
            return entry ? [entry] : [];
          }),
        });
      }
    } else if (grouping === "overall") {
      groupInputs.push({
        key: "overall",
        label: "All measurements",
        measurements: allMeasurements,
      });
    }

    const groups = groupInputs.map((input) =>
      aggregateGroup(
        input.key,
        input.label,
        input.measurements,
        calculationsByMeasurement,
        rateIndex,
        input.archived,
      ),
    );
    return {
      groups,
      sourcesByGroup: new Map(
        groupInputs.map((input) => [
          input.key,
          input.measurements.map(({ measurement }) => sourcesByMeasurement.get(measurement)!),
        ]),
      ),
      excludedMeasurements,
      measurementCount: allMeasurements.length,
      excludedCount,
    };
  };
}
