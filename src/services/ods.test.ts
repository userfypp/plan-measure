// @vitest-environment jsdom
import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import type { ExportTable } from "./csv";
import { writeOds } from "./ods";

const OFFICE = "urn:oasis:names:tc:opendocument:xmlns:office:1.0";
const TABLE = "urn:oasis:names:tc:opendocument:xmlns:table:1.0";

function content(bytes: Uint8Array): Document {
  const document = new DOMParser().parseFromString(
    strFromU8(unzipSync(bytes)["content.xml"]!),
    "application/xml",
  );
  expect(document.querySelector("parsererror")).toBeNull();
  return document;
}

function sheet(headers: string[], rows: ExportTable["rows"] = []): ExportTable {
  return { headers, columnTypes: [], rows };
}

function cellsOf(document: Document): Element[] {
  return Array.from(document.getElementsByTagNameNS(TABLE, "table-cell"));
}

describe("writeOds", () => {
  it("stores formula-like text as string cells, never as formulas", () => {
    const texts = ["=1+1", "+1", "-1", "@SUM(A1)", " =1", "\t=1"];
    const cells = cellsOf(
      content(
        writeOds([
          [
            "Data",
            sheet(
              ["text"],
              texts.map((text) => [text]),
            ),
          ],
        ]),
      ),
    );
    expect(cells).toHaveLength(7);
    for (const cell of cells) {
      expect(cell.getAttributeNS(OFFICE, "value-type")).toBe("string");
      expect(cell.hasAttributeNS(TABLE, "formula")).toBe(false);
    }
    expect(cells.map((cell) => cell.getAttributeNS(OFFICE, "string-value"))).toEqual([
      "text",
      ...texts,
    ]);
  });

  it("writes null as an empty cell with no type or value, and a real 0 as a float", () => {
    const [header, row] = Array.from(
      content(writeOds([["Data", sheet(["a", "b", "c"], [[1, null, 0]])]])).getElementsByTagNameNS(
        TABLE,
        "table-row",
      ),
    );
    expect(header!.getElementsByTagNameNS(TABLE, "table-cell")).toHaveLength(3);
    const [one, blank, zero] = Array.from(row!.getElementsByTagNameNS(TABLE, "table-cell"));
    expect(one!.getAttributeNS(OFFICE, "value-type")).toBe("float");
    expect(one!.getAttributeNS(OFFICE, "value")).toBe("1");
    expect(blank!.attributes).toHaveLength(0);
    expect(blank!.textContent).toBe("");
    expect(zero!.getAttributeNS(OFFICE, "value-type")).toBe("float");
    expect(zero!.getAttributeNS(OFFICE, "value")).toBe("0");
  });

  it("preserves repeated text, number and blank cells even after many distinct values", () => {
    const row = [" =A1 & \t<text>  \n", "0", 0, null];
    const unique = Array.from({ length: 1_100 }, (_, i) => [`Name ${i}`]);
    const doc = content(writeOds([["Large", sheet(["a", "b", "c", "d"], [row, ...unique, row])]]));
    const cells = cellsOf(doc);
    expect(cells).toHaveLength(4 + 8 + unique.length);
    for (const [i, cell] of cells.slice(-4).entries())
      expect(cell.isEqualNode(cells[4 + i]!)).toBe(true);
    expect(cells.at(-4)!.getAttributeNS(OFFICE, "string-value")).toBe(row[0]);
    expect(cells.at(-3)!.getAttributeNS(OFFICE, "value-type")).toBe("string");
    expect(cells.at(-2)!.getAttributeNS(OFFICE, "value-type")).toBe("float");
    expect(cells.at(-1)!.attributes).toHaveLength(0);
  });

  it("writes every sheet in order with its name escaped", () => {
    const names = ["Q&A <\"x\"> 'y' z", "Second"];
    const tables = Array.from(
      content(writeOds(names.map((name) => [name, sheet(["x"])] as const))).getElementsByTagNameNS(
        TABLE,
        "table",
      ),
      (table) => table.getAttributeNS(TABLE, "name"),
    );
    expect(tables).toEqual(names);
  });

  it.each([
    "",
    "a".repeat(32),
    "a\\b",
    "a/b",
    "a?b",
    "a*b",
    "a[b",
    "a]b",
    "a:b",
    "'Sheet",
    "Sheet'",
    "His\ntory",
    "History",
    "history",
  ])("rejects the sheet name %j that Excel and LibreOffice refuse", (name) => {
    expect(() => writeOds([[name, sheet(["x"])]])).toThrow(
      `Invalid spreadsheet sheet name: ${JSON.stringify(name)}.`,
    );
  });

  it("accepts a sheet name of exactly 31 characters", () => {
    const name = "a".repeat(31);
    const table = content(writeOds([[name, sheet(["x"])]])).getElementsByTagNameNS(
      TABLE,
      "table",
    )[0]!;
    expect(table.getAttributeNS(TABLE, "name")).toBe(name);
  });

  it("rejects duplicate sheet names regardless of case", () => {
    expect(() =>
      writeOds([
        ["Data", sheet(["x"])],
        ["data", sheet(["x"])],
      ]),
    ).toThrow("Spreadsheet sheet names must be unique.");
  });

  it("declares one column per header", () => {
    const column = content(
      writeOds([["Data", sheet(["a", "b", "c", "d"])]]),
    ).getElementsByTagNameNS(TABLE, "table-column")[0]!;
    expect(column.getAttributeNS(TABLE, "number-columns-repeated")).toBe("4");
  });

  it("omits the column declaration for a table without headers", () => {
    const table = content(writeOds([["Data", sheet([])]])).getElementsByTagNameNS(
      TABLE,
      "table",
    )[0]!;
    expect(table.getElementsByTagNameNS(TABLE, "table-column")).toHaveLength(0);
  });

  it("only marks leading, trailing and repeated spaces with text:s", () => {
    const TEXT = "urn:oasis:names:tc:opendocument:xmlns:text:1.0";
    for (const [value, expected] of [
      ["a b", 0],
      ["a  b", 1],
      [" a ", 2],
      ["a\tb", 0],
    ] as const) {
      const cell = cellsOf(content(writeOds([["Data", sheet(["text"], [[value]])]])))[1]!;
      const spaces = cell.getElementsByTagNameNS(TEXT, "s");
      expect(spaces).toHaveLength(expected);
      if (value === "a  b") expect(spaces[0]!.getAttributeNS(TEXT, "c")).toBe("2");
    }
  });

  it("stores the mimetype first and uncompressed so readers can sniff the package", () => {
    const bytes = writeOds([["Data", sheet(["x"])]]);
    const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    expect(header.getUint16(8, true)).toBe(0);
    expect(strFromU8(bytes.slice(30, 38))).toBe("mimetype");
    expect(strFromU8(unzipSync(bytes)["mimetype"]!)).toBe(
      "application/vnd.oasis.opendocument.spreadsheet",
    );
  });
});
