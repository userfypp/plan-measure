import type {
  AreaCutout,
  Measurement,
  PageState,
  Point,
  SessionV1,
  SessionV2,
  SessionV3,
  SessionV4,
  SessionV5,
  SessionV6,
  SessionV7,
  SessionV8,
  SessionV9,
  SessionV10,
  SessionV11,
  SessionV12,
  SessionV13,
  SessionV14,
  SessionV15,
  SessionV16,
  SessionV17,
  SessionV18,
  SessionV19,
  SessionV20,
} from "../types/domain";
import { canonicalRates } from "../utils/classificationRates";
import { isAreaMeasurement } from "../utils/geometry";
import { isValidCustomPageLabel } from "../utils/pageLabels";
import { pickDefaultMeasurementFilters } from "../features/measurements/defaultMeasurementFilters";

export function migrateSessionV12(session: SessionV12): SessionV13 {
  return {
    ...session,
    schemaVersion: 13,
    pages: Object.fromEntries(
      Object.entries(session.pages).map(([key, page]) => [
        key,
        {
          ...page,
          nextMeasurementNumber: {
            ...page.nextMeasurementNumber,
            rectangle: 1,
            ellipse: 1,
            cloud: 1,
          },
        },
      ]),
    ),
  };
}

export function migrateSessionV13(session: SessionV13): SessionV14 {
  return {
    ...session,
    schemaVersion: 14,
    settings: { ...session.settings, labelClassificationDimensionId: null },
  };
}

export function migrateSessionV14(session: SessionV14): SessionV15 {
  return {
    ...session,
    schemaVersion: 15,
    settings: { ...session.settings, measureClouds: false },
  };
}

export function migrateSessionV15(session: SessionV15): SessionV16 {
  return {
    ...session,
    schemaVersion: 16,
    settings: { ...session.settings, defaultMeasurementFilters: null },
  };
}

export function migrateSessionV16(session: SessionV16): SessionV17 {
  return {
    ...session,
    schemaVersion: 17,
    settings: { ...session.settings, currency: null },
    classificationRates: [],
  };
}

export function migrateSessionV17(session: SessionV17): SessionV18 {
  return { ...session, schemaVersion: 18 };
}

export function migrateSessionV18(session: SessionV18): SessionV19 {
  return { ...session, schemaVersion: 19 };
}

export function migrateSessionV19(session: SessionV19): SessionV20 {
  const pages: Record<number, PageState> = {};
  for (let pageNumber = 1; pageNumber <= session.pageCount; pageNumber += 1) {
    const page = session.pages[pageNumber]!;
    pages[pageNumber] = {
      ...page,
      measurements: page.measurements.map((measurement) => {
        if (!isAreaMeasurement(measurement) || !measurement.cutouts?.length) return measurement;
        const rawCutouts = measurement.cutouts as ReadonlyArray<AreaCutout | Point[]>;
        return {
          ...measurement,
          cutouts: rawCutouts.map((entry) =>
            Array.isArray(entry)
              ? {
                  type: "polygon" as const,
                  points: entry.map((point) => ({ x: point.x, y: point.y })),
                }
              : {
                  type: entry.type,
                  points: entry.points.map((point) => ({ x: point.x, y: point.y })),
                },
          ),
        };
      }),
    };
  }
  return { ...session, schemaVersion: 20, pages };
}

export function migrateSessionV11(session: SessionV11): SessionV12 {
  return {
    ...session,
    schemaVersion: 12,
    pages: Object.fromEntries(
      Object.entries(session.pages).map(([key, page]) => [
        key,
        {
          ...page,
          nextMeasurementNumber: { ...page.nextMeasurementNumber, count: 1 },
        },
      ]),
    ),
  };
}

