/* @vitest-environment jsdom */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPageCalibrationFromRatio } from "../features/calibration/ratioCalibration";
import { OverlayHost } from "./OverlayHost";
import { OverlayProvider, useOverlayState } from "./overlayState";
import { stubDialogMethods } from "../test/domTestUtils";

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let restoreDialogMethods = () => {};

const deletePayload = {
  pageNumber: 1,
  measurementId: "line-1",
  measurementName: "Hallway",
};

const setRatioPayload = {
  pageNumber: 1,
  calibrationId: "scale-1",
  calibrationName: "Ground floor",
  measurementCount: 2,
  calibration: createPageCalibrationFromRatio({ mode: "uniform" as const, denominator: 60 }),
};

function DeleteRequest({ measurementIds }: { measurementIds?: string[] }) {
  const { requestDeleteMeasurement } = useOverlayState();
  return (
    <button
      type="button"
      onClick={() => requestDeleteMeasurement(measurementIds ? { measurementIds } : deletePayload)}
    >
      Request delete
    </button>
  );
}

function ClassificationDeleteRequest({ target }: { target: "dimension" | "value" }) {
  const { requestDeleteClassification } = useOverlayState();
  return (
    <button
      onClick={() =>
        requestDeleteClassification(
          target === "dimension"
            ? { target, dimensionId: "trade", name: "Trade" }
            : { target, dimensionId: "trade", valueId: "electrical", name: "Electrical" },
        )
      }
    >
      Request classification delete
    </button>
  );
}

const deleteScalePayload = { pageNumber: 1, calibrationId: "xy", calibrationName: "Survey" };

function ScaleDeleteRequest() {
  const { requestDeleteScale } = useOverlayState();
  return (
    <button type="button" onClick={() => requestDeleteScale(deleteScalePayload)}>
      Request scale delete
    </button>
  );
}

function SetRatioRequest() {
  const { requestSetScaleRatio } = useOverlayState();
  return (
    <button type="button" onClick={() => requestSetScaleRatio(setRatioPayload)}>
      Request ratio change
    </button>
  );
}

function buttonByText(text: string): HTMLButtonElement {
  const button = Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find(
    (candidate) => candidate.textContent?.trim() === text,
  );
  if (!button) throw new Error(`Button ${text} was not rendered.`);
  return button;
}

function openDeleteConfirmation() {
  const request = buttonByText("Request delete");
  act(() => {
    request.focus();
    request.click();
  });
  return request;
}

beforeEach(() => {
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  restoreDialogMethods = stubDialogMethods();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  if (root) act(() => root?.unmount());
  restoreDialogMethods();
  container?.remove();
  vi.restoreAllMocks();
  root = null;
  container = null;
});

describe("OverlayHost measurement deletion", () => {
  it.each([
    { ids: ["first"], title: "Delete 1 measurement?" },
    { ids: ["first", "second", "third"], title: "Delete 3 measurements?" },
  ])("labels a captured selection as “$title” and forwards all ids", ({ ids, title }) => {
    const confirm = vi.fn();
    act(() =>
      root!.render(
        <OverlayProvider>
          <DeleteRequest measurementIds={ids} />
          <OverlayHost onConfirmationConfirm={confirm} />
        </OverlayProvider>,
      ),
    );
    openDeleteConfirmation();
    expect(document.querySelector("dialog h2")!.textContent).toBe(title);
    expect(document.querySelector("dialog")!.textContent).toContain(
      "The selected measurements will be removed. You can undo this change.",
    );
    act(() => buttonByText("Delete").click());
    expect(confirm).toHaveBeenCalledExactlyOnceWith(
      { type: "deleteMeasurement", payload: { measurementIds: ids } },
      { dontAskAgain: false },
    );
    expect(document.querySelector("dialog")).toBeNull();
  });

  it("uses the destructive confirmation and forwards Don’t ask again only on Delete", () => {
    const confirm = vi.fn();
    const cancel = vi.fn();
    act(() => {
      root!.render(
        <OverlayProvider>
          <DeleteRequest />
          <OverlayHost onConfirmationConfirm={confirm} onConfirmationCancel={cancel} />
        </OverlayProvider>,
      );
    });
    openDeleteConfirmation();

    const dialog = document.querySelector<HTMLDialogElement>("dialog");
    const checkbox = dialog?.querySelector<HTMLInputElement>('input[type="checkbox"]');
    expect(dialog?.textContent).toContain("Delete “Hallway”?");
    expect(buttonByText("Delete")).toBeTruthy();
    expect(buttonByText("Cancel")).toBeTruthy();
    expect(checkbox?.checked).toBe(false);
    expect(document.activeElement).toBe(checkbox);

    act(() => checkbox?.click());
    expect(checkbox?.checked).toBe(true);
    act(() => buttonByText("Delete").click());

    expect(confirm).toHaveBeenCalledWith(
      { type: "deleteMeasurement", payload: deletePayload },
      { dontAskAgain: true },
    );
    expect(cancel).not.toHaveBeenCalled();
    expect(document.querySelector("dialog")).toBeNull();
  });

  it("cancels with Escape without forwarding the opt-out and restores focus", () => {
    const confirm = vi.fn();
    const cancel = vi.fn();
    act(() => {
      root!.render(
        <OverlayProvider>
          <DeleteRequest />
          <OverlayHost onConfirmationConfirm={confirm} onConfirmationCancel={cancel} />
        </OverlayProvider>,
      );
    });
    const request = openDeleteConfirmation();
    const dialog = document.querySelector<HTMLDialogElement>("dialog");
    const checkbox = dialog?.querySelector<HTMLInputElement>('input[type="checkbox"]');
    act(() => checkbox?.click());
    act(() =>
      dialog?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      ),
    );

    expect(confirm).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledWith({ type: "deleteMeasurement", payload: deletePayload });
    expect(document.activeElement).toBe(request);
  });
});

