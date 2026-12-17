import "fake-indexeddb/auto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { enqueueAutosave } from "../app/autosave";
import { createUndoHistoryWriter } from "../app/undoHistoryPersistence";
import { buildCsv, buildCsvInBatches } from "../services/csv";
import {
  listSavedProjects,
  loadSavedSession,
  replaceSavedSession,
  resetPersistenceForTests,
  saveSessionMetadata,
} from "../services/persistence";
import {
  deserializeSessionForRecovery,
  prepareSessionSnapshot,
} from "../services/persistenceCodec";
import * as geometry from "../utils/geometry";
import { loadUndoHistory } from "../services/undoHistoryStorage";
import { performanceSession } from "./fixtures";

afterEach(async () => {
  vi.restoreAllMocks();
  await resetPersistenceForTests();
});

// Observe the actual measurement payload, including when it sits inside a history
// envelope. A non-enumerable hook is ignored by IndexedDB's structured clone.
function observeSerialization(session: ReturnType<typeof performanceSession>) {
  const marker = session.pages[1]!.measurements[0]!;
  const toJSON = vi.fn(() => marker);
  Object.defineProperty(marker, "toJSON", { value: toJSON });
  return toJSON;
}

describe("serialization budgets", () => {
  it("autosave of 5000 measurements serializes exactly once and writes the snapshot", async () => {
    await resetPersistenceForTests();
    const original = performanceSession();
    const pdf = new Blob(["pdf"]);
    const revision = await replaceSavedSession(original, pdf, null);
    const edited = {
      ...original,
      pages: {
        1: {
          ...original.pages[1]!,
          measurements: original.pages[1]!.measurements.map((item, index) =>
            index === 0 ? { ...item, name: "Editada" } : item,
          ),
        },
      },
    };
    const serializeMeasurement = observeSerialization(edited);
    const prepared = prepareSessionSnapshot(edited);
    expect(serializeMeasurement).toHaveBeenCalledTimes(1);
    await enqueueAutosave(
      Promise.resolve(),
      edited,
      1,
      () => true,
      (snapshot) => saveSessionMetadata(snapshot, revision, pdf, prepared).then(() => undefined),
    );
    expect(serializeMeasurement).toHaveBeenCalledTimes(1);
    const saved = (await loadSavedSession())!.session.pages[1]!.measurements;
    expect(saved).toHaveLength(5000);
    expect(saved[0]!.name).toBe("Editada");
  });

  it("decodes a healthy active session only once across recovery, listing, and autosave", async () => {
    const snapshot = performanceSession();
    const previous = JSON.stringify(snapshot);
    const revision = await replaceSavedSession(snapshot, new Blob(["pdf"]), null, "saved");
    const parse = vi.spyOn(JSON, "parse");
    const decoded = await loadSavedSession();
    const projects = await listSavedProjects();
    const edited = { ...snapshot, pageLabelOverrides: { 1: "Edited" } };
    await saveSessionMetadata(edited, revision);
    expect(parse.mock.calls.filter(([text]) => text === previous)).toHaveLength(1);
    parse.mockRestore();
    expect(decoded?.session.pages[1]!.measurements).toHaveLength(5000);
    expect(projects).toMatchObject([{ id: "saved", name: snapshot.pdf.name }]);
    expect((await loadSavedSession())?.session.pageLabelOverrides).toEqual({ 1: "Edited" });
  });

  it("checks current measurement geometry during input and canonical validation, not a third repair scan", () => {
    const snapshot = performanceSession();
    const serialized = JSON.stringify(snapshot);
    const validate = vi.spyOn(geometry, "hasValidMeasurementPoints");
    expect(deserializeSessionForRecovery(serialized)).toStrictEqual({
      session: snapshot,
      repairNeeded: { classificationNames: false, incompatibleMeasurementIds: [] },
    });
    expect(validate).toHaveBeenCalledTimes(2 * snapshot.pages[1]!.measurements.length);
    validate.mockRestore();

    const bad = JSON.parse(serialized);
    bad.pages[1].measurements[0].points[1] = bad.pages[1].measurements[0].points[0];
    expect(() => deserializeSessionForRecovery(JSON.stringify(bad))).toThrow(
      "saved state for page 1",
    );
  });

  it("flushing the undo history of 5000 measurements never serializes it to text", async () => {
    await resetPersistenceForTests();
    const original = performanceSession();
    const revision = await replaceSavedSession(original, new Blob(["pdf"]), null, "project");
    const writer = createUndoHistoryWriter({ idle: () => () => undefined });
    const serializeMeasurement = observeSerialization(original);

    writer.recordSaved({
      projectId: "project",
      revision,
      isCurrent: () => true,
      undo: [original],
      redo: [],
    });
    await writer.flushNow();

    expect(serializeMeasurement).not.toHaveBeenCalled();
    const restored = await loadUndoHistory("project", revision, original);
    expect(restored?.undo[0]!.pages[1]!.measurements).toHaveLength(5000);
  });

  it("CSV yields every ≤200 rows and preserves all 5000 calibrated rows", async () => {
    const session = performanceSession();
    const page = session.pages[1]!;
    // Count rows as they enter the generator, whatever it reads internally.
    let visited = 0;
    const originalIterator = page.measurements[Symbol.iterator].bind(page.measurements);
    page.measurements[Symbol.iterator] = function* () {
      for (const row of originalIterator()) {
        visited++;
        yield row;
      }
      return undefined;
    };
    vi.spyOn(performance, "now").mockReturnValue(0);
    const batches: number[] = [];
    let last = 0;
    const csv = await buildCsvInBatches(session, null, undefined, async () => {
      batches.push(visited - last);
      last = visited;
    });
    expect(batches).toHaveLength(25);
    expect(Math.max(...batches, visited - last)).toBeLessThanOrEqual(200);
    expect(visited).toBe(5000);
    expect(csv).toBe(buildCsv(session));
    // No quoted fields in this fixture. Check every row against the fixed scale
    // (10 page units per metre), including order and both classification values.
    const expectedLength = Math.hypot(10, 5) / 10;
    const [header, ...rows] = csv.split("\r\n");
    expect(header).toBe(
      "\uFEFFpage,page_label,measurement_id,name,type,calibration_id,calibration_name,calibration_mode,length,perimeter,area,unit,area_unit,classification:trade,classification:level",
    );
    expect(rows.pop()).toBe("");
    expect(rows).toEqual(
      Array.from(
        { length: 5000 },
        (_, i) =>
          `1,,m-${i},Medición ${i},Line,scale,Escala,uniform,${expectedLength.toPrecision(15)},,,m,,trade ${i % 20},level ${Math.floor(i / 20) % 20}`,
      ),
    );
  });
});
