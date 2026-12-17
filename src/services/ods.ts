import { strToU8, zipSync } from "fflate";
import type { ExportCell, ExportTable } from "./csv";
import { roundExportNumber } from "../utils/exportNumber";
import { validateSheetNames } from "./spreadsheetSheetNames";

const MIME_TYPE = "application/vnd.oasis.opendocument.spreadsheet";

function xmlText(value: string): string {
  if (!/[&<>"'\r]/.test(value)) return value;
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;")
    .replaceAll("\r", "&#13;");
}

function xmlAttribute(escaped: string): string {
  return escaped.replaceAll("\n", "&#10;").replaceAll("\t", "&#9;");
}

function cellXml(value: ExportCell): string {
  if (value === null) return "<table:table-cell/>";
  if (typeof value === "number") {
    const number = roundExportNumber(value);
    return `<table:table-cell office:value-type="float" office:value="${number}"><text:p>${number}</text:p></table:table-cell>`;
  }
  // ODF has no OOXML _xHHHH_ escapes. Store the logical value explicitly and preserve
  // whitespace in the paragraph too, so consumers do not collapse notes or identifiers.
  const escaped = xmlText(value);
  const paragraph = odfText(escaped)
    .replaceAll("\t", "<text:tab/>")
    .replaceAll("\n", "<text:line-break/>");
  return `<table:table-cell office:value-type="string" office:string-value="${xmlAttribute(escaped)}"><text:p>${paragraph}</text:p></table:table-cell>`;
}

/**
 * ODF keeps a single space between words as it is; only leading, trailing and repeated spaces
 * need `text:s` (ODF 1.3 §6.1.2), so most text stays plain instead of one element per space.
 */
function odfText(value: string): string {
  if (!/^ | {2}| $/.test(value)) return value;
  return value.replace(/ +/g, (spaces, offset: number, whole: string) => {
    if (spaces.length === 1 && offset > 0 && offset + 1 < whole.length) return " ";
    return spaces.length === 1 ? "<text:s/>" : `<text:s text:c="${spaces.length}"/>`;
  });
}

/** Minimal ODF 1.3 data workbook: typed cells, no formulas, exact string values. */
export function writeOds(
  tables: readonly (readonly [string, ExportTable])[],
): Uint8Array<ArrayBuffer> {
  validateSheetNames(tables.map(([name]) => name));
  const sheets = tables
    .map(([name, table]) => {
      // Values such as the page, unit and classification recur in most rows. Reuse
      // their XML without retaining every unique ID or a sheet full of long notes.
      const cells = new Map<ExportCell, string>();
      const encode = (value: ExportCell) => {
        const previous = cells.get(value);
        if (previous !== undefined) return previous;
        const xml = cellXml(value);
        if (cells.size < 1024 && xml.length <= 512) cells.set(value, xml);
        return xml;
      };
      const rows = [table.headers, ...table.rows]
        .map((row) => `<table:table-row>${row.map(encode).join("")}</table:table-row>`)
        .join("");
      // ODF's number-columns-repeated is a positiveInteger, so an empty table has no column.
      const columns = table.headers.length
        ? `<table:table-column table:number-columns-repeated="${table.headers.length}"/>`
        : "";
      return `<table:table table:name="${xmlAttribute(xmlText(name))}">${columns}${rows}</table:table>`;
    })
    .join("");
  const content = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" office:version="1.3"><office:body><office:spreadsheet>${sheets}</office:spreadsheet></office:body></office:document-content>`;
  const manifest = `<?xml version="1.0" encoding="UTF-8"?>
<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.3"><manifest:file-entry manifest:full-path="/" manifest:media-type="${MIME_TYPE}" manifest:version="1.3"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="styles.xml" manifest:media-type="text/xml"/></manifest:manifest>`;
  const styles = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-styles xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" office:version="1.3"><office:styles/></office:document-styles>`;
  // ODF requires mimetype first, without compression or ZIP extra fields.
  return zipSync({
    mimetype: [strToU8(MIME_TYPE), { level: 0 }],
    "content.xml": strToU8(content),
    "styles.xml": strToU8(styles),
    "META-INF/manifest.xml": strToU8(manifest),
  });
}
