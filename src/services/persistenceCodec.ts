import type {
  CurrentSession,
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
import { hasValidMeasurementPoints, hasValidMeasurementPointSequence } from "../utils/geometry";
import { placeholderPointsFor } from "../utils/quickShapesCore";
import { classificationNameKey } from "../utils/classificationNames";
import {
  assertLegacyMeasurementTypes,
  assertValidLegacySession,
  assertValidSessionV3,
  assertValidSessionV4,
  assertValidSessionV5,
  assertValidSessionV6,
  assertValidSessionV7,
  assertValidSessionV8,
  assertValidSessionV9,
  assertValidSessionV10,
  assertValidSessionV11,
  assertValidSessionV12,
  assertValidSessionV13,
  assertValidSessionV14,
  assertValidSessionV15,
  assertValidSessionV16,
  assertValidSessionV17,
  assertValidSessionV18,
  assertValidSessionV19,
  assertValidSessionV20,
  isObject,
  isPageCalibrationV2,
  isPageCalibrationV3,
  isPoint,
} from "./persistenceValidation";
import {
  canonicalizeSessionV11,
  canonicalizeSessionV12,
  canonicalizeSessionV13,
  canonicalizeSessionV14,
  canonicalizeSessionV15,
  canonicalizeSessionV16,
  canonicalizeSessionV17,
  canonicalizeSessionV18,
  canonicalizeSessionV19,
  canonicalizeSessionV20,
  migrateAndCanonicalizeSessionV9,
  migrateSessionV1,
  migrateSessionV2,
  migrateSessionV3,
  migrateSessionV4,
  migrateSessionV5,
  migrateSessionV6,
  migrateSessionV7,
  migrateSessionV8,
  migrateSessionV10,
  migrateSessionV11,
  migrateSessionV12,
  migrateSessionV13,
  migrateSessionV14,
  migrateSessionV15,
  migrateSessionV16,
  migrateSessionV17,
  migrateSessionV18,
  migrateSessionV19,
} from "./persistenceMigrations";

export function serializeSession(session: CurrentSession): string {
  assertValidSessionV20(session as unknown as Record<string, unknown>);
  return JSON.stringify(session);
}

const preparedSnapshotBrand = Symbol("PreparedSessionSnapshot");

export interface PreparedSessionSnapshot {
  readonly [preparedSnapshotBrand]: true;
  readonly serialized: string;
}

const preparedSnapshotSessions = new WeakMap<PreparedSessionSnapshot, CurrentSession>();

/** Captures validated bytes for an immutable session snapshot before a queued save. */
export function prepareSessionSnapshot(session: CurrentSession): PreparedSessionSnapshot {
  const serialized = serializeSession(session);
  const prepared = Object.freeze({ [preparedSnapshotBrand]: true as const, serialized });
  preparedSnapshotSessions.set(prepared, session);
  return prepared;
}

export function readPreparedSessionSnapshot(
  session: CurrentSession,
  prepared: PreparedSessionSnapshot,
): string {
  if (
    !preparedSnapshotSessions.has(prepared) ||
    preparedSnapshotSessions.get(prepared) !== session
  ) {
    throw new Error("The prepared session snapshot does not match this session.");
  }
  return prepared.serialized;
}

export interface SessionRepairNeeded {
  classificationNames: boolean;
  incompatibleMeasurementIds: string[];
}

export interface DecodedSession {
  session: CurrentSession;
  repairNeeded: SessionRepairNeeded;
}

export function needsSessionRepair(repairNeeded: SessionRepairNeeded): boolean {
  return repairNeeded.classificationNames || repairNeeded.incompatibleMeasurementIds.length > 0;
}

function historicalPolygonValidationProbe(value: Record<string, unknown>): Record<string, unknown> {
  const probe = structuredClone(value);
  if (!isObject(probe.pages)) return probe;
  for (const page of Object.values(probe.pages)) {
    if (!isObject(page) || !Array.isArray(page.measurements)) continue;
    for (const measurement of page.measurements) {
      if (
        !isObject(measurement) ||
        measurement.type !== "polygon" ||
        !Array.isArray(measurement.points) ||
        !measurement.points.every(isPoint)
      ) {
        continue;
      }
      const points = measurement.points as Point[];
      if (
        hasValidMeasurementPointSequence("polygon", points) &&
        !hasValidMeasurementPoints("polygon", points)
      ) {
        measurement.points = [
          { x: 0, y: 0 },
          { x: 1, y: 0 },
          { x: 0, y: 1 },
        ];
      }
    }
  }
  return probe;
}

function assertValidSessionWithHistoricalPolygons(
  value: Record<string, unknown>,
  assertValid: (candidate: Record<string, unknown>) => void,
): void {
  assertValid(historicalPolygonValidationProbe(value));
}

function classificationCatalogHasNameConflict(
  value: unknown,
  nameKey: (name: string) => string,
): boolean | null {
  if (!isObject(value) || !Array.isArray(value.dimensions)) return null;
  let hasConflict = false;
  const dimensionNames = new Set<string>();
  for (const dimension of value.dimensions) {
    if (
      !isObject(dimension) ||
      typeof dimension.name !== "string" ||
      !Array.isArray(dimension.values)
    ) {
      return null;
    }
    const dimensionName = nameKey(dimension.name);
    if (dimensionNames.has(dimensionName)) hasConflict = true;
    dimensionNames.add(dimensionName);
    const valueNames = new Set<string>();
    for (const classificationValue of dimension.values) {
      if (!isObject(classificationValue) || typeof classificationValue.name !== "string") {
        return null;
      }
      const valueName = nameKey(classificationValue.name);
      if (valueNames.has(valueName)) hasConflict = true;
      valueNames.add(valueName);
    }
  }
  return hasConflict;
}

function requiresClassificationNameRepair(value: unknown): boolean {
  // Historical locale-dependent conflicts always had distinct stored display names.
  return (
    classificationCatalogHasNameConflict(value, classificationNameKey) === true &&
    classificationCatalogHasNameConflict(value, (name) => name) === false
  );
}

function finalizeDecodedSession(
  source:
    | SessionV11
    | SessionV12
    | SessionV13
    | SessionV14
    | SessionV15
    | SessionV16
    | SessionV17
    | SessionV18
    | SessionV19
    | CurrentSession,
  classificationRepairRequired = false,
): DecodedSession {
  const sessionV12 = source.schemaVersion === 11 ? migrateSessionV11(source) : source;
  const sessionV13 = sessionV12.schemaVersion === 12 ? migrateSessionV12(sessionV12) : sessionV12;
  const sessionV14 = sessionV13.schemaVersion === 13 ? migrateSessionV13(sessionV13) : sessionV13;
  const sessionV15 = sessionV14.schemaVersion === 14 ? migrateSessionV14(sessionV14) : sessionV14;
  const sessionV16 = sessionV15.schemaVersion === 15 ? migrateSessionV15(sessionV15) : sessionV15;
  const sessionV17 = sessionV16.schemaVersion === 16 ? migrateSessionV16(sessionV16) : sessionV16;
  const sessionV18 = sessionV17.schemaVersion === 17 ? migrateSessionV17(sessionV17) : sessionV17;
  const sessionV19 = sessionV18.schemaVersion === 18 ? migrateSessionV18(sessionV18) : sessionV18;
  const session = sessionV19.schemaVersion === 19 ? migrateSessionV19(sessionV19) : sessionV19;
  const incompatibleMeasurementIds = Object.values(session.pages).flatMap((page) =>
    page.measurements
      .filter((measurement) => !hasValidMeasurementPoints(measurement.type, measurement.points))
      .map((measurement) => measurement.id),
  );
  const repairNeeded: SessionRepairNeeded = {
    classificationNames: classificationRepairRequired,
    incompatibleMeasurementIds,
  };
  if (!needsSessionRepair(repairNeeded)) {
    assertValidSessionV20(session as unknown as Record<string, unknown>);
    return { session, repairNeeded };
  }

  // Validate every other migrated field without changing the repairable snapshot returned below.
  const validationProbe = canonicalizeSessionV20(session);
  for (const page of Object.values(validationProbe.pages)) {
    page.measurements = page.measurements.map((measurement) =>
      hasValidMeasurementPoints(measurement.type, measurement.points)
        ? measurement
        : {
            ...measurement,
            points: placeholderPointsFor(measurement.type),
          },
    );
  }
  assertValidSessionV20(
    validationProbe as unknown as Record<string, unknown>,
    classificationRepairRequired,
  );
  return { session, repairNeeded };
}

export function deserializeSessionForRecovery(serialized: string): DecodedSession {
  const value: unknown = JSON.parse(serialized);
  if (!isObject(value)) throw new Error("The saved session uses an unsupported schema.");
  if (value.schemaVersion === 1) {
    assertValidLegacySession(value);
    return finalizeDecodedSession(
      migrateAndCanonicalizeSessionV9(
        migrateSessionV8(
          migrateSessionV7(
            migrateSessionV6(
              migrateSessionV5(
                migrateSessionV4(migrateSessionV3(migrateSessionV1(value as unknown as SessionV1))),
              ),
            ),
          ),
        ),
      ),
    );
  }
  if (value.schemaVersion === 2) {
    assertValidSessionV3(value, isPageCalibrationV2);
    return finalizeDecodedSession(
      migrateAndCanonicalizeSessionV9(
        migrateSessionV8(
          migrateSessionV7(
            migrateSessionV6(
              migrateSessionV5(
                migrateSessionV4(migrateSessionV3(migrateSessionV2(value as unknown as SessionV2))),
              ),
            ),
          ),
        ),
      ),
    );
  }
  if (value.schemaVersion === 3) {
    assertValidSessionV3(value, isPageCalibrationV3);
    return finalizeDecodedSession(
      migrateAndCanonicalizeSessionV9(
        migrateSessionV8(
          migrateSessionV7(
            migrateSessionV6(
              migrateSessionV5(migrateSessionV4(migrateSessionV3(value as unknown as SessionV3))),
            ),
          ),
        ),
      ),
    );
  }
  if (value.schemaVersion === 4) {
    assertLegacyMeasurementTypes(value);
    assertValidSessionWithHistoricalPolygons(value, assertValidSessionV4);
    return finalizeDecodedSession(
      migrateAndCanonicalizeSessionV9(
        migrateSessionV8(
          migrateSessionV7(
            migrateSessionV6(migrateSessionV5(migrateSessionV4(value as unknown as SessionV4))),
          ),
        ),
      ),
    );
  }
  if (value.schemaVersion === 5) {
    assertLegacyMeasurementTypes(value);
    const classificationRepairRequired = requiresClassificationNameRepair(
      value.classificationCatalog,
    );
    assertValidSessionWithHistoricalPolygons(value, (candidate) =>
      assertValidSessionV5(candidate, classificationRepairRequired),
    );
    return finalizeDecodedSession(
      migrateAndCanonicalizeSessionV9(
        migrateSessionV8(
          migrateSessionV7(migrateSessionV6(migrateSessionV5(value as unknown as SessionV5))),
        ),
      ),
      classificationRepairRequired,
    );
  }
  if (value.schemaVersion === 6) {
    assertLegacyMeasurementTypes(value);
    const classificationRepairRequired = requiresClassificationNameRepair(
      value.classificationCatalog,
    );
    assertValidSessionWithHistoricalPolygons(value, (candidate) =>
      assertValidSessionV6(candidate, classificationRepairRequired),
    );
    return finalizeDecodedSession(
      migrateAndCanonicalizeSessionV9(
        migrateSessionV8(migrateSessionV7(migrateSessionV6(value as unknown as SessionV6))),
      ),
      classificationRepairRequired,
    );
  }
  if (value.schemaVersion === 7) {
    assertLegacyMeasurementTypes(value);
    const classificationRepairRequired = requiresClassificationNameRepair(
      value.classificationCatalog,
    );
    assertValidSessionWithHistoricalPolygons(value, (candidate) =>
      assertValidSessionV7(candidate, classificationRepairRequired),
    );
    return finalizeDecodedSession(
      migrateAndCanonicalizeSessionV9(
        migrateSessionV8(migrateSessionV7(value as unknown as SessionV7)),
      ),
      classificationRepairRequired,
    );
  }
  if (value.schemaVersion === 8) {
    assertLegacyMeasurementTypes(value);
    const classificationRepairRequired = requiresClassificationNameRepair(
      value.classificationCatalog,
    );
    assertValidSessionWithHistoricalPolygons(value, (candidate) =>
      assertValidSessionV8(candidate, classificationRepairRequired),
    );
    return finalizeDecodedSession(
      migrateAndCanonicalizeSessionV9(migrateSessionV8(value as unknown as SessionV8)),
      classificationRepairRequired,
    );
  }
  if (value.schemaVersion === 9) {
    assertLegacyMeasurementTypes(value);
    const classificationRepairRequired = requiresClassificationNameRepair(
      value.classificationCatalog,
    );
    assertValidSessionWithHistoricalPolygons(value, (candidate) =>
      assertValidSessionV9(candidate, classificationRepairRequired),
    );
    return finalizeDecodedSession(
      migrateAndCanonicalizeSessionV9(value as unknown as SessionV9),
      classificationRepairRequired,
    );
  }
  if (value.schemaVersion === 10) {
    assertLegacyMeasurementTypes(value);
    const classificationRepairRequired = requiresClassificationNameRepair(
      value.classificationCatalog,
    );
    assertValidSessionWithHistoricalPolygons(value, (candidate) =>
      assertValidSessionV10(candidate, classificationRepairRequired),
    );
    return finalizeDecodedSession(
      canonicalizeSessionV11(migrateSessionV10(value as unknown as SessionV10)),
      classificationRepairRequired,
    );
  }
  if (value.schemaVersion === 11) {
    assertLegacyMeasurementTypes(value);
    const classificationRepairRequired = requiresClassificationNameRepair(
      value.classificationCatalog,
    );
    assertValidSessionWithHistoricalPolygons(value, (candidate) =>
      assertValidSessionV11(candidate, classificationRepairRequired),
    );
    return finalizeDecodedSession(
      canonicalizeSessionV11(value as unknown as SessionV11),
      classificationRepairRequired,
    );
  }
  if (value.schemaVersion === 12) {
    assertLegacyMeasurementTypes(value);
    const classificationRepairRequired = requiresClassificationNameRepair(
      value.classificationCatalog,
    );
    assertValidSessionV12(value, classificationRepairRequired);
    return finalizeDecodedSession(
      canonicalizeSessionV12(value as unknown as SessionV12),
      classificationRepairRequired,
    );
  }
  if (value.schemaVersion === 13) {
    const classificationRepairRequired = requiresClassificationNameRepair(
      value.classificationCatalog,
    );
    assertValidSessionV13(value, classificationRepairRequired);
    return finalizeDecodedSession(
      canonicalizeSessionV13(value as unknown as SessionV13),
      classificationRepairRequired,
    );
  }
  if (value.schemaVersion === 14) {
    const classificationRepairRequired = requiresClassificationNameRepair(
      value.classificationCatalog,
    );
    assertValidSessionV14(value, classificationRepairRequired);
    return finalizeDecodedSession(
      canonicalizeSessionV14(value as unknown as SessionV14),
      classificationRepairRequired,
    );
  }
  if (value.schemaVersion === 15) {
    const classificationRepairRequired = requiresClassificationNameRepair(
      value.classificationCatalog,
    );
    assertValidSessionV15(value, classificationRepairRequired);
    return finalizeDecodedSession(
      canonicalizeSessionV15(value as unknown as SessionV15),
      classificationRepairRequired,
    );
  }
  if (value.schemaVersion === 16) {
    const classificationRepairRequired = requiresClassificationNameRepair(
      value.classificationCatalog,
    );
    assertValidSessionV16(value, classificationRepairRequired);
    return finalizeDecodedSession(
      canonicalizeSessionV16(value as unknown as SessionV16),
      classificationRepairRequired,
    );
  }
  if (value.schemaVersion === 17) {
    const classificationRepairRequired = requiresClassificationNameRepair(
      value.classificationCatalog,
    );
    assertValidSessionV17(value, classificationRepairRequired);
    return finalizeDecodedSession(
      canonicalizeSessionV17(value as unknown as SessionV17),
      classificationRepairRequired,
    );
  }
  if (value.schemaVersion === 18) {
    const classificationRepairRequired = requiresClassificationNameRepair(
      value.classificationCatalog,
    );
    assertValidSessionV18(value, classificationRepairRequired);
    return finalizeDecodedSession(
      canonicalizeSessionV18(value as unknown as SessionV18),
      classificationRepairRequired,
    );
  }
  if (value.schemaVersion === 19) {
    const classificationRepairRequired = requiresClassificationNameRepair(
      value.classificationCatalog,
    );
    assertValidSessionV19(value, classificationRepairRequired);
    return finalizeDecodedSession(
      canonicalizeSessionV19(value as unknown as SessionV19),
      classificationRepairRequired,
    );
  }
  if (value.schemaVersion === 20) {
    const classificationRepairRequired = requiresClassificationNameRepair(
      value.classificationCatalog,
    );
    assertValidSessionV20(value, classificationRepairRequired);
    const session = canonicalizeSessionV20(value as unknown as SessionV20);
    assertValidSessionV20(
      session as unknown as Record<string, unknown>,
      classificationRepairRequired,
    );
    // Both the V20 input and its canonical form must have valid measurement
    // geometry. Only migrated older schemas can need separate geometry repair.
    return {
      session,
      repairNeeded: {
        classificationNames: classificationRepairRequired,
        incompatibleMeasurementIds: [],
      },
    };
  }
  throw new Error("The saved session uses an unsupported schema.");
}

export function deserializeSession(serialized: string): CurrentSession {
  const decoded = deserializeSessionForRecovery(serialized);
  const { classificationNames, incompatibleMeasurementIds } = decoded.repairNeeded;
  if (classificationNames && incompatibleMeasurementIds.length > 0) {
    throw new Error(
      "The saved session contains conflicting classification names and historical measurements that require repair.",
    );
  }
  if (classificationNames) {
    throw new Error("The saved session contains classification names that require repair.");
  }
  if (incompatibleMeasurementIds.length > 0) {
    throw new Error("The saved session contains historical measurements that require repair.");
  }
  return decoded.session;
}
