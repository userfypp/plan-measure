/* @vitest-environment jsdom */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CurrentSession } from "../../types/domain";
import { createCsvExportSettingsPreset, normalizeCsvExportSettings } from "../../services/csv";
import { chooseSelectOption } from "../../components/ui/selectTestUtils";
import { ExportDialog } from "./ExportDialog";
import { stubDialogMethods } from "../../test/domTestUtils";

const mocks = vi.hoisted(() => ({
  buildTakeoffTables: vi.fn(),
  downloadTakeoff: vi.fn(),
  downloadCsvWithTakeoff: vi.fn(),
  downloadCsv: vi.fn(),
  downloadSpreadsheet: vi.fn(),
  downloadDataJson: vi.fn(),
  downloadClassificationAssignmentsCsv: vi.fn(),
  downloadCountItemsCsv: vi.fn(),
  setError: vi.fn(),
  updateSettings: vi.fn(),
}));

vi.mock("../../app/state", () => ({
  useAppState: () => ({ setError: mocks.setError }),
}));

vi.mock("../../app/sessionState", () => ({
  useSessionState: () => ({ updateSettings: mocks.updateSettings }),
}));

vi.mock("../../services/csv", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../services/csv")>();
  return {
    ...actual,
    downloadCsv: mocks.downloadCsv,
    downloadClassificationAssignmentsCsv: mocks.downloadClassificationAssignmentsCsv,
    downloadCountItemsCsv: mocks.downloadCountItemsCsv,
  };
});

vi.mock("../../services/spreadsheetExport", () => ({
  downloadSpreadsheet: mocks.downloadSpreadsheet,
}));
vi.mock("../../services/takeoffExport", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../services/takeoffExport")>();
  return {
    ...actual,
    buildTakeoffTables: mocks.buildTakeoffTables.mockImplementation(actual.buildTakeoffTables),
    downloadTakeoff: mocks.downloadTakeoff,
    downloadCsvWithTakeoff: mocks.downloadCsvWithTakeoff,
  };
});
vi.mock("../../services/dataJson", () => ({ downloadDataJson: mocks.downloadDataJson }));

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let restoreDialogMethods = () => {};

function sessionFixture(): CurrentSession {
  return {
    schemaVersion: 20,
    pdf: { name: "sample.pdf", size: 10, lastModified: 1 },
    pageCount: 1,
    currentPage: 1,
    pageLabelOverrides: {},
    pages: {
      1: {
        pageNumber: 1,
        calibrations: [],
        activeCalibrationId: null,
        nextCalibrationNumber: 1,
        measurements: [],
        nextMeasurementNumber: {
          line: 1,
          polyline: 1,
          polygon: 1,
          rectangle: 1,
          ellipse: 1,
          cloud: 1,
          count: 1,
        },
      },
    },
    settings: {
      displayUnit: "m",
      showLabels: true,
      showMeasurements: true,
      showCalibration: true,
      labelClassificationDimensionId: null,
      measureClouds: false,
      defaultMeasurementFilters: null,
      currency: null,
      csvExport: { columnOverrides: {} },
      measurementDecimalPlaces: 2,
      areaDisplay: "auto",
    },
    classificationCatalog: {
      dimensions: [
        {
          id: "trade",
          name: "Trade",
          archived: false,
          values: [{ id: "electrical", name: "Electrical", archived: false }],
        },
      ],
    },
    classificationRates: [],
  };
}

function renderDialog(
  session = sessionFixture(),
  annotatedPdfExporter: (() => Promise<void>) | null = vi.fn(async () => undefined),
) {
  const onClose = vi.fn();
  act(() => {
    root!.render(
      <ExportDialog
        session={session}
        pageLabels={["1"]}
        onExportAnnotatedPdf={annotatedPdfExporter ?? undefined}
        onReviewMeasurements={vi.fn()}
        onClose={onClose}
      />,
    );
  });
  return { onClose, session, annotatedPdfExporter };
}

function dialog(): HTMLDialogElement {
  const element = document.querySelector<HTMLDialogElement>('[role="dialog"]');
  if (!element) throw new Error("Export dialog was not rendered.");
  return element;
}

const SELECT_LABELS = {
  "export-format": {
    aria: "Format",
    options: {
      csv: "CSV",
      xlsx: "Excel workbook (.xlsx)",
      ods: "OpenDocument spreadsheet (.ods)",
      json: "JSON data",
      "annotated-pdf": "Annotated PDF",
    } as Record<string, string>,
  },
  "csv-data": {
    aria: "Data",
    options: {
      measurements: "Measurements",
      "classification-assignments": "Classification assignments",
      "count-items": "Count items",
      takeoff: "Takeoff summary",
    } as Record<string, string>,
  },
};

function select(name: "export-format" | "csv-data"): HTMLButtonElement {
  const element = dialog().querySelector<HTMLButtonElement>(
    `button[data-select-trigger][aria-label="${SELECT_LABELS[name].aria}"]`,
  );
  if (!element) throw new Error(`Select ${name} was not rendered.`);
  return element;
}

