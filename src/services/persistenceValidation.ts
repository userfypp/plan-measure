import type {
  AreaCutout,
  Calibration,
  LegacyMeasurement,
  Measurement,
  MeasurementV4,
  MeasurementV3,
  PageCalibration,
  Point,
  SessionV17,
  SessionV18,
} from "../types/domain";
import {
  hasValidAreaCutouts,
  hasValidMeasurementPoints,
  hasValidPolygonCutouts,
  isAreaMeasurementType,
  isMeasurementType,
  isValidCalibration,
  isValidPageCalibration,
} from "../utils/geometry";
import { isCloudColor } from "../utils/cloudColors";
import { classificationNameKey } from "../utils/classificationNames";
import { hasValidRates, isCurrencyCode } from "../utils/classificationRates";
import { isValidCustomPageLabel } from "../utils/pageLabels";
import { isDefaultMeasurementFilters } from "../features/measurements/defaultMeasurementFilters";

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return isObject(value) && !Array.isArray(value);
}
function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}
export function isPoint(value: unknown): value is Point {
  return isObject(value) && isFiniteNumber(value.x) && isFiniteNumber(value.y);
}
function isCalibration(value: unknown): value is Calibration {
  return (
    isObject(value) &&
    isPoint(value.start) &&
    isPoint(value.end) &&
    isFiniteNumber(value.referenceDistanceMm) &&
    isValidCalibration({
      start: value.start,
      end: value.end,
      referenceDistanceMm: value.referenceDistanceMm,
    })
  );
}
function hasCalibrationIdentity(value: Record<string, unknown>): boolean {
  return (
    typeof value.id === "string" &&
    Boolean(value.id.trim()) &&
    value.id === value.id.trim() &&
    typeof value.name === "string" &&
    Boolean(value.name.trim()) &&
    value.name === value.name.trim()
  );
}
export function isPageCalibrationV2(value: unknown): boolean {
  return isObject(value) && hasCalibrationIdentity(value) && isCalibration(value);
}
export function isPageCalibrationV3(value: unknown): value is PageCalibration {
  if (!isObject(value) || !hasCalibrationIdentity(value)) return false;
  if (value.mode === "uniform") {
    return (
      isCalibration(value) &&
      isValidPageCalibration({
        id: value.id as string,
        name: value.name as string,
        mode: "uniform",
        start: value.start,
        end: value.end,
        referenceDistanceMm: value.referenceDistanceMm,
      })
    );
  }
  if (value.mode === "xy") {
    return (
      isCalibration(value.xReference) &&
      isCalibration(value.yReference) &&
      isValidPageCalibration({
        id: value.id as string,
        name: value.name as string,
        mode: "xy",
        xReference: value.xReference,
        yReference: value.yReference,
      })
    );
  }
  return false;
}