function legacyCalibrationId(pageNumber: number): string {
  return `legacy-page-${pageNumber}-scale-1`;
}
export function migrateSessionV1(session: SessionV1): SessionV3 {
  const pages: SessionV3["pages"] = {};
  for (let pageNumber = 1; pageNumber <= session.pageCount; pageNumber += 1) {
    const legacyPage = session.pages[pageNumber]!;
    if (!legacyPage.calibration) {
      pages[pageNumber] = {
        pageNumber,
        calibrations: [],
        activeCalibrationId: null,
        nextCalibrationNumber: 1,
        measurements: [],
        nextLineNumber: legacyPage.nextLineNumber,
        nextPolygonNumber: legacyPage.nextPolygonNumber,
      };
      continue;
    }
    const calibrationId = legacyCalibrationId(pageNumber);
    pages[pageNumber] = {
      pageNumber,
      calibrations: [
        { id: calibrationId, name: "Scale 1", mode: "uniform", ...legacyPage.calibration },
      ],
      activeCalibrationId: calibrationId,
      nextCalibrationNumber: 2,
      measurements: legacyPage.measurements.map((measurement) => ({
        ...measurement,
        calibrationId,
      })),
      nextLineNumber: legacyPage.nextLineNumber,
      nextPolygonNumber: legacyPage.nextPolygonNumber,
    };
  }
  return { ...session, schemaVersion: 3, pages };
}
export function migrateSessionV2(session: SessionV2): SessionV3 {
  const pages: SessionV3["pages"] = {};
  for (let pageNumber = 1; pageNumber <= session.pageCount; pageNumber += 1) {
    const page = session.pages[pageNumber]!;
    pages[pageNumber] = {
      ...page,
      calibrations: page.calibrations.map((calibration) => ({ ...calibration, mode: "uniform" })),
    };
  }
  return { ...session, schemaVersion: 3, pages };
}
export function migrateSessionV3(session: SessionV3): SessionV4 {
  const pages: SessionV4["pages"] = {};
  for (let pageNumber = 1; pageNumber <= session.pageCount; pageNumber += 1) {
    const page = session.pages[pageNumber]!;
    pages[pageNumber] = {
      pageNumber: page.pageNumber,
      calibrations: page.calibrations,
      activeCalibrationId: page.activeCalibrationId,
      nextCalibrationNumber: page.nextCalibrationNumber,
      measurements: page.measurements,
      nextMeasurementNumber: {
        line: page.nextLineNumber,
        polyline: 1,
        polygon: page.nextPolygonNumber,
      },
    };
  }
  return { ...session, schemaVersion: 4, pages };
}

export function migrateSessionV4(session: SessionV4): SessionV5 {
  const pages: SessionV5["pages"] = {};
  for (let pageNumber = 1; pageNumber <= session.pageCount; pageNumber += 1) {
    const page = session.pages[pageNumber]!;
    pages[pageNumber] = {
      ...page,
      measurements: page.measurements.map((measurement) => ({
        ...measurement,
        classificationValueIds: [],
      })),
    };
  }
  return { ...session, schemaVersion: 5, pages, classificationCatalog: { dimensions: [] } };
}

export function migrateSessionV5(session: SessionV5): SessionV6 {
  const pages: SessionV6["pages"] = {};
  for (let pageNumber = 1; pageNumber <= session.pageCount; pageNumber += 1) {
    const page = session.pages[pageNumber]!;
    pages[pageNumber] = {
      ...page,
      nextMeasurementNumber: {
        ...page.nextMeasurementNumber,
        count: 1,
        rectangle: 1,
        ellipse: 1,
        cloud: 1,
      },
      measurements: page.measurements.map((measurement) => ({
        ...measurement,
        visible: true,
      })),
    };
  }
  return { ...session, schemaVersion: 6, pages };
}

export function migrateSessionV6(session: SessionV6): SessionV7 {
  return {
    ...session,
    schemaVersion: 7,
    classificationCatalog: {
      dimensions: session.classificationCatalog.dimensions.map((dimension) => ({
        id: dimension.id,
        name: dimension.name,
        archived: false,
        values: dimension.values.map((classificationValue) => ({ ...classificationValue })),
      })),
    },
  };
}

export function migrateSessionV7(session: SessionV7): SessionV8 {
  return {
    ...session,
    schemaVersion: 8,
    settings: {
      ...session.settings,
      csvExport: { columnOverrides: {} },
    },
  };
}

