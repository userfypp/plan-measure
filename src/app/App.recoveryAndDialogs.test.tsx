// @vitest-environment jsdom
import {
  lifecycleHarness,
  root,
  container,
  buildSession,
  uniformScale,
  currentSession,
  buttonByText,
  buttonByLabel,
  dialogButtonByText,
  renderApp,
  twoPageSession,
  openSetRatio,
  saveUniformRatio,
} from "./appInteractionHarness";
import { App } from "./App";
import { chooseSelectOption } from "../components/ui/selectTestUtils";
import { act } from "react";
import { describe, expect, it, vi } from "vitest";

import { createSaveStatusStore } from "./saveStatus";
import { ThemeProvider } from "./themeState";

describe("App deferred export", () => {
  it.each([
    ["CSV", "CSV"],
    ["XLSX", "Excel workbook (.xlsx)"],
    ["ODS", "OpenDocument spreadsheet (.ods)"],
  ])(
    "links %s geometry errors to the expanded repair list and the affected page",
    async (format, option) => {
      const session = twoPageSession();
      const page = session.pages[2]!;
      const scale = uniformScale();
      page.calibrations.push(scale);
      page.measurements.push({
        type: "polygon",
        name: "Lobby",
        id: "lobby",
        points: [
          { x: 0, y: 0 },
          { x: 6, y: 5 },
          { x: 0, y: 4 },
          { x: 4, y: 0 },
        ],
        calibrationId: scale.id,
        visible: false,
        classificationValueIds: [],
      });
      await renderApp(session);
      const before = currentSession();
      for (let attempt = 0; attempt < 2; attempt++) {
        await act(async () => {
          buttonByText("Open export").click();
          await vi.dynamicImportSettled();
        });
        if (format !== "CSV")
          chooseSelectOption(
            document.querySelector<HTMLButtonElement>('dialog button[aria-label="Format"]')!,
            option,
          );
        await act(async () => dialogButtonByText(`Export ${format}`).click());
        const review = dialogButtonByText("Review measurements");
        expect(document.getElementById(review.getAttribute("aria-describedby")!)?.textContent).toBe(
          'Repair the invalid Polygon "Lobby" on page 2 before exporting.',
        );
        expect(document.activeElement).toBe(review);
        expect(currentSession()).toBe(before);
        act(() => review.click());
        expect(document.querySelector("dialog")).toBeNull();
        const inspect = buttonByLabel("Inspect excluded measurements");
        expect(inspect.getAttribute("aria-expanded")).toBe("true");
        expect(buttonByLabel("Open Lobby on page 2").textContent).toContain(
          "Measurement points are invalid.",
        );
        // Takeoff moves focus on the next frame, after the export dialog restores it.
        // Finish and verify that handoff before collapsing the list and opening Export again.
        await act(async () => {
          await new Promise((resolve) => window.requestAnimationFrame(resolve));
        });
        expect(document.activeElement).toBe(buttonByLabel("Open Lobby on page 2"));
        if (attempt === 0) act(() => inspect.click());
      }
      act(() => buttonByLabel("Open Lobby on page 2").click());
      expect(currentSession().currentPage).toBe(2);
      expect(container!.querySelector('[data-testid="selected-measurements"]')?.textContent).toBe(
        "lobby",
      );
      expect(container!.querySelector('[data-testid="details-open"]')?.textContent).toBe("true");
    },
  );

  it("opens the resolved module and keeps closing, reopening and the session", async () => {
    await renderApp(twoPageSession());
    const before = currentSession();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await act(async () => {
      buttonByText("Open export").click();
      await vi.dynamicImportSettled();
    });
    expect(buttonByText("Export CSV")).toBeDefined();
    act(() => buttonByText("Cancel").click());
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    act(() => buttonByText("Open export").click());
    expect(buttonByText("Export CSV")).toBeDefined();
    expect(currentSession()).toBe(before);
  });
});

describe("App autosave recovery actions", () => {
  it("hides status in an empty workspace and connects backup and retry to the existing lifecycle actions", async () => {
    const store = createSaveStatusStore();
    lifecycleHarness.saveStatusStore = store;
    await act(async () => {
      root!.render(
        <ThemeProvider>
          <App />
        </ThemeProvider>,
      );
    });
    expect(container!.querySelector('[role="status"]')).toBeNull();
    store.set("failed");
    act(() => lifecycleHarness.loadSession!(buildSession(uniformScale())));
    const trigger = container!.querySelector<HTMLButtonElement>(
      'button[aria-label="Couldn\'t save. Save status and backups"]',
    )!;
    act(() => trigger.click());
    act(() => buttonByText("Export backup (.planispan)").click());
    expect(lifecycleHarness.exportProject).toHaveBeenCalledOnce();
    expect(lifecycleHarness.exportProject).toHaveBeenCalledWith();
    act(() => buttonByText("Retry saving").click());
    expect(lifecycleHarness.retryAutosave).toHaveBeenCalledOnce();
  });
  it.each([true, false])(
    "offers export and confirmed reload with retry available=%s",
    async (canRetry) => {
      lifecycleHarness.autosaveFailed = true;
      lifecycleHarness.canRetryAutosave = canRetry;
      await renderApp(buildSession(uniformScale()));
      const original = currentSession();
      const retryButton = Array.from(document.querySelectorAll("button")).find(
        (button) => button.textContent?.trim() === "Retry saving",
      );
      expect(Boolean(retryButton)).toBe(canRetry);
      if (retryButton) {
        act(() => retryButton.click());
        expect(lifecycleHarness.retryAutosave).toHaveBeenCalledOnce();
      }
      act(() => buttonByText("Export project").click());
      expect(lifecycleHarness.exportProject).toHaveBeenCalledOnce();
      act(() => buttonByText("Reload saved projects").click());
      expect(document.querySelector("dialog")?.open).toBe(true);
      expect(document.querySelector("dialog")?.textContent).toContain(
        "discards edits that have not been saved",
      );
      act(() => dialogButtonByText("Keep editing").click());
      expect(document.querySelector("dialog")?.open ?? false).toBe(false);
      expect(currentSession()).toEqual(original);
    },
  );

  it("disables recovery controls while a project operation is pending", async () => {
    lifecycleHarness.autosaveFailed = true;
    lifecycleHarness.projectOperationPending = true;
    await renderApp(buildSession(uniformScale()));
    for (const label of ["Retry saving", "Export project", "Reload saved projects"]) {
      expect(buttonByText(label).disabled).toBe(true);
    }
  });
});

describe("App undo and redo during dialogs", () => {
  it("does nothing to the session while the export dialog is open", async () => {
    await renderApp(buildSession(uniformScale()));
    openSetRatio("Ground floor");
    saveUniformRatio(60);
    const ratioAfterSave = currentSession().pages[1]!.calibrations[0];
    expect(container!.querySelector('[data-testid="history"]')!.textContent).toBe("true:false");

    await act(async () => {
      buttonByText("Open export").click();
      await vi.dynamicImportSettled();
    });
    expect(document.querySelector("dialog")?.open).toBe(true);

    const undo = new KeyboardEvent("keydown", {
      key: "z",
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    act(() => window.dispatchEvent(undo));
    expect(undo.defaultPrevented).toBe(false);
    expect(currentSession().pages[1]!.calibrations[0]).toEqual(ratioAfterSave);
    expect(container!.querySelector('[data-testid="history"]')!.textContent).toBe("true:false");
  });
});
