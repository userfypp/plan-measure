import { useId, useMemo, useRef, useState, type FormEvent } from "react";
import { Badge, Button, Dialog, HelpTip, Select } from "../../components/ui";
import { useAppState } from "../../app/state";
import { useSessionState } from "../../app/sessionState";
import type { CsvExportSettings, CurrentSession } from "../../types/domain";
import {
  createCsvExportSettingsPreset,
  downloadClassificationAssignmentsCsv,
  downloadCountItemsCsv,
  downloadCsv,
  downloadCsvInBatches,
  getCsvColumnDescriptors,
  hasCountMeasurements,
  InvalidMeasurementsError,
  normalizeCsvExportSettings,
  setCsvColumnEnabled,
  type CsvColumnDescriptor,
  type CsvColumnSection,
  type CsvExportPreset,
} from "../../services/csv";
import { downloadDataJson } from "../../services/dataJson";
import { downloadSpreadsheet } from "../../services/spreadsheetExport";
import { buildTakeoffSummary } from "../../services/takeoffSummary";
import {
  buildTakeoffTables,
  downloadCsvWithTakeoff,
  downloadTakeoff,
} from "../../services/takeoffExport";
import type { TakeoffSelection } from "../measurements/measurementTotals";
import styles from "./ExportDialog.module.css";

export interface ExportDialogProps {
  session: CurrentSession;
  pageLabels: readonly string[] | null;
  onExportAnnotatedPdf?: () => Promise<void>;
  summaryBlocked?: boolean;
  onReviewMeasurements?: () => void;
  onClose: () => void;
}

const SECTION_TITLES: Record<CsvColumnSection, string> = {
  measurement: "Measurement",
  values: "Values",
  scale: "Scale",
  additional: "Additional data",
  classification: "Classifications",
};

const PRIMARY_SECTION_ORDER: readonly CsvColumnSection[] = ["measurement", "values", "scale"];

type ExportFormat = "csv" | "xlsx" | "ods" | "json" | "annotated-pdf";

const FORMAT_LABELS: Record<ExportFormat, string> = {
  csv: "CSV",
  xlsx: "Excel workbook (.xlsx)",
  ods: "OpenDocument spreadsheet (.ods)",
  json: "JSON data",
  "annotated-pdf": "Annotated PDF",
};
const EXPORT_LABELS: Record<ExportFormat, string> = {
  csv: "Export CSV",
  xlsx: "Export XLSX",
  ods: "Export ODS",
  json: "Export JSON",
  "annotated-pdf": "Export PDF",
};
type CsvDataset = "measurements" | "classification-assignments" | "count-items" | "takeoff";

const HELP = {
  format:
    "CSV, Excel and OpenDocument export tables for spreadsheets. JSON keeps all the data for other tools. Annotated PDF draws the visible measurements on the original plan.",
  data: "Measurements: one row per measurement. Classification assignments and Count items: separate CSV tables linked by measurement ID. Takeoff summary: quantity totals instead of measurement rows.",
  columns:
    "Choose the columns of the measurement table. Required columns identify each row and its units, so they cannot be turned off.",
  summaries:
    "Adds quantity totals for all pages, hidden measurements included. CSV writes each summary as a separate file in a ZIP, workbooks add sheets, and JSON adds a summary section.",
  quantities: "Totals for the whole project, or grouped by page or by measurement type.",
  classifications: "Totals grouped by the values of each selected classification dimension.",
} as const;