export function migrateSessionV8(session: SessionV8): SessionV9 {
  return {
    ...session,
    schemaVersion: 9,
    settings: {
      ...session.settings,
      measurementDecimalPlaces: 2,
    },
  };
}

export function migrateSessionV9(session: SessionV9): SessionV10 {
  return {
    ...session,
    schemaVersion: 10,
    settings: {
      ...session.settings,
      areaDisplay: "auto",
    },
  };
}

export function migrateSessionV10(session: SessionV10): SessionV11 {
  return {
    ...session,
    schemaVersion: 11,
    pageLabelOverrides: {},
  };
}

export function canonicalizeSessionV10(session: SessionV10 | SessionV12 | SessionV13): SessionV10 {
  const pages: Record<number, PageState> = {};
  for (let pageNumber = 1; pageNumber <= session.pageCount; pageNumber += 1) {
    const page = session.pages[pageNumber]!;
    pages[pageNumber] = {
      pageNumber,
      calibrations: page.calibrations.map((calibration) =>
        calibration.mode === "uniform"
          ? { ...calibration, start: { ...calibration.start }, end: { ...calibration.end } }
          : {
              ...calibration,
              xReference: {
                ...calibration.xReference,
                start: { ...calibration.xReference.start },
                end: { ...calibration.xReference.end },
              },
              yReference: {
                ...calibration.yReference,
                start: { ...calibration.yReference.start },
                end: { ...calibration.yReference.end },
              },
            },
      ),
      activeCalibrationId: page.activeCalibrationId,
      nextCalibrationNumber: page.nextCalibrationNumber,
      measurements: page.measurements.map(
        (measurement) =>
          ({
            ...(measurement.type === "count"
              ? { type: "count" as const, calibrationId: null }
              : { type: measurement.type, calibrationId: measurement.calibrationId }),
            id: measurement.id,
            name: measurement.name,
            points: measurement.points.map((point) => ({ ...point })),
            classificationValueIds: [...measurement.classificationValueIds],
            visible: measurement.visible,
            ...(measurement.note === undefined ? {} : { note: measurement.note }),
            ...(measurement.type !== "cloud" || measurement.color === undefined
              ? {}
              : { color: measurement.color }),
            ...(isAreaMeasurement(measurement) && measurement.cutouts?.length
              ? {
                  cutouts: (measurement.cutouts as ReadonlyArray<AreaCutout | Point[]>).map(
                    (entry) =>
                      Array.isArray(entry)
                        ? entry.map((point) => ({ x: point.x, y: point.y }))
                        : {
                            type: entry.type,
                            points: entry.points.map((point) => ({ x: point.x, y: point.y })),
                          },
                  ) as AreaCutout[],
                }
              : {}),
            ...(measurement.labelOffset
              ? { labelOffset: { x: measurement.labelOffset.x, y: measurement.labelOffset.y } }
              : {}),
            ...(measurement.type === "count" && measurement.itemNames
              ? { itemNames: [...measurement.itemNames] }
              : {}),
          }) as Measurement,
      ),
      nextMeasurementNumber: { ...page.nextMeasurementNumber },
    };
  }
  return {
    schemaVersion: 10,
    pdf: { ...session.pdf },
    pageCount: session.pageCount,
    currentPage: session.currentPage,
    pages,
    settings: {
      ...session.settings,
      csvExport: { columnOverrides: { ...session.settings.csvExport.columnOverrides } },
    },
    classificationCatalog: {
      dimensions: session.classificationCatalog.dimensions.map((dimension) => ({
        id: dimension.id,
        name: dimension.name,
        archived: dimension.archived,
        values: dimension.values.map((classificationValue) => ({ ...classificationValue })),
      })),
    },
  };
}