function hasValidMeasurementIdentity(value: Record<string, unknown>): boolean {
  if (
    typeof value.id !== "string" ||
    !value.id.trim() ||
    value.id !== value.id.trim() ||
    typeof value.name !== "string" ||
    !value.name.trim() ||
    value.name !== value.name.trim() ||
    !Array.isArray(value.points) ||
    !value.points.every(isPoint)
  )
    return false;
  return true;
}
function hasValidMeasurementShapeV3(value: Record<string, unknown>): boolean {
  if (!hasValidMeasurementIdentity(value)) return false;
  const points = value.points as unknown[];
  return value.type === "line"
    ? points.length === 2
    : value.type === "polygon" && points.length >= 3;
}
function isLegacyMeasurement(value: unknown): value is LegacyMeasurement {
  return isObject(value) && hasValidMeasurementShapeV3(value);
}
function isMeasurementV3(value: unknown): value is MeasurementV3 {
  return (
    isObject(value) &&
    typeof value.calibrationId === "string" &&
    Boolean(value.calibrationId.trim()) &&
    value.calibrationId === value.calibrationId.trim() &&
    hasValidMeasurementShapeV3(value)
  );
}
function isMeasurementV4(value: unknown): value is MeasurementV4 {
  if (
    !isObject(value) ||
    typeof value.calibrationId !== "string" ||
    !value.calibrationId.trim() ||
    value.calibrationId !== value.calibrationId.trim()
  )
    return false;
  const measurementType = value.type;
  if (
    typeof measurementType !== "string" ||
    !isMeasurementType(measurementType) ||
    measurementType === "count"
  )
    return false;
  if (!hasValidMeasurementIdentity(value)) return false;
  return hasValidMeasurementPoints(measurementType, value.points as Point[]);
}
function hasValidClassificationValueIds(value: Record<string, unknown>): boolean {
  const classificationValueIds = value.classificationValueIds;
  return (
    Array.isArray(classificationValueIds) &&
    classificationValueIds.every(
      (id) => typeof id === "string" && Boolean(id.trim()) && id === id.trim(),
    ) &&
    new Set(classificationValueIds).size === classificationValueIds.length
  );
}
function hasValidLabelOffset(value: Record<string, unknown>): boolean {
  return value.labelOffset === undefined || isPoint(value.labelOffset);
}
function isCountMeasurement(value: unknown): value is Measurement {
  return (
    isObject(value) &&
    value.type === "count" &&
    value.calibrationId === null &&
    hasValidMeasurementIdentity(value) &&
    hasValidMeasurementPoints("count", value.points as Point[]) &&
    hasValidClassificationValueIds(value) &&
    typeof value.visible === "boolean" &&
    (value.note === undefined || typeof value.note === "string") &&
    hasValidLabelOffset(value) &&
    hasValidCountItemNames(value)
  );
}
function hasValidCountItemNames(value: Record<string, unknown>): boolean {
  const { itemNames, points } = value;
  return (
    itemNames === undefined ||
    (Array.isArray(itemNames) &&
      Array.isArray(points) &&
      itemNames.length <= points.length &&
      itemNames.every((name) => typeof name === "string"))
  );
}
/** A revision cloud drawn without a scale (schema V15 onwards): the only path with a null calibration. */
function isUncalibratedCloudMeasurement(value: unknown): value is Measurement {
  return (
    isObject(value) &&
    value.type === "cloud" &&
    value.calibrationId === null &&
    hasValidMeasurementIdentity(value) &&
    hasValidMeasurementPoints("cloud", value.points as Point[]) &&
    hasValidClassificationValueIds(value) &&
    typeof value.visible === "boolean" &&
    (value.note === undefined || typeof value.note === "string") &&
    hasValidLabelOffset(value)
  );
}

function hasValidVisibility(settings: Record<string, unknown>): boolean {
  return (
    typeof settings.showLabels === "boolean" &&
    typeof settings.showMeasurements === "boolean" &&
    typeof settings.showCalibration === "boolean"
  );
}

