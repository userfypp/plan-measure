/* global window */
import assert from "node:assert/strict";
import { PDFDocument } from "pdf-lib";
import { instrument, ready } from "./browser.mjs";

// Observe the real PDF.js proxies at promise resolution. Only WeakRefs escape this
// callback; no React internals, production hooks, saved projects or heap-size thresholds.
function observeDocuments() {
  const refs = [];
  const original = Promise.withResolvers;
  Promise.withResolvers = function () {
    const capability = original.call(this);
    const resolve = capability.resolve;
    capability.resolve = (value) => {
      if (
        typeof value?.getPage === "function" &&
        typeof value?.getPageLabels === "function" &&
        value.loadingTask?.docId &&
        !refs.some((ref) => ref.deref() === value)
      ) {
        refs.push(new WeakRef(value));
      }
      resolve(value);
    };
    return capability;
  };
  window.pdfLifetimes = () =>
    refs.map((ref) => {
      const pdf = ref.deref();
      return pdf ? { pages: pdf.numPages, destroyed: pdf.loadingTask.destroyed } : null;
    });
  Reflect.deleteProperty(window, "showOpenFilePicker");
  Reflect.deleteProperty(Object.getPrototypeOf(window), "showOpenFilePicker");
}

export async function checkPdfReplacements(browser, url) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    serviceWorkers: "block",
  });
  try {
    await context.addInitScript(instrument);
    await context.addInitScript(observeDocuments);
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const button = (name) => page.getByRole("button", { name, exact: true });
    await page.goto(url);
    const count = 6;
    for (let i = 0; i < count; i++) {
      const pdf = await PDFDocument.create();
      const pages = 1 + (i % 2);
      for (let n = 0; n < pages; n++) pdf.addPage([600 + i, 800]);
      const file = {
        name: `plan-${i}.pdf`,
        mimeType: "application/pdf",
        buffer: Buffer.from(await pdf.save()),
      };
      if (i === 0) {
        await page.locator('input[accept="application/pdf,.pdf"]').setInputFiles(file);
      } else {
        await page.getByRole("button", { name: /^Projects/ }).click();
        const [picker] = await Promise.all([
          page.waitForEvent("filechooser"),
          button("Open PDF").click(),
        ]);
        await picker.setFiles(file);
      }
      await page.getByText(file.name, { exact: true }).first().waitFor();
      await ready(page);
      const states = await page.evaluate(() => window.pdfLifetimes());
      assert.equal(states.length, i + 1, "Expected one new PDF.js document for each open");
      assert.deepEqual(states.at(-1), { pages, destroyed: false });
      if (pages === 2) {
        await button("Next page").click();
        await page.locator('canvas[aria-label="PDF page 2"]').waitFor();
      }
      await button("Zoom in").click();
      await button("Zoom out").click();
      if (i === 2) {
        await button("Pages").click();
        await page.getByRole("listbox", { name: "Pages list" }).locator("canvas").first().waitFor();
      }
    }
    let states;
    const deadline = Date.now() + 10_000;
    do {
      await page.requestGC();
      states = await page.evaluate(() => window.pdfLifetimes());
      if (states.slice(0, -1).every((state) => state === null)) break;
      await new Promise((resolve) => setTimeout(resolve, 150));
    } while (Date.now() < deadline);
    assert.deepEqual(
      states,
      [...Array(count - 1).fill(null), { pages: 2, destroyed: false }],
      "Replaced PDFs must be collectible without closing the current project",
    );
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}
