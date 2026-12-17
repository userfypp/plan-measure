import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";

export interface PrecacheFile {
  /** Path relative to the output folder, with `/` separators. */
  path: string;
  hash: string;
}

/**
 * Every emitted file the worker precaches: the page, its JS and CSS, the pdf.js worker, the icons
 * and the manifest. Guide videos and posters and versioned pdf.js resources are optional, so the
 * worker caches them at run time; source maps and the worker itself are never precached.
 */
export function listPrecacheFiles(
  directory: string,
  guidePosters: ReadonlySet<string> = new Set(),
): PrecacheFile[] {
  const files: PrecacheFile[] = [];
  const visit = (relative: string) => {
    for (const entry of readdirSync(join(directory, relative), { withFileTypes: true })) {
      const path = posix.join(relative, entry.name);
      if (entry.isDirectory()) {
        if (path !== "pdfjs") visit(path);
      } else if (
        path !== "sw.js" &&
        path !== "planispan-social.png" &&
        !path.endsWith(".map") &&
        !path.endsWith(".mp4") &&
        !guidePosters.has(path)
      ) {
        const hash = createHash("sha256")
          .update(readFileSync(join(directory, path)))
          .digest("hex");
        files.push({ path, hash });
      }
    }
  };
  visit("");
  return files.sort((a, b) => (a.path < b.path ? -1 : 1));
}

/**
 * The installing worker must not write to the active cache, even if only its code changed.
 */
export function serviceWorkerSource(
  template: string,
  files: readonly PrecacheFile[],
  pdfjsPrefix: string,
): string {
  const version = createHash("sha256")
    .update(template)
    .update("\0")
    .update(pdfjsPrefix)
    .update("\0")
    .update(files.map(({ path, hash }) => `${path}:${hash}`).join("\n"))
    .digest("hex")
    .slice(0, 16);
  const manifest = JSON.stringify(
    Object.fromEntries(
      files.map(({ path, hash }) => [
        path,
        path.startsWith("assets/") ? `sha256-${Buffer.from(hash, "hex").toString("base64")}` : null,
      ]),
    ),
    null,
    2,
  );
  return template
    .replace("__VERSION__", () => version)
    .replace("/*PRECACHE_FILES*/ {}", () => manifest)
    .replace("__PDFJS_PREFIX__", () => pdfjsPrefix);
}