describe("OverlayHost Set ratio confirmation", () => {
  it("explains measurement impact and forwards the exact pending ratio payload on confirm", () => {
    const confirm = vi.fn();
    act(() => {
      root!.render(
        <OverlayProvider>
          <SetRatioRequest />
          <OverlayHost onConfirmationConfirm={confirm} />
        </OverlayProvider>,
      );
    });

    act(() => buttonByText("Request ratio change").click());

    const dialog = document.querySelector<HTMLDialogElement>("dialog");
    expect(dialog?.textContent).toContain("Set ratio for “Ground floor”?");
    expect(dialog?.textContent).toContain(
      "2 measurements use this scale. Their values will be recalculated using the new ratio.",
    );
    act(() => buttonByText("Set ratio").click());

    expect(confirm).toHaveBeenCalledWith({ type: "setScaleRatio", payload: setRatioPayload });
    expect(document.querySelector("dialog")).toBeNull();
  });
});

describe("OverlayHost scale deletion", () => {
  it("confirms deleting a scale with the opt-out, or cancels without deleting", () => {
    const confirm = vi.fn();
    const cancel = vi.fn();
    act(() => {
      root!.render(
        <OverlayProvider>
          <ScaleDeleteRequest />
          <OverlayHost onConfirmationConfirm={confirm} onConfirmationCancel={cancel} />
        </OverlayProvider>,
      );
    });

    act(() => buttonByText("Request scale delete").click());
    const dialog = document.querySelector<HTMLDialogElement>("dialog");
    expect(dialog?.textContent).toContain("Delete scale “Survey”?");
    expect(dialog?.textContent).toContain(
      "This scale will be removed from the current page. No measurements use it. You can undo this change.",
    );
    act(() => buttonByText("Cancel").click());
    expect(cancel).toHaveBeenCalledWith({ type: "deleteScale", payload: deleteScalePayload });
    expect(confirm).not.toHaveBeenCalled();

    act(() => buttonByText("Request scale delete").click());
    act(() => document.querySelector<HTMLInputElement>('dialog input[type="checkbox"]')?.click());
    act(() => buttonByText("Delete").click());
    expect(confirm).toHaveBeenCalledWith(
      { type: "deleteScale", payload: deleteScalePayload },
      { dontAskAgain: true },
    );
    expect(document.querySelector("dialog")).toBeNull();
  });
});

