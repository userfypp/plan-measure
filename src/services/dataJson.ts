import { buildTakeoffSummary } from "./takeoffSummary";
import type {
  MeasurementTotalGroup,
  TakeoffSelection,
} from "../features/measurements/measurementTotals";
import type { Calibration, CurrentSession, PageCalibration, Point } from "../types/domain";
import { isCloudMeasured } from "../utils/calibration";
import {
  calibrationScaleX,
  calibrationScaleY,
  hasValidAreaCutouts,
  hasValidMeasurementPoints,
  isAreaMeasurementType,
  isMeasurementType,
  isValidPageCalibration,
  measurementResultsMm,
} from "../utils/geometry";
import { alignedCountItemNames } from "../utils/countItems";
import { effectivePageLabel } from "../utils/pageLabels";
import { hasValidRates } from "../utils/classificationRates";
import { downloadExportFile, exportFileName } from "./exportDownload";

const QUICK_SHAPE_TYPES: ReadonlySet<string> = new Set(["rectangle", "ellipse", "cloud"]);

function finiteNumber(value: number): number {
  if (!Number.isFinite(value)) throw new RangeError("JSON export requires finite numbers.");
  return value;
}

function pointData(point: Point): Point {
  return { x: finiteNumber(point.x), y: finiteNumber(point.y) };
}

function referenceData(reference: Calibration): Calibration {
  return {
    start: pointData(reference.start),
    end: pointData(reference.end),
    referenceDistanceMm: finiteNumber(reference.referenceDistanceMm),
  };
}

function calibrationData(calibration: PageCalibration) {
  if (!isValidPageCalibration(calibration)) {
    throw new RangeError(`Calibration ${calibration.id} is invalid for JSON export.`);
  }
  const common = {
    id: calibration.id,
    name: calibration.name,
    mmPerPageUnitX: finiteNumber(calibrationScaleX(calibration)),
    mmPerPageUnitY: finiteNumber(calibrationScaleY(calibration)),
  };
  return calibration.mode === "uniform"
    ? { ...common, mode: "uniform" as const, ...referenceData(calibration) }
    : {
        ...common,
        mode: "xy" as const,
        xReference: referenceData(calibration.xReference),
        yReference: referenceData(calibration.yReference),
      };
}

/** Groups as exported before schema version 6, which added derived quantities and costs. */
function withoutDerivedQuantities(group: MeasurementTotalGroup) {
  const legacy: Partial<MeasurementTotalGroup> = { ...group };
  delete legacy.derivedArea;
  delete legacy.derivedVolume;
  delete legacy.cost;
  return legacy;
}

function addUniqueId(ids: Set<string>, id: string, kind: string): void {
  if (!id || ids.has(id)) throw new Error(`JSON export has an invalid or duplicate ${kind} ID.`);
  ids.add(id);
}