function hasValidSessionHeader(
  value: Record<string, unknown>,
  allowArchitecturalUnits = false,
): boolean {
  return (
    isObject(value.pdf) &&
    typeof value.pdf.name === "string" &&
    value.pdf.name.length > 0 &&
    isFiniteNumber(value.pdf.size) &&
    value.pdf.size >= 0 &&
    isFiniteNumber(value.pdf.lastModified) &&
    Number.isInteger(value.pageCount) &&
    Number.isInteger(value.currentPage) &&
    (value.currentPage as number) >= 1 &&
    (value.currentPage as number) <= (value.pageCount as number) &&
    isObject(value.settings) &&
    (allowArchitecturalUnits || ["mm", "cm", "m"].includes(String(value.settings.displayUnit))) &&
    hasValidVisibility(value.settings) &&
    isObject(value.pages)
  );
}
function assertCanonicalPageKeysWithinPageCount(value: Record<string, unknown>): void {
  const pageCount = value.pageCount as number;
  const pages = value.pages as Record<string, unknown>;
  for (const pageKey of Object.keys(pages)) {
    const pageNumber = Number(pageKey);
    if (!Number.isInteger(pageNumber) || pageNumber < 1 || String(pageNumber) !== pageKey) {
      throw new Error("The saved session contains an invalid page key.");
    }
    if (pageNumber > pageCount) {
      throw new Error("The saved session contains a page outside the declared page count.");
    }
  }
}
export function assertValidLegacySession(value: Record<string, unknown>): void {
  if (!hasValidSessionHeader(value)) throw new Error("The saved session is invalid.");
  assertCanonicalPageKeysWithinPageCount(value);
  const pageCount = value.pageCount as number;
  const pages = value.pages as Record<string, unknown>;
  const measurementIds = new Set<string>();
  for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
    const page = pages[String(pageNumber)];
    if (
      !isObject(page) ||
      page.pageNumber !== pageNumber ||
      (page.calibration !== null && !isCalibration(page.calibration)) ||
      !Array.isArray(page.measurements) ||
      !page.measurements.every(isLegacyMeasurement) ||
      !hasNoCutouts(page.measurements) ||
      !Number.isInteger(page.nextLineNumber) ||
      (page.nextLineNumber as number) < 1 ||
      !Number.isInteger(page.nextPolygonNumber) ||
      (page.nextPolygonNumber as number) < 1
    )
      throw new Error(`The saved state for page ${pageNumber} is invalid.`);
    if (page.measurements.length > 0 && page.calibration === null)
      throw new Error(`Page ${pageNumber} has measurements without calibration.`);
    for (const measurement of page.measurements) {
      const id = (measurement as { id: string }).id;
      if (measurementIds.has(id))
        throw new Error("The saved session has duplicate measurement IDs.");
      measurementIds.add(id);
    }
  }
}
export function assertValidSessionV3(
  value: Record<string, unknown>,
  isCalibrationValue: (value: unknown) => boolean,
): void {
  if (!hasValidSessionHeader(value)) throw new Error("The saved session is invalid.");
  assertCanonicalPageKeysWithinPageCount(value);
  const pageCount = value.pageCount as number;
  const pages = value.pages as Record<string, unknown>;
  const measurementIds = new Set<string>();
  for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
    const page = pages[String(pageNumber)];
    if (
      !isObject(page) ||
      page.pageNumber !== pageNumber ||
      !Array.isArray(page.calibrations) ||
      !page.calibrations.every(isCalibrationValue) ||
      !Array.isArray(page.measurements) ||
      !page.measurements.every(isMeasurementV3) ||
      !hasNoCutouts(page.measurements) ||
      !Number.isInteger(page.nextCalibrationNumber) ||
      (page.nextCalibrationNumber as number) < 1 ||
      !Number.isInteger(page.nextLineNumber) ||
      (page.nextLineNumber as number) < 1 ||
      !Number.isInteger(page.nextPolygonNumber) ||
      (page.nextPolygonNumber as number) < 1
    )
      throw new Error(`The saved state for page ${pageNumber} is invalid.`);
    const calibrationIds = new Set(
      page.calibrations.map((calibration) => (calibration as { id: string }).id),
    );
    if (calibrationIds.size !== page.calibrations.length)
      throw new Error(`Page ${pageNumber} has duplicate calibration IDs.`);
    if (page.calibrations.length === 0 && page.activeCalibrationId !== null)
      throw new Error(`Page ${pageNumber} has an active calibration that does not exist.`);
    if (
      page.calibrations.length > 0 &&
      (typeof page.activeCalibrationId !== "string" ||
        !calibrationIds.has(page.activeCalibrationId))
    )
      throw new Error(`Page ${pageNumber} has an active calibration that does not exist.`);
    if (page.measurements.length > 0 && page.calibrations.length === 0)
      throw new Error(`Page ${pageNumber} has measurements without calibration.`);
    if (page.measurements.some((measurement) => !calibrationIds.has(measurement.calibrationId)))
      throw new Error(`Page ${pageNumber} has a measurement with a missing calibration.`);
    for (const measurement of page.measurements) {
      const id = (measurement as { id: string }).id;
      if (measurementIds.has(id))
        throw new Error("The saved session has duplicate measurement IDs.");
      measurementIds.add(id);
    }
  }
}
function hasValidMeasurementCounters(value: unknown): value is Record<string, unknown> {
  if (!isObject(value)) return false;
  return ["line", "polyline", "polygon"].every(
    (type) => Number.isInteger(value[type]) && (value[type] as number) >= 1,
  );
}
/** Cutouts only exist from schema V19 onwards; older migrations would crash on them. */
function hasNoCutouts(measurements: unknown[]): boolean {
  return measurements.every(
    (measurement) => !isObject(measurement) || measurement.cutouts === undefined,
  );
}
interface PageValidationOptions {
  allowCounts?: boolean;
  allowUncalibratedClouds?: boolean;
  /** V13 counters and revision cloud colors. */
  v13?: boolean;
  /** Cutouts are validated separately by the versions that support them. */
  allowCutouts?: boolean;
  /** Catalog values mapped to dimensions; enables the classification checks of V5 onwards. */
  values?: Map<string, string>;
  /** Also require the visibility, note and label offset of V6 onwards. */
  visibility?: boolean;
}