describe("OverlayHost classification deletion", () => {
  it.each(["dimension", "value"] as const)("confirms or cancels deleting a %s", (target) => {
    const confirm = vi.fn();
    const cancel = vi.fn();
    act(() =>
      root!.render(
        <OverlayProvider>
          <ClassificationDeleteRequest target={target} />
          <OverlayHost onConfirmationConfirm={confirm} onConfirmationCancel={cancel} />
        </OverlayProvider>,
      ),
    );
    act(() => buttonByText("Request classification delete").click());
    const dialog = document.querySelector("dialog")!;
    expect(dialog.textContent).toContain(`Delete ${target}`);
    expect(dialog.textContent).toContain("assignments will be removed from the entire project");
    expect(dialog.textContent).toContain("Measurements will be kept. You can undo this change.");
    if (target === "dimension") expect(dialog.textContent).toContain("all its values");
    const checkbox = dialog.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect(checkbox.checked).toBe(false);
    expect(document.activeElement).toBe(checkbox);
    expect(dialog.textContent).toContain("Don’t ask again");
    act(() => checkbox.click());
    act(() => buttonByText("Cancel").click());
    expect(confirm).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledOnce();
    expect(document.querySelector("dialog")).toBeNull();
    act(() => buttonByText("Request classification delete").click());
    const reopenedCheckbox = document.querySelector<HTMLInputElement>(
      'dialog input[type="checkbox"]',
    )!;
    expect(reopenedCheckbox.checked).toBe(false);
    act(() => reopenedCheckbox.click());
    act(() => buttonByText("Delete").click());
    expect(confirm).toHaveBeenCalledWith(
      {
        type: "deleteClassification",
        payload:
          target === "dimension"
            ? { target, dimensionId: "trade", name: "Trade" }
            : { target, dimensionId: "trade", valueId: "electrical", name: "Electrical" },
      },
      { dontAskAgain: true },
    );
    expect(document.querySelector("dialog")).toBeNull();
  });
});

it("explains and confirms discarding a project that exists only in memory", () => {
  const confirm = vi.fn();
  const cancel = vi.fn();
  function Request() {
    const { requestReplacePdf } = useOverlayState();
    return (
      <button
        onClick={() =>
          requestReplacePdf({ pdfId: "new", fileName: "B.pdf", discardUnsavedProject: true })
        }
      >
        Request new PDF
      </button>
    );
  }
  act(() =>
    root!.render(
      <OverlayProvider>
        <Request />
        <OverlayHost onDialogConfirm={confirm} onDialogCancel={cancel} />
      </OverlayProvider>,
    ),
  );
  act(() => buttonByText("Request new PDF").click());
  expect(document.querySelector("dialog")?.textContent).toContain("Discard unsaved project?");
  expect(document.querySelector("dialog")?.textContent).toContain("exists only in memory");
  expect(document.querySelector("dialog")?.textContent).toContain("export it first");
  act(() => buttonByText("Cancel").click());
  expect(confirm).not.toHaveBeenCalled();
  expect(cancel).toHaveBeenCalledWith({
    type: "replacePdf",
    payload: { pdfId: "new", fileName: "B.pdf", discardUnsavedProject: true },
  });
  act(() => buttonByText("Request new PDF").click());
  act(() => buttonByText("Discard and open").click());
  expect(confirm).toHaveBeenCalledWith({
    type: "replacePdf",
    payload: { pdfId: "new", fileName: "B.pdf", discardUnsavedProject: true },
  });
});

