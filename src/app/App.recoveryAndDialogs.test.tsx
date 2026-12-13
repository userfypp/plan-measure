// @vitest-environment jsdom
import {
  lifecycleHarness,
  root,
  container,
  buildSession,
  uniformScale,
  currentSession,
  buttonByText,
  dialogButtonByText,
  renderApp,
  twoPageSession,
  openSetRatio,
  saveUniformRatio,
} from "./appInteractionHarness";
import { App } from "./App";
import { act } from "react";
import { describe, expect, it, vi } from "vitest";

import { createSaveStatusStore } from "./saveStatus";
import { ThemeProvider } from "./themeState";

describe("App deferred export", () => {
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
    act(() => buttonByText("Export backup (.planmeasure)").click());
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