function assertValidSessionPages(
  value: Record<string, unknown>,
  {
    allowCounts = false,
    allowUncalibratedClouds = false,
    v13 = false,
    allowCutouts = false,
    values,
    visibility = false,
  }: PageValidationOptions = {},
): void {
  const needsCalibration = (measurement: unknown) =>
    !isCountMeasurement(measurement) &&
    !(allowUncalibratedClouds && isUncalibratedCloudMeasurement(measurement));
  assertCanonicalPageKeysWithinPageCount(value);
  const pageCount = value.pageCount as number;
  const pages = value.pages as Record<string, unknown>;
  const measurementIds = new Set<string>();
  for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
    const page = pages[String(pageNumber)];
    if (
      !isObject(page) ||
      page.pageNumber !== pageNumber ||
      !Array.isArray(page.calibrations) ||
      !page.calibrations.every(isPageCalibrationV3) ||
      !Array.isArray(page.measurements) ||
      !page.measurements.every(
        (measurement) =>
          isMeasurementV4(measurement) ||
          (allowCounts && isCountMeasurement(measurement)) ||
          (allowUncalibratedClouds && isUncalibratedCloudMeasurement(measurement)),
      ) ||
      (!allowCutouts && !hasNoCutouts(page.measurements)) ||
      !Number.isInteger(page.nextCalibrationNumber) ||
      (page.nextCalibrationNumber as number) < 1 ||
      !hasValidMeasurementCounters(page.nextMeasurementNumber) ||
      (allowCounts &&
        (!Number.isInteger(page.nextMeasurementNumber.count) ||
          (page.nextMeasurementNumber.count as number) < 1))
    )
      throw new Error(`The saved state for page ${pageNumber} is invalid.`);
    const counters = page.nextMeasurementNumber as Record<string, unknown>;
    if (
      v13 &&
      !QUICK_SHAPE_TYPES.every(
        (type) => Number.isInteger(counters[type]) && (counters[type] as number) >= 1,
      )
    )
      throw new Error(`The saved state for page ${pageNumber} is invalid.`);
    const calibrationIds = new Set(
      page.calibrations.map((calibration) => (calibration as { id: string }).id),
    );
    if (calibrationIds.size !== page.calibrations.length)
      throw new Error(`Page ${pageNumber} has duplicate calibration IDs.`);
    if (page.calibrations.length === 0 && page.activeCalibrationId !== null)
      throw new Error(`Page ${pageNumber} has an active calibration that does not exist.`);
    if (
      page.calibrations.length > 0 &&
      (typeof page.activeCalibrationId !== "string" ||
        !calibrationIds.has(page.activeCalibrationId))
    )
      throw new Error(`Page ${pageNumber} has an active calibration that does not exist.`);
    if (page.measurements.some(needsCalibration) && page.calibrations.length === 0)
      throw new Error(`Page ${pageNumber} has measurements without calibration.`);
    if (
      page.measurements.some(
        (measurement) =>
          needsCalibration(measurement) &&
          !calibrationIds.has((measurement as Measurement).calibrationId!),
      )
    )
      throw new Error(`Page ${pageNumber} has a measurement with a missing calibration.`);
    for (const measurement of page.measurements) {
      const id = (measurement as { id: string }).id;
      if (measurementIds.has(id))
        throw new Error("The saved session has duplicate measurement IDs.");
      measurementIds.add(id);
      const record = measurement as unknown as Record<string, unknown>;
      const color = record.color;
      if (v13 && color !== undefined && (record.type !== "cloud" || !isCloudColor(color)))
        throw new Error(`The saved state for page ${pageNumber} is invalid.`);
      if (values) {
        if (
          !hasValidClassificationValueIds(record) ||
          (visibility &&
            (typeof record.visible !== "boolean" ||
              (record.note !== undefined && typeof record.note !== "string") ||
              !hasValidLabelOffset(record)))
        ) {
          throw new Error(
            visibility
              ? "The saved session has an invalid measurement classification or visibility."
              : "The saved session has an invalid measurement classification.",
          );
        }
        const classificationValueIds = record.classificationValueIds as string[];
        if (classificationValueIds.some((valueId) => !values.has(valueId)))
          throw new Error(
            "The saved session has a measurement with a missing classification value.",
          );
        const assignedDimensions = classificationValueIds.map((valueId) => values.get(valueId)!);
        if (new Set(assignedDimensions).size !== assignedDimensions.length)
          throw new Error(
            "The saved session assigns multiple values from one classification dimension.",
          );
      }
      const cutouts = record.cutouts;
      if (allowCutouts && cutouts !== undefined) {
        const type = record.type;
        if (
          !isAreaMeasurementType(type) ||
          !Array.isArray(cutouts) ||
          !cutouts.every(isAreaCutout) ||
          // Older sessions allowed an ellipse around the entire polygon. Preserve it for removal.
          !hasValidAreaCutouts(type, record.points as Point[], cutouts as AreaCutout[], "saved")
        )
          throw new Error(`The saved state for page ${pageNumber} is invalid.`);
      }
    }
  }
}
export function assertValidSessionV4(
  value: Record<string, unknown>,
  allowCounts = false,
  allowUncalibratedClouds = false,
): void {
  if (!hasValidSessionHeader(value)) throw new Error("The saved session is invalid.");
  assertValidSessionPages(value, { allowCounts, allowUncalibratedClouds });
}
function assertValidClassificationCatalog(
  value: unknown,
  requireDimensionArchived = false,
  allowNameConflicts = false,
): Map<string, string> {
  if (!isObject(value) || !Array.isArray(value.dimensions))
    throw new Error("The saved classification catalog is invalid.");
  const ids = new Set<string>();
  const valueDimensions = new Map<string, string>();
  const dimensionNames = new Set<string>();
  for (const dimension of value.dimensions) {
    if (
      !isObject(dimension) ||
      typeof dimension.id !== "string" ||
      !dimension.id.trim() ||
      dimension.id !== dimension.id.trim() ||
      typeof dimension.name !== "string" ||
      !dimension.name.trim() ||
      dimension.name !== dimension.name.trim() ||
      (requireDimensionArchived && typeof dimension.archived !== "boolean") ||
      !Array.isArray(dimension.values) ||
      ids.has(dimension.id) ||
      (!allowNameConflicts && dimensionNames.has(classificationNameKey(dimension.name)))
    )
      throw new Error("The saved classification catalog is invalid.");
    ids.add(dimension.id);
    dimensionNames.add(classificationNameKey(dimension.name));
    const valueNames = new Set<string>();
    for (const classificationValue of dimension.values) {
      if (
        !isObject(classificationValue) ||
        typeof classificationValue.id !== "string" ||
        !classificationValue.id.trim() ||
        classificationValue.id !== classificationValue.id.trim() ||
        typeof classificationValue.name !== "string" ||
        !classificationValue.name.trim() ||
        classificationValue.name !== classificationValue.name.trim() ||
        typeof classificationValue.archived !== "boolean" ||
        ids.has(classificationValue.id) ||
        (!allowNameConflicts && valueNames.has(classificationNameKey(classificationValue.name)))
      )
        throw new Error("The saved classification catalog is invalid.");
      ids.add(classificationValue.id);
      valueDimensions.set(classificationValue.id, dimension.id);
      valueNames.add(classificationNameKey(classificationValue.name));
    }
  }
  return valueDimensions;
}

