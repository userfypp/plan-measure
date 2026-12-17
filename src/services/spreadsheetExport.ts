import type { CsvExportSettings, CurrentSession } from "../types/domain";
import {
  buildClassificationAssignmentsTable,
  buildCountItemsTable,
  buildMeasurementTable,
  hasNamedCountItems,
  type ExportTable,
} from "./csv";
import { downloadExportFile, exportFileName } from "./exportDownload";

export type SpreadsheetExportFormat = "xlsx" | "ods";

// Bound the export to the supported spreadsheet consumers; never let a writer truncate data.
const MAX_ROWS = 1_048_576;
const MAX_COLUMNS = 16_384;
const MAX_CELL_LENGTH = 32_767;

// XML 1.0 Char: match Unicode scalar values so astral text survives, lone surrogates do not.
const INVALID_XML_TEXT = /[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u;

function validateTable(table: ExportTable, sheetName: string): void {
  if (table.rows.length + 1 > MAX_ROWS || table.headers.length > MAX_COLUMNS) {
    throw new Error(
      "The data exceeds spreadsheet row or column limits. Export CSV or JSON instead.",
    );
  }
  for (let rowIndex = 0; rowIndex <= table.rows.length; rowIndex++) {
    const row = rowIndex === 0 ? table.headers : table.rows[rowIndex - 1]!;
    for (let columnIndex = 0; columnIndex < row.length; columnIndex++) {
      const value = row[columnIndex];
      if (typeof value === "number" && !Number.isFinite(value)) {
        throw new Error("Spreadsheet quantities must be finite numbers.");
      }
      if (
        typeof value === "string" &&
        (value.length > MAX_CELL_LENGTH || INVALID_XML_TEXT.test(value))
      ) {
        const header = table.headers[columnIndex]!;
        const field =
          rowIndex === 0
            ? `header in column ${columnIndex + 1}`
            : JSON.stringify(header.length > 80 ? `${header.slice(0, 80)}…` : header);
        const reason =
          value.length > MAX_CELL_LENGTH
            ? "text exceeds the 32,767-character limit"
            : "text contains a character that XLSX and ODS cannot store";
        throw new Error(
          `Sheet "${sheetName}", row ${rowIndex + 1}, field ${field}: ${reason}. Edit this field or export CSV or JSON instead.`,
        );
      }
    }
  }
}

export async function buildSpreadsheet(
  format: SpreadsheetExportFormat,
  session: CurrentSession,
  pageLabels: readonly string[] | null = null,
  settings?: CsvExportSettings,
  additionalTables: readonly (readonly [string, ExportTable])[] = [],
): Promise<Uint8Array<ArrayBuffer>> {
  const measurements = buildMeasurementTable(session, pageLabels, settings);
  const assignments = buildClassificationAssignmentsTable(session, pageLabels);
  const tables: (readonly [string, ExportTable])[] = [
    ["Measurements", measurements],
    ["Classification assignments", assignments],
    ...(hasNamedCountItems(session)
      ? ([["Count items", buildCountItemsTable(session, pageLabels)]] as const)
      : []),
    ...additionalTables,
  ];
  return buildSpreadsheetTables(format, tables);
}

export async function buildSpreadsheetTables(
  format: SpreadsheetExportFormat,
  tables: readonly (readonly [string, ExportTable])[],
): Promise<Uint8Array<ArrayBuffer>> {
  for (const [name, table] of tables) validateTable(table, name);
  if (format === "ods") {
    const { writeOds } = await import("./ods");
    return writeOds(tables);
  }
  const { writeXlsx } = await import("./xlsx");
  return writeXlsx(tables);
}

export async function downloadSpreadsheet(
  format: SpreadsheetExportFormat,
  session: CurrentSession,
  pageLabels: readonly string[] | null = null,
  settings?: CsvExportSettings,
  additionalTables: readonly (readonly [string, ExportTable])[] = [],
): Promise<void> {
  const bytes = await buildSpreadsheet(format, session, pageLabels, settings, additionalTables);
  downloadExportFile(
    bytes,
    exportFileName(session.pdf.name, "measurements", format),
    format === "xlsx"
      ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
      : "application/vnd.oasis.opendocument.spreadsheet",
  );
}
