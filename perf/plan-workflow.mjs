import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PDFDocument } from "pdf-lib";

async function exportData(page) {
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await page.getByRole("button", { name: "Format", exact: true }).click();
  await page.getByRole("menuitemradio", { name: "JSON data" }).click();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Export JSON", exact: true }).click(),
  ]);
  return JSON.parse(await readFile(await download.path(), "utf8"));
}

// Calibrate and draw through the production viewer. Use the public JSON export as an
// independent readback instead of reaching into React or the IndexedDB schema.
export async function checkDrawingFlow(page) {
  const button = (name) => page.getByRole("button", { name, exact: true });
  const press = (name) => button(name).click();
  const doc = await PDFDocument.create();
  doc.addPage([800, 600]);
  doc.addPage([800, 600]);
  const [picker] = await Promise.all([page.waitForEvent("filechooser"), press("Open PDF")]);
  await picker.setFiles({
    name: "Two sheets.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from(await doc.save()),
  });
  const canvas = page.locator(".konvajs-content canvas").last();
  await canvas.waitFor();
  await press("Add scale");
  await page.getByRole("menuitem", { name: /^X\/Y/ }).click();
  const stage = await canvas.boundingBox();
  const origin = { x: Math.floor(stage.width / 2) - 250, y: Math.floor(stage.height / 2) - 160 };
  const point = (x, y) => canvas.click({ position: { x: origin.x + x, y: origin.y + y } });
  const path = async (...points) => {
    for (const [x, y] of points) await point(x, y);
  };

  // Equal screen spans deliberately represent unequal lengths: 50 and 100 mm per pixel.
  await path([0, 0], [200, 0]);
  await page.locator("#calibration-distance").fill("10");
  await press("Next: Y reference");
  await path([0, 0], [0, 200]);
  await page.locator("#calibration-distance").fill("20");
  await page.locator("#calibration-name").fill("Survey");
  await press("Save scale");
  await press("Copy scale Survey");

  await press("Line, shortcut L");
  await press("Ortho");
  await path([0, 50], [200, 64]);
  await press("Polyline, shortcut M");
  await press("Ortho");
  await press("Snap");
  await path([204, 52], [200, 250], [100, 250]);
  await press("Finish");
  await press("Rectangle, shortcut R");
  await press("Snap");
  await path([270, 0], [370, 100]);
  await press("Ellipse, shortcut I");
  await path([270, 110], [370, 210]);
  await press("Polygon, shortcut P");
  await path([0, 120], [100, 120], [100, 220]);
  await press("Finish");
  await press("Cloud, shortcut K");
  await path([390, 0], [480, 0], [480, 90]);
  await press("Finish");
  await press("Count, shortcut C");
  await path([390, 160], [430, 210]);
  await press("Done");
  await page.keyboard.press("1");
  const lineButton = page.getByRole("button", { name: /^Select(ed)? measurement Line 1$/ });
  await lineButton.click();
  await page.keyboard.press("Backspace");
  await page.getByRole("dialog", { name: /Delete.*Line 1/ }).waitFor();
  await press("Cancel");
  await press("Settings");
  await page.getByRole("tab", { name: "Confirmations" }).click();
  const confirmDeletion = page.getByRole("switch", {
    name: "Confirm before deleting measurements",
  });
  assert.ok(await confirmDeletion.isChecked());
  await confirmDeletion.press("Space");
  assert.ok(!(await confirmDeletion.isChecked()));
  await press("Done");
  await page.keyboard.press("Backspace");
  await lineButton.waitFor({ state: "detached" });
  assert.equal(await page.getByRole("dialog").count(), 0);
  await press("Undo");
  await lineButton.waitFor();
  await press("Redo");
  await lineButton.waitFor({ state: "detached" });
  await press("Undo");
  await lineButton.click();
  await page.keyboard.press("Control+c");
  await press("Next page");
  await page.locator('canvas[aria-label="PDF page 2"]').waitFor();
  await press("Apply copied scale to this page");
  await page.keyboard.press("Control+v");
  const { pages } = await exportData(page);
  assert.equal(pages.length, 2);
  const [first, second] = pages;
  assert.equal(first.calibrations.length, 1);
  assert.equal(second.calibrations.length, 1);
  const [scale] = first.calibrations,
    [copy] = second.calibrations;
  assert.equal(scale.mode, "xy");
  assert.equal(scale.xReference.referenceDistanceMm, 10_000);
  assert.equal(scale.yReference.referenceDistanceMm, 20_000);
  assert.equal(copy.mode, "xy");
  assert.equal(copy.name, "Survey");
  assert.notEqual(copy.id, scale.id);

  // The reference geometry is fitted to the destination. Its two physical scale
  // factors, rather than the raw reference endpoints, must remain unchanged.
  const closeTo = (actual, expected) =>
    assert.ok(
      Number.isFinite(actual) && Math.abs(actual - expected) < 1e-6,
      `Expected ${expected}, got ${actual}`,
    );
  closeTo(copy.mmPerPageUnitX, scale.mmPerPageUnitX);
  closeTo(copy.mmPerPageUnitY, scale.mmPerPageUnitY);
  closeTo(scale.mmPerPageUnitY, 2 * scale.mmPerPageUnitX);
  const byType = Object.fromEntries(first.measurements.map((m) => [m.type, m]));
  assert.equal(first.measurements.length, 7);
  const { line, polyline, rectangle, ellipse, polygon, cloud, count } = byType;
  assert.equal(line.points[0].y, line.points[1].y, "Ortho must remove the deliberate 14 px slant");
  closeTo(line.lengthMm, 10_000);
  assert.deepEqual(polyline.points[0], line.points[1], "Snap must close the deliberate 4×2 px gap");
  closeTo(polyline.lengthMm, 25_000);
  closeTo(rectangle.areaMm2, 50_000_000);
  closeTo(rectangle.perimeterMm, 30_000);
  closeTo(ellipse.areaMm2, 12_500_000 * Math.PI);
  closeTo(polygon.areaMm2, 25_000_000);
  assert.equal(cloud.points.length, 3);
  assert.equal(cloud.areaMm2, null);
  assert.equal(count.count, 2);
  assert.equal(count.calibrationId, null);
  assert.equal(second.measurements.length, 1);
  const [pasted] = second.measurements;
  assert.equal(pasted.type, "line");
  assert.notEqual(pasted.id, line.id);
  assert.equal(line.calibrationId, scale.id);
  assert.equal(pasted.calibrationId, copy.id);
  assert.deepEqual(pasted.points, line.points);
  closeTo(pasted.lengthMm, 10_000);

  // Closing must flush the current session, not just restore whatever the last
  // autosave happened to write. Re-open by the public recent-project action.
  await press("Close project");
  await page.getByRole("button", { name: /^Two sheets\.pdf.*2 pages/ }).click();
  await page.locator('canvas[aria-label^="PDF page"]').first().waitFor();
  assert.deepEqual((await exportData(page)).pages, pages);
}