export function assertValidSessionV5(
  value: Record<string, unknown>,
  allowClassificationNameConflicts = false,
): void {
  assertValidSessionV4(value);
  const valueDimensions = assertValidClassificationCatalog(
    value.classificationCatalog,
    false,
    allowClassificationNameConflicts,
  );
  assertValidSessionPages(value, {
    values: valueDimensions,
  });
}
export function assertValidSessionV6(
  value: Record<string, unknown>,
  allowClassificationNameConflicts = false,
): void {
  assertValidSessionV4(value);
  const valueDimensions = assertValidClassificationCatalog(
    value.classificationCatalog,
    false,
    allowClassificationNameConflicts,
  );
  assertValidSessionPages(value, {
    values: valueDimensions,
    visibility: true,
  });
}
export function assertValidSessionV7(
  value: Record<string, unknown>,
  allowClassificationNameConflicts = false,
  allowCounts = false,
  allowUncalibratedClouds = false,
): void {
  if (value.schemaVersion !== 7) throw new Error("The saved session is invalid.");
  assertValidSessionV4(value, allowCounts, allowUncalibratedClouds);
  const valueDimensions = assertValidClassificationCatalog(
    value.classificationCatalog,
    true,
    allowClassificationNameConflicts,
  );
  assertValidSessionPages(value, {
    allowCounts,
    allowUncalibratedClouds,
    values: valueDimensions,
    visibility: true,
  });
}
function assertValidCsvExportSettings(value: Record<string, unknown>): void {
  const settings = value.settings;
  if (!isRecord(settings) || !isRecord(settings.csvExport)) {
    throw new Error("The saved CSV export settings are invalid.");
  }
  const columnOverrides = settings.csvExport.columnOverrides;
  if (
    !isRecord(columnOverrides) ||
    Object.values(columnOverrides).some((override) => typeof override !== "boolean")
  ) {
    throw new Error("The saved CSV export settings are invalid.");
  }
}
function assertValidDecimalPlaces(settings: unknown): void {
  if (
    !isRecord(settings) ||
    !Number.isInteger(settings.measurementDecimalPlaces) ||
    (settings.measurementDecimalPlaces as number) < 0 ||
    (settings.measurementDecimalPlaces as number) > 8
  ) {
    throw new Error("The saved measurement decimal places setting is invalid.");
  }
}
function assertValidDisplaySettings(settings: Record<string, unknown>): void {
  if (
    typeof settings.displayUnit !== "string" ||
    !["mm", "cm", "m", "in", "ft", "ft-in"].includes(settings.displayUnit)
  ) {
    throw new Error("The saved display unit setting is invalid.");
  }
  if (typeof settings.areaDisplay !== "string" || !["auto", "ac"].includes(settings.areaDisplay)) {
    throw new Error("The saved polygon area display setting is invalid.");
  }
}
function assertValidPageLabelOverrides(value: Record<string, unknown>): void {
  const pageLabelOverrides = value.pageLabelOverrides;
  if (!isRecord(pageLabelOverrides)) {
    throw new Error("The saved page label overrides are invalid.");
  }
  const pageCount = value.pageCount as number;
  for (const [pageKey, label] of Object.entries(pageLabelOverrides)) {
    const pageNumber = Number(pageKey);
    if (
      !Number.isInteger(pageNumber) ||
      pageNumber < 1 ||
      pageNumber > pageCount ||
      String(pageNumber) !== pageKey ||
      !isValidCustomPageLabel(label)
    ) {
      throw new Error("The saved page label overrides are invalid.");
    }
  }
}
function assertValidLabelDimension(settings: Record<string, unknown>, catalog: unknown): void {
  const id = settings.labelClassificationDimensionId;
  if (id === null) return;
  if (
    typeof id !== "string" ||
    !(catalog as { dimensions: Array<{ id: unknown }> }).dimensions.some(
      (dimension) => dimension.id === id,
    )
  ) {
    throw new Error("The saved session is invalid.");
  }
}
function assertValidRatesAndCurrency(
  value: Record<string, unknown>,
  hasValueId: (valueId: unknown) => boolean,
  allowAdjustments: boolean,
): void {
  const { currency } = value.settings as Record<string, unknown>;
  if (currency !== null && !isCurrencyCode(currency)) {
    throw new Error("The saved currency is invalid.");
  }
  const rates = value.classificationRates;
  if (!Array.isArray(rates)) throw new Error("The saved classification rates are invalid.");
  const seen = new Set<unknown>();
  for (const entry of rates) {
    const hasAdjustments =
      isRecord(entry) && (entry.wastePercent !== undefined || entry.slopeFactor !== undefined);
    if (
      !isRecord(entry) ||
      !hasValueId(entry.valueId) ||
      seen.has(entry.valueId) ||
      (!allowAdjustments && hasAdjustments) ||
      !hasValidRates(entry.derivation, entry.price, entry.wastePercent, entry.slopeFactor)
    ) {
      throw new Error("The saved classification rates are invalid.");
    }
    seen.add(entry.valueId);
  }
}
export function assertValidSessionV8(
  value: Record<string, unknown>,
  allowClassificationNameConflicts = false,
  allowCounts = false,
  allowUncalibratedClouds = false,
): void {
  if (value.schemaVersion !== 8) throw new Error("The saved session is invalid.");
  assertValidSessionV7(
    { ...value, schemaVersion: 7 },
    allowClassificationNameConflicts,
    allowCounts,
    allowUncalibratedClouds,
  );
  assertValidCsvExportSettings(value);
}
export function assertValidSessionV9(
  value: Record<string, unknown>,
  allowClassificationNameConflicts = false,
  allowCounts = false,
  allowUncalibratedClouds = false,
): void {
  if (value.schemaVersion !== 9) throw new Error("The saved session is invalid.");
  assertValidSessionV8(
    { ...value, schemaVersion: 8 },
    allowClassificationNameConflicts,
    allowCounts,
    allowUncalibratedClouds,
  );
  assertValidDecimalPlaces(value.settings);
}
export function assertValidSessionV10(
  value: Record<string, unknown>,
  allowClassificationNameConflicts = false,
  allowCounts = false,
  allowUncalibratedClouds = false,
): void {
  if (value.schemaVersion !== 10) throw new Error("The saved session is invalid.");
  const settings = value.settings;
  if (!isRecord(settings)) throw new Error("The saved session is invalid.");
  assertValidSessionV9(
    {
      ...value,
      schemaVersion: 9,
      settings: { ...settings, displayUnit: "m" },
    },
    allowClassificationNameConflicts,
    allowCounts,
    allowUncalibratedClouds,
  );
  assertValidDisplaySettings(settings);
}
export function assertValidSessionV11(
  value: Record<string, unknown>,
  allowClassificationNameConflicts = false,
  allowCounts = false,
  allowUncalibratedClouds = false,
): void {
  if (value.schemaVersion !== 11) throw new Error("The saved session is invalid.");
  assertValidSessionV10(
    { ...value, schemaVersion: 10 },
    allowClassificationNameConflicts,
    allowCounts,
    allowUncalibratedClouds,
  );
  assertValidPageLabelOverrides(value);
}
export function assertValidSessionV12(
  value: Record<string, unknown>,
  allowClassificationNameConflicts = false,
  allowUncalibratedClouds = false,
): void {
  if (value.schemaVersion !== 12) throw new Error("The saved session is invalid.");
  assertValidSessionV11(
    { ...value, schemaVersion: 11 },
    allowClassificationNameConflicts,
    true,
    allowUncalibratedClouds,
  );
}

