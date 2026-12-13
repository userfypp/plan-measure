import { describe, expect, it } from "vitest";
import { createPageCalibrationFromRatio } from "../features/calibration/ratioCalibration";
import { getActiveOverlay, initialOverlayState, overlayReducer } from "./overlayState";

describe("overlay state", () => {
  it("starts with exactly one empty overlay slot", () => {
    expect(initialOverlayState).toEqual({ active: null });
    expect(getActiveOverlay(initialOverlayState)).toBeNull();
  });

  it("stores only a replace-PDF descriptor and closes only the matching request", () => {
    const opened = overlayReducer(initialOverlayState, {
      type: "REQUEST_REPLACE_PDF",
      payload: { pdfId: "pdf-1", fileName: "replacement.pdf" },
    });
    expect(opened.active).toEqual({
      kind: "dialog",
      descriptor: { type: "replacePdf", payload: { pdfId: "pdf-1", fileName: "replacement.pdf" } },
    });
    expect(opened).not.toHaveProperty("file");
    expect(opened).not.toHaveProperty("session");

    const stale = overlayReducer(opened, {
      type: "CLOSE_DIALOG",
      dialog: { type: "replacePdf", payload: { pdfId: "old" } },
    });
    expect(stale).toBe(opened);
    expect(overlayReducer(opened, { type: "CLOSE_DIALOG" })).toEqual(initialOverlayState);
  });

  it("keeps confirmation payloads to identifiers and presentation values", () => {
    const state = overlayReducer(initialOverlayState, {
      type: "REQUEST_SAVE_CALIBRATION_REFERENCE_EDIT",
      payload: {
        pageNumber: 4,
        calibrationId: "scale-4",
        reference: "x",
        calibrationName: "Detail",
        measurementCount: 2,
      },
    });
    expect(state.active).toEqual({
      kind: "confirmation",
      descriptor: {
        type: "saveCalibrationReferenceEdit",
        payload: {
          pageNumber: 4,
          calibrationId: "scale-4",
          reference: "x",
          calibrationName: "Detail",
          measurementCount: 2,
        },
      },
    });
    expect(state.active).not.toHaveProperty("onConfirm");
  });

  it("stores the exact pending Set ratio calibration in the confirmation descriptor", () => {
    const calibration = createPageCalibrationFromRatio({
      mode: "xy",
      xDenominator: 80,
      yDenominator: 40,
    });
    const payload = {
      pageNumber: 2,
      calibrationId: "scale-xy",
      calibrationName: "Survey correction",
      measurementCount: 3,
      calibration,
    };

    const state = overlayReducer(initialOverlayState, {
      type: "REQUEST_SET_SCALE_RATIO",
      payload,
    });

    expect(state.active).toEqual({
      kind: "confirmation",
      descriptor: { type: "setScaleRatio", payload },
    });
  });

  it("requests a scale deletion confirmation unless a dialog is open", () => {
    const payload = { pageNumber: 1, calibrationId: "xy", calibrationName: "Survey" };
    const state = overlayReducer(initialOverlayState, { type: "REQUEST_DELETE_SCALE", payload });
    expect(state.active).toEqual({
      kind: "confirmation",
      descriptor: { type: "deleteScale", payload },
    });

    const dialog = overlayReducer(initialOverlayState, {
      type: "REQUEST_REPLACE_PDF",
      payload: { pdfId: "pdf-1" },
    });
    expect(overlayReducer(dialog, { type: "REQUEST_DELETE_SCALE", payload })).toBe(dialog);
  });

  it("cannot represent two blocking overlays at the same time", () => {
    const dialog = overlayReducer(initialOverlayState, {
      type: "REQUEST_REPLACE_PDF",
      payload: { pdfId: "pdf-1" },
    });
    const confirmation = overlayReducer(dialog, {
      type: "REQUEST_DELETE_MEASUREMENT",
      payload: { pageNumber: 1, measurementId: "line-1", measurementName: "Hallway" },
    });

    expect(Object.keys(confirmation)).toEqual(["active"]);
    expect(getActiveOverlay(confirmation)).toEqual({
      kind: "dialog",
      descriptor: { type: "replacePdf", payload: { pdfId: "pdf-1" } },
    });
  });

  it("handles every request, close, replace, and CLOSE_ALL_OVERLAYS transition", () => {
    const dialog1 = overlayReducer(initialOverlayState, {
      type: "REQUEST_REPLACE_PDF",
      payload: { pdfId: "pdf-1", fileName: "one.pdf" },
    });
    const dialog2 = overlayReducer(dialog1, {
      type: "REQUEST_REPLACE_PDF",
      payload: { pdfId: "pdf-2", fileName: "two.pdf" },
    });
    expect(dialog2.active).toEqual({
      kind: "dialog",
      descriptor: { type: "replacePdf", payload: { pdfId: "pdf-2", fileName: "two.pdf" } },
    });

    // Confirmation requests are ignored while a dialog is active.
    const recalibratePayload = {
      pageNumber: 1,
      calibrationId: "c1",
      calibrationName: "Scale 1",
      measurementCount: 2,
    };
    const deleteClassPayload = { target: "dimension" as const, dimensionId: "d1", name: "Trade" };
    expect(
      overlayReducer(dialog2, { type: "REQUEST_RECALIBRATION", payload: recalibratePayload }),
    ).toBe(dialog2);
    expect(
      overlayReducer(dialog2, {
        type: "REQUEST_DELETE_CLASSIFICATION",
        payload: deleteClassPayload,
      }),
    ).toBe(dialog2);
    expect(overlayReducer(dialog2, { type: "CLOSE_CONFIRMATION" })).toBe(dialog2);

    const recalibrating = overlayReducer(initialOverlayState, {
      type: "REQUEST_RECALIBRATION",
      payload: recalibratePayload,
    });
    expect(recalibrating.active).toEqual({
      kind: "confirmation",
      descriptor: { type: "recalibrateScale", payload: recalibratePayload },
    });

    // Mismatched CLOSE_CONFIRMATION leaves active confirmation intact; matching or omitted closes it.
    const mismatched = overlayReducer(recalibrating, {
      type: "CLOSE_CONFIRMATION",
      confirmation: {
        type: "recalibrateScale",
        payload: { ...recalibratePayload, calibrationId: "other" },
      },
    });
    expect(mismatched).toBe(recalibrating);
    expect(
      overlayReducer(recalibrating, {
        type: "CLOSE_CONFIRMATION",
        confirmation: { type: "recalibrateScale", payload: recalibratePayload },
      }),
    ).toEqual(initialOverlayState);

    const deletingClassification = overlayReducer(recalibrating, {
      type: "REQUEST_DELETE_CLASSIFICATION",
      payload: deleteClassPayload,
    });
    expect(deletingClassification.active).toEqual({
      kind: "confirmation",
      descriptor: { type: "deleteClassification", payload: deleteClassPayload },
    });
    expect(overlayReducer(deletingClassification, { type: "CLOSE_ALL_OVERLAYS" })).toEqual(
      initialOverlayState,
    );
    expect(overlayReducer(dialog2, { type: "CLOSE_ALL_OVERLAYS" })).toEqual(initialOverlayState);
  });
});
