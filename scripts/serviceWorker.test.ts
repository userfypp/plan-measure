import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { listPrecacheFiles, serviceWorkerSource } from "./serviceWorker";

const template = readFileSync(join(import.meta.dirname, "service-worker.js"), "utf8");

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function build(files: Record<string, string>): string {
  const folder = mkdtempSync(join(tmpdir(), "service-worker-"));
  folders.push(folder);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(folder, path, ".."), { recursive: true });
    writeFileSync(join(folder, path), content);
  }
  return folder;
}

describe("listPrecacheFiles", () => {
  it("lists the shell and its assets but not guide media, pdf.js resources, source maps or the worker", () => {
    const folder = build({
      "index.html": "<html>",
      "sw.js": "worker",
      "manifest.webmanifest": "{}",
      "assets/index-abc.js": "js",
      "assets/scale-light-abc.mp4": "video",
      "assets/guide/scale-light.jpg": "poster",
      "assets/guide/measure-dark.mp4": "video",
      "assets/index-abc.js.map": "map",
      "pdfjs/1.0.0/wasm/a.wasm": "wasm",
    });
    expect(listPrecacheFiles(folder).map(({ path }) => path)).toEqual([
      "assets/index-abc.js",
      "index.html",
      "manifest.webmanifest",
    ]);
  });
});

describe("serviceWorkerSource", () => {
  const files = [
    { path: "assets/a.js", hash: "1" },
    { path: "index.html", hash: "2" },
  ];

  it("injects the precache list, the version and the pdf.js prefix", () => {
    const source = serviceWorkerSource(template, files, "pdfjs/1.0.0/");
    expect(source).toContain('"assets/a.js"');
    expect(source).toContain('"index.html"');
    expect(source).toContain('PDFJS_PREFIX = "pdfjs/1.0.0/"');
    expect(source).not.toContain("__VERSION__");
    expect(source).not.toContain("/*PRECACHE_FILES*/");
  });

  it("isolates changes to files, worker code and the PDF.js resource prefix", () => {
    const version = (list: typeof files, worker = template, prefix = "p/") =>
      /VERSION = "(\w+)"/.exec(serviceWorkerSource(worker, list, prefix))?.[1];
    expect(version(files)).not.toBe(version(files, template + "\n// updated"));
    expect(version(files)).not.toBe(version(files, template, "other/"));
    expect(version(files)).toBe(version([...files]));
    expect(version(files)).not.toBe(version([files[0]!, { path: "index.html", hash: "3" }]));
  });
});

describe("service worker installation", () => {
  const scope = "https://example.test/planispan/";
  const asset = new URL("assets/a.js", scope);
  const integrity = "sha256-ungWv48Bz+pBQUDeXa4iI7ADYaOWF3qctBD/YfIAFa0="; // SHA-256 of "abc"

  function worker(supportsIntegrity = true) {
    const files = listPrecacheFiles(build({ "assets/a.js": "abc", "index.html": "<html>" }));
    const source = serviceWorkerSource(template, files, "pdfjs/1/");
    const request = vi
      .fn<typeof fetch>()
      .mockImplementation(async (url) =>
        String(url) === asset.href
          ? new Response("abc", { headers: { "Content-Type": "text/javascript; charset=utf-8" } })
          : new Response("<html>"),
      );
    const put = vi.fn();
    type Install = (event: { waitUntil: (promise: Promise<void>) => void }) => void;
    let install!: Install;
    runInNewContext(source, {
      URL,
      Request: supportsIntegrity ? Request : class {},
      fetch: request,
      caches: { open: async () => ({ put }) },
      self: {
        registration: { scope },
        addEventListener(name: string, listener: Install) {
          if (name === "install") install = listener;
        },
      },
    });
    const start = () => new Promise<void>((resolve) => install({ waitUntil: resolve }));
    return { start, request, put };
  }

  it("reuses only integrity-checked assets and always reloads the shell", async () => {
    const { start, request, put } = worker();
    await start();
    expect(request).toHaveBeenCalledWith(asset, {
      cache: "force-cache",
      integrity,
      priority: "low",
    });
    expect(request).toHaveBeenCalledWith(new URL("index.html", scope), { cache: "reload" });
    expect(put).toHaveBeenCalledTimes(3); // One asset, the shell and its scope alias.
  });

  it("recovers from a stale HTTP cache entry with one fresh, checked fetch", async () => {
    const { start, request, put } = worker();
    request.mockRejectedValueOnce(new TypeError("integrity mismatch"));
    await start();
    expect(request).toHaveBeenCalledWith(asset, { cache: "reload", integrity, priority: "low" });
    expect(request).toHaveBeenCalledTimes(3);
    expect(put).toHaveBeenCalledTimes(3);
  });

  it.each([
    { status: 404, headers: { "Content-Type": "text/javascript" } },
    { status: 206, headers: { "Content-Type": "text/javascript" } },
    { status: 200, headers: { "Content-Type": "text/javascript", Vary: "*" } },
    { status: 200, headers: { "Content-Type": "text/html" } },
  ])("retries unusable HTTP cache hits with valid bytes: %o", async (init) => {
    const { start, request, put } = worker();
    request.mockResolvedValueOnce(new Response("abc", init));
    await start();
    expect(request).toHaveBeenCalledWith(asset, { cache: "reload", integrity, priority: "low" });
    expect(put).toHaveBeenCalledTimes(3);
  });

  it("never writes if the fresh asset also fails integrity", async () => {
    const { start, request, put } = worker();
    request.mockImplementation(async (url) => {
      if (String(url) === asset.href) throw new TypeError("integrity mismatch");
      return new Response("<html>");
    });
    await expect(start()).rejects.toThrow("integrity mismatch");
    expect(request).toHaveBeenCalledWith(asset, {
      cache: "force-cache",
      integrity,
      priority: "low",
    });
    expect(request).toHaveBeenCalledWith(asset, { cache: "reload", integrity, priority: "low" });
    expect(request).toHaveBeenCalledTimes(3);
    expect(put).not.toHaveBeenCalled();
  });

  it("bypasses the HTTP cache in browsers without request integrity", async () => {
    const { start, request } = worker(false);
    await start();
    expect(request).toHaveBeenCalledWith(asset, { cache: "reload" });
  });
});
