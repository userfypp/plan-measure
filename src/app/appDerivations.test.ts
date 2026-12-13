import { describe, expect, it } from "vitest";
import { toolRailRegistry } from "../features/viewer/toolRegistry";
import type { CurrentSession, Measurement, PageState } from "../types/domain";
import {
  calibrationMeasurementCount,
  calibrationReferenceEditPreview,
  getAddCountItemsDisabledReason,
  getMeasurementToolDisabledReason,
  getPrecisionAuthoringDisabledReason,
  getPreviewPage,
  getPreviewPages,
  getSelectedMeasurement,
  getSelectedMeasurements,
  getToolAvailability,
} from "./appDerivations";

function measurement(id: string, calibrationId: string, visible = true): Measurement {
  return { id, calibrationId, visible } as unknown as Measurement;
}

function page(pageNumber: number, measurements: Measurement[]): PageState {
  return { pageNumber, measurements, calibrations: [] } as unknown as PageState;
}

describe("appDerivations", () => {
  it("counts measurements per calibration", () => {
    const p = page(1, [measurement("a", "c1"), measurement("b", "c2"), measurement("c", "c1")]);
    expect(calibrationMeasurementCount(p, "c1")).toBe(2);
    expect(calibrationMeasurementCount(p, "none")).toBe(0);
  });

  it("selects measurements across pages and in the current page", () => {
    const p1 = page(1, [measurement("a", "c")]);
    const p2 = page(2, [measurement("b", "c")]);
    const session = { pages: { 1: p1, 2: p2 } } as unknown as CurrentSession;
    expect(getSelectedMeasurements(session, ["b"]).map((m) => m.id)).toEqual(["b"]);
    expect(getSelectedMeasurements(null, ["b"])).toEqual([]);
    expect(getSelectedMeasurement(p1, "a")?.id).toBe("a");
    expect(getSelectedMeasurement(p1, "b")).toBeNull();
    expect(getSelectedMeasurement(undefined, "a")).toBeNull();
  });

  it("keeps the current page when there is no valid reference edit preview", () => {
    const p1 = page(1, []);
    const session = { pages: { 1: p1 } } as unknown as CurrentSession;
    const previewPage = getPreviewPage(p1, null, null, false);
    expect(previewPage).toBe(p1);
    expect(getPreviewPages(session, p1, previewPage)).toBe(session.pages);
    expect(getPreviewPages(null, undefined, undefined)).toBeUndefined();
  });

  it("derives calibrationReferenceEditPreview and returns updated preview page and pages map when valid", () => {
    const cal1 = {
      id: "c1",
      name: "Scale 1",
      mode: "uniform" as const,
      start: { x: 0, y: 0 },
      end: { x: 10, y: 0 },
      referenceDistanceMm: 1000,
    };
    const cal2 = {
      id: "c2",
      name: "Scale 2",
      mode: "uniform" as const,
      start: { x: 0, y: 0 },
      end: { x: 20, y: 0 },
      referenceDistanceMm: 2000,
    };
    const p1 = {
      pageNumber: 1,
      measurements: [],
      calibrations: [cal1, cal2],
    } as unknown as PageState;
    const p2 = page(2, []);
    const session = { pages: { 1: p1, 2: p2 } } as unknown as CurrentSession;
    const edit = {
      pageNumber: 1,
      calibrationId: "c1",
      reference: "uniform" as const,
      points: [
        { x: 5, y: 5 },
        { x: 25, y: 5 },
      ] as [{ x: number; y: number }, { x: number; y: number }],
    };

    const previewCalibration = calibrationReferenceEditPreview(session, edit);
    expect(previewCalibration).toMatchObject({
      id: "c1",
      start: { x: 5, y: 5 },
      end: { x: 25, y: 5 },
    });
    expect(calibrationReferenceEditPreview(null, edit)).toBeNull();
    expect(
      calibrationReferenceEditPreview(session, { ...edit, calibrationId: "missing" }),
    ).toBeNull();

    expect(getPreviewPage(p1, edit, previewCalibration, false)).toBe(p1);
    expect(getPreviewPage(p2, edit, previewCalibration, true)).toBe(p2);

    const previewPage = getPreviewPage(p1, edit, previewCalibration, true);
    expect(previewPage).not.toBe(p1);
    expect(previewPage?.calibrations[0]).toEqual(previewCalibration);
    expect(previewPage?.calibrations[1]).toBe(cal2);

    const previewPages = getPreviewPages(session, p1, previewPage);
    expect(previewPages).not.toBe(session.pages);
    expect(previewPages?.[1]).toBe(previewPage);
    expect(previewPages?.[2]).toBe(p2);
  });

  it("derives all disabled reasons for precision authoring, measurement tools, and Add count items", () => {
    expect(getPrecisionAuthoringDisabledReason(null)).toContain("Precision drawing");
    expect(
      getPrecisionAuthoringDisabledReason({
        available: false,
        unavailableReason: "Open more room to draw",
      } as never),
    ).toBe("Open more room to draw");
    expect(getMeasurementToolDisabledReason(true, "locked", true, "blocked")).toBe("locked");
    expect(getMeasurementToolDisabledReason(false, "locked", true, "blocked")).toBe("blocked");
    expect(getMeasurementToolDisabledReason(false, "locked", false, "blocked")).toBe(
      "This tool requires an active scale",
    );
    expect(getAddCountItemsDisabledReason(null, false, "l", false, "b", false)).toBe(
      "Show this count before adding items",
    );
    expect(
      getAddCountItemsDisabledReason(measurement("a", "c", false), false, "l", false, "b", false),
    ).toBe("Show this count before adding items");
    expect(
      getAddCountItemsDisabledReason(
        measurement("a", "c"),
        true,
        "Tools locked",
        false,
        "b",
        false,
      ),
    ).toBe("Tools locked");
    expect(
      getAddCountItemsDisabledReason(measurement("a", "c"), false, "l", true, "No space", false),
    ).toBe("No space");
    expect(
      getAddCountItemsDisabledReason(measurement("a", "c"), false, "l", false, "b", true),
    ).toBe("Finish or cancel the current edit first");
    expect(
      getAddCountItemsDisabledReason(measurement("a", "c"), false, "l", false, "b", false),
    ).toBeUndefined();
  });

  it("builds the tool availability map", () => {
    const map = getToolAvailability(true, "locked", false, "needs scale", false, "blocked");
    expect(map.select).toEqual({ enabled: false, disabledReason: "locked" });
    expect(map.line).toEqual({ enabled: false, disabledReason: "needs scale" });
    expect(map.count).toEqual({ enabled: false, disabledReason: "locked" });
  });

  it("locks every scaled drawing tool in the rail without a scale, and only those", () => {
    const map = getToolAvailability(false, "locked", false, "needs scale", false, "blocked");
    for (const { id } of toolRailRegistry) {
      expect(map[id], id).toBeDefined();
    }
    for (const type of ["line", "polyline", "polygon", "rectangle", "ellipse"] as const) {
      expect(map[type], type).toEqual({ enabled: false, disabledReason: "needs scale" });
    }
    for (const type of ["count", "cloud"] as const) {
      expect(map[type], type).toEqual({ enabled: true, disabledReason: "blocked" });
    }
    expect(map.select?.enabled).toBe(true);
  });
});
