/* @vitest-environment jsdom */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ClassificationDimension, MeasurementDecimalPlaces } from "../types/domain";
import type { RecoveredPlanStartupWorkspace } from "./recoveredPlanStartupPreference";
import { SettingsButton } from "./SettingsButton";
import type { ProjectViewSettings } from "./SettingsDialog";
import {
  APP_PREFERENCES_STORAGE_KEY,
  MAX_SETTINGS_FILE_SIZE_BYTES,
  getAppPreferences,
  reloadAppPreferencesFromStorage,
} from "../utils/appPreferences";
import { THEME_STORAGE_KEY, ThemeProvider, type ThemePreference } from "./themeState";
import { stubDialogMethods, stubMatchMedia } from "../test/domTestUtils";
import {
  chooseSearchSelectOption,
  searchSelectOptions,
} from "../components/ui/searchSelectTestUtils";
import { CURRENCY_CODES } from "../utils/currencies";

const VIEW_SETTINGS: ProjectViewSettings = {
  displayUnit: "m",
  areaDisplay: "auto",
  currency: null,
  showLabels: true,
  showMeasurements: true,
  showCalibration: true,
  labelClassificationDimensionId: null,
  measureClouds: false,
  defaultMeasurementFilters: null,
};

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let restoreDialogMethods = () => {};

interface RenderOptions {
  theme?: ThemePreference;
  measurementDecimalPlaces?: MeasurementDecimalPlaces | null;
  viewSettings?: ProjectViewSettings | null;
  onViewSettingsChange?: (settings: Partial<ProjectViewSettings>) => void;
  keyboardAuthoringEnabled?: boolean;
  confirmMeasurementDeletion?: boolean;
  classificationDimensions?: ClassificationDimension[];
  projectHasPrices?: boolean;
  confirmValueDeletion?: boolean;
  confirmDimensionDeletion?: boolean;
  confirmScaleDeletion?: boolean;
  recoveredPlanStartupWorkspace?: RecoveredPlanStartupWorkspace;
  onMeasurementDecimalPlacesChange?: (decimalPlaces: MeasurementDecimalPlaces) => void;
  onKeyboardAuthoringEnabledChange?: (enabled: boolean) => void;
  onConfirmMeasurementDeletionChange?: (enabled: boolean) => void;
  onConfirmValueDeletionChange?: (enabled: boolean) => void;
  onConfirmDimensionDeletionChange?: (enabled: boolean) => void;
  onConfirmScaleDeletionChange?: (enabled: boolean) => void;
  onRecoveredPlanStartupWorkspaceChange?: (workspace: RecoveredPlanStartupWorkspace) => void;
}

function renderSettings({
  theme = "system",
  measurementDecimalPlaces = 2,
  viewSettings = null,
  classificationDimensions = [],
  projectHasPrices = false,
  onViewSettingsChange = vi.fn(),
  keyboardAuthoringEnabled = false,
  confirmMeasurementDeletion = true,
  confirmValueDeletion = true,
  confirmDimensionDeletion = true,
  confirmScaleDeletion = true,
  recoveredPlanStartupWorkspace = "scales",
  onMeasurementDecimalPlacesChange = vi.fn(),
  onKeyboardAuthoringEnabledChange,
  onConfirmMeasurementDeletionChange = vi.fn(),
  onConfirmValueDeletionChange,
  onConfirmDimensionDeletionChange,
  onConfirmScaleDeletionChange,
  onRecoveredPlanStartupWorkspaceChange = vi.fn(),
}: RenderOptions = {}) {
  window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  act(() => {
    root!.render(
      <ThemeProvider>
        <SettingsButton
          trigger={<span>gear</span>}
          measurementDecimalPlaces={measurementDecimalPlaces}
          viewSettings={viewSettings}
          classificationDimensions={classificationDimensions}
          projectHasPrices={projectHasPrices}
          onViewSettingsChange={onViewSettingsChange}
          keyboardAuthoringEnabled={keyboardAuthoringEnabled}
          confirmMeasurementDeletion={confirmMeasurementDeletion}
          confirmValueDeletion={confirmValueDeletion}
          confirmDimensionDeletion={confirmDimensionDeletion}
          confirmScaleDeletion={confirmScaleDeletion}
          recoveredPlanStartupWorkspace={recoveredPlanStartupWorkspace}
          onMeasurementDecimalPlacesChange={onMeasurementDecimalPlacesChange}
          onKeyboardAuthoringEnabledChange={onKeyboardAuthoringEnabledChange}
          onConfirmMeasurementDeletionChange={onConfirmMeasurementDeletionChange}
          onConfirmValueDeletionChange={onConfirmValueDeletionChange}
          onConfirmDimensionDeletionChange={onConfirmDimensionDeletionChange}
          onConfirmScaleDeletionChange={onConfirmScaleDeletionChange}
          onRecoveredPlanStartupWorkspaceChange={onRecoveredPlanStartupWorkspaceChange}
        />
        <button type="button">After settings</button>
      </ThemeProvider>,
    );
  });
  return {
    onViewSettingsChange,
    onMeasurementDecimalPlacesChange,
    onConfirmMeasurementDeletionChange,
    onRecoveredPlanStartupWorkspaceChange,
  };
}

function trigger(): HTMLButtonElement {
  const element = document.querySelector<HTMLButtonElement>('button[aria-label="Settings"]');
  if (!element) throw new Error("Settings trigger was not rendered.");
  return element;
}

async function openSettings() {
  await import("./SettingsDialog");
  await act(async () => {
    trigger().click();
  });
}

function dialog(): HTMLElement {
  const element = document.querySelector<HTMLElement>('[role="dialog"]');
  if (!element) throw new Error("Settings dialog was not rendered.");
  return element;
}

function selectByLabel(label: string): HTMLButtonElement {
  const labelElement = Array.from(
    dialog().querySelectorAll<HTMLElement>("[class*='settingLabel']"),
  ).find((candidate) => candidate.textContent?.trim() === label);
  const control = labelElement?.id
    ? dialog().querySelector(`button[aria-labelledby~="${labelElement.id}"]`)
    : null;
  if (!(control instanceof HTMLButtonElement)) {
    throw new Error(`Select ${label} was not rendered.`);
  }
  return control;
}

function selectItems(): HTMLElement[] {
  return Array.from(document.body.querySelectorAll<HTMLElement>('[role="menuitemradio"]'));
}

function switchControl(label: string): HTMLInputElement {
  const input = dialog().querySelector<HTMLInputElement>(
    `input[role="switch"][aria-label="${label}"]`,
  );
  if (!input) throw new Error(`Switch ${label} was not rendered.`);
  return input;
}

function tab(label: string): HTMLButtonElement {
  const element = Array.from(dialog().querySelectorAll<HTMLButtonElement>('[role="tab"]')).find(
    (candidate) => candidate.querySelector("span")?.textContent?.trim() === label,
  );
  if (!element) throw new Error(`Tab ${label} was not rendered.`);
  return element;
}

function openTab(label: string) {
  act(() => tab(label).click());
}

function previewLabels(): string[] {
  return Array.from(dialog().querySelectorAll("output"), (output) => output.textContent ?? "");
}

function choose(label: string, option: string) {
  act(() => selectByLabel(label).click());
  const item = selectItems().find((candidate) => candidate.textContent === option);
  if (!item) throw new Error(`Option ${option} was not rendered.`);
  act(() => item.click());
}