describe("OverlayHost remaining dialogs and confirmations", () => {
  it("renders nothing when no overlay is active", () => {
    act(() =>
      root!.render(
        <OverlayProvider>
          <OverlayHost />
        </OverlayProvider>,
      ),
    );
    expect(container!.innerHTML).toBe("");
    expect(document.querySelector("dialog")).toBeNull();
  });

  it("handles replacePdf normal and recoveryProtected confirm and cancel flows", () => {
    const confirm = vi.fn();
    const cancel = vi.fn();
    function Request() {
      const { requestReplacePdf } = useOverlayState();
      return (
        <>
          <button
            type="button"
            onClick={() => requestReplacePdf({ pdfId: "normal", fileName: "Next.pdf" })}
          >
            Open normal
          </button>
          <button
            type="button"
            onClick={() => requestReplacePdf({ pdfId: "rec", recoveryProtected: true })}
          >
            Open recovery
          </button>
        </>
      );
    }

    act(() =>
      root!.render(
        <OverlayProvider>
          <Request />
          <OverlayHost onDialogConfirm={confirm} onDialogCancel={cancel} />
        </OverlayProvider>,
      ),
    );

    act(() => buttonByText("Open normal").click());
    expect(document.querySelector("dialog")?.textContent).toContain("Next.pdf");
    act(() => buttonByText("Cancel").click());
    expect(cancel).toHaveBeenCalledWith({
      type: "replacePdf",
      payload: { pdfId: "normal", fileName: "Next.pdf" },
    });

    act(() => buttonByText("Open normal").click());
    const normalDialogButtons = document.querySelectorAll<HTMLButtonElement>("dialog button");
    act(() => normalDialogButtons[normalDialogButtons.length - 1]!.click());
    expect(confirm).toHaveBeenCalledWith({
      type: "replacePdf",
      payload: { pdfId: "normal", fileName: "Next.pdf" },
    });

    act(() => buttonByText("Open recovery").click());
    const recoveryDialog = document.querySelector("dialog")!;
    expect(recoveryDialog.textContent).toContain("Replace unreadable session?");
    expect(recoveryDialog.textContent).toContain("the selected PDF");
    act(() => buttonByText("Cancel").click());
    expect(cancel).toHaveBeenCalledWith({
      type: "replacePdf",
      payload: { pdfId: "rec", recoveryProtected: true },
    });

    act(() => buttonByText("Open recovery").click());
    act(() => buttonByText("Replace session").click());
    expect(confirm).toHaveBeenCalledWith({
      type: "replacePdf",
      payload: { pdfId: "rec", recoveryProtected: true },
    });
  });

  it("handles recalibrateScale, setScaleRatio cancel, and saveCalibrationReferenceEdit confirm/cancel", () => {
    const confirm = vi.fn();
    const cancel = vi.fn();
    const recalibratePayload = {
      pageNumber: 1,
      calibrationId: "cal-1",
      calibrationName: "Floor Scale",
      measurementCount: 1,
    };
    const referenceEditPayload = {
      pageNumber: 1,
      calibrationId: "cal-1",
      reference: "uniform" as const,
      calibrationName: "Main XY",
      measurementCount: 3,
    };

    function Requests() {
      const { requestRecalibration, requestSetScaleRatio, requestSaveCalibrationReferenceEdit } =
        useOverlayState();
      return (
        <>
          <button type="button" onClick={() => requestRecalibration(recalibratePayload)}>
            Request recalibrate
          </button>
          <button type="button" onClick={() => requestSetScaleRatio(setRatioPayload)}>
            Request ratio cancel
          </button>
          <button
            type="button"
            onClick={() => requestSaveCalibrationReferenceEdit(referenceEditPayload)}
          >
            Request reference save
          </button>
        </>
      );
    }

    act(() =>
      root!.render(
        <OverlayProvider>
          <Requests />
          <OverlayHost onConfirmationConfirm={confirm} onConfirmationCancel={cancel} />
        </OverlayProvider>,
      ),
    );

    // recalibrateScale cancel + confirm (singular grammar "1 measurement uses")
    act(() => buttonByText("Request recalibrate").click());
    const recalibrateDialog = document.querySelector("dialog")!;
    expect(recalibrateDialog.textContent).toContain("Recalibrate “Floor Scale”?");
    expect(recalibrateDialog.textContent).toContain("1 measurement uses this scale.");
    act(() => buttonByText("Cancel").click());
    expect(cancel).toHaveBeenCalledWith({
      type: "recalibrateScale",
      payload: recalibratePayload,
    });

    act(() => buttonByText("Request recalibrate").click());
    act(() => buttonByText("Recalibrate").click());
    expect(confirm).toHaveBeenCalledWith({
      type: "recalibrateScale",
      payload: recalibratePayload,
    });

    // setScaleRatio cancel
    act(() => buttonByText("Request ratio cancel").click());
    act(() => buttonByText("Cancel").click());
    expect(cancel).toHaveBeenCalledWith({
      type: "setScaleRatio",
      payload: setRatioPayload,
    });

    // saveCalibrationReferenceEdit cancel + confirm (plural "3 measurements use")
    act(() => buttonByText("Request reference save").click());
    const refDialog = document.querySelector("dialog")!;
    expect(refDialog.textContent).toContain("Save reference-point changes for “Main XY”?");
    expect(refDialog.textContent).toContain("3 measurements use this scale.");
    act(() => buttonByText("Cancel").click());
    expect(cancel).toHaveBeenCalledWith({
      type: "saveCalibrationReferenceEdit",
      payload: referenceEditPayload,
    });

    act(() => buttonByText("Request reference save").click());
    act(() => buttonByText("Save reference points").click());
    expect(confirm).toHaveBeenCalledWith({
      type: "saveCalibrationReferenceEdit",
      payload: referenceEditPayload,
    });
  });
});