export function ExportDialog({
  session,
  pageLabels,
  onExportAnnotatedPdf,
  onReviewMeasurements,
  onClose,
  summaryBlocked = false,
}: ExportDialogProps) {
  const { setError } = useAppState();
  const { updateSettings } = useSessionState();
  const [draft, setDraft] = useState<CsvExportSettings>(() => ({
    columnOverrides: { ...session.settings.csvExport.columnOverrides },
  }));
  const [format, setFormat] = useState<ExportFormat>("csv");
  const [dataset, setDataset] = useState<CsvDataset>("measurements");
  const [selection, setSelection] = useState<TakeoffSelection>({
    includeProjectTotals: false,
    breakdowns: [],
    classificationDimensionIds: [],
  });
  const includeTakeoff = Boolean(
    selection.includeProjectTotals ||
    selection.breakdowns.length ||
    selection.classificationDimensionIds.length,
  );
  const [exportError, setExportError] = useState<string | InvalidMeasurementsError | null>(null);
  const repairMessageId = useId();
  const [exportInProgress, setExportInProgress] = useState(false);
  const formId = useId();
  const columnPanelId = useId();
  const [columnSection, setColumnSection] = useState<CsvColumnSection>("measurement");
  const formatId = useId();
  const datasetId = useId();
  const descriptionId = useId();
  const formatHelpId = useId();
  const dataHelpId = useId();
  const columnsHelpId = useId();
  const exportInProgressRef = useRef(false);
  const descriptors = getCsvColumnDescriptors(session, draft);
  const isWorkbook = format === "xlsx" || format === "ods";
  const isSummary = (isWorkbook || format === "csv") && dataset === "takeoff";
  const exportsTakeoff = includeTakeoff && (isWorkbook || format === "csv" || format === "json");
  const hasMeasurementColumns =
    !isSummary && (isWorkbook || (format === "csv" && dataset === "measurements"));
  const summaryMode = !exportsTakeoff ? null : format === "json" ? "json" : "tabular";
  // This is the same immutable session/selection shown in the warning footer.
  // Keep the prepared data for the download rather than calculating it again on submit.
  const summary = useMemo(() => {
    if (!summaryMode) return null;
    try {
      if (summaryMode === "json") {
        const report = buildTakeoffSummary(session, selection, pageLabels);
        const groups = [
          report.projectTotals,
          ...report.breakdowns.flatMap((breakdown) => breakdown.groups),
        ];
        return {
          tables: {
            linearUnit: report.linearUnit,
            areaUnit: report.areaUnit,
            excludedCount: report.projectTotals.excludedCount,
            hasUnavailable: groups.some((group) =>
              [
                group.length,
                group.perimeter,
                group.area,
                group.cost,
                group.derivedArea,
                group.derivedVolume,
              ].some((quantity) => quantity.kind === "unavailable"),
            ),
          },
          report,
          tabular: null,
          error: null,
        };
      }
      const tabular = buildTakeoffTables(session, selection, pageLabels);
      return { tables: tabular, report: null, tabular, error: null };
    } catch (error) {
      return {
        tables: null,
        report: null,
        tabular: null,
        error: error instanceof Error ? error.message : "The summary cannot be exported.",
      };
    }
  }, [summaryMode, session, selection, pageLabels]);
  const summaryBlockedMessage = summaryBlocked
    ? "Finish or cancel the current edit before exporting the summary."
    : summary?.error;
  const excludedCount = summary?.tables?.excludedCount ?? 0;
  const hasUnavailable = summary?.tables?.hasUnavailable ?? false;

  const formatDescription =
    format === "json"
      ? "Complete measurement data, geometry, scales, and classifications from all pages, including hidden measurements. Does not include the PDF."
      : format === "annotated-pdf"
        ? "Original PDF annotated with visible measurements. Hidden measurements are excluded."
        : null;

  function updateColumn(columnId: string, enabled: boolean) {
    setDraft((current) => setCsvColumnEnabled(session, current, columnId, enabled));
  }

  function applyPreset(preset: CsvExportPreset) {
    setDraft(createCsvExportSettingsPreset(session, preset));
  }

  function updateSummarySelection(next: TakeoffSelection) {
    setExportError(null);
    setSelection(next);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      exportInProgressRef.current ||
      (isSummary && !includeTakeoff) ||
      (exportsTakeoff && summaryBlockedMessage)
    )
      return;
    setExportError(null);
    exportInProgressRef.current = true;
    setExportInProgress(true);
    try {
      if (format === "annotated-pdf") {
        if (!onExportAnnotatedPdf) {
          throw new Error("Wait for the PDF to finish loading before exporting it.");
        }
        await onExportAnnotatedPdf();
      } else if (format === "json") {
        if (includeTakeoff)
          downloadDataJson(session, pageLabels, selection, summary?.report ?? undefined);
        else downloadDataJson(session, pageLabels);
      } else if (isSummary && (format === "csv" || format === "xlsx" || format === "ods")) {
        await downloadTakeoff(
          format,
          session,
          selection,
          pageLabels,
          summary?.tabular ?? undefined,
        );
      } else if (format === "xlsx" || format === "ods") {
        if (includeTakeoff) {
          const tables = summary?.tabular ?? buildTakeoffTables(session, selection, pageLabels);
          await downloadSpreadsheet(format, session, pageLabels, draft, [
            ...(tables.project.rows.length ? [["Project totals", tables.project] as const] : []),
            ...tables.breakdowns,
          ]);
        } else await downloadSpreadsheet(format, session, pageLabels, draft);
        updateSettings({ csvExport: normalizeCsvExportSettings(session, draft) });
      } else if (includeTakeoff) {
        await downloadCsvWithTakeoff(
          session,
          selection,
          pageLabels,
          draft,
          dataset === "classification-assignments" || dataset === "count-items"
            ? dataset
            : "measurements",
          summary?.tabular ?? undefined,
        );
        if (dataset === "measurements")
          updateSettings({ csvExport: normalizeCsvExportSettings(session, draft) });
      } else if (dataset === "classification-assignments") {
        downloadClassificationAssignmentsCsv(session, pageLabels);
      } else if (dataset === "count-items") {
        downloadCountItemsCsv(session, pageLabels);
      } else {
        if (
          Object.values(session.pages).reduce(
            (count, page) => count + page.measurements.length,
            0,
          ) > 500
        )
          await downloadCsvInBatches(session, pageLabels, draft);
        else downloadCsv(session, pageLabels, draft);
        updateSettings({ csvExport: normalizeCsvExportSettings(session, draft) });
      }
      exportInProgressRef.current = false;
      setExportInProgress(false);
      onClose();
    } catch (error) {
      exportInProgressRef.current = false;
      setExportInProgress(false);
      const message = error instanceof Error ? error.message : "The file could not be exported.";
      if (error instanceof InvalidMeasurementsError && onReviewMeasurements) setExportError(error);
      else if (exportsTakeoff) setExportError(message);
      else {
        setError(message);
        onClose();
      }
    }
  }

  const sectionDescriptors = (section: CsvColumnSection) =>
    descriptors.filter((descriptor) => descriptor.section === section);

  const showSummaries = format === "json" || isWorkbook || format === "csv";
  const summaryScope = exportsTakeoff && (isWorkbook || format === "csv");
  const summaryStatus =
    exportsTakeoff && (excludedCount > 0 || hasUnavailable)
      ? `${excludedCount > 0 ? `${excludedCount} measurement${excludedCount === 1 ? "" : "s"} excluded. ` : ""}${
          format === "json"
            ? "Non-calculable totals are identified in the summary."
            : "Missing or non-calculable quantities export as blank cells with a status."
        }`
      : null;
  const summaryAlert = exportsTakeoff
    ? summaryBlockedMessage || (typeof exportError === "string" ? exportError : null)
    : null;

  return (
    <Dialog
      open
      title="Export"
      size="large"
      className={styles.dialog}
      descriptionId={formatDescription ? descriptionId : undefined}
      onClose={() => {
        if (!exportInProgressRef.current) onClose();
      }}
      actions={
        <div className={styles.exportFooter}>
          <div className={styles.footerInfo}>
            {exportsTakeoff ? (
              <p className={styles.footerScope}>
                All pages · Includes hidden
                {summary?.tables && (
                  <>
                    {" "}
                    · {summary.tables.linearUnit} / {summary.tables.areaUnit} · Full precision
                  </>
                )}
                {format === "csv" && !isSummary && <> · ZIP with separate CSV files</>}
              </p>
            ) : isSummary ? (
              <p className={styles.footerScope}>Select at least one summary.</p>
            ) : null}
          </div>
          <div className={styles.footerButtons}>
            <Button size="compact" variant="ghost" disabled={exportInProgress} onClick={onClose}>
              Cancel
            </Button>
            <Button
              size="compact"
              type="submit"
              form={formId}
              disabled={
                exportInProgress ||
                (isSummary && !includeTakeoff) ||
                Boolean(exportsTakeoff && summaryBlockedMessage)
              }
            >
              {exportInProgress
                ? "Exporting…"
                : format === "csv" && includeTakeoff && !isSummary
                  ? "Export ZIP"
                  : EXPORT_LABELS[format]}
            </Button>
          </div>
        </div>
      }
    >
      <form id={formId} onSubmit={submit}>
        <fieldset className={styles.controls} disabled={exportInProgress}>
          <div className={styles.controlsContent}>
            <div className={styles.exportFields}>
              <div className={styles.field}>
                <span className={styles.fieldLabelRow}>
                  <span className={styles.fieldLabel}>Format</span>
                  <HelpTip label="Format" help={HELP.format} helpId={formatHelpId} />
                </span>
                <Select<ExportFormat>
                  id={formatId}
                  label="Format"
                  className={styles.primarySelect}
                  describedBy={formatDescription ? descriptionId : undefined}
                  value={format}
                  options={(Object.entries(FORMAT_LABELS) as Array<[ExportFormat, string]>).map(
                    ([value, label]) => ({
                      value,
                      label,
                      disabled: value === "annotated-pdf" && !onExportAnnotatedPdf,
                      tooltip:
                        value === "annotated-pdf" && !onExportAnnotatedPdf
                          ? "Wait for the PDF to finish loading"
                          : undefined,
                    }),
                  )}
                  onChange={(nextFormat) => {
                    setExportError(null);
                    setFormat(nextFormat);
                  }}
                />
              </div>
              {(format === "csv" || isWorkbook) && (
                <div className={styles.field}>
                  <span className={styles.fieldLabelRow}>
                    <span className={styles.fieldLabel}>Data</span>
                    <HelpTip label="Data" help={HELP.data} helpId={dataHelpId} />
                  </span>
                  <Select<CsvDataset>
                    id={datasetId}
                    label="Data"
                    className={styles.primarySelect}
                    value={
                      isWorkbook &&
                      (dataset === "classification-assignments" || dataset === "count-items")
                        ? "measurements"
                        : dataset
                    }
                    options={[
                      {
                        value: "measurements",
                        label: isWorkbook ? "Measurements and classifications" : "Measurements",
                      },
                      ...(format === "csv"
                        ? [
                            {
                              value: "classification-assignments" as const,
                              label: "Classification assignments",
                            },
                            ...(hasCountMeasurements(session)
                              ? [
                                  {
                                    value: "count-items" as const,
                                    label: "Count items",
                                  },
                                ]
                              : []),
                          ]
                        : []),
                      { value: "takeoff", label: "Takeoff summary" },
                    ]}
                    onChange={(nextDataset) => {
                      setExportError(null);
                      setDataset(nextDataset);
                    }}
                  />
                </div>
              )}
            </div>
            {formatDescription && (
              <p id={descriptionId} className={styles.formatDescription}>
                {formatDescription}
              </p>
            )}
            {hasMeasurementColumns && (
              <section className={styles.columnSettings} aria-label="Measurement columns">
                <div className={styles.columnToolbar}>
                  <div className={styles.sectionTabs} role="tablist" aria-label="Column groups">
                    {(
                      [
                        ["measurement", "Measurements"],
                        ["classification", "Classifications"],
                        ["additional", "Technical data"],
                      ] as const
                    )
                      .filter(
                        ([section]) =>
                          section !== "classification" || sectionDescriptors(section).length > 0,
                      )
                      .map(([section, label]) => (
                        <button
                          key={section}
                          type="button"
                          role="tab"
                          className={styles.tab}
                          id={`${columnPanelId}-${section}-tab`}
                          aria-controls={`${columnPanelId}-${section}`}
                          aria-selected={columnSection === section}
                          tabIndex={columnSection === section ? 0 : -1}
                          onClick={() => setColumnSection(section)}
                          onKeyDown={(event) => {
                            const tabs = Array.from(
                              event.currentTarget.parentElement!.querySelectorAll<HTMLButtonElement>(
                                '[role="tab"]',
                              ),
                            );
                            const current = tabs.indexOf(event.currentTarget);
                            const next =
                              event.key === "ArrowRight"
                                ? (current + 1) % tabs.length
                                : event.key === "ArrowLeft"
                                  ? (current + tabs.length - 1) % tabs.length
                                  : event.key === "Home"
                                    ? 0
                                    : event.key === "End"
                                      ? tabs.length - 1
                                      : null;
                            if (next === null) return;
                            event.preventDefault();
                            tabs[next]!.click();
                            tabs[next]!.focus();
                          }}
                        >
                          <span className={styles.tabLabel}>{label}</span>
                        </button>
                      ))}
                  </div>
                  <div className={styles.columnActions}>
                    <span className={styles.selectedCount}>
                      <span>{descriptors.filter((column) => column.enabled).length} selected</span>
                      <HelpTip label="columns" help={HELP.columns} helpId={columnsHelpId} />
                    </span>
                    <div className={styles.bulkActions} role="group" aria-label="Column presets">
                      <Button
                        variant="ghost"
                        size="compact"
                        onClick={() => applyPreset("defaults")}
                      >
                        Defaults
                      </Button>
                      <Button variant="ghost" size="compact" onClick={() => applyPreset("all")}>
                        All columns
                      </Button>
                      <Button
                        variant="ghost"
                        size="compact"
                        onClick={() => applyPreset("required-only")}
                      >
                        Required only
                      </Button>
                    </div>
                  </div>
                </div>
                <div
                  className={styles.panel}
                  role="tabpanel"
                  tabIndex={0}
                  id={`${columnPanelId}-measurement`}
                  aria-labelledby={`${columnPanelId}-measurement-tab`}
                  hidden={columnSection !== "measurement"}
                >
                  <div className={styles.primarySections}>
                    {PRIMARY_SECTION_ORDER.map((section) => (
                      <section
                        key={section}
                        className={styles.section}
                        aria-labelledby={`${formId}-${section}`}
                      >
                        <h3 id={`${formId}-${section}`} className={styles.sectionTitle}>
                          {SECTION_TITLES[section]}
                        </h3>
                        <div className={styles.columnList}>
                          {sectionDescriptors(section).map((descriptor) => (
                            <ColumnOption
                              key={descriptor.id}
                              descriptor={descriptor}
                              onChange={updateColumn}
                            />
                          ))}
                        </div>
                      </section>
                    ))}
                  </div>
                </div>
                {sectionDescriptors("classification").length > 0 && (
                  <div
                    className={`${styles.panel} ${styles.panelFlush}`}
                    role="tabpanel"
                    tabIndex={0}
                    id={`${columnPanelId}-classification`}
                    aria-labelledby={`${columnPanelId}-classification-tab`}
                    hidden={columnSection !== "classification"}
                  >
                    <ClassificationGroups
                      descriptors={sectionDescriptors("classification")}
                      onChange={updateColumn}
                    />
                  </div>
                )}
                {sectionDescriptors("additional").length > 0 && (
                  <div
                    className={styles.panel}
                    role="tabpanel"
                    tabIndex={0}
                    id={`${columnPanelId}-additional`}
                    aria-labelledby={`${columnPanelId}-additional-tab`}
                    hidden={columnSection !== "additional"}
                  >
                    <div className={styles.additionalGrid}>
                      {sectionDescriptors("additional").map((descriptor) => (
                        <ColumnOption
                          key={descriptor.id}
                          descriptor={descriptor}
                          onChange={updateColumn}
                        />
                      ))}
                    </div>
                  </div>
                )}
              </section>
            )}
            {showSummaries && (
              <SummaryOptions
                session={session}
                selection={selection}
                scope={summaryScope}
                status={summaryStatus}
                alert={summaryAlert}
                onChange={updateSummarySelection}
              />
            )}
            {exportError instanceof InvalidMeasurementsError && (
              <div className={styles.repairNotice}>
                <p id={repairMessageId} role="alert">
                  {exportError.message}
                </p>
                <Button
                  size="compact"
                  variant="ghost"
                  aria-describedby={repairMessageId}
                  ref={focusReviewButton}
                  onClick={onReviewMeasurements}
                >
                  Review measurements
                </Button>
              </div>
            )}
          </div>
        </fieldset>
      </form>
    </Dialog>
  );
}