const QUICK_SHAPE_TYPES = ["rectangle", "ellipse", "cloud"] as const;

export function assertValidSessionV13(
  value: Record<string, unknown>,
  allowClassificationNameConflicts = false,
  allowUncalibratedClouds = false,
): void {
  if (value.schemaVersion !== 13) throw new Error("The saved session is invalid.");
  assertValidSessionV12(
    { ...value, schemaVersion: 12 },
    allowClassificationNameConflicts,
    allowUncalibratedClouds,
  );
  assertValidSessionPages(value, {
    allowCounts: true,
    allowUncalibratedClouds,
    v13: true,
  });
}

export function assertValidSessionV14(
  value: Record<string, unknown>,
  allowClassificationNameConflicts = false,
  allowUncalibratedClouds = false,
): void {
  if (value.schemaVersion !== 14) throw new Error("The saved session is invalid.");
  assertValidSessionV13(
    { ...value, schemaVersion: 13 },
    allowClassificationNameConflicts,
    allowUncalibratedClouds,
  );
  assertValidLabelDimension(value.settings as Record<string, unknown>, value.classificationCatalog);
}

/** V15 = V14 + the cloud measuring setting + revision clouds without a scale (null calibration). */
export function assertValidSessionV15(
  value: Record<string, unknown>,
  allowClassificationNameConflicts = false,
): void {
  if (value.schemaVersion !== 15) throw new Error("The saved session is invalid.");
  assertValidSessionV14({ ...value, schemaVersion: 14 }, allowClassificationNameConflicts, true);
  const settings = value.settings as Record<string, unknown>;
  if (typeof settings.measureClouds !== "boolean") {
    throw new Error("The saved cloud measurement setting is invalid.");
  }
}