/** Public data contract, versioned independently of recoverable project/session files. */
export function buildDataJson(
  session: CurrentSession,
  pageLabels: readonly string[] | null = null,
  takeoffSelection?: TakeoffSelection,
): string {
  if (!Number.isSafeInteger(session.pageCount) || session.pageCount < 1) {
    throw new RangeError("JSON export requires a positive integer page count.");
  }
  for (const [key, page] of Object.entries(session.pages)) {
    const pageNumber = Number(key);
    if (
      !Number.isSafeInteger(pageNumber) ||
      pageNumber < 1 ||
      pageNumber > session.pageCount ||
      String(pageNumber) !== key ||
      page.pageNumber !== pageNumber
    ) {
      throw new Error("JSON export has invalid page numbering.");
    }
  }

  const catalogIds = new Set<string>();
  const valueDimensions = new Map<string, string>();
  const classificationCatalog = {
    dimensions: session.classificationCatalog.dimensions.map((dimension) => {
      addUniqueId(catalogIds, dimension.id, "classification");
      return {
        id: dimension.id,
        name: dimension.name,
        archived: dimension.archived,
        values: dimension.values.map((value) => {
          addUniqueId(catalogIds, value.id, "classification");
          valueDimensions.set(value.id, dimension.id);
          return { id: value.id, name: value.name, archived: value.archived };
        }),
      };
    }),
  };

  const hasTypedAreaCutouts = Object.values(session.pages).some((page) =>
    page.measurements.some(
      (measurement) =>
        measurement.type !== "count" &&
        isAreaMeasurementType(measurement.type) &&
        Boolean(measurement.cutouts?.length) &&
        (measurement.type !== "polygon" ||
          measurement.cutouts!.some((cutout) => cutout.type !== "polygon")),
    ),
  );
  const measurementIds = new Set<string>();
  const pages = Array.from({ length: session.pageCount }, (_, index) => {
    const pageNumber = index + 1;
    const page = session.pages[pageNumber];
    const calibrationIds = new Set<string>();
    const calibrations = (page?.calibrations ?? []).map((calibration) => {
      addUniqueId(calibrationIds, calibration.id, "calibration");
      return calibrationData(calibration);
    });
    const measurements = (page?.measurements ?? []).map((measurement) => {
      addUniqueId(measurementIds, measurement.id, "measurement");
      if (
        !isMeasurementType(measurement.type) ||
        !hasValidMeasurementPoints(measurement.type, measurement.points) ||
        (measurement.type !== "count" &&
          isAreaMeasurementType(measurement.type) &&
          !hasValidAreaCutouts(measurement.type, measurement.points, measurement.cutouts))
      ) {
        throw new Error(`Measurement ${measurement.id} has invalid geometry for JSON export.`);
      }
      // Counts and revision clouds drawn without a scale carry `calibrationId: null`.
      const withoutScale =
        measurement.type === "count" ||
        (measurement.type === "cloud" && measurement.calibrationId === null);
      const calibration = page!.calibrations.find(
        (candidate) => candidate.id === measurement.calibrationId,
      );
      if (!calibration && !withoutScale) {
        throw new Error(`Measurement ${measurement.id} has a missing calibration.`);
      }
      const assignedDimensions = new Set<string>();
      for (const valueId of measurement.classificationValueIds) {
        const dimensionId = valueDimensions.get(valueId);
        if (!dimensionId) {
          throw new Error(`Measurement ${measurement.id} has a missing classification value.`);
        }
        if (assignedDimensions.has(dimensionId)) {
          throw new Error(
            `Measurement ${measurement.id} has duplicate classification assignments.`,
          );
        }
        assignedDimensions.add(dimensionId);
      }
      // A cloud is markup unless the project measures clouds and it has a scale.
      const unmeasured =
        withoutScale ||
        (measurement.type === "cloud" &&
          !isCloudMeasured(measurement, calibration ?? null, session.settings.measureClouds));
      const results = unmeasured
        ? { lengthMm: null, perimeterMm: null, areaMm2: null }
        : measurementResultsMm(measurement, calibration ?? null);
      for (const result of Object.values(results)) {
        if (result !== null) finiteNumber(result);
      }
      return {
        id: measurement.id,
        name: measurement.name,
        note: measurement.note ?? null,
        type: measurement.type,
        ...(measurement.type !== "count" && measurement.color !== undefined
          ? { color: measurement.color }
          : {}),
        visible: measurement.visible,
        calibrationId: measurement.calibrationId,
        points: measurement.points.map(pointData),
        ...(measurement.type !== "count" &&
        isAreaMeasurementType(measurement.type) &&
        measurement.cutouts?.length
          ? {
              cutouts: hasTypedAreaCutouts
                ? measurement.cutouts.map((cutout) => ({
                    type: cutout.type,
                    points: cutout.points.map(pointData),
                  }))
                : measurement.cutouts.map((cutout) => cutout.points.map(pointData)),
            }
          : {}),
        classificationValueIds: [...measurement.classificationValueIds],
        ...results,
        ...(measurement.type === "count"
          ? {
              count: measurement.points.length,
              ...(measurement.itemNames?.some(Boolean)
                ? { itemNames: alignedCountItemNames(measurement) }
                : {}),
            }
          : {}),
      };
    });
    return {
      pageNumber,
      pageLabel: effectivePageLabel(pageNumber, session.pageLabelOverrides, pageLabels),
      calibrations,
      measurements,
    };
  });

  const hasCutouts =
    hasTypedAreaCutouts ||
    Object.values(session.pages).some((page) =>
      page.measurements.some(
        (measurement) =>
          measurement.type !== "count" &&
          isAreaMeasurementType(measurement.type) &&
          Boolean(measurement.cutouts?.length),
      ),
    );
  const hasRates = session.classificationRates.length > 0;
  const hasRateAdjustments = session.classificationRates.some(
    (rates) => rates.wastePercent !== undefined || rates.slopeFactor !== undefined,
  );
  const hasCountItemNames = Object.values(session.pages).some((page) =>
    page.measurements.some(
      (measurement) =>
        measurement.type === "count" && Boolean(measurement.itemNames?.some(Boolean)),
    ),
  );
  const classificationRateIds = new Set<string>();
  const classificationRates = session.classificationRates.map((rates) => {
    addUniqueId(classificationRateIds, rates.valueId, "classification rate");
    if (!valueDimensions.has(rates.valueId)) {
      throw new Error("JSON export has classification rates for a missing value.");
    }
    const exported = {
      valueId: rates.valueId,
      derivation: rates.derivation && {
        source: rates.derivation.source,
        factorMm: finiteNumber(rates.derivation.factorMm),
      },
      price: rates.price && {
        amount: finiteNumber(rates.price.amount),
        basis: rates.price.basis,
        unit: rates.price.unit,
      },
      ...(rates.wastePercent !== undefined
        ? { wastePercent: finiteNumber(rates.wastePercent) }
        : {}),
      ...(rates.slopeFactor !== undefined ? { slopeFactor: finiteNumber(rates.slopeFactor) } : {}),
    };
    if (
      !hasValidRates(
        exported.derivation,
        exported.price,
        exported.wastePercent,
        exported.slopeFactor,
      )
    ) {
      throw new Error(`JSON export has invalid classification rates for ${rates.valueId}.`);
    }
    return exported;
  });
  const takeoff = takeoffSelection && buildTakeoffSummary(session, takeoffSelection, pageLabels);

  return JSON.stringify(
    {
      schemaVersion: hasTypedAreaCutouts
        ? 10
        : hasCutouts
          ? 9
          : hasRateAdjustments
            ? 8
            : hasCountItemNames
              ? 7
              : hasRates
                ? 6
                : Object.values(session.pages).some((page) =>
                      page.measurements.some((measurement) => measurement.type === "cloud"),
                    )
                  ? 5
                  : Object.values(session.pages).some((page) =>
                        page.measurements.some((measurement) =>
                          QUICK_SHAPE_TYPES.has(measurement.type),
                        ),
                      )
                    ? 4
                    : Object.values(session.pages).some((page) =>
                          page.measurements.some((measurement) => measurement.type === "count"),
                        )
                      ? 3
                      : takeoffSelection
                        ? 2
                        : 1,
      pdf: {
        name: session.pdf.name,
        size: finiteNumber(session.pdf.size),
        lastModified: finiteNumber(session.pdf.lastModified),
      },
      pageCount: session.pageCount,
      coordinateSystem: {
        space: "pdf-page",
        rotation: "intrinsic",
        logicalScale: 1,
        units: "page-unit",
        xAxis: "right",
        yAxis: "down",
      },
      pages,
      classificationCatalog,
      ...(hasRates ? { currency: session.settings.currency, classificationRates } : {}),
      ...(takeoff
        ? {
            takeoff: {
              ...takeoff,
              ...(hasRates
                ? { volumeUnit: "mm³", currency: session.settings.currency }
                : {
                    projectTotals: withoutDerivedQuantities(takeoff.projectTotals),
                    breakdowns: takeoff.breakdowns.map((breakdown) => ({
                      ...breakdown,
                      groups: breakdown.groups.map(withoutDerivedQuantities),
                    })),
                  }),
              ...(takeoffSelection.includeProjectTotals === false
                ? { projectTotals: undefined }
                : {}),
            },
          }
        : {}),
    },
    null,
    2,
  );
}

export function downloadDataJson(
  session: CurrentSession,
  pageLabels: readonly string[] | null = null,
  takeoffSelection?: TakeoffSelection,
): void {
  downloadExportFile(
    buildDataJson(session, pageLabels, takeoffSelection),
    exportFileName(session.pdf.name, "data", "json"),
    "application/json;charset=utf-8",
  );
}