function selectedLabel(name: "export-format" | "csv-data"): string {
  return select(name).textContent ?? "";
}

function choose(name: "export-format" | "csv-data", value: string) {
  chooseSelectOption(select(name), SELECT_LABELS[name].options[value]!);
}

function button(label: string): HTMLButtonElement | undefined {
  return Array.from(dialog().querySelectorAll<HTMLButtonElement>("button")).find(
    (candidate) => candidate.textContent?.trim() === label,
  );
}

function selectClassificationAssignments() {
  choose("csv-data", "classification-assignments");
}

beforeEach(() => {
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  restoreDialogMethods = stubDialogMethods();
  mocks.buildTakeoffTables.mockClear();
  mocks.downloadTakeoff.mockReset().mockResolvedValue(undefined);
  mocks.downloadCsvWithTakeoff.mockReset().mockResolvedValue(undefined);
  mocks.downloadCsv.mockReset();
  mocks.downloadSpreadsheet.mockReset().mockResolvedValue(undefined);
  mocks.downloadDataJson.mockReset();
  mocks.downloadClassificationAssignmentsCsv.mockReset();
  mocks.setError.mockReset();
  mocks.updateSettings.mockReset();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  if (root) act(() => root?.unmount());
  restoreDialogMethods();
  container?.remove();
  document.querySelectorAll('[role="dialog"]').forEach((element) => element.remove());
  root = null;
  container = null;
});

