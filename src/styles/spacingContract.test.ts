import { describe, expect, it } from "vitest";
import { allStylesheets } from "../test/cssTestUtils";

const sheets = allStylesheets().filter(({ file }) => !file.endsWith("/tokens.css"));
const spacing = [
  "gap",
  "row-gap",
  "column-gap",
  "padding",
  "margin",
  "inset",
  "top",
  "right",
  "bottom",
  "left",
];
const allowedLiterals = new Set(["0px", "1px", "-1px"]);

// Look inside calc(), min() and var() fallbacks, only after PostCSS has isolated a value.
function pixels(value: string) {
  return value
    .split(/[(),\s*/]/)
    .filter((token) => token.endsWith("px") && Number.isFinite(Number(token.slice(0, -2))));
}

describe("spacing contract", () => {
  it("spaces everything with tokens: no pixel literals beyond 0 and 1px border compensation", () => {
    const offenders: string[] = [];
    for (const { file, declarations } of sheets) {
      for (const { prop, value } of declarations) {
        if (!spacing.some((name) => prop === name || prop.startsWith(name + "-"))) continue;
        if (pixels(value).some((pixel) => !allowedLiterals.has(pixel)))
          offenders.push(file + ": " + prop + ": " + value);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("never uses half-pixel lengths", () => {
    const offenders: string[] = [];
    for (const { file, declarations, atRules } of sheets) {
      for (const value of [...declarations.map((d) => d.value), ...atRules]) {
        for (const pixel of pixels(value))
          if (!Number.isInteger(Number(pixel.slice(0, -2)))) offenders.push(file + ": " + pixel);
      }
    }
    expect(offenders).toEqual([]);
  });
});
