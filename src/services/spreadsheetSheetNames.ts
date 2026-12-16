const MAX_SHEET_NAME_LENGTH = 31;
const INVALID_SHEET_NAME_CHARACTERS = "\\/?*[]:";

/** Excel refuses control characters and these path characters in a sheet name. */
function hasInvalidCharacter(name: string): boolean {
  for (const character of name) {
    if (character.charCodeAt(0) < 0x20 || INVALID_SHEET_NAME_CHARACTERS.includes(character)) {
      return true;
    }
  }
  return false;
}

/**
 * Sheet names both Excel and LibreOffice accept: 1 to 31 characters, none of `\ / ? * [ ] :`
 * or control characters, no leading or trailing apostrophe, not Excel's reserved "History",
 * and unique regardless of case. XLSX and ODS share the rule so a workbook opens in either.
 */
export function validateSheetNames(names: readonly string[]): void {
  for (const name of names) {
    if (
      !name ||
      name.length > MAX_SHEET_NAME_LENGTH ||
      hasInvalidCharacter(name) ||
      name.startsWith("'") ||
      name.endsWith("'") ||
      name.toLowerCase() === "history"
    ) {
      throw new Error(`Invalid spreadsheet sheet name: ${JSON.stringify(name)}.`);
    }
  }
  if (new Set(names.map((name) => name.toLowerCase())).size !== names.length) {
    throw new Error("Spreadsheet sheet names must be unique.");
  }
}