export function canonicalizeSessionV11(session: SessionV11): SessionV11 {
  const v10 = canonicalizeSessionV10({
    ...session,
    schemaVersion: 10,
  });
  const pageLabelOverrides: Record<number, string> = {};
  for (let pageNumber = 1; pageNumber <= session.pageCount; pageNumber += 1) {
    const label = session.pageLabelOverrides[pageNumber];
    if (isValidCustomPageLabel(label)) pageLabelOverrides[pageNumber] = label;
  }
  return {
    ...v10,
    schemaVersion: 11,
    pageLabelOverrides,
  };
}

export function canonicalizeSessionV12(session: SessionV12): SessionV12 {
  const canonical = canonicalizeSessionV10(session);
  return { ...canonical, schemaVersion: 12, pageLabelOverrides: { ...session.pageLabelOverrides } };
}

export function canonicalizeSessionV13(session: SessionV13): SessionV13 {
  const canonical = canonicalizeSessionV10(session);
  return { ...canonical, schemaVersion: 13, pageLabelOverrides: { ...session.pageLabelOverrides } };
}

export function canonicalizeSessionV14(session: SessionV14): SessionV14 {
  const canonical = canonicalizeSessionV13({ ...session, schemaVersion: 13 });
  return {
    ...canonical,
    schemaVersion: 14,
    settings: {
      ...canonical.settings,
      labelClassificationDimensionId: session.settings.labelClassificationDimensionId,
    },
  };
}

export function canonicalizeSessionV15(session: SessionV15): SessionV15 {
  const canonical = canonicalizeSessionV14({ ...session, schemaVersion: 14 });
  return {
    ...canonical,
    schemaVersion: 15,
    settings: {
      ...canonical.settings,
      measureClouds: session.settings.measureClouds,
    },
  };
}

export function canonicalizeSessionV16(session: SessionV16): SessionV16 {
  const canonical = canonicalizeSessionV15({ ...session, schemaVersion: 15 });
  const filters = session.settings.defaultMeasurementFilters;
  return {
    ...canonical,
    schemaVersion: 16,
    settings: {
      ...canonical.settings,
      defaultMeasurementFilters: filters && pickDefaultMeasurementFilters(filters),
    },
  };
}

export function canonicalizeSessionV17(session: SessionV17): SessionV17 {
  const canonical = canonicalizeSessionV16({ ...session, schemaVersion: 16 });
  const ratesById = new Map(session.classificationRates.map((entry) => [entry.valueId, entry]));
  return {
    ...canonical,
    schemaVersion: 17,
    settings: { ...canonical.settings, currency: session.settings.currency },
    classificationRates: session.classificationCatalog.dimensions.flatMap((dimension) =>
      dimension.values.flatMap((classificationValue) => {
        const entry = ratesById.get(classificationValue.id);
        return entry ? [canonicalRates(entry.valueId, entry.derivation, entry.price)] : [];
      }),
    ),
  };
}

export function canonicalizeSessionV18(session: SessionV18): SessionV18 {
  const canonical = canonicalizeSessionV16({ ...session, schemaVersion: 16 });
  const ratesById = new Map(session.classificationRates.map((entry) => [entry.valueId, entry]));
  return {
    ...canonical,
    schemaVersion: 18,
    settings: { ...canonical.settings, currency: session.settings.currency },
    classificationRates: session.classificationCatalog.dimensions.flatMap((dimension) =>
      dimension.values.flatMap((classificationValue) => {
        const entry = ratesById.get(classificationValue.id);
        return entry
          ? [
              canonicalRates(
                entry.valueId,
                entry.derivation,
                entry.price,
                entry.wastePercent,
                entry.slopeFactor,
              ),
            ]
          : [];
      }),
    ),
  };
}

export function canonicalizeSessionV19(session: SessionV19): SessionV19 {
  return { ...canonicalizeSessionV18({ ...session, schemaVersion: 18 }), schemaVersion: 19 };
}

export function canonicalizeSessionV20(session: SessionV20): SessionV20 {
  return { ...canonicalizeSessionV19({ ...session, schemaVersion: 19 }), schemaVersion: 20 };
}

export function migrateAndCanonicalizeSessionV9(session: SessionV9): SessionV11 {
  return canonicalizeSessionV11(migrateSessionV10(migrateSessionV9(session)));
}
