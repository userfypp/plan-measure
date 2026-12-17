/* global document, window, KeyboardEvent -- used in browser callbacks. */
// Opens the production build in Chromium and fails on any page error: the start screen, then the
// sample project, and a fresh two-page plan measured and exported. Run `npm run build` first.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkPdfReplacements } from "./pdf-lifecycle.mjs";
import { checkDrawingFlow } from "./plan-workflow.mjs";
import { checkWorkspaceGeometry } from "./workspace-geometry.mjs";
import { chromium } from "playwright";
import { startPreview } from "./preview.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const port = Number(process.env.SMOKE_PORT || 4184);

async function waitUntil(condition, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error(`Timed out after ${timeoutMs} ms`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

async function check(name, action) {
  process.stdout.write(`${name}… `);
  await action();
  console.log("ok");
}

const { url, close } = await startPreview(port);
let browser;
const problems = [];
try {
  browser = await chromium.launch(
    process.env.SMOKE_CHROMIUM_PATH ? { executablePath: process.env.SMOKE_CHROMIUM_PATH } : {},
  );
  // Blocked: the offline worker has its own check (`perf/pwa.mjs`).
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    serviceWorkers: "block",
  });
  const page = await context.newPage();
  page.setDefaultTimeout(60_000);
  page.on("pageerror", (error) => problems.push(`Page error: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(`Console error: ${message.text()}`);
  });

  await check("Start screen", async () => {
    await page.goto(url);
    await page.getByRole("heading", { name: "Open a plan to start measuring" }).waitFor();
  });

  await check("pdf.js resources", async () => {
    const { version } = JSON.parse(
      readFileSync(path.join(repo, "node_modules/pdfjs-dist/package.json"), "utf8"),
    );
    const response = await fetch(`${url}pdfjs/${version}/wasm/jbig2.wasm`);
    if (!response.ok) throw new Error(`pdf.js WASM decoder not served (${response.status})`);
  });

  await check("Legacy project import and new backup extension", async () => {
    // Exercise the real file input path, which browsers without a native file picker use.
    await page.evaluate(() => {
      Reflect.deleteProperty(window, "showOpenFilePicker");
      Reflect.deleteProperty(Object.getPrototypeOf(window), "showOpenFilePicker");
    });
    await page.getByRole("button", { name: /^Projects/ }).click();
    const [chooser] = await Promise.all([
      page.waitForEvent("filechooser"),
      page.getByRole("button", { name: "Import project" }).click(),
    ]);
    await chooser.setFiles(path.join(repo, "assets/orchard-house-sample.planmeasure"));
    await page.locator('canvas[aria-label^="PDF page"]').first().waitFor();
    await page.locator("[data-measurement-id]").first().waitFor({ state: "attached" });
    await page.getByRole("button", { name: /Save status and backups/ }).click();
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "Export backup (.planispan)" }).click(),
    ]);
    assert.equal(download.suggestedFilename(), "orchard-house-sample.planispan");
  });

  await check(
    "Direct sample starts loading PDF.js and the editor before its download completes",
    async () => {
      const direct = await browser.newPage({ serviceWorkers: "block" });
      const download = Promise.withResolvers();
      try {
        direct.on("pageerror", (error) => problems.push(`Direct sample: ${error.message}`));
        // A busy page has not run any background preloads. Hold the actual sample
        // request until the runtime starts, rather than asserting a time budget.
        await direct.addInitScript(() => {
          window.requestIdleCallback = () => 0;
        });
        await direct.route("**/*.planispan", async (route) => {
          await download.promise;
          await route.continue();
        });
        await Promise.all([
          direct.waitForRequest("**/*.planispan"),
          direct.waitForRequest(/\/assets\/pdf-[\w-]+\.js$/),
          direct.waitForRequest(/\/assets\/PdfViewer-[\w-]+\.js$/),
          direct.goto(`${url}?sample=1`),
        ]);
        download.resolve();
        await direct.locator('canvas[aria-label^="PDF page"]').first().waitFor();
        await direct.locator("[data-measurement-id]").first().waitFor({ state: "attached" });
      } finally {
        download.resolve();
        await direct.close();
      }
    },
  );

  await check("A first PDF open fetches the editor while the worker is still loading", async () => {
    const direct = await browser.newPage({ serviceWorkers: "block" });
    const worker = Promise.withResolvers();
    try {
      direct.on("pageerror", (error) => problems.push(`Direct PDF: ${error.message}`));
      await direct.addInitScript(() => {
        window.requestIdleCallback = () => 0;
      });
      // Withhold idle work and the worker script. A sequential open would
      // now be stuck waiting for the worker before requesting the viewer.
      const viewer = /\/assets\/PdfViewer-[\w-]+\.js$/;
      await direct.route("**/pdf.worker.min-*.mjs", async (route) => {
        await worker.promise;
        await route.continue();
      });
      await direct.goto(url);
      const open = direct.getByRole("button", { name: "Open PDF", exact: true });
      const [chooser] = await Promise.all([direct.waitForEvent("filechooser"), open.click()]);
      await Promise.all([
        direct.waitForRequest(viewer),
        direct.waitForRequest("**/pdf.worker.min-*.mjs"),
        chooser.setFiles(path.join(repo, "assets/orchard-house-sample.pdf")),
      ]);
      worker.resolve();
      await direct.locator('canvas[aria-label^="PDF page"]').first().waitFor();
    } finally {
      worker.resolve();
      await direct.close();
    }
  });

  await check("Sample project", async () => {
    await page.goto(`${url}?sample=1`);
    const canvas = page.locator('canvas[aria-label^="PDF page"]').first();
    await canvas.waitFor();
    await waitUntil(() => canvas.evaluate((element) => element.width > 1 && element.height > 1));
    // The sample ships with measurements; the list holds them even while its panel is closed.
    await page.locator("[data-measurement-id]").first().waitFor({ state: "attached" });
    if (process.env.SMOKE_SCREENSHOT) await page.screenshot({ path: process.env.SMOKE_SCREENSHOT });
  });

  await check("Opening a project in a second tab", async () => {
    const other = await context.newPage();
    other.on("pageerror", (error) => problems.push(`Second tab: ${error.message}`));
    try {
      await other.goto(url);
      const current = other.getByRole("button", { name: /Current/ });
      await current.waitFor();
      const warning = other.getByRole("alert").filter({ hasText: "open in another tab" });
      assert.equal(await warning.count(), 0, "The project list is not an editor");
      await current.click();
      await warning.waitFor();
      assert.equal(await page.getByText(/open in another tab/).count(), 0);
      await warning.getByRole("button", { name: "Dismiss" }).click();
      await warning.waitFor({ state: "hidden" });
      await other.getByRole("button", { name: /Save status and backups/ }).waitFor();
    } finally {
      await other.close();
    }
  });

  await page.keyboard.press("1");
  const parcel = page.getByRole("button", { name: "Select measurement Parcel", exact: true });
  await parcel.click();
  const rename = page.getByRole("button", { name: "Rename selected measurement Parcel" });
  await rename.waitFor();

  await check("IME composition", async () => {
    await rename.click();
    const editor = page.locator("[data-toolbar-inline-editor] input");
    await editor.selectText();
    const session = await page.context().newCDPSession(page);
    try {
      await session.send("Input.imeSetComposition", {
        text: "測量",
        selectionStart: 2,
        selectionEnd: 2,
      });
      const composing = await editor.evaluate((input) => {
        const event = new KeyboardEvent("keydown", {
          key: "Enter",
          bubbles: true,
          cancelable: true,
          isComposing: true,
        });
        input.dispatchEvent(event);
        return !event.defaultPrevented;
      });
      assert.ok(composing, "Enter must remain available to the IME");
      assert.ok(await editor.isVisible());
      assert.equal(await editor.inputValue(), "測量");
      await session.send("Input.imeSetComposition", {
        text: "",
        selectionStart: 0,
        selectionEnd: 0,
      });
      await page.keyboard.press("Escape");
      assert.ok(await rename.isVisible());
    } finally {
      await session.detach();
    }
  });

  await check("Auxiliary mouse buttons on Konva", async () => {
    const pdf = page.locator('canvas[aria-label^="PDF page 2"]').first();
    await pdf.waitFor();
    const canvas = page.locator(".konvajs-content canvas").last();
    // Use page-relative hit points so either sidebar width works. Verify both
    // positions with primary clicks so an empty canvas cannot pass this check.
    const plan = await pdf.boundingBox();
    const stage = await canvas.boundingBox();
    const point = (x, y) => ({
      x: plan.x - stage.x + plan.width * x,
      y: plan.y - stage.y + plan.height * y,
    });
    const house = point(0.18, 0.26);
    const parcelInterior = point(0.065, 0.34);
    for (const [name, position] of [
      ["House", house],
      ["Parcel", parcelInterior],
    ]) {
      await canvas.click({ position });
      await page.getByRole("button", { name: "Rename selected measurement " + name }).waitFor();
    }
    // Auxiliary presses must leave selection alone. The context menu then
    // deliberately selects its target so actions apply to the right measurement.
    for (const [name, position] of [
      ["Parcel", parcelInterior],
      ["House", house],
    ]) {
      await canvas.click({ button: "middle", position });
      assert.ok(await rename.isVisible(), "Middle click changed selection");
      await page.evaluate(() => {
        document.addEventListener(
          "contextmenu",
          () => {
            window.selectionBeforeMenu = document.querySelector(
              'button[aria-label^="Rename selected measurement "]',
            )?.ariaLabel;
          },
          { capture: true, once: true },
        );
      });
      await canvas.click({ button: "right", position });
      await page.locator("[data-viewer-context-menu]").waitFor();
      assert.equal(
        await page.evaluate(() => window.selectionBeforeMenu),
        "Rename selected measurement Parcel",
      );
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "Rename selected measurement " + name }).waitFor();
    }
  });
  await check("Replaced PDF documents are released", () => checkPdfReplacements(browser, url));
  await check("Workspace drawer and dock geometry", () => checkWorkspaceGeometry(page));
  await check("Two-sheet X/Y takeoff and JSON readback", async () => {
    await page.getByRole("button", { name: "Close project" }).click();
    await page.getByRole("heading", { name: "Open a plan to start measuring" }).waitFor();
    await checkDrawingFlow(page);
  });
} catch (error) {
  problems.push(String(error));
} finally {
  try {
    await browser?.close();
  } finally {
    await close();
  }
}

if (problems.length) {
  console.error(`\nSmoke test failed:\n${problems.map((problem) => `- ${problem}`).join("\n")}`);
  process.exit(1);
}
