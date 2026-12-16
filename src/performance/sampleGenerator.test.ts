import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

it("regenerates the committed Orchard House PDF byte for byte without overwriting the asset", () => {
  const generator = fileURLToPath(
    new URL("../../scripts/generate-sample-pdf.mjs", import.meta.url),
  );
  const asset = readFileSync(new URL("../../assets/orchard-house-sample.pdf", import.meta.url));
  const dir = mkdtempSync(join(tmpdir(), "planispan-sample-"));
  try {
    const target = join(dir, "drawings", "sample.pdf");
    execFileSync(process.execPath, [generator, target], { cwd: dir });
    expect(
      readFileSync(target).equals(asset),
      "Run node scripts/generate-sample-pdf.mjs and review the asset diff",
    ).toBe(true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
