// Part of npm run test:keyboard. Keep this upload isolated from the sample project.
// A real PDF.js worker, Konva hit graph, draft and dock replace the unit-test doubles here.
/* global window */
import assert from "node:assert/strict";
import { degrees, PDFDocument, PDFName, PDFNumber, rgb } from "pdf-lib";

export async function runViewerInput(engine, url) {
  const pdf = await PDFDocument.create();
  for (const rotation of [0, 90]) {
    const page = pdf.addPage([400, 300]);
    page.setCropBox(50, 40, 200, 120);
    page.node.set(PDFName.of("UserUnit"), PDFNumber.of(2));
    page.setRotation(degrees(rotation));
    page.drawRectangle({ x: 90, y: 60, width: 20, height: 20, color: rgb(0, 0, 1) });
  }
  const buffer = Buffer.from(await pdf.save());
  const browser = await engine.launch();
  try {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
      serviceWorkers: "block",
    });
    page.setDefaultTimeout(30_000);
    const problems = [];
    page.on("pageerror", (error) => problems.push(error.message));
    await page.goto(url);
    await page.evaluate(() => {
      Reflect.deleteProperty(window, "showOpenFilePicker");
      Reflect.deleteProperty(Object.getPrototypeOf(window), "showOpenFilePicker");
    });
    const [chooser] = await Promise.all([
      page.waitForEvent("filechooser"),
      page.getByRole("button", { name: "Open PDF", exact: true }).click(),
    ]);
    await chooser.setFiles({ name: "viewer.pdf", mimeType: "application/pdf", buffer });
    // Centre of the blue square in PDF space: (100,70), i.e. (1/4,3/4)
    // on the cropped page, then (1/4,1/4) after clockwise rotation.
    async function raster(number, y) {
      const canvas = page.locator('canvas[aria-label="PDF page ' + number + '"]');
      await canvas.waitFor();
      const blue = await canvas.evaluate((surface, dy) => {
        const ctx = surface.getContext("2d");
        return Array.from(ctx.getImageData(surface.width / 4, surface.height * dy, 1, 1).data);
      }, y);
      assert.deepEqual(blue, [0, 0, 255, 255]);
      return await canvas.boundingBox();
    }
    const plan = await raster(1, 0.75);
    assert(Math.abs(plan.width / plan.height - 5 / 3) < 0.01);
    const viewer = page.locator("[data-dialog-focus-fallback]");
    await viewer.focus();
    const next = page.getByRole("button", { name: "Next page", exact: true });
    assert(await next.isEnabled());
    // Cloud markup requires no scale. A single real pointer click starts a draft.
    await page.keyboard.press("k");
    await page.mouse.click(plan.x + plan.width / 4, plan.y + plan.height * 0.75);
    await page.locator('button[aria-label="Next page"][aria-disabled="true"]').waitFor();
    await page.keyboard.press("PageDown");
    assert((await viewer.getAttribute("aria-label")).startsWith("PDF viewer, page 1."));
    assert(await next.isDisabled());
    assert(await page.locator('canvas[aria-label="PDF page 1"]').isVisible());
    await page.keyboard.press("Escape");
    await next.click();
    const rotated = await raster(2, 0.25);
    assert(Math.abs(rotated.width / rotated.height - 3 / 5) < 0.01);
    assert.deepEqual(problems, []);
  } finally {
    await browser.close();
  }
}