/** V16 = V15 + the project's default measurement filters (null follows the app-wide default). */
export function assertValidSessionV16(
  value: Record<string, unknown>,
  allowClassificationNameConflicts = false,
): void {
  const filters = (value.settings as Record<string, unknown> | undefined)
    ?.defaultMeasurementFilters;
  if (
    value.schemaVersion !== 16 ||
    (filters !== null && !isDefaultMeasurementFilters(filters, "project", isMeasurementType))
  ) {
    throw new Error("The saved session is invalid.");
  }
  assertValidSessionV15({ ...value, schemaVersion: 15 }, allowClassificationNameConflicts);
}

function isAreaCutout(value: unknown): value is AreaCutout {
  return (
    isRecord(value) &&
    typeof value.type === "string" &&
    isAreaMeasurementType(value.type) &&
    Array.isArray(value.points) &&
    value.points.every(isPoint)
  );
}

/**
 * A shallow copy of `value` without measurement cutouts, which the legacy V4 chain rejects.
 * Cutouts are validated separately by the versions that support them.
 */
function withoutCutouts(value: Record<string, unknown>): Record<string, unknown> {
  if (!isObject(value.pages)) return value;
  let changed = false;
  const pages: Record<string, unknown> = {};
  for (const [key, page] of Object.entries(value.pages)) {
    if (
      !isObject(page) ||
      !Array.isArray(page.measurements) ||
      !page.measurements.some(
        (measurement) => isObject(measurement) && measurement.cutouts !== undefined,
      )
    ) {
      pages[key] = page;
      continue;
    }
    changed = true;
    pages[key] = {
      ...page,
      measurements: page.measurements.map((measurement) =>
        isObject(measurement) && measurement.cutouts !== undefined
          ? { ...measurement, cutouts: undefined }
          : measurement,
      ),
    };
  }
  return changed ? { ...value, pages } : value;
}