// The error can appear below the fold; reveal its action to pointer and keyboard users.
function focusReviewButton(button: HTMLButtonElement | null) {
  button?.focus();
}

function ClassificationGroups({
  descriptors,
  onChange,
}: {
  descriptors: CsvColumnDescriptor[];
  onChange: (columnId: string, enabled: boolean) => void;
}) {
  const groups = new Map<
    string,
    { name: string; archived: boolean; columns: CsvColumnDescriptor[] }
  >();
  for (const descriptor of descriptors) {
    const classification = descriptor.classification;
    if (!classification) continue;
    const existing = groups.get(classification.dimensionId);
    if (existing) {
      existing.columns.push(descriptor);
    } else {
      groups.set(classification.dimensionId, {
        name: classification.dimensionName,
        archived: classification.dimensionArchived,
        columns: [descriptor],
      });
    }
  }

  return (
    <>
      {[...groups.entries()].map(([dimensionId, group]) => (
        <section key={dimensionId} className={styles.classificationRow} aria-label={group.name}>
          <div className={styles.classificationDimension}>
            <span>{group.name}</span>
            {group.archived && (
              <Badge variant="neutral" className={styles.compactBadge}>
                Archived
              </Badge>
            )}
          </div>
          {group.columns.map((descriptor) => (
            <ColumnOption key={descriptor.id} descriptor={descriptor} onChange={onChange} />
          ))}
        </section>
      ))}
    </>
  );
}