describe("ExportDialog", () => {
  it("shows accessible format explanations only for JSON and annotated PDF", () => {
    renderDialog();
    for (const format of ["csv", "xlsx", "ods", "json", "annotated-pdf", "csv"]) {
      choose("export-format", format);
      const id = select("export-format").getAttribute("aria-describedby");
      if (format === "json" || format === "annotated-pdf") {
        expect(id).toBeTruthy();
        expect(dialog().getAttribute("aria-describedby")).toBe(id);
        const explanation = document.getElementById(id!)!;
        expect(explanation.textContent).toContain(
          format === "json" ? "Does not include the PDF" : "Hidden measurements are excluded",
        );
      } else {
        expect(id).toBeNull();
        expect(dialog().getAttribute("aria-describedby")).toBeNull();
        expect(dialog().querySelector("p")).toBeNull();
      }
    }
  });

  it("explains the confusing settings with keyboard-reachable help tips", () => {
    renderDialog(measuredFixture());
    const tips = () =>
      Array.from(dialog().querySelectorAll<HTMLButtonElement>("button[aria-label^='About ']")).map(
        (tip) => tip.getAttribute("aria-label"),
      );
    expect(tips()).toEqual([
      "About Format",
      "About Data",
      "About columns",
      "About Takeoff summaries",
      "About Quantities",
      "About By classification",
    ]);
    for (const tip of dialog().querySelectorAll<HTMLButtonElement>(
      "button[aria-label^='About ']",
    )) {
      const help = document.getElementById(tip.getAttribute("aria-describedby")!);
      expect(help?.textContent?.length).toBeGreaterThan(20);
    }
    choose("csv-data", "takeoff");
    checkSummary("Project totals");
    expect(tips()).toEqual([
      "About Format",
      "About Data",
      "About Takeoff summaries",
      "About Quantities",
      "About By classification",
    ]);
  });

  it("defaults to CSV measurements with labeled selectors and compact column groups", () => {
    renderDialog();

    expect(dialog().getAttribute("aria-labelledby")).toBeTruthy();
    expect(dialog().textContent).toContain("Export");
    expect(selectedLabel("export-format")).toContain(SELECT_LABELS["export-format"].options["csv"]);
    expect(select("export-format").getAttribute("aria-label")).toBe("Format");
    expect(dialog().querySelector(`label[for="${select("export-format").id}"]`)).toBeNull();
    expect(selectedLabel("csv-data")).toContain(SELECT_LABELS["csv-data"].options["measurements"]);
    expect(select("csv-data").getAttribute("aria-label")).toBe("Data");
    expect(dialog().querySelector(`label[for="${select("csv-data").id}"]`)).toBeNull();
    expect(dialog().querySelector("details")).toBeNull();
    expect(dialog().querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe(
      "Measurements",
    );
    expect(button("Defaults")).toBeDefined();
    expect(button("All columns")).toBeDefined();
    expect(button("Required only")).toBeDefined();
    expect(dialog().textContent).toContain("Measurement name");
  });

  it("switches column groups with the keyboard without losing the selected columns", () => {
    renderDialog();
    const tabs = Array.from(dialog().querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    const panels = Array.from(dialog().querySelectorAll<HTMLDivElement>('[role="tabpanel"]'));
    expect(panels.map((panel) => panel.hidden)).toEqual([false, true, true]);
    act(() => {
      tabs[0]!.focus();
      tabs[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    });
    expect(document.activeElement).toBe(tabs[2]);
    expect(tabs[2]!.getAttribute("aria-selected")).toBe("true");
    expect(panels.map((panel) => panel.hidden)).toEqual([true, true, false]);
    act(() =>
      tabs[2]!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })),
    );
    expect(document.activeElement).toBe(tabs[0]);
    expect(panels[0]!.hidden).toBe(false);
    expect(button("Export CSV")).toBeDefined();
  });

  it("keeps presets as actions and applies them to the measurement column draft", () => {
    renderDialog();
    const measurementName = Array.from(
      dialog().querySelectorAll<HTMLInputElement>('input[type="checkbox"]'),
    ).find((input) => input.parentElement?.textContent?.includes("Measurement name"));
    const referenceDistance = Array.from(
      dialog().querySelectorAll<HTMLInputElement>('input[type="checkbox"]'),
    ).find((input) => input.parentElement?.textContent?.includes("Reference distance (mm)"));
    if (!measurementName || !referenceDistance)
      throw new Error("Expected CSV columns were not rendered.");

    expect(measurementName.checked).toBe(true);
    expect(referenceDistance.checked).toBe(false);

    act(() => button("All columns")!.click());
    expect(referenceDistance.checked).toBe(true);

    act(() => button("Required only")!.click());
    expect(measurementName.checked).toBe(false);

    act(() => button("Defaults")!.click());
    expect(measurementName.checked).toBe(true);
    expect(referenceDistance.checked).toBe(false);
  });

  it("groups the presets with a live count of the selected columns", () => {
    renderDialog();
    const columns = dialog().querySelector<HTMLElement>('[aria-label="Measurement columns"]')!;
    const presets = columns.querySelector<HTMLElement>(
      '[role="group"][aria-label="Column presets"]',
    );
    expect(Array.from(presets!.querySelectorAll("button"), (item) => item.textContent)).toEqual([
      "Defaults",
      "All columns",
      "Required only",
    ]);
    const checked = () => columns.querySelectorAll('input[type="checkbox"]:checked').length;
    const count = () => {
      const label = Array.from(columns.querySelectorAll("span"), (item) => item.textContent).find(
        (text) => /^\d+ selected$/.test(text ?? ""),
      );
      return Number(label?.split(" ")[0]);
    };

    const defaults = count();
    expect(defaults).toBe(checked());
    act(() => button("All columns")!.click());
    expect(count()).toBe(checked());
    expect(count()).toBeGreaterThan(defaults);
    act(() => button("Required only")!.click());
    expect(count()).toBe(checked());
    expect(columns.querySelectorAll('input[type="checkbox"]:checked:not(:disabled)')).toHaveLength(
      0,
    );
  });

  it("marks required columns with a text note on a locked, checked option", () => {
    renderDialog();
    const options = Array.from(
      dialog().querySelectorAll<HTMLLabelElement>('[aria-label="Measurement columns"] label'),
    );
    const locked = options.filter((option) => option.querySelector("input")!.disabled);

    expect(locked.length).toBeGreaterThan(0);
    for (const option of locked) {
      expect(option.querySelector("input")!.checked).toBe(true);
      expect(option.textContent).toMatch(/Required$/);
    }
    for (const option of options.filter((item) => !locked.includes(item))) {
      expect(option.textContent).not.toContain("Required");
    }
  });

  it("wires each column tab to its labelled panel and shows the one that is clicked", () => {
    renderDialog();
    const tablist = dialog().querySelector('[role="tablist"]')!;
    const tabs = Array.from(tablist.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    expect(tablist.getAttribute("aria-label")).toBe("Column groups");
    expect(tabs.map((tab) => tab.textContent)).toEqual([
      "Measurements",
      "Classifications",
      "Technical data",
    ]);
    const panels = tabs.map((tab) => document.getElementById(tab.getAttribute("aria-controls")!)!);
    tabs.forEach((tab, index) => {
      expect(panels[index]!.getAttribute("role")).toBe("tabpanel");
      expect(panels[index]!.getAttribute("aria-labelledby")).toBe(tab.id);
    });

    act(() => tabs[1]!.click());
    expect(tabs.map((tab) => tab.getAttribute("aria-selected"))).toEqual([
      "false",
      "true",
      "false",
    ]);
    expect(tabs.map((tab) => tab.tabIndex)).toEqual([-1, 0, -1]);
    expect(panels.map((panel) => panel.hidden)).toEqual([true, false, true]);
  });

  it.each(["csv", "xlsx", "ods", "json"])(
    "keeps every %s summary choice in one Takeoff summaries section after the columns",
    (format) => {
      renderDialog();
      choose("export-format", format);
      const sections = Array.from(dialog().querySelectorAll("section")).filter(
        (section) =>
          section.querySelector(":scope > div > h3")?.textContent === "Takeoff summaries",
      );
      expect(sections).toHaveLength(1);
      const summaries = sections[0]!;

      expect(summaries.getAttribute("aria-labelledby")).toBe(summaries.querySelector("h3")!.id);
      expect(
        summaries.querySelector('[role="group"][aria-label="Takeoff breakdowns"]')?.textContent,
      ).toMatch(/Project totals.*By page.*By type/);
      expect(
        summaries.querySelector('[role="group"][aria-label="Takeoff classifications"]')
          ?.textContent,
      ).toContain("Trade");
      const columns = dialog().querySelector('[aria-label="Measurement columns"]');
      if (format === "json") {
        expect(columns).toBeNull();
      } else {
        expect(columns!.compareDocumentPosition(summaries)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      }
    },
  );

  it("offers no summary section for the annotated PDF", () => {
    renderDialog();
    choose("export-format", "annotated-pdf");
    expect(
      Array.from(dialog().querySelectorAll("h3")).some(
        (heading) => heading.textContent === "Takeoff summaries",
      ),
    ).toBe(false);
  });

  it("keeps everyday scale fields in Scale and groups optional audit fields in the Technical data tab", () => {
    renderDialog();
    const headings = Array.from(dialog().querySelectorAll<HTMLHeadingElement>("h3"));
    const scale = headings.find((heading) => heading.textContent === "Scale")?.closest("section");
    const additional = Array.from(dialog().querySelectorAll('[role="tabpanel"]')).find((panel) =>
      panel.id.endsWith("-additional"),
    );
    expect(additional?.hasAttribute("hidden")).toBe(true);

    expect(scale?.textContent).toContain("Scale ID");
    expect(scale?.textContent).toContain("Scale name");
    expect(scale?.textContent).toContain("Scale mode");
    expect(scale?.textContent).not.toContain("Reference distance (mm)");
    expect(additional?.textContent).toContain("Reference distance (mm)");
    expect(additional?.textContent).toContain("PDF name");
    expect(additional?.textContent).toContain("Ratio denominator");
  });

  it("switches to Classification assignments and hides measurement presets and columns", () => {
    renderDialog();
    const classificationSelect = select("csv-data");

    act(() => classificationSelect.focus());
    expect(document.activeElement).toBe(classificationSelect);
    selectClassificationAssignments();

    expect(selectedLabel("csv-data")).toBe("Classification assignments");
    expect(button("Defaults")).toBeUndefined();
    expect(button("All columns")).toBeUndefined();
    expect(button("Required only")).toBeUndefined();
    expect(dialog().textContent).not.toContain("Measurement name");
    expect(dialog().querySelector('[role="tablist"]')).toBeNull();
  });

  it("uses the Measurements exporter and persists the normalized measurement draft", () => {
    const { onClose, session } = renderDialog();

    act(() => button("Export CSV")!.click());

    expect(mocks.downloadCsv).toHaveBeenCalledWith(session, ["1"], { columnOverrides: {} });
    expect(mocks.downloadClassificationAssignmentsCsv).not.toHaveBeenCalled();
    expect(mocks.updateSettings).toHaveBeenCalledWith({ csvExport: { columnOverrides: {} } });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("uses the Classification assignments exporter without persisting edited measurement CSV settings", () => {
    const { onClose, session } = renderDialog();
    const measurementName = Array.from(
      dialog().querySelectorAll<HTMLInputElement>('input[type="checkbox"]'),
    ).find((input) => input.parentElement?.textContent?.includes("Measurement name"));
    if (!measurementName) throw new Error("Measurement name checkbox was not rendered.");

    act(() => measurementName.click());
    selectClassificationAssignments();
    act(() => button("Export CSV")!.click());

    expect(mocks.downloadClassificationAssignmentsCsv).toHaveBeenCalledWith(session, ["1"]);
    expect(mocks.downloadCsv).not.toHaveBeenCalled();
    expect(mocks.updateSettings).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("switches to annotated PDF with focused export guidance and no CSV-only controls", () => {
    renderDialog();

    choose("export-format", "annotated-pdf");

    expect(selectedLabel("export-format")).toContain(
      SELECT_LABELS["export-format"].options["annotated-pdf"],
    );
    expect(dialog().querySelector('button[aria-label="Data"]')).toBeNull();
    expect(button("Defaults")).toBeUndefined();
    expect(dialog().querySelector('[role="tablist"]')).toBeNull();
    expect(button("Export PDF")).toBeDefined();
  });

  it("waits for annotated PDF generation, prevents duplicate actions, and closes after success", async () => {
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const exporter = vi.fn(() => pending);
    const { onClose } = renderDialog(sessionFixture(), exporter);
    choose("export-format", "annotated-pdf");

    act(() => button("Export PDF")!.click());

    expect(exporter).toHaveBeenCalledOnce();
    expect(button("Exporting…")?.disabled).toBe(true);
    expect(button("Cancel")?.disabled).toBe(true);
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => {
      release();
      await pending;
    });

    expect(onClose).toHaveBeenCalledOnce();
    expect(mocks.downloadCsv).not.toHaveBeenCalled();
    expect(mocks.updateSettings).not.toHaveBeenCalled();
  });

  it("reports an annotated PDF export failure and closes the dialog", async () => {
    const exporter = vi.fn(async () => {
      throw new Error("Could not write annotated PDF.");
    });
    const { onClose } = renderDialog(sessionFixture(), exporter);
    choose("export-format", "annotated-pdf");

    await act(async () => {
      button("Export PDF")!.click();
      await Promise.resolve();
    });

    expect(mocks.setError).toHaveBeenCalledWith("Could not write annotated PDF.");
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("disables annotated PDF export until the source PDF runtime is available", () => {
    renderDialog(sessionFixture(), null);

    act(() => select("export-format").click());
    const items = Array.from(document.body.querySelectorAll<HTMLElement>('[role="menuitemradio"]'));
    const disabledOf = (label: string) =>
      items.find((item) => item.textContent === label)?.getAttribute("aria-disabled") === "true";
    expect(disabledOf("Annotated PDF")).toBe(true);
    expect(disabledOf("CSV")).toBe(false);
    act(() => select("export-format").click());
  });

  it("returns to CSV Measurements when the dialog is closed and opened again", () => {
    renderDialog();
    selectClassificationAssignments();
    choose("export-format", "annotated-pdf");
    expect(selectedLabel("export-format")).toContain(
      SELECT_LABELS["export-format"].options["annotated-pdf"],
    );

    act(() => root!.render(null));
    renderDialog();

    expect(selectedLabel("export-format")).toContain(SELECT_LABELS["export-format"].options["csv"]);
    expect(selectedLabel("csv-data")).toContain(SELECT_LABELS["csv-data"].options["measurements"]);
  });
  it.each(["xlsx", "ods"])(
    "exports %s with both datasets and the selected measurement columns",
    async (format) => {
      const { session, onClose } = renderDialog();
      act(() => button("Required only")!.click());
      choose("csv-data", "classification-assignments");
      choose("export-format", format);
      expect(selectedLabel("csv-data")).toContain(
        SELECT_LABELS["csv-data"].options["measurements"],
      );
      expect(dialog().querySelector('[role="tablist"]')).not.toBeNull();
      await act(async () => button(`Export ${format.toUpperCase()}`)!.click());
      const requiredOnly = createCsvExportSettingsPreset(session, "required-only");
      expect(requiredOnly).not.toEqual(session.settings.csvExport);
      expect(mocks.downloadSpreadsheet).toHaveBeenCalledWith(format, session, ["1"], requiredOnly);
      expect(mocks.updateSettings).toHaveBeenCalledExactlyOnceWith({
        csvExport: normalizeCsvExportSettings(session, requiredOnly),
      });
      expect(mocks.downloadClassificationAssignmentsCsv).not.toHaveBeenCalled();
      expect(onClose).toHaveBeenCalledOnce();
    },
  );

  it("exports complete JSON without column controls or persisting a tabular draft", () => {
    const { session, onClose } = renderDialog();
    act(() => button("Required only")!.click());
    choose("export-format", "json");
    expect(dialog().querySelector("details")).toBeNull();
    expect(dialog().querySelector('button[aria-label="Data"]')).toBeNull();
    act(() => button("Export JSON")!.click());
    expect(mocks.downloadDataJson).toHaveBeenCalledWith(session, ["1"]);
    expect(mocks.updateSettings).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("retains the column draft across format and dataset changes", () => {
    renderDialog();
    act(() => button("Required only")!.click());
    choose("export-format", "json");
    choose("export-format", "ods");
    const name = Array.from(
      dialog().querySelectorAll<HTMLInputElement>('input[type="checkbox"]'),
    ).find((input) => input.parentElement?.textContent?.includes("Measurement name"));
    expect(name?.checked).toBe(false);
    choose("export-format", "csv");
    choose("csv-data", "classification-assignments");
    choose("csv-data", "measurements");
    expect(
      Array.from(dialog().querySelectorAll<HTMLInputElement>('input[type="checkbox"]')).find(
        (input) => input.parentElement?.textContent?.includes("Measurement name"),
      )?.checked,
    ).toBe(false);
  });

  it("locks all controls and prevents duplicate spreadsheet exports until generation completes", async () => {
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    mocks.downloadSpreadsheet.mockReturnValue(pending);
    const { onClose } = renderDialog();
    choose("export-format", "xlsx");
    act(() => button("Export XLSX")!.click());
    expect(select("export-format").matches(":disabled")).toBe(true);
    expect(button("All columns")?.matches(":disabled")).toBe(true);
    expect(button("Cancel")?.disabled).toBe(true);
    act(() =>
      dialog()
        .querySelector("form")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
    );
    act(() =>
      dialog().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })),
    );
    expect(onClose).not.toHaveBeenCalled();
    expect(mocks.downloadSpreadsheet).toHaveBeenCalledOnce();
    await act(async () => {
      release();
      await pending;
    });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it.each(["xlsx", "ods", "json"])(
    "reports %s failure without saving column settings",
    async (format) => {
      const error = new Error("Cannot export this data.");
      mocks.downloadSpreadsheet.mockRejectedValue(error);
      mocks.downloadDataJson.mockImplementation(() => {
        throw error;
      });
      const { onClose } = renderDialog();
      choose("export-format", format);
      await act(async () => button(`Export ${format.toUpperCase()}`)!.click());
      expect(mocks.setError).toHaveBeenCalledWith(error.message);
      expect(mocks.updateSettings).not.toHaveBeenCalled();
      expect(onClose).toHaveBeenCalledOnce();
    },
  );
});

function measuredFixture() {
  const session = sessionFixture();
  session.pages[1]!.measurements = [
    {
      id: "missing",
      name: "Missing scale",
      type: "line",
      calibrationId: "missing",
      points: [
        { x: 0, y: 0 },
        { x: 1, y: 0 },
      ],
      classificationValueIds: [],
      visible: false,
    },
  ];
  return session;
}
describe("Takeoff summary export dialog", () => {
  it("uses the displayed snapshot across tabular formats and does not compute it again at submit", async () => {
    const { session } = renderDialog(measuredFixture());
    choose("csv-data", "takeoff");
    checkSummary("Project totals");
    expect(mocks.buildTakeoffTables).toHaveBeenCalledTimes(1);
    const prepared = mocks.buildTakeoffTables.mock.results[0]!.value;
    choose("export-format", "xlsx");
    choose("export-format", "ods");
    expect(mocks.buildTakeoffTables).toHaveBeenCalledTimes(1);
    await act(async () => button("Export ODS")!.click());
    expect(mocks.downloadTakeoff).toHaveBeenCalledWith(
      "ods",
      session,
      { includeProjectTotals: true, breakdowns: [], classificationDimensionIds: [] },
      ["1"],
      prepared,
    );
    expect(mocks.buildTakeoffTables).toHaveBeenCalledTimes(1);
  });

  it("recalculates the prepared tables before download after the plan changes", async () => {
    const { session } = renderDialog(measuredFixture());
    choose("csv-data", "takeoff");
    checkSummary("Project totals");
    const previous = mocks.buildTakeoffTables.mock.results[0]!.value;

    const updated = structuredClone(session);
    updated.pages[1]!.calibrations.push({
      id: "missing",
      name: "Repaired scale",
      mode: "uniform",
      start: { x: 0, y: 0 },
      end: { x: 1, y: 0 },
      referenceDistanceMm: 10,
    });
    renderDialog(updated);
    expect(mocks.buildTakeoffTables).toHaveBeenCalledTimes(2);
    const prepared = mocks.buildTakeoffTables.mock.results[1]!.value;
    expect(prepared).not.toEqual(previous);

    await act(async () => button("Export CSV")!.click());
    expect(mocks.downloadTakeoff).toHaveBeenCalledWith(
      "csv",
      updated,
      { includeProjectTotals: true, breakdowns: [], classificationDimensionIds: [] },
      ["1"],
      prepared,
    );
  });

  it.each(["csv", "xlsx", "ods"])(
    "exports %s totals without measurement columns or saving column preferences",
    async (format) => {
      const { session, onClose } = renderDialog(measuredFixture());
      choose("csv-data", "takeoff");
      choose("export-format", format);
      checkSummary("Project totals");
      expect(dialog().querySelector('[aria-label="Measurement columns"]')).toBeNull();
      expect(dialog().textContent).toContain("All pages · Includes hidden");
      expect(dialog().querySelector('[role="status"]')?.textContent).toContain(
        "1 measurement excluded",
      );
      await act(async () => button(`Export ${format.toUpperCase()}`)!.click());
      expect(mocks.downloadTakeoff).toHaveBeenCalledWith(
        format,
        session,
        {
          includeProjectTotals: true,
          breakdowns: [],
          classificationDimensionIds: [],
        },
        ["1"],
        expect.objectContaining({ project: expect.anything(), breakdowns: expect.any(Array) }),
      );
      expect(mocks.updateSettings).not.toHaveBeenCalled();
      expect(onClose).toHaveBeenCalledOnce();
    },
  );
  it("exports multiple selected breakdowns and retains them after a failure", async () => {
    const { onClose } = renderDialog(measuredFixture());
    choose("csv-data", "takeoff");
    checkSummary("By page");
    checkSummary("By type");
    checkSummary("Trade");
    mocks.downloadTakeoff.mockRejectedValueOnce(new Error("Cannot write this file."));
    await act(async () => button("Export CSV")!.click());
    expect(onClose).not.toHaveBeenCalled();
    expect(mocks.downloadTakeoff).toHaveBeenCalledWith(
      "csv",
      expect.anything(),
      {
        includeProjectTotals: false,
        breakdowns: ["page", "type"],
        classificationDimensionIds: ["trade"],
      },
      ["1"],
      expect.objectContaining({ project: expect.anything(), breakdowns: expect.any(Array) }),
    );
    expect(mocks.setError).not.toHaveBeenCalled();
    expect(dialog().querySelector('[role="alert"]')?.textContent).toBe("Cannot write this file.");
    await act(async () => button("Export CSV")!.click());
    expect(onClose).toHaveBeenCalledOnce();
  });
  it("blocks empty summaries and summaries during an uncommitted edit", () => {
    renderDialog();
    choose("csv-data", "takeoff");
    expect(button("Export CSV")!.disabled).toBe(true);
    act(() =>
      root!.render(
        <ExportDialog
          session={measuredFixture()}
          pageLabels={null}
          summaryBlocked
          onClose={vi.fn()}
        />,
      ),
    );
    expect(button("Export CSV")!.disabled).toBe(true);
    checkSummary("Project totals");
    expect(dialog().querySelector('[role="alert"]')?.textContent).toContain("Finish or cancel");
    checkSummary("Project totals");
    choose("csv-data", "measurements");
    expect(button("Export CSV")!.disabled).toBe(false);
  });
  it("prevents duplicate summary exports while the snapshot is being written", async () => {
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    mocks.downloadTakeoff.mockReturnValue(pending);
    const { onClose } = renderDialog(measuredFixture());
    choose("csv-data", "takeoff");
    choose("export-format", "xlsx");
    checkSummary("Project totals");
    act(() => button("Export XLSX")!.click());
    act(() =>
      dialog()
        .querySelector("form")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
    );
    expect(mocks.downloadTakeoff).toHaveBeenCalledOnce();
    expect(select("csv-data").matches(":disabled")).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => {
      release();
      await pending;
    });
    expect(onClose).toHaveBeenCalledOnce();
  });
});

function checkSummary(text: string) {
  const label = Array.from(dialog().querySelectorAll("label")).find(
    (label) => label.textContent?.trim() === text,
  );
  if (!label) throw new Error(`Missing summary option ${text}`);
  act(() => label.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
}

describe("Combined Takeoff exports", () => {
  it.each(["xlsx", "ods"])("adds selected summaries to the normal %s export", async (format) => {
    const { session, onClose } = renderDialog(measuredFixture());
    choose("export-format", format);
    checkSummary("Project totals");
    checkSummary("By page");
    checkSummary("By type");
    act(() => button("Classifications")!.click());
    checkSummary("Trade");
    act(() => button("Technical data")!.click());
    expect(dialog().textContent).toContain("excluded counts and quantity statuses");
    await act(async () => button(`Export ${format.toUpperCase()}`)!.click());
    expect(mocks.downloadSpreadsheet).toHaveBeenCalledWith(
      format,
      session,
      ["1"],
      expect.anything(),
      [
        ["Project totals", expect.anything()],
        ["By page", expect.anything()],
        ["By type", expect.anything()],
        ["By classification 1", expect.anything()],
      ],
    );
    expect(mocks.downloadTakeoff).not.toHaveBeenCalled();
    expect(mocks.updateSettings).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
  });
  it("includes optional Takeoff in JSON and bundles separate CSV files on request", async () => {
    const session = measuredFixture();
    renderDialog(session);
    choose("export-format", "json");
    checkSummary("Project totals");
    checkSummary("By page");
    checkSummary("Trade");
    expect(dialog().textContent).toContain("mm / mm²");
    await act(async () => button("Export JSON")!.click());
    expect(mocks.downloadDataJson).toHaveBeenCalledWith(
      session,
      ["1"],
      { includeProjectTotals: true, breakdowns: ["page"], classificationDimensionIds: ["trade"] },
      expect.objectContaining({ projectTotals: expect.anything(), breakdowns: expect.any(Array) }),
    );
    choose("export-format", "csv");
    expect(dialog().textContent).toContain("Project totals");
    expect(dialog().textContent).toContain("ZIP with separate CSV files");
    await act(async () => button("Export ZIP")!.click());
    expect(mocks.downloadCsvWithTakeoff).toHaveBeenCalledWith(
      session,
      { includeProjectTotals: true, breakdowns: ["page"], classificationDimensionIds: ["trade"] },
      ["1"],
      expect.anything(),
      "measurements",
      expect.objectContaining({ project: expect.anything(), breakdowns: expect.any(Array) }),
    );
    expect(mocks.downloadCsv).not.toHaveBeenCalled();
    expect(mocks.downloadTakeoff).not.toHaveBeenCalled();
  });
  it("warns in JSON when an overflowing price makes the cost unavailable", () => {
    const session = sessionFixture();
    session.pages[1]!.calibrations = [
      {
        id: "scale",
        name: "Scale",
        mode: "uniform",
        start: { x: 0, y: 0 },
        end: { x: 10, y: 0 },
        referenceDistanceMm: 10,
      },
    ];
    session.pages[1]!.activeCalibrationId = "scale";
    session.pages[1]!.measurements = [
      {
        id: "priced-area",
        name: "Priced area",
        type: "polygon",
        calibrationId: "scale",
        points: [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
          { x: 100, y: 10 },
          { x: 0, y: 10 },
        ],
        classificationValueIds: ["electrical"],
        visible: true,
      },
    ];
    session.classificationRates = [
      {
        valueId: "electrical",
        derivation: null,
        price: { amount: 1e308, basis: "area", unit: "mm²" },
      },
    ];
    renderDialog(session);
    choose("export-format", "json");
    checkSummary("Project totals");
    expect(dialog().querySelector('[role="status"]')?.textContent).toContain(
      "Non-calculable totals are identified in the summary.",
    );
  });
  it("blocks each selected summary during an uncommitted edit and enables raw export only when none remain", () => {
    const session = measuredFixture();
    act(() =>
      root!.render(
        <ExportDialog session={session} pageLabels={null} summaryBlocked onClose={vi.fn()} />,
      ),
    );
    choose("export-format", "xlsx");
    checkSummary("Project totals");
    checkSummary("By type");
    expect(button("Export XLSX")!.disabled).toBe(true);
    checkSummary("Project totals");
    expect(button("Export XLSX")!.disabled).toBe(true);
    checkSummary("By type");
    expect(button("Export XLSX")!.disabled).toBe(false);
    checkSummary("By type");
    const label = Array.from(dialog().querySelectorAll("label")).find(
      (label) => label.textContent?.trim() === "By type",
    )!;
    expect(label.querySelector<HTMLInputElement>("input")!.checked).toBe(true);
  });
});

describe("CSV summary bundles", () => {
  it("exports a measurement CSV bundle using the selected breakdowns", async () => {
    const { session, onClose } = renderDialog(measuredFixture());
    checkSummary("Project totals");
    checkSummary("By page");
    await act(async () => button("Export ZIP")!.click());
    expect(mocks.downloadCsvWithTakeoff).toHaveBeenCalledWith(
      session,
      { includeProjectTotals: true, breakdowns: ["page"], classificationDimensionIds: [] },
      ["1"],
      expect.anything(),
      "measurements",
      expect.objectContaining({ project: expect.anything(), breakdowns: expect.any(Array) }),
    );
    expect(mocks.updateSettings).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
  });
  it("exports classification assignments with summaries without changing measurement column preferences", async () => {
    const { session } = renderDialog(measuredFixture());
    choose("csv-data", "classification-assignments");
    checkSummary("Project totals");
    checkSummary("Trade");
    await act(async () => button("Export ZIP")!.click());
    expect(mocks.downloadCsvWithTakeoff).toHaveBeenCalledWith(
      session,
      { includeProjectTotals: true, breakdowns: [], classificationDimensionIds: ["trade"] },
      ["1"],
      expect.anything(),
      "classification-assignments",
      expect.objectContaining({ project: expect.anything(), breakdowns: expect.any(Array) }),
    );
    expect(mocks.updateSettings).not.toHaveBeenCalled();
  });

  it("offers and exports Count items as CSV when counts exist", async () => {
    const session = measuredFixture();
    session.pages[1]!.measurements.push({
      id: "count-1",
      name: "Doors",
      type: "count",
      calibrationId: null,
      points: [{ x: 10, y: 20 }],
      itemNames: ["Entry"],
      classificationValueIds: [],
      visible: true,
    });
    renderDialog(session);
    choose("csv-data", "count-items");
    await act(async () => button("Export CSV")!.click());
    expect(mocks.downloadCountItemsCsv).toHaveBeenCalledWith(session, ["1"]);
  });
});

it("does not link an unrelated failure even when its text looks like a repair message", async () => {
  const { onClose } = renderDialog();
  const message = "Repair the invalid Line on page 1 before exporting.";
  mocks.downloadCsv.mockImplementationOnce(() => {
    throw new Error(message);
  });
  await act(async () => button("Export CSV")!.click());
  expect(mocks.setError).toHaveBeenCalledWith(message);
  expect(onClose).toHaveBeenCalledOnce();
  expect(button("Review measurements")).toBeUndefined();
});

it("retains CSV bundle controls and preferences after a failed export", async () => {
  const { onClose } = renderDialog(measuredFixture());
  checkSummary("Project totals");
  checkSummary("By type");
  mocks.downloadCsvWithTakeoff.mockRejectedValueOnce(new Error("Bundle failed."));
  await act(async () => button("Export ZIP")!.click());
  expect(onClose).not.toHaveBeenCalled();
  expect(mocks.updateSettings).not.toHaveBeenCalled();
  expect(dialog().querySelector('[role="alert"]')?.textContent).toBe("Bundle failed.");
  await act(async () => button("Export ZIP")!.click());
  expect(onClose).toHaveBeenCalledOnce();
  expect(mocks.updateSettings).toHaveBeenCalledOnce();
});