function assertValidRatesSession(
  value: Record<string, unknown>,
  expectedVersion: 17 | 18 | 19,
  allowClassificationNameConflicts = false,
): void {
  if (value.schemaVersion !== expectedVersion) throw new Error("The saved session is invalid.");
  assertValidSessionV16(
    withoutCutouts({ ...value, schemaVersion: 16 }),
    allowClassificationNameConflicts,
  );
  const valueIds = new Set(
    (
      value.classificationCatalog as (SessionV17 | SessionV18)["classificationCatalog"]
    ).dimensions.flatMap((dimension) =>
      dimension.values.map((classificationValue) => classificationValue.id),
    ),
  );
  assertValidRatesAndCurrency(
    value,
    (valueId) => valueIds.has(valueId as string),
    expectedVersion !== 17,
  );
  const pages = value.pages as Record<string, { measurements: unknown[] }>;
  for (let pageNumber = 1; pageNumber <= (value.pageCount as number); pageNumber += 1) {
    for (const measurement of pages[String(pageNumber)]?.measurements ?? []) {
      if (!isObject(measurement) || measurement.cutouts === undefined) continue;
      const validCutouts =
        expectedVersion === 19 &&
        measurement.type === "polygon" &&
        Array.isArray(measurement.cutouts) &&
        measurement.cutouts.every((ring) => Array.isArray(ring) && ring.every(isPoint)) &&
        hasValidPolygonCutouts(measurement.points as Point[], measurement.cutouts as Point[][]);
      if (!validCutouts) {
        throw new Error(`The saved state for page ${pageNumber} is invalid.`);
      }
    }
  }
}

/** V17 = V16 + the project currency + derived quantity factors and unit prices per classification value. */
export function assertValidSessionV17(
  value: Record<string, unknown>,
  allowClassificationNameConflicts = false,
): void {
  assertValidRatesSession(value, 17, allowClassificationNameConflicts);
}

/** V18 = V17 + optional waste percentage and slope factor on classification value rates. */
export function assertValidSessionV18(
  value: Record<string, unknown>,
  allowClassificationNameConflicts = false,
): void {
  assertValidRatesSession(value, 18, allowClassificationNameConflicts);
}

/** V19 = V18 + optional interior cutouts on polygon measurements. */
export function assertValidSessionV19(
  value: Record<string, unknown>,
  allowClassificationNameConflicts = false,
): void {
  assertValidRatesSession(value, 19, allowClassificationNameConflicts);
}

/** Shared by settings edits and V20 loading. Currency is checked separately alongside rates. */
export function assertValidProjectSettings(
  settings: Record<string, unknown>,
  catalog: unknown,
): void {
  if (!hasValidVisibility(settings)) throw new Error("The saved session is invalid.");
  // The header only checks the metric units of the oldest schemas; V10 onwards allow more.
  assertValidDisplaySettings(settings);
  assertValidDecimalPlaces(settings);
  assertValidCsvExportSettings({ settings });
  if (typeof settings.measureClouds !== "boolean") {
    throw new Error("The saved cloud measurement setting is invalid.");
  }
  const filters = settings.defaultMeasurementFilters;
  if (filters !== null && !isDefaultMeasurementFilters(filters, "project", isMeasurementType)) {
    throw new Error("The saved session is invalid.");
  }
  assertValidLabelDimension(settings, catalog);
}

/** V20 = the current schema, validated in one pass per page and measurement. */
export function assertValidSessionV20(
  value: Record<string, unknown>,
  allowClassificationNameConflicts = false,
): void {
  if (value.schemaVersion !== 20 || !isObject(value.settings)) {
    throw new Error("The saved session is invalid.");
  }
  const settings = value.settings;
  if (!hasValidSessionHeader(value, true)) {
    throw new Error("The saved session is invalid.");
  }
  const valueDimensions = assertValidClassificationCatalog(
    value.classificationCatalog,
    true,
    allowClassificationNameConflicts,
  );
  assertValidProjectSettings(settings, value.classificationCatalog);
  assertValidSessionPages(value, {
    allowCounts: true,
    allowUncalibratedClouds: true,
    v13: true,
    allowCutouts: true,
    values: valueDimensions,
    visibility: true,
  });
  assertValidPageLabelOverrides(value);
  assertValidRatesAndCurrency(value, (valueId) => valueDimensions.has(valueId as string), true);
}

/** Rectangle, ellipse and cloud measurements (and cloud colors) only exist from schema V13 onwards. */
export function assertLegacyMeasurementTypes(value: Record<string, unknown>): void {
  if (!isObject(value.pages)) return;
  for (const page of Object.values(value.pages)) {
    if (!isObject(page) || !Array.isArray(page.measurements)) continue;
    for (const measurement of page.measurements) {
      if (
        isObject(measurement) &&
        ((QUICK_SHAPE_TYPES as readonly unknown[]).includes(measurement.type) ||
          measurement.color !== undefined)
      ) {
        throw new Error("The saved session is invalid.");
      }
    }
  }
}
