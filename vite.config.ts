import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { withContentSecurityPolicy } from "./scripts/contentSecurityPolicy.ts";
import { releaseNotes } from "./scripts/releaseNotes.ts";
import { listPrecacheFiles, serviceWorkerSource } from "./scripts/serviceWorker.ts";

const pdfjsDirectory = `${import.meta.dirname}/node_modules/pdfjs-dist`;
const pdfjsVersion = (
  JSON.parse(readFileSync(`${pdfjsDirectory}/package.json`, "utf8")) as { version: string }
).version;

/**
 * pdf.js reads its decoders, CMaps, fonts and ICC data by fixed file names at run time. Copying
 * them next to the build keeps every request on the same origin; the version in the path stops a
 * cache from pairing the worker with the files of another release.
 */
function pdfjsResources(): Plugin {
  return {
    name: "planispan:pdfjs-resources",
    apply: "build",
    writeBundle({ dir }) {
      const target = `${dir}/pdfjs/${pdfjsVersion}`;
      for (const folder of ["cmaps", "standard_fonts", "iccs", "wasm"]) {
        if (!existsSync(`${pdfjsDirectory}/${folder}`)) {
          throw new Error(`pdfjs-dist ${pdfjsVersion} has no ${folder} folder to copy`);
        }
        cpSync(`${pdfjsDirectory}/${folder}`, `${target}/${folder}`, { recursive: true });
      }
      // Only the PDF scripting sandbox loads this interpreter, and the viewer never runs scripts.
      for (const file of ["quickjs-eval.js", "quickjs-eval.wasm"]) {
        rmSync(`${target}/wasm/${file}`, { force: true });
      }
    },
  };
}

/** Build only: the dev server injects an inline script that a strict policy would block. */
function contentSecurityPolicy(): Plugin {
  return {
    name: "planispan:content-security-policy",
    apply: "build",
    transformIndexHtml: { order: "post", handler: withContentSecurityPolicy },
  };
}

/** Serves the Open Graph image without making offline clients download it. */
function socialPreview(): Plugin {
  return {
    name: "planispan:social-preview",
    apply: "build",
    generateBundle() {
      this.emitFile({
        type: "asset",
        fileName: "planispan-social.png",
        source: readFileSync(`${import.meta.dirname}/assets/planispan-social.png`),
      });
    },
  };
}

/**
 * Emits `sw.js` once everything else is in the output folder, so its precache list covers the
 * page, the hashed assets, the pdf.js worker, the icons and the manifest.
 */
function serviceWorker(): Plugin {
  return {
    name: "planispan:service-worker",
    apply: "build",
    enforce: "post",
    writeBundle: {
      order: "post",
      handler({ dir }, bundle) {
        // Vite flattens guide posters into assets/. Exclude by source, not a filename guess.
        const guidePosters = new Set(
          Object.values(bundle)
            .filter(
              (entry) =>
                entry.type === "asset" &&
                entry.originalFileNames.some(
                  (path) => path.startsWith("assets/guide/") && path.endsWith(".jpg"),
                ),
            )
            .map((entry) => entry.fileName),
        );
        const template = readFileSync(`${import.meta.dirname}/scripts/service-worker.js`, "utf8");
        const source = serviceWorkerSource(
          template,
          listPrecacheFiles(dir!, guidePosters),
          `pdfjs/${pdfjsVersion}/`,
        );
        writeFileSync(`${dir}/sw.js`, source);
      },
    },
  };
}

export default defineConfig(({ mode }) => {
  const isDesktop = mode === "desktop";
  return {
    base: mode === "production" ? "/planispan/" : "/",
    plugins: [
      react(),
      pdfjsResources(),
      ...(mode === "production" ? [socialPreview()] : []),
      // Desktop builds serve assets from the Tauri bundle and enforce CSP via src-tauri/tauri.conf.json.
      ...(isDesktop ? [] : [contentSecurityPolicy(), serviceWorker()]),
      releaseNotes(`${import.meta.dirname}/CHANGELOG.md`),
    ],
    define: {
      __PDFJS_ASSETS__: JSON.stringify(
        mode === "production"
          ? `/planispan/pdfjs/${pdfjsVersion}/`
          : isDesktop
            ? `/pdfjs/${pdfjsVersion}/`
            : "/node_modules/pdfjs-dist/",
      ),
    },
    css: {
      postcss: {
        plugins: [
          {
            // `composes: name from "./file.module.css"` makes postcss-modules prepend that file's CSS
            // as a string, so its declarations have no source file and Vite warned that a PostCSS
            // plugin did not pass `from`. They take the importing file as their source; one with a
            // url() keeps the warning, since its relative path would resolve from the wrong folder.
            postcssPlugin: "planispan:composed-css-source",
            OnceExit(root) {
              const input = root.source?.input;
              if (!input?.file) return;
              root.walkDecls((declaration) => {
                if (declaration.source?.input.file || declaration.value.includes("url(")) return;
                declaration.source = { input };
              });
            },
          },
        ],
      },
    },
    resolve: {
      alias: [
        {
          // react-konva imports the full Konva build; keep only the nodes the viewer uses.
          find: /^konva$/,
          // Absolute: dependency pre-bundling in dev cannot resolve root-relative paths.
          replacement: `${import.meta.dirname}/src/features/viewer/konvaRuntime.ts`,
        },
        {
          // Stops react-konva's context bridge from throwing on every Stage render.
          find: /^its-fine$/,
          replacement: `${import.meta.dirname}/src/features/viewer/itsFineRuntime.ts`,
        },
      ],
    },
    optimizeDeps: {
      // Pre-bundling react-konva inlined its own copy of the aliased Konva runtime: that copy patched
      // the shared prototypes a second time and kept running stale code after the runtime changed.
      // react-konva is served as is so it imports the app's copy. Its Konva core imports are
      // pre-bundled with the app's, so both share one Konva, and so are its CommonJS dependencies.
      exclude: ["react-konva"],
      include: [
        "react-konva > konva/lib/Core.js",
        "react-konva > konva/lib/Global.js",
        "react-konva > react-reconciler",
        "react-konva > react-reconciler/constants.js",
        "react-konva > scheduler",
      ],
    },
    worker: {
      format: "es",
    },
  };
});