function ColumnOption({
  descriptor,
  onChange,
}: {
  descriptor: CsvColumnDescriptor;
  onChange: (columnId: string, enabled: boolean) => void;
}) {
  return (
    <label className={`${styles.columnOption} ${descriptor.required ? styles.requiredOption : ""}`}>
      <input
        type="checkbox"
        checked={descriptor.enabled}
        disabled={descriptor.required}
        onChange={(event) => onChange(descriptor.id, event.target.checked)}
      />
      <span className={styles.columnLabel}>{descriptor.label}</span>
      {descriptor.required && <span className={styles.requiredText}>Required</span>}
    </label>
  );
}

function SummaryOptions({
  session,
  selection,
  scope,
  status,
  alert,
  onChange,
}: {
  session: CurrentSession;
  selection: TakeoffSelection;
  scope: boolean;
  status: string | null;
  alert: string | null | undefined;
  onChange: (selection: TakeoffSelection) => void;
}) {
  const titleId = useId();
  const helpId = useId();
  const quantitiesHelpId = useId();
  const classificationsHelpId = useId();
  const dimensions = session.classificationCatalog.dimensions;
  return (
    <section className={styles.summaries} aria-labelledby={titleId}>
      <div className={styles.boxTitle}>
        <h3 id={titleId} className={styles.boxHeading}>
          Takeoff summaries
        </h3>
        <HelpTip label="Takeoff summaries" help={HELP.summaries} helpId={helpId} />
      </div>
      <div className={styles.summaryRows}>
        <div className={styles.summaryRow} role="group" aria-label="Takeoff breakdowns">
          <span className={styles.rowLabel}>
            Quantities
            <HelpTip label="Quantities" help={HELP.quantities} helpId={quantitiesHelpId} />
          </span>
          <div className={styles.summaryChoices}>
            <label className={styles.columnOption}>
              <input
                type="checkbox"
                checked={selection.includeProjectTotals === true}
                onChange={(event) =>
                  onChange({ ...selection, includeProjectTotals: event.target.checked })
                }
              />
              Project totals
            </label>
            {(["page", "type"] as const).map((breakdown) => (
              <label key={breakdown} className={styles.columnOption}>
                <input
                  type="checkbox"
                  checked={selection.breakdowns.includes(breakdown)}
                  onChange={(event) =>
                    onChange({
                      ...selection,
                      breakdowns: event.target.checked
                        ? [...selection.breakdowns, breakdown]
                        : selection.breakdowns.filter((value) => value !== breakdown),
                    })
                  }
                />
                {breakdown === "page" ? "By page" : "By type"}
              </label>
            ))}
          </div>
        </div>
        {dimensions.length > 0 && (
          <div className={styles.summaryRow} role="group" aria-label="Takeoff classifications">
            <span className={styles.rowLabel}>
              By classification
              <HelpTip
                label="By classification"
                help={HELP.classifications}
                helpId={classificationsHelpId}
              />
            </span>
            <div className={`${styles.summaryChoices} ${styles.dimensionChoices}`}>
              {dimensions.map((dimension) => (
                <label key={dimension.id} className={styles.columnOption}>
                  <input
                    type="checkbox"
                    checked={selection.classificationDimensionIds.includes(dimension.id)}
                    onChange={(event) =>
                      onChange({
                        ...selection,
                        classificationDimensionIds: event.target.checked
                          ? [...selection.classificationDimensionIds, dimension.id]
                          : selection.classificationDimensionIds.filter(
                              (id) => id !== dimension.id,
                            ),
                      })
                    }
                  />
                  {dimension.name}
                  {dimension.archived ? " (archived)" : ""}
                </label>
              ))}
            </div>
          </div>
        )}
      </div>
      {(scope || status || alert) && (
        <div className={styles.summaryNotes}>
          {scope && (
            <p className={styles.noteText}>
              Takeoff sheets include group and dimension IDs, excluded counts and quantity statuses.
            </p>
          )}
          {status && (
            <p className={`${styles.noteText} ${styles.notice}`} role="status">
              {status}
            </p>
          )}
          {alert && (
            <p className={`${styles.noteText} ${styles.notice}`} role="alert">
              {alert}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
