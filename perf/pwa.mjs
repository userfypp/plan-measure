// Checks that the production build installs and starts offline: the manifest is valid and its icons
// load, the service worker activates and precaches the build, and after going offline the app still
// opens (start screen and sample project) with no failed same-origin request and no CSP violation.
// Run `npm run build` first, then `npm run test:pwa`.
/* global window, document, navigator, caches -- referenced only inside page.evaluate callbacks, which run in the browser. */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { chromium } from "playwright";
import { startPreview } from "./preview.mjs";

const port = Number(process.env.PWA_PORT || 4186);

async function waitUntil(condition, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error(`Timed out after ${timeoutMs} ms`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function check(name, action) {
  process.stdout.write(`${name}… `);
  await action();
  console.log("ok");
}

/** Width and height from a PNG's IHDR chunk. */
function pngSize(bytes) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert(Buffer.from(bytes.subarray(0, 8)).equals(signature), "icon is not a PNG");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return `${view.getUint32(16)}x${view.getUint32(20)}`;
}

const { url, close } = await startPreview(port);
let browser;
const problems = [];
try {
  browser = await chromium.launch(
    process.env.SMOKE_CHROMIUM_PATH ? { executablePath: process.env.SMOKE_CHROMIUM_PATH } : {},
  );
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    serviceWorkers: "allow",
  });
  await context.addInitScript(() => {
    window.__cspViolations = [];
    document.addEventListener("securitypolicyviolation", (event) => {
      window.__cspViolations.push(`${event.violatedDirective} ${event.blockedURI}`);
    });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(60_000);
  page.on("pageerror", (error) => problems.push(`Page error: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(`Console error: ${message.text()}`);
  });
  const sameOrigin = (request) => request.url().startsWith(new URL(url).origin);
  let offline = false;
  page.on("requestfailed", (request) => {
    // The app preloads its lazy chunks while idle (`preloadWhenIdle`) and retries any preload that
    // fails. The reload that goes offline cancels the previous document's preloads still in flight;
    // newer Playwright versions report that cancellation. A chunk the worker cannot serve fails
    // with another error (net::ERR_FAILED), so only cancellations are skipped.
    if (request.failure()?.errorText === "net::ERR_ABORTED") return;
    if (offline && sameOrigin(request)) {
      problems.push(`Failed offline request: ${request.url()} (${request.failure()?.errorText})`);
    }
  });
  page.on("response", (response) => {
    if (sameOrigin(response.request()) && response.status() >= 400) {
      problems.push(`HTTP ${response.status()}: ${response.url()}`);
    }
  });
  const readCspViolations = () => page.evaluate(() => window.__cspViolations);
  const appStarts = () =>
    page.getByRole("heading", { name: "Open a plan to start measuring" }).waitFor();

  const worker = await (await fetch(`${url}sw.js`)).text();
  const version = /const VERSION = "(\w+)"/.exec(worker)?.[1];
  const precacheFiles = JSON.parse(
    /const PRECACHE_FILES = (\{[\s\S]*?\});/.exec(worker)?.[1] ?? "null",
  );
  const precache = Object.keys(precacheFiles ?? {});
  assert(version && precache.length > 0, "sw.js has no version or list");
  for (const file of precache) {
    if (file.startsWith("assets/")) {
      assert(precacheFiles[file]?.startsWith("sha256-"), `Missing integrity for ${file}`);
    }
  }
  assert(precache.includes("index.html"), "index.html is not precached");
  assert(
    !precache.some((file) => file.startsWith("pdfjs/")),
    "pdf.js resources must be cached at run time, not precached",
  );

  await check("Manifest and icons", async () => {
    await page.goto(url);
    await appStarts();
    const manifestUrl = await page.evaluate(
      () => document.querySelector('link[rel="manifest"]')?.href,
    );
    assert(manifestUrl === `${url}manifest.webmanifest`, `Manifest link is ${manifestUrl}`);
    const manifest = await (await fetch(manifestUrl)).json();
    assert(manifest.name === "Planispan" && manifest.short_name, "Manifest has no name");
    const projectExtensions = manifest.file_handlers?.[0]?.accept?.["application/octet-stream"];
    assert(
      projectExtensions?.includes(".planispan") && projectExtensions.includes(".planmeasure"),
      "Manifest must accept both new and legacy project backups",
    );
    assert(manifest.display === "standalone", "Manifest is not standalone");
    assert(new URL(manifest.start_url, manifestUrl).href === url, "start_url is not the app");
    assert(new URL(manifest.scope, manifestUrl).href === url, "scope is not the app");
    assert(/^#[0-9a-f]{6}$/i.test(manifest.theme_color), "Manifest has no theme_color");
    assert(/^#[0-9a-f]{6}$/i.test(manifest.background_color), "Manifest has no background_color");
    const sizes = [];
    for (const icon of manifest.icons) {
      const response = await fetch(new URL(icon.src, manifestUrl));
      assert(response.ok, `Icon ${icon.src} not served (${response.status})`);
      const actual = pngSize(new Uint8Array(await response.arrayBuffer()));
      assert(actual === icon.sizes, `Icon ${icon.src} is ${actual}, manifest says ${icon.sizes}`);
      sizes.push(`${icon.sizes}${icon.purpose === "maskable" ? " maskable" : ""}`);
    }
    for (const required of ["192x192", "512x512", "512x512 maskable"]) {
      assert(sizes.includes(required), `Manifest has no ${required} icon`);
    }
  });

  await check("Service worker precaches the build", async () => {
    await waitUntil(() =>
      page.evaluate(async () => {
        const registration = await navigator.serviceWorker.getRegistration();
        return registration?.active?.state === "activated";
      }),
    );
    const missing = await page.evaluate(
      async ([name, files]) => {
        const cache = await caches.open(name);
        const missing = [];
        for (const file of files) {
          if (!(await cache.match(new URL(file, document.baseURI)))) missing.push(file);
        }
        return missing;
      },
      [`planispan-precache-${version}`, precache],
    );
    assert(missing.length === 0, `Not precached: ${missing.join(", ")}`);
  });

  await check("Online reload is served by the worker", async () => {
    await page.reload();
    await appStarts();
    assert(
      await page.evaluate(() => navigator.serviceWorker.controller !== null),
      "The page is not controlled by the worker",
    );
  });

  // Test actual byte ranges without depending on a particular CI browser codec.
  await page.getByRole("button", { name: "Help & getting started" }).click();
  const [guideClip, guidePoster] = await page
    .locator("dialog video")
    .evaluate((video) => [video.src, video.poster]);
  const range = (bytes) =>
    page.evaluate(
      async ([src, requested]) => {
        const response = await fetch(src, { headers: { Range: requested } });
        return [
          response.status,
          response.headers.get("Content-Range"),
          response.headers.get("Content-Type"),
          (await response.arrayBuffer()).byteLength,
        ];
      },
      [guideClip, bytes],
    );
  await check("Guide media cache on demand", async () => {
    assert(!precache.some((file) => file.endsWith(".mp4")), "Guide videos should load on demand");
    // Vite flattens asset paths. Match actual guide bytes, not a guessed dist subdirectory.
    const precachedHashes = new Set(Object.values(precacheFiles));
    const guideDir = new URL("../assets/guide/", import.meta.url);
    for (const poster of readdirSync(guideDir).filter((name) => name.endsWith(".jpg"))) {
      const digest = createHash("sha256")
        .update(readFileSync(new URL(poster, guideDir)))
        .digest("base64");
      assert(!precachedHashes.has(`sha256-${digest}`), `Precached guide poster: ${poster}`);
    }
    await waitUntil(() =>
      page.evaluate(
        async ([src, name]) => !!(await caches.match(src, { cacheName: name })),
        [guidePoster, `planispan-runtime-${version}`],
      ),
    );

    const [status, header, type, length] = await range("bytes=0-1");
    assert(
      status === 206 &&
        header.startsWith("bytes 0-1/") &&
        type?.startsWith("video/mp4") &&
        length === 2,
      "Missing video range",
    );
  });

  await check("Offline start screen", async () => {
    await context.setOffline(true);
    offline = true;
    await page.reload();
    await appStarts();
    assert(
      await page.evaluate(() => navigator.serviceWorker.controller !== null),
      "The offline page is not controlled by the worker",
    );
  });

  await check("Offline guide poster and video seeking", async () => {
    const posterLoads = await page.evaluate(async (src) => {
      const image = document.createElement("img");
      image.src = src;
      await image.decode();
      return image.naturalWidth > 0;
    }, guidePoster);
    assert(posterLoads, "Guide poster did not load offline");
    const [status, header, type, length] = await range("bytes=512-1023");
    assert(
      status === 206 &&
        header.startsWith("bytes 512-1023/") &&
        type?.startsWith("video/mp4") &&
        length === 512,
      "Missing cached range",
    );
    const [suffixStatus, suffixHeader, suffixType, suffixLength] = await range("bytes=-128");
    assert(
      suffixStatus === 206 &&
        /^bytes \d+-\d+\/\d+$/.test(suffixHeader) &&
        suffixType?.startsWith("video/mp4") &&
        suffixLength === 128,
      "Missing suffix range",
    );
  });

  await check("Offline sample project", async () => {
    await page.goto(`${url}?sample=1`);
    const canvas = page.locator('canvas[aria-label^="PDF page"]').first();
    await canvas.waitFor();
    await waitUntil(() => canvas.evaluate((element) => element.width > 1 && element.height > 1));
    await page.locator("[data-measurement-id]").first().waitFor({ state: "attached" });
  });

  await check("No CSP violations", async () => {
    const violations = await readCspViolations();
    assert(violations.length === 0, `CSP violations: ${violations.join("; ")}`);
  });

  await check("Explicit update with two app windows", async () => {
    const updates = await browser.newContext({ serviceWorkers: "allow" });
    try {
      // Use a distinct script URL for the previous registration. Both workers run the
      // emitted code, and the second window gets the production app's real update flow.
      const first = await updates.newPage();
      await first.route(url, (route) =>
        route.fulfill({ contentType: "text/html", body: "<title>Previous version</title>" }),
      );
      await first.goto(url);
      await first.evaluate(async () => {
        await navigator.serviceWorker.register("./sw.js?previous");
        await navigator.serviceWorker.ready;
      });
      const app = await updates.newPage();
      app.on("pageerror", (error) => problems.push(`Update: ${error.message}`));
      await app.goto(url);
      const reload = app.getByRole("button", { name: "Reload", exact: true });
      await reload.click();
      await app.getByText("Close other Planispan tabs", { exact: false }).waitFor();
      assert(
        await app.evaluate(async () => {
          const registration = await navigator.serviceWorker.getRegistration();
          return (
            navigator.serviceWorker.controller?.scriptURL.endsWith("?previous") &&
            registration?.waiting?.state === "installed"
          );
        }),
        "The old worker should still be active while another window is open",
      );
      await first.close();
      await Promise.all([app.waitForEvent("load"), reload.click()]);
      assert(
        await app.evaluate(() => navigator.serviceWorker.controller?.scriptURL.endsWith("/sw.js")),
        "Reload did not activate the new worker",
      );
      await app.getByRole("heading", { name: "Open a plan to start measuring" }).waitFor();
    } finally {
      await updates.close();
    }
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
  console.error(`\nPWA test failed:\n${problems.map((problem) => `- ${problem}`).join("\n")}`);
  process.exit(1);
}