const properties = [
  [URL, "createObjectURL"],
  [URL, "revokeObjectURL"],
  [navigator, "storage"],
] as const;
const originals = properties.map(([target, key]) => Object.getOwnPropertyDescriptor(target, key));

beforeEach(() => {
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  restoreDialogMethods = stubDialogMethods();
  window.localStorage.clear();
  reloadAppPreferencesFromStorage();
  document.documentElement.removeAttribute("data-motion");
  document.documentElement.removeAttribute("data-tooltips");
  document.documentElement.removeAttribute("data-focus-ring");
  document.documentElement.removeAttribute("data-text-size");
  document.documentElement.removeAttribute("data-contrast");
  document.documentElement.removeAttribute("data-theme");
  document.documentElement.removeAttribute("data-theme-preference");
  stubMatchMedia();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  if (root) act(() => root?.unmount());
  restoreDialogMethods();
  container?.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  properties.forEach(([target, key], index) => {
    const original = originals[index];
    if (original) Object.defineProperty(target, key, original);
    else Reflect.deleteProperty(target, key);
  });
  root = null;
  container = null;
});

describe("SettingsDialog", () => {
  it("renders a labelled dialog with a vertical tablist, marking the project's own tab", async () => {
    renderSettings({ viewSettings: VIEW_SETTINGS });
    await openSettings();

    const settingsDialog = dialog();
    const heading = settingsDialog.querySelector("h2");
    expect(heading?.textContent).toBe("Settings");
    expect(settingsDialog.getAttribute("aria-labelledby")).toBe(heading?.id);
    const tabs = Array.from(settingsDialog.querySelectorAll('[role="tab"]'));
    expect(tabs.map((candidate) => candidate.querySelector("span")?.textContent)).toEqual([
      "View",
      "Interface",
      "Accessibility",
      "Measurements",
      "Drawing",
      "Filters",
      "Canvas",
      "Confirmations",
      "Shortcuts",
      "Performance",
    ]);
    expect(tabs.map((candidate) => candidate.textContent)).toEqual([
      "View",
      ...["Interface", "Accessibility", "Measurements", "Drawing", "Filters", "Canvas"],
      ...["Confirmations", "Shortcuts", "Performance"],
    ]);
    expect(settingsDialog.querySelectorAll("h3")).toHaveLength(0);
    expect(tabs.map((candidate) => candidate.getAttribute("aria-selected"))).toEqual([
      "true",
      "false",
      "false",
      "false",
      "false",
      "false",
      "false",
      "false",
      "false",
      "false",
    ]);
    expect(settingsDialog.querySelector('[role="tablist"]')?.getAttribute("aria-orientation")).toBe(
      "vertical",
    );
    expect(settingsDialog.querySelector('[role="tabpanel"]')?.getAttribute("aria-labelledby")).toBe(
      tabs[0]?.id,
    );
    expect(document.activeElement).toBe(tabs[0]);
    expect(settingsDialog.querySelector('[role="menu"]')).toBeNull();
  });

  it("switches sections by click and by arrow keys with a roving tabindex", async () => {
    renderSettings({ viewSettings: VIEW_SETTINGS });
    await openSettings();

    openTab("Drawing");
    expect(tab("Drawing").getAttribute("aria-selected")).toBe("true");
    expect(tab("Drawing").tabIndex).toBe(0);
    expect(tab("Interface").tabIndex).toBe(-1);
    expect(switchControl("Snap on by default")).not.toBeNull();

    act(() => {
      tab("Drawing").dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }),
      );
    });
    expect(tab("Filters").getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(tab("Filters"));

    act(() => {
      tab("Filters").dispatchEvent(
        new KeyboardEvent("keydown", { key: "End", bubbles: true, cancelable: true }),
      );
    });
    expect(tab("Performance").getAttribute("aria-selected")).toBe("true");
    act(() => {
      tab("Performance").dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }),
      );
    });
    expect(tab("View").getAttribute("aria-selected")).toBe("true");
    act(() => {
      tab("View").dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }),
      );
    });
    expect(tab("Interface").getAttribute("aria-selected")).toBe("true");
    act(() => {
      tab("Interface").dispatchEvent(
        new KeyboardEvent("keydown", { key: "Home", bubbles: true, cancelable: true }),
      );
    });
    expect(tab("View").getAttribute("aria-selected")).toBe("true");
  });

  it("lists the editable shortcut keys in the Shortcuts section", async () => {
    renderSettings();
    await openSettings();
    openTab("Shortcuts");

    const panel = dialog().querySelector('[role="tabpanel"]');
    expect(panel?.querySelectorAll("h3")).toHaveLength(0);
    expect(panel?.querySelector("button[data-select-trigger]")?.textContent).toBe("Default");
    expect(panel?.querySelector('button[aria-label="Line shortcut 1: L"]')).toBeInstanceOf(
      HTMLButtonElement,
    );
    expect(panel?.querySelector('input[type="search"]')).not.toBeNull();
  });

  it("holds the Shortcuts panel still so only its list scrolls, and lets the other sections scroll", async () => {
    renderSettings();
    await openSettings();
    const panel = () => dialog().querySelector<HTMLElement>('[role="tabpanel"]')!;
    const scrollingPanel = panel();
    expect(scrollingPanel.className).not.toContain("panelContained");

    openTab("Shortcuts");
    expect(panel().className).toContain("panelContained");
    expect(panel().id).toBe(scrollingPanel.id);

    openTab("Interface");
    expect(panel().className).not.toContain("panelContained");

    const css = readFileSync(resolve(import.meta.dirname, "SettingsDialog.module.css"), "utf8");
    expect(css).toMatch(/\.panelContained\s*\{[^}]*overflow:\s*hidden;/s);
    expect(css).toMatch(/\.panelContained\s*\{[^}]*flex-direction:\s*column;/s);
  });

  it("toggles larger touch targets on <html> from the Accessibility section", async () => {
    renderSettings();
    await openSettings();
    openTab("Accessibility");

    act(() => switchControl("Larger touch targets")?.click());
    expect(document.documentElement.dataset.targets).toBe("large");
    act(() => switchControl("Larger touch targets")?.click());
    expect(document.documentElement.dataset.targets).toBeUndefined();
  });

  it("shows project view settings under View and writes them back", async () => {
    const { onViewSettingsChange } = renderSettings({
      viewSettings: {
        displayUnit: "m",
        areaDisplay: "auto",
        currency: null,
        showLabels: true,
        showMeasurements: true,
        showCalibration: false,
        labelClassificationDimensionId: null,
        measureClouds: false,
        defaultMeasurementFilters: null,
      },
    });
    await openSettings();
    openTab("View");

    expect(selectByLabel("Display unit").textContent).toBe("Metres");
    choose("Display unit", "Feet");
    expect(onViewSettingsChange).toHaveBeenLastCalledWith({ displayUnit: "ft" });
    choose("Polygon area", "Acres");
    expect(onViewSettingsChange).toHaveBeenLastCalledWith({ areaDisplay: "ac" });
    act(() => switchControl("Labels").click());
    expect(onViewSettingsChange).toHaveBeenLastCalledWith({ showLabels: false });
    act(() => switchControl("Measurements").click());
    expect(onViewSettingsChange).toHaveBeenLastCalledWith({ showMeasurements: false });
    expect(switchControl("Calibration").checked).toBe(false);
    act(() => switchControl("Calibration").click());
    expect(onViewSettingsChange).toHaveBeenLastCalledWith({ showCalibration: true });
    expect(switchControl("Measure clouds").checked).toBe(false);
    expect(dialog().textContent).toContain("so they may not be exact");
    act(() => switchControl("Measure clouds").click());
    expect(onViewSettingsChange).toHaveBeenLastCalledWith({ measureClouds: true });
  });

  describe("Label classification", () => {
    const viewSettings = {
      displayUnit: "m" as const,
      areaDisplay: "auto" as const,
      currency: null,
      showLabels: true,
      showMeasurements: true,
      showCalibration: true,
      labelClassificationDimensionId: null,
      measureClouds: false,
      defaultMeasurementFilters: null,
    };
    const dimensions: ClassificationDimension[] = [
      { id: "trade", name: "Trade", archived: false, values: [] },
      { id: "old", name: "Old phase", archived: true, values: [] },
    ];

    it("lists active dimensions and writes the choice back", async () => {
      const { onViewSettingsChange } = renderSettings({
        viewSettings,
        classificationDimensions: dimensions,
      });
      await openSettings();
      openTab("View");

      expect(selectByLabel("Label classification").textContent).toBe("None");
      choose("Label classification", "Trade");
      expect(onViewSettingsChange).toHaveBeenLastCalledWith({
        labelClassificationDimensionId: "trade",
      });
      expect(dialog().textContent).not.toContain("Old phase");
    });

    it("keeps an archived selected dimension and can reset to None", async () => {
      const { onViewSettingsChange } = renderSettings({
        viewSettings: { ...viewSettings, labelClassificationDimensionId: "old" },
        classificationDimensions: dimensions,
      });
      await openSettings();
      openTab("View");

      expect(selectByLabel("Label classification").textContent).toBe("Old phase");
      choose("Label classification", "None");
      expect(onViewSettingsChange).toHaveBeenLastCalledWith({
        labelClassificationDimensionId: null,
      });
    });

    it("is disabled without classification dimensions", async () => {
      renderSettings({ viewSettings });
      await openSettings();
      openTab("View");

      expect(selectByLabel("Label classification").hasAttribute("disabled")).toBe(true);
    });
  });

  describe("Currency", () => {
    const viewSettings: ProjectViewSettings = { ...VIEW_SETTINGS, currency: "EUR" };
    const optionLabels = () => searchSelectOptions().map((option) => option.textContent);

    it("offers None, then every currency by name and code in alphabetical order", async () => {
      renderSettings({ viewSettings: VIEW_SETTINGS });
      await openSettings();
      openTab("View");

      expect(selectByLabel("Currency").textContent).toBe("None");
      act(() => selectByLabel("Currency").click());
      const labels = optionLabels();
      expect(labels.slice(0, 3)).toEqual(["None", "Afghan Afghani (AFN)", "Albanian Lek (ALL)"]);
      expect(labels).toHaveLength(1 + CURRENCY_CODES.length);
      expect(labels).toContain("Euro (EUR)");
      expect(labels.indexOf("Euro (EUR)")).toBeLessThan(labels.indexOf("Japanese Yen (JPY)"));
      expect(labels.indexOf("Japanese Yen (JPY)")).toBeLessThan(labels.indexOf("US Dollar (USD)"));
    });

    it("shows the project's currency and writes the choice back", async () => {
      const { onViewSettingsChange } = renderSettings({ viewSettings });
      await openSettings();
      openTab("View");

      expect(selectByLabel("Currency").textContent).toBe("EUR");
      chooseSearchSelectOption(selectByLabel("Currency"), "Japanese Yen (JPY)");
      expect(onViewSettingsChange).toHaveBeenCalledTimes(1);
      expect(onViewSettingsChange).toHaveBeenLastCalledWith({ currency: "JPY" });
    });

    it("clears the currency with None while no price depends on it", async () => {
      const { onViewSettingsChange } = renderSettings({ viewSettings });
      await openSettings();
      openTab("View");

      chooseSearchSelectOption(selectByLabel("Currency"), "None");
      expect(onViewSettingsChange).toHaveBeenLastCalledWith({ currency: null });
    });

    it("does not offer None once any value has a price", async () => {
      renderSettings({ viewSettings, projectHasPrices: true });
      await openSettings();
      openTab("View");

      act(() => selectByLabel("Currency").click());
      expect(optionLabels()).not.toContain("None");
      expect(optionLabels()[0]).toBe("Afghan Afghani (AFN)");
      expect(optionLabels()).toContain("Euro (EUR)");
    });

    it("keeps a currency missing from the list as its own option with a warning", async () => {
      const { onViewSettingsChange } = renderSettings({
        viewSettings: { ...VIEW_SETTINGS, currency: "XYZ" },
        projectHasPrices: true,
      });
      await openSettings();
      openTab("View");

      expect(selectByLabel("Currency").textContent).toBe("XYZ (not in list)");
      expect(dialog().textContent).toContain("XYZ is not in the currency list.");
      act(() => selectByLabel("Currency").click());
      expect(optionLabels()[0]).toBe("XYZ (not in list)");
      act(() =>
        searchSelectOptions()
          .find((option) => option.textContent === "Euro (EUR)")!
          .click(),
      );
      expect(onViewSettingsChange).toHaveBeenLastCalledWith({ currency: "EUR" });
    });

    it("explains that prices are not converted, without a warning for a listed currency", async () => {
      renderSettings({ viewSettings });
      await openSettings();
      openTab("View");

      expect(dialog().textContent).toContain("Prices are not converted when the currency changes.");
      expect(dialog().textContent).not.toContain("not in the currency list");
    });
  });

  describe("Filters", () => {
    const dimensions: ClassificationDimension[] = [
      {
        id: "trade",
        name: "Trade",
        archived: false,
        values: [{ id: "electrical", name: "Electrical", archived: false }],
      },
    ];
    const NO_FILTERS = { page: "", type: "", scale: "", classification: "", visibility: "" };

    /** Every select with this row name: the app default first, then the project's own. */
    function selectsByLabel(label: string): HTMLButtonElement[] {
      return Array.from(dialog().querySelectorAll<HTMLElement>("[class*='settingLabel']"))
        .filter((candidate) => candidate.textContent?.trim() === label)
        .map((candidate) =>
          dialog().querySelector<HTMLButtonElement>(`button[aria-labelledby~="${candidate.id}"]`),
        )
        .filter((control): control is HTMLButtonElement => control !== null);
    }

    it("stores the default filters for every project, whether or not a plan is open", async () => {
      renderSettings({ classificationDimensions: dimensions });
      await openSettings();
      openTab("Filters");

      expect(getAppPreferences().defaultMeasurementFilters).toEqual(NO_FILTERS);
      expect(selectByLabel("Page").textContent).toBe("All pages");
      choose("Page", "This page");
      choose("Type", "Polygon");
      choose("Scale", "Other scales");
      choose("Classification", "Unclassified");
      choose("Visibility", "Hidden");

      const expected = {
        page: "current",
        type: "polygon",
        scale: "other",
        classification: ":unclassified",
        visibility: "false",
      };
      expect(getAppPreferences().defaultMeasurementFilters).toEqual(expected);
      expect(
        JSON.parse(window.localStorage.getItem(APP_PREFERENCES_STORAGE_KEY) ?? "{}"),
      ).toMatchObject({ defaultMeasurementFilters: expected });
    });

    it("offers only All and Unclassified as the device-wide classification", async () => {
      renderSettings({ classificationDimensions: dimensions });
      await openSettings();
      openTab("Filters");

      act(() => selectByLabel("Classification").click());
      expect(selectItems().map((option) => option.textContent)).toEqual([
        "All classifications",
        "Unclassified",
      ]);
    });

    it("offers the project's own filters at the end of Filters, only with a project open", async () => {
      renderSettings({ viewSettings: VIEW_SETTINGS });
      await openSettings();
      openTab("Filters");

      expect(selectsByLabel("Page")).toHaveLength(1);
      expect(selectByLabel("Default filters").textContent).toBe("Same as all projects");
      const group = dialog().querySelector("[role='group'][aria-label='Project']")!;
      expect(group.textContent).toContain("Saved with this plan");
      expect(group.contains(selectByLabel("Default filters"))).toBe(true);
      expect(group.contains(selectsByLabel("Page")[0]!)).toBe(false);
    });

    it("shows only the app filters in Filters without a project", async () => {
      renderSettings();
      await openSettings();
      openTab("Filters");

      expect(selectsByLabel("Page")).toHaveLength(1);
      expect(dialog().textContent).not.toContain("Default filters");
      expect(dialog().querySelector("[role='group']")).toBeNull();
    });

    it("frames the View settings as saved with the plan instead of tagging its tab", async () => {
      renderSettings({ viewSettings: VIEW_SETTINGS });
      await openSettings();
      openTab("View");

      expect(dialog().querySelector("[role='group'][aria-label='Project']")!.textContent).toContain(
        "Saved with this plan",
      );
      expect(selectsByLabel("Default filters")).toHaveLength(0);
    });

    it("follows the app defaults until the project is made custom, copying them", async () => {
      const { onViewSettingsChange } = renderSettings({ viewSettings: VIEW_SETTINGS });
      await openSettings();
      openTab("Filters");
      choose("Visibility", "Visible");

      expect(selectByLabel("Default filters").textContent).toBe("Same as all projects");
      expect(selectsByLabel("Page filter")).toHaveLength(0);
      choose("Default filters", "Custom");
      expect(onViewSettingsChange).toHaveBeenLastCalledWith({
        defaultMeasurementFilters: { ...NO_FILTERS, visibility: "true" },
      });
    });

    it("edits the project's own filters, listing its classification values", async () => {
      const { onViewSettingsChange } = renderSettings({
        classificationDimensions: dimensions,
        viewSettings: {
          ...VIEW_SETTINGS,
          defaultMeasurementFilters: { ...NO_FILTERS, type: "line" },
        },
      });
      await openSettings();
      openTab("Filters");

      expect(selectByLabel("Default filters").textContent).toBe("Custom");
      expect(selectByLabel("Type filter").textContent).toBe("Line");
      act(() => selectByLabel("Classification filter").click());
      expect(selectItems().map((option) => option.textContent)).toEqual([
        "All classifications",
        "Unclassified",
        "Trade: Electrical",
      ]);
      act(() => selectItems()[2]!.click());
      expect(onViewSettingsChange).toHaveBeenLastCalledWith({
        defaultMeasurementFilters: { ...NO_FILTERS, type: "line", classification: "electrical" },
      });
      expect(getAppPreferences().defaultMeasurementFilters).toEqual(NO_FILTERS);

      choose("Page filter", "This page");
      expect(onViewSettingsChange).toHaveBeenLastCalledWith({
        defaultMeasurementFilters: { ...NO_FILTERS, type: "line", page: "current" },
      });
      choose("Default filters", "Same as all projects");
      expect(onViewSettingsChange).toHaveBeenLastCalledWith({ defaultMeasurementFilters: null });
    });

    it("keeps a removed classification value visible in the project's rows", async () => {
      renderSettings({
        classificationDimensions: dimensions,
        viewSettings: {
          ...VIEW_SETTINGS,
          defaultMeasurementFilters: { ...NO_FILTERS, classification: "deleted" },
        },
      });
      await openSettings();
      openTab("Filters");

      expect(selectByLabel("Classification filter").textContent).toBe("Removed value");
    });

    it("restores the default filters with Reset settings", async () => {
      renderSettings();
      await openSettings();
      openTab("Filters");
      choose("Page", "This page");
      expect(getAppPreferences().defaultMeasurementFilters.page).toBe("current");

      act(() =>
        Array.from(dialog().querySelectorAll("button"))
          .find((button) => button.textContent === "Reset…")!
          .click(),
      );
      act(() =>
        Array.from(dialog().querySelectorAll("button"))
          .find((button) => button.textContent === "Reset")!
          .click(),
      );
      expect(getAppPreferences().defaultMeasurementFilters).toEqual(NO_FILTERS);
      openTab("Filters");
      expect(selectByLabel("Page").textContent).toBe("All pages");
    });
  });

  it("moves focus to the open tab without the focus ring", async () => {
    const focus = vi.spyOn(HTMLElement.prototype, "focus");
    try {
      renderSettings({ viewSettings: null });
      await openSettings();

      const call = focus.mock.instances.findIndex((element) => element === tab("Interface"));
      expect(call).toBeGreaterThanOrEqual(0);
      expect(focus.mock.calls[call]?.[0]).toMatchObject({ focusVisible: false });
      // Safari ignores the option, so the ring is also held back by an attribute until Tab.
      expect(tab("Interface").hasAttribute("data-quiet-focus")).toBe(true);
      act(() => {
        tab("Interface").dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
      });
      expect(tab("Interface").hasAttribute("data-quiet-focus")).toBe(false);
    } finally {
      focus.mockRestore();
    }
  });

  it("disables the project's own View tab without an open project", async () => {
    renderSettings({ viewSettings: null });
    await openSettings();

    expect(tab("View").disabled).toBe(true);
    expect(tab("Interface").disabled).toBe(false);
    expect(tab("Interface").getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(tab("Interface"));
  });

  it("stores line thickness and label size per device", async () => {
    renderSettings({ viewSettings: null });
    await openSettings();
    openTab("Canvas");
    choose("Line thickness", "Thick");
    choose("Label size", "Small");
    const stored = JSON.parse(window.localStorage.getItem("plan-measure.preferences") ?? "{}");
    expect(stored.lineThickness).toBe("thick");
    expect(stored.labelSize).toBe("small");
  });

  it("stores fill, handle, label background, after-finishing and zoom step per device", async () => {
    renderSettings({ viewSettings: null });
    await openSettings();
    openTab("Canvas");
    choose("Fill opacity", "Strong");
    choose("Handle size", "Large");
    choose("Label background", "Translucent");
    expect(selectByLabel("Label text").textContent).toBe("Auto");
    choose("Label text", "Red");
    openTab("Drawing");
    choose("After finishing", "Select");
    openTab("Interface");
    choose("Zoom step", "Coarse");
    const stored = JSON.parse(window.localStorage.getItem("plan-measure.preferences") ?? "{}");
    expect(stored).toMatchObject({
      fillOpacity: "strong",
      handleSize: "large",
      labelBackground: "translucent",
      labelTextColor: "red",
      afterFinishing: "select",
      zoomStep: "coarse",
    });
  });

  it("routes keyboard authoring to App and persists the viewer and snapping switches independently", async () => {
    const onKeyboardAuthoringEnabledChange = vi.fn();
    renderSettings({ onKeyboardAuthoringEnabledChange });
    await openSettings();
    act(() => switchControl("Keyboard drawing and editing").click());
    expect(onKeyboardAuthoringEnabledChange).toHaveBeenCalledExactlyOnceWith(true);
    act(() => switchControl("Right-click context menu").click());
    expect(getAppPreferences().viewerContextMenu).toBe(false);
    openTab("Drawing");
    for (const [label, key, enabled] of [
      ["Snap on by default", "snapDefault", true],
      ["Snap to plan geometry", "snapToPdfGeometry", false],
      ["Ortho on by default", "orthoDefault", true],
    ] as const) {
      const before = getAppPreferences();
      act(() => switchControl(label).click());
      expect(switchControl(label).checked).toBe(enabled);
      expect(getAppPreferences()).toEqual({ ...before, [key]: enabled });
    }
    const saved = JSON.parse(window.localStorage.getItem(APP_PREFERENCES_STORAGE_KEY)!);
    expect(saved).toMatchObject({
      viewerContextMenu: false,
      snapDefault: true,
      snapToPdfGeometry: false,
      orthoDefault: true,
    });
  });

  it("stores the interface, drawing, label content and grid preferences per device", async () => {
    renderSettings({ viewSettings: null });
    await openSettings();
    choose("Default zoom", "Fit width");
    choose("Mouse wheel", "Scroll");
    choose("Date format", "With time");
    act(() => switchControl("Wider sidebar").click());
    openTab("Drawing");
    act(() => switchControl("Crosshair cursor").click());
    act(() => switchControl("Live segment length").click());
    act(() => switchControl("Finish on double-click").click());
    openTab("Measurements");
    choose("Label content", "Name and value");
    openTab("Canvas");
    choose("Page grid", "Fine");
    const stored = JSON.parse(window.localStorage.getItem("plan-measure.preferences") ?? "{}");
    expect(stored).toMatchObject({
      defaultZoom: "fit-width",
      wheelBehavior: "pan",
      dateFormat: "with-time",
      widerSidebar: false,
      crosshairCursor: false,
      liveLength: true,
      finishOnDoubleClick: true,
      labelContent: "name-value",
      pageGrid: "fine",
    });
  });

  it("stores the duplicate offset, keyboard step and Find similar options under Drawing", async () => {
    renderSettings();
    await openSettings();
    openTab("Drawing");
    expect(selectByLabel("Duplicate offset").textContent).toBe("Normal");
    expect(selectByLabel("Keyboard cursor step").textContent).toBe("Normal");
    expect(selectByLabel("Find similar match").textContent).toBe("Balanced");
    expect(switchControl("Find similar rotated symbols").checked).toBe(true);
    choose("Duplicate offset", "Large");
    choose("Keyboard cursor step", "Fine");
    choose("Find similar match", "Exact");
    act(() => switchControl("Find similar rotated symbols").click());
    expect(
      JSON.parse(window.localStorage.getItem(APP_PREFERENCES_STORAGE_KEY) ?? "{}"),
    ).toMatchObject({
      duplicateOffset: "large",
      keyboardStep: "fine",
      similarMatch: "exact",
      similarRotated: false,
    });
    expect(getAppPreferences()).toMatchObject({
      duplicateOffset: "large",
      keyboardStep: "fine",
      similarMatch: "exact",
      similarRotated: false,
    });
  });

  it("renders Appearance as a Select and persists the change while keeping Settings open", async () => {
    renderSettings({ theme: "dark" });
    await openSettings();

    const select = selectByLabel("Appearance");
    expect(select.textContent).toBe("Dark");
    act(() => select.click());
    expect(selectItems().map((option) => option.textContent)).toEqual(["System", "Light", "Dark"]);
    act(() => selectItems()[1]!.click());
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("light");
    expect(select.textContent).toBe("Light");
    expect((dialog() as HTMLDialogElement).open).toBe(true);
  });

  it("keeps explanations out of the rows and exposes them from a help button", async () => {
    renderSettings({ onKeyboardAuthoringEnabledChange: vi.fn() });
    await openSettings();

    const help = dialog().querySelector<HTMLButtonElement>(
      'button[aria-label="About Keyboard drawing and editing"]',
    );
    expect(help).not.toBeNull();
    const description = document.getElementById(help!.getAttribute("aria-describedby") ?? "");
    expect(description?.textContent).toContain("Space to place points");
    // Names are plain text, not <label for>, so clicking one never activates its control.
    expect(dialog().querySelector("label[for]")).toBeNull();
    // No description text is rendered visibly inside any row.
    expect(
      Array.from(dialog().querySelectorAll("p")).some((p) =>
        p.textContent?.includes("Space to place points"),
      ),
    ).toBe(false);
  });

  it("offers every ambiguous advanced and drawing setting a help button", async () => {
    renderSettings();
    await openSettings();
    openTab("Drawing");
    for (const label of ["Snap on by default", "Ortho on by default", "Snap sensitivity"]) {
      expect(dialog().querySelector(`button[aria-label="About ${label}"]`)).not.toBeNull();
    }
    openTab("Performance");
    for (const label of ["Maximum zoom", "Undo history", "Render delay"]) {
      expect(dialog().querySelector(`button[aria-label="About ${label}"]`)).not.toBeNull();
    }
  });

  it("renders decimal places as options 0 through 8 and reports the change", async () => {
    const { onMeasurementDecimalPlacesChange } = renderSettings({ viewSettings: VIEW_SETTINGS });
    await openSettings();
    openTab("View");

    const select = selectByLabel("Decimal places");
    expect(select.textContent).toBe("2");
    act(() => select.click());
    expect(selectItems().map((option) => option.textContent)).toEqual([
      "0",
      "1",
      "2",
      "3",
      "4",
      "5",
      "6",
      "7",
      "8",
    ]);
    act(() => selectItems()[5]!.click());
    expect(onMeasurementDecimalPlacesChange).toHaveBeenCalledWith(5);
  });

  it("does not activate a control when its name is clicked", async () => {
    renderSettings();
    await openSettings();
    openTab("Accessibility");
    const name = Array.from(dialog().querySelectorAll<HTMLElement>("[class*='settingLabel']")).find(
      (candidate) => candidate.textContent === "High contrast",
    );
    const toggle = dialog().querySelector<HTMLInputElement>(
      'input[role="switch"][aria-label="High contrast"]',
    );
    expect(name).toBeTruthy();
    act(() => name?.click());
    expect(toggle?.checked).toBe(false);
  });

  it("gives the storage usage output its row name", async () => {
    renderSettings();
    await openSettings();
    openTab("Performance");
    const output = Array.from(dialog().querySelectorAll<HTMLOutputElement>("output")).find(
      (candidate) => candidate.className.includes("storageUsage"),
    );
    const labelId = output?.getAttribute("aria-labelledby");
    expect(labelId).toBeTruthy();
    expect(document.getElementById(labelId!)?.textContent).toBe("Storage used");
  });

  it("omits decimal places when there is no current session", async () => {
    renderSettings({ measurementDecimalPlaces: null, viewSettings: VIEW_SETTINGS });
    await openSettings();
    openTab("View");
    expect(
      Array.from(dialog().querySelectorAll("[class*='settingLabel']")).some(
        (label) => label.textContent === "Decimal places",
      ),
    ).toBe(false);
  });

  it("previews sample labels with the device's number settings when no plan is open", async () => {
    renderSettings({ measurementDecimalPlaces: null });
    await openSettings();
    openTab("Measurements");

    const lastRow = Array.from(dialog().querySelectorAll("[class*='settingRow']")).at(-1);
    expect(lastRow?.textContent).toContain("Default unit for new plans");
    expect(previewLabels()).toEqual(["1234.57 m", "P 142.30 m · A 1234.57 m²", "12 items"]);
    choose("Thousands separator", "Comma");
    expect(previewLabels()).toEqual(["1,234.57 m", "P 142.30 m · A 1,234.57 m²", "12 items"]);
    // The same glyph in both roles is ambiguous, so the clashing option cannot be picked.
    act(() => selectByLabel("Decimal separator").click());
    const clash = selectItems().find((item) => item.textContent === "Comma")!;
    expect(clash.hasAttribute("disabled") || clash.getAttribute("aria-disabled") === "true").toBe(
      true,
    );
    act(() => clash.click());
    expect(previewLabels()[0]).toBe("1,234.57 m");
    choose("Thousands separator", "Space");
    choose("Decimal separator", "Comma");
    expect(previewLabels()[0]!.replace(/\s/g, " ")).toBe("1 234,57 m");
    choose("Thousands separator", "Point");
    expect(previewLabels()[0]).toBe("1.234,57 m");
    choose("Label content", "Name and value");
    expect(previewLabels()).toEqual([
      "Wall · 1.234,57 m",
      "Room · P 142,30 m · A 1.234,57 m²",
      "Doors · 12 items",
    ]);
    // Without a plan the samples use the unit new plans start with.
    choose("Default unit for new plans", "Millimetres");
    expect(previewLabels()[0]).toBe("Wall · 1.234.567,89 mm");
    expect(
      JSON.parse(window.localStorage.getItem(APP_PREFERENCES_STORAGE_KEY) ?? "{}"),
    ).toMatchObject({
      thousandsSeparator: "point",
      decimalSeparator: "comma",
    });
  });

  it("previews the plan's unit, decimals, area display and label classification", async () => {
    renderSettings({
      measurementDecimalPlaces: 1,
      viewSettings: {
        displayUnit: "ft",
        areaDisplay: "ac",
        currency: null,
        showLabels: true,
        showMeasurements: true,
        showCalibration: true,
        labelClassificationDimensionId: "phase",
        measureClouds: false,
        defaultMeasurementFilters: null,
      },
      classificationDimensions: [
        {
          id: "phase",
          name: "Phase",
          archived: false,
          values: [
            { id: "old", name: "Old", archived: true },
            { id: "new", name: "New", archived: false },
          ],
        },
      ],
    });
    await openSettings();
    openTab("Measurements");

    expect(Array.from(dialog().querySelectorAll("dt"), (term) => term.textContent)).toEqual([
      "Length",
      "Perimeter and area",
      "Count",
    ]);
    expect(previewLabels()).toEqual([
      "New · 4050.4 ft",
      "New · P 466.9 ft · A 0.3 ac",
      "New · 12 items",
    ]);
  });

  it("toggles reduce motion and tooltips through document attributes", async () => {
    renderSettings();
    await openSettings();
    openTab("Accessibility");

    choose("Reduce motion", "Always reduce");
    expect(document.documentElement.getAttribute("data-motion")).toBe("reduce");
    const tooltips = switchControl("Show tooltips");
    expect(tooltips.checked).toBe(true);
    act(() => tooltips.click());
    expect(document.documentElement.getAttribute("data-tooltips")).toBe("off");
  });

  it("chooses the tooltip delay and disables it while tooltips are off", async () => {
    renderSettings();
    await openSettings();
    openTab("Accessibility");

    expect(getAppPreferences().tooltipDelay).toBe("normal");
    choose("Tooltip delay", "Slow");
    expect(getAppPreferences().tooltipDelay).toBe("slow");
    act(() => switchControl("Show tooltips").click());
    expect(selectByLabel("Tooltip delay").disabled).toBe(true);
  });

  it("sets the focus ring attribute only when it is not the default", async () => {
    renderSettings();
    await openSettings();
    openTab("Accessibility");

    expect(document.documentElement.hasAttribute("data-focus-ring")).toBe(false);
    choose("Focus ring", "Thick");
    expect(document.documentElement.getAttribute("data-focus-ring")).toBe("thick");
    choose("Focus ring", "Normal");
    expect(document.documentElement.hasAttribute("data-focus-ring")).toBe(false);
  });

  it("sets the text size attribute only when it is not 100%", async () => {
    renderSettings();
    await openSettings();
    openTab("Accessibility");

    expect(document.documentElement.hasAttribute("data-text-size")).toBe(false);
    choose("Text size", "125%");
    expect(document.documentElement.getAttribute("data-text-size")).toBe("125");
    choose("Text size", "110%");
    expect(document.documentElement.getAttribute("data-text-size")).toBe("110");
    choose("Text size", "100%");
    expect(document.documentElement.hasAttribute("data-text-size")).toBe(false);
  });

  it("sets the contrast attribute only while High contrast is on", async () => {
    renderSettings();
    await openSettings();
    openTab("Accessibility");

    const contrast = switchControl("High contrast");
    expect(contrast.checked).toBe(false);
    expect(document.documentElement.hasAttribute("data-contrast")).toBe(false);
    act(() => contrast.click());
    expect(document.documentElement.getAttribute("data-contrast")).toBe("more");
    act(() => contrast.click());
    expect(document.documentElement.hasAttribute("data-contrast")).toBe(false);
  });

  it("stores advanced values as numbers and resets everything after confirmation", async () => {
    renderSettings();
    await openSettings();
    openTab("Performance");

    choose("Maximum zoom", "16×");
    choose("Undo history", "200 steps");
    choose("Render delay", "150 ms");
    expect(
      JSON.parse(window.localStorage.getItem(APP_PREFERENCES_STORAGE_KEY) ?? "{}"),
    ).toMatchObject({
      maxZoom: 16,
      undoDepth: 200,
      renderDelayMs: 150,
    });

    const reset = Array.from(dialog().querySelectorAll("button")).find(
      (button) => button.textContent === "Reset…",
    )!;
    act(() => reset.click());
    const confirm = Array.from(dialog().querySelectorAll("button")).find(
      (button) => button.textContent === "Reset",
    )!;
    act(() => confirm.click());
    openTab("Performance");
    expect(selectByLabel("Maximum zoom").textContent).toBe("8×");
    expect(selectByLabel("Undo history").textContent).toBe("100 steps");
    expect(selectByLabel("Render delay").textContent).toBe("90 ms");
  });

  it("stores the performance options, shows them under Performance and resets them", async () => {
    renderSettings();
    await openSettings();
    openTab("Performance");
    expect(selectByLabel("Render quality").textContent).toBe("Balanced");
    expect(selectByLabel("Raster cache").textContent).toBe("Normal");
    expect(selectByLabel("Click tolerance").textContent).toBe("Normal");
    expect(switchControl("Debug overlay").checked).toBe(false);
    choose("Render quality", "Fast");
    choose("Raster cache", "Large");
    choose("Click tolerance", "Wide");
    act(() => switchControl("Debug overlay").click());
    expect(
      JSON.parse(window.localStorage.getItem(APP_PREFERENCES_STORAGE_KEY) ?? "{}"),
    ).toMatchObject({
      renderQuality: "fast",
      rasterCache: "large",
      hitTolerance: "wide",
      debugOverlay: true,
    });
    act(() =>
      Array.from(dialog().querySelectorAll("button"))
        .find((button) => button.textContent === "Reset…")!
        .click(),
    );
    act(() =>
      Array.from(dialog().querySelectorAll("button"))
        .find((button) => button.textContent === "Reset")!
        .click(),
    );
    openTab("Performance");
    expect(selectByLabel("Render quality").textContent).toBe("Balanced");
    expect(selectByLabel("Raster cache").textContent).toBe("Normal");
    expect(selectByLabel("Click tolerance").textContent).toBe("Normal");
    expect(switchControl("Debug overlay").checked).toBe(false);
  });

  it("cancels a pending reset without changing anything", async () => {
    renderSettings();
    await openSettings();
    openTab("Performance");
    choose("Maximum zoom", "4×");
    act(() =>
      Array.from(dialog().querySelectorAll("button"))
        .find((button) => button.textContent === "Reset…")!
        .click(),
    );
    act(() =>
      Array.from(dialog().querySelectorAll("button"))
        .find((button) => button.textContent === "Cancel")!
        .click(),
    );
    openTab("Performance");
    expect(selectByLabel("Maximum zoom").textContent).toBe("4×");
    expect(
      Array.from(dialog().querySelectorAll("button")).some((b) => b.textContent === "Reset…"),
    ).toBe(true);
  });

  it("exposes independent deletion confirmation switches in Confirmations", async () => {
    const onConfirmValueDeletionChange = vi.fn();
    const onConfirmDimensionDeletionChange = vi.fn();
    const { onConfirmMeasurementDeletionChange } = renderSettings({
      onConfirmValueDeletionChange,
      onConfirmDimensionDeletionChange,
    });
    await openSettings();
    openTab("Confirmations");

    act(() => switchControl("Confirm before deleting values").click());
    expect(onConfirmValueDeletionChange).toHaveBeenCalledExactlyOnceWith(false);
    expect(onConfirmDimensionDeletionChange).not.toHaveBeenCalled();
    act(() => switchControl("Confirm before deleting dimensions").click());
    expect(onConfirmDimensionDeletionChange).toHaveBeenCalledExactlyOnceWith(false);
    expect(onConfirmMeasurementDeletionChange).not.toHaveBeenCalled();
    const measurements = switchControl("Confirm before deleting measurements");
    expect(measurements.checked).toBe(true);
    act(() => measurements.click());
    expect(onConfirmMeasurementDeletionChange).toHaveBeenCalledWith(false);
    expect((dialog() as HTMLDialogElement).open).toBe(true);
  });

  it("confirms scale deletion by default and resets the opt-out", async () => {
    const onConfirmScaleDeletionChange = vi.fn();
    renderSettings({ confirmScaleDeletion: false, onConfirmScaleDeletionChange });
    await openSettings();
    openTab("Confirmations");

    const labels = Array.from(dialog().querySelectorAll('[role="switch"]')).map((control) =>
      control.getAttribute("aria-label"),
    );
    expect(labels.indexOf("Confirm before deleting scales")).toBe(
      labels.indexOf("Confirm before deleting measurements") + 1,
    );
    const scales = switchControl("Confirm before deleting scales");
    expect(scales.checked).toBe(false);
    act(() => scales.click());
    expect(onConfirmScaleDeletionChange).toHaveBeenLastCalledWith(true);

    onConfirmScaleDeletionChange.mockClear();
    act(() =>
      Array.from(dialog().querySelectorAll("button"))
        .find((button) => button.textContent === "Reset…")!
        .click(),
    );
    act(() =>
      Array.from(dialog().querySelectorAll("button"))
        .find((button) => button.textContent === "Reset")!
        .click(),
    );
    expect(onConfirmScaleDeletionChange).toHaveBeenCalledWith(true);
  });

  it("renders the recovered workspace select with exact options", async () => {
    const { onRecoveredPlanStartupWorkspaceChange } = renderSettings();
    await openSettings();

    const select = selectByLabel("Recovered plan workspace");
    expect(select.textContent).toBe("Scales");
    act(() => select.click());
    expect(selectItems().map((option) => option.textContent)).toEqual([
      "Scales",
      "Measurements",
      "Takeoff",
    ]);
    act(() => selectItems()[2]!.click());
    expect(onRecoveredPlanStartupWorkspaceChange).toHaveBeenCalledWith("takeoff");
  });

  it("closes on Escape, on Done, and restores focus to the gear", async () => {
    renderSettings();
    trigger().focus();
    await openSettings();
    expect(trigger().getAttribute("aria-expanded")).toBe("true");
    expect(trigger().getAttribute("aria-haspopup")).toBe("dialog");

    act(() => {
      dialog().dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
    });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(trigger().getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(trigger());

    await openSettings();
    act(() =>
      Array.from(dialog().querySelectorAll("button"))
        .find((button) => button.textContent === "Done")!
        .click(),
    );
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("keeps the help button only on settings that are not self-explanatory", async () => {
    renderSettings({
      onKeyboardAuthoringEnabledChange: vi.fn(),
      onRecoveredPlanStartupWorkspaceChange: vi.fn(),
      viewSettings: {
        displayUnit: "m",
        areaDisplay: "auto",
        currency: null,
        showLabels: true,
        showMeasurements: true,
        showCalibration: true,
        labelClassificationDimensionId: null,
        measureClouds: false,
        defaultMeasurementFilters: null,
      },
    });
    await openSettings();
    openTab("Interface");
    const helpLabels = () =>
      Array.from(dialog().querySelectorAll("button[aria-label^='About ']")).map((button) =>
        button.getAttribute("aria-label"),
      );
    expect(helpLabels()).toEqual([
      "About Keyboard drawing and editing",
      "About Recovered plan workspace",
    ]);

    const contextMenuSwitch = switchControl("Right-click context menu");
    expect(contextMenuSwitch.checked).toBe(true);
    act(() => contextMenuSwitch.click());
    expect(getAppPreferences().viewerContextMenu).toBe(false);
    openTab("View");
    expect(helpLabels()).toEqual([
      "About Polygon area",
      "About Currency",
      "About Measure clouds",
      "About Label classification",
      "About Labels",
      "About Measurements",
      "About Calibration",
    ]);
    openTab("Filters");
    expect(helpLabels()).toEqual(["About Default filters"]);
    // Where canvas appearance lives is told in the visibility tooltips, not in a note below them.
    expect(dialog().textContent).not.toContain("appearance settings are in");
    openTab("Canvas");
    expect(helpLabels()).toEqual(["About Label text"]);
    openTab("Confirmations");
    expect(helpLabels()).toEqual([]);
    openTab("Performance");
    expect(helpLabels()).toEqual([
      "About Maximum zoom",
      "About Render delay",
      "About Render quality",
      "About Raster cache",
      "About Undo history",
      "About Click tolerance",
      "About Debug overlay",
    ]);
  });

  it("stores the autosave delay, projects shown and closing confirmation", async () => {
    renderSettings();
    await openSettings();
    openTab("Performance");
    expect(selectByLabel("Autosave delay").textContent).toBe("0.3 s");
    act(() => selectByLabel("Autosave delay").click());
    expect(selectItems().map((option) => option.textContent)).toEqual([
      "0.3 s",
      "1 s",
      "3 s",
      "10 s",
    ]);
    act(() => selectItems()[0]!.click());
    choose("Autosave delay", "3 s");
    openTab("Interface");
    expect(selectByLabel("Saved projects shown").textContent).toBe("All");
    choose("Saved projects shown", "10");
    openTab("Confirmations");
    expect(switchControl("Confirm before closing unsaved work").checked).toBe(false);
    act(() => switchControl("Confirm before closing unsaved work").click());
    expect(
      JSON.parse(window.localStorage.getItem("plan-measure.preferences") ?? "{}"),
    ).toMatchObject({
      autosaveDelayMs: 3000,
      projectsShown: "10",
      confirmBeforeClosing: true,
    });
  });

  it("exports the settings file and imports one, ignoring invalid values", async () => {
    renderSettings();
    await openSettings();
    const createObjectURL = vi.fn(() => "blob:settings");
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: createObjectURL });
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined);
    const button = (label: string) =>
      Array.from(dialog().querySelectorAll("button")).find((b) => b.textContent === label)!;
    act(() => button("Export settings").click());
    expect(click).toHaveBeenCalledOnce();
    const exportedBlob = (createObjectURL.mock.calls[0] as unknown as [Blob])[0];
    expect(exportedBlob.type).toContain("application/json");

    const input = dialog().querySelector<HTMLInputElement>('input[type="file"]')!;
    const status = () => dialog().querySelector('[role="status"]')!.textContent;
    const importFile = async (contents: string) => {
      const file = new File([contents], "settings.json", { type: "application/json" });
      Object.defineProperty(file, "text", { value: () => Promise.resolve(contents) });
      Object.defineProperty(input, "files", { configurable: true, value: [file] });
      await act(async () => {
        input.dispatchEvent(new Event("change", { bubbles: true }));
      });
    };
    expect(status()).toBe("");
    await importFile(
      JSON.stringify({ version: 1, preferences: { lineThickness: "thick", labelSize: "huge" } }),
    );
    expect(status()).toBe("Settings imported");
    expect(
      JSON.parse(window.localStorage.getItem("plan-measure.preferences") ?? "{}"),
    ).toMatchObject({
      lineThickness: "thick",
      labelSize: "normal",
    });
    await importFile("{broken");
    expect(status()).toBe("Couldn't import: not a valid settings file");
    expect(
      JSON.parse(window.localStorage.getItem("plan-measure.preferences") ?? "{}"),
    ).toMatchObject({
      lineThickness: "thick",
    });
  });

  it("rejects an oversized settings file before reading it", async () => {
    renderSettings();
    await openSettings();
    const input = dialog().querySelector<HTMLInputElement>('input[type="file"]')!;
    const status = () => dialog().querySelector('[role="status"]')!.textContent;
    const read = vi.fn(() => Promise.resolve("{}"));
    const oversized = new File([""], "settings.json", { type: "application/json" });
    Object.defineProperty(oversized, "size", { value: MAX_SETTINGS_FILE_SIZE_BYTES + 1 });
    Object.defineProperty(oversized, "text", { value: read });
    Object.defineProperty(input, "files", { configurable: true, value: [oversized] });
    await act(async () => {
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(status()).toBe("Couldn't import: the settings file is larger than the 1 MiB limit");
    expect(read).not.toHaveBeenCalled();

    const small = new File(
      [JSON.stringify({ version: 1, preferences: { lineThickness: "thick" } })],
      "settings.json",
      { type: "application/json" },
    );
    Object.defineProperty(input, "files", { configurable: true, value: [small] });
    await act(async () => {
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(status()).toBe("Settings imported");
    expect(getAppPreferences().lineThickness).toBe("thick");
  });

  it("exports and restores the settings stored outside the preferences", async () => {
    const handlers = {
      onKeyboardAuthoringEnabledChange: vi.fn(),
      onConfirmMeasurementDeletionChange: vi.fn(),
      onConfirmValueDeletionChange: vi.fn(),
      onConfirmDimensionDeletionChange: vi.fn(),
      onConfirmScaleDeletionChange: vi.fn(),
      onRecoveredPlanStartupWorkspaceChange: vi.fn(),
    };
    renderSettings({
      theme: "dark",
      keyboardAuthoringEnabled: true,
      confirmMeasurementDeletion: false,
      confirmValueDeletion: false,
      confirmDimensionDeletion: true,
      confirmScaleDeletion: false,
      recoveredPlanStartupWorkspace: "takeoff",
      ...handlers,
    });
    await openSettings();
    const createObjectURL = vi.fn(() => "blob:settings");
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: createObjectURL });
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    const button = (label: string) =>
      Array.from(dialog().querySelectorAll("button")).find((b) => b.textContent === label)!;
    act(() => button("Export settings").click());
    const exportedBlob = (createObjectURL.mock.calls[0] as unknown as [Blob])[0];
    expect(JSON.parse(await exportedBlob.text()).extras).toEqual({
      appearance: "dark",
      keyboardAuthoring: true,
      confirmMeasurementDeletion: false,
      confirmValueDeletion: false,
      confirmDimensionDeletion: true,
      confirmScaleDeletion: false,
      recoveredPlanStartupWorkspace: "takeoff",
    });

    const input = dialog().querySelector<HTMLInputElement>('input[type="file"]')!;
    const importFile = async (contents: string) => {
      const file = new File([contents], "settings.json", { type: "application/json" });
      Object.defineProperty(file, "text", { value: () => Promise.resolve(contents) });
      Object.defineProperty(input, "files", { configurable: true, value: [file] });
      await act(async () => {
        input.dispatchEvent(new Event("change", { bubbles: true }));
      });
    };
    await importFile(JSON.stringify({ version: 1, preferences: {} }));
    for (const handler of Object.values(handlers)) expect(handler).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");

    await importFile(
      JSON.stringify({
        version: 1,
        preferences: {},
        extras: {
          appearance: "light",
          keyboardAuthoring: false,
          confirmMeasurementDeletion: true,
          confirmValueDeletion: "yes",
          confirmScaleDeletion: true,
          recoveredPlanStartupWorkspace: "classifications",
        },
      }),
    );
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("light");
    expect(handlers.onKeyboardAuthoringEnabledChange).toHaveBeenCalledWith(false);
    expect(handlers.onConfirmMeasurementDeletionChange).toHaveBeenCalledWith(true);
    expect(handlers.onConfirmScaleDeletionChange).toHaveBeenCalledWith(true);
    expect(handlers.onRecoveredPlanStartupWorkspaceChange).toHaveBeenCalledWith("takeoff");
    expect(handlers.onConfirmValueDeletionChange).not.toHaveBeenCalled();
    expect(handlers.onConfirmDimensionDeletionChange).not.toHaveBeenCalled();

    await importFile(
      JSON.stringify({
        version: 1,
        preferences: {},
        extras: { appearance: "sepia", recoveredPlanStartupWorkspace: "elsewhere" },
      }),
    );
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("light");
    expect(handlers.onRecoveredPlanStartupWorkspaceChange).toHaveBeenCalledTimes(1);
  });

  it("shows read-only storage usage with a fallback when the API is missing", async () => {
    Object.defineProperty(navigator, "storage", {
      configurable: true,
      value: {
        estimate: () => Promise.resolve({ usage: 5.25 * 1024 * 1024, quota: 2048 * 1024 * 1024 }),
      },
    });
    renderSettings();
    await openSettings();
    openTab("Performance");
    await act(async () => undefined);
    expect(dialog().textContent).toContain("Using 5.3 MiB of 2048 MiB");
    expect(
      Array.from(dialog().querySelectorAll("button")).some((b) =>
        /clear|delete/i.test(b.textContent ?? ""),
      ),
    ).toBe(false);

    Reflect.deleteProperty(navigator, "storage");
    openTab("Interface");
    openTab("Performance");
    await act(async () => undefined);
    expect(dialog().textContent).toContain("Not available in this browser");
  });
});
