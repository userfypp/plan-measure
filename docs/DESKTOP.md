# Desktop build (Tauri v2)

Plan Measure can be packaged as a lightweight native desktop application for macOS, Windows, and Linux using [Tauri v2](https://v2.tauri.app/).

The web application stays 100% free of desktop dependencies: the desktop shell lives in `src-tauri/` and connects to the frontend exclusively through the lazy `src/services/platformFile.ts` adapter when `window.__TAURI_INTERNALS__` is present.

## Prerequisites

- Node.js 24 (pinned in `.nvmrc`)
- Rust toolchain (`rustup`, `rustc`, `cargo`)
- Tauri v2 CLI (`cargo install tauri-cli --version "^2"`)
- Platform system libraries required by [Tauri v2 prerequisites](https://v2.tauri.app/start/prerequisites/) (Xcode Command Line Tools on macOS, WebView2/MSVC on Windows, WebKitGTK on Linux)

## Local development

```bash
npm ci
cargo tauri dev
```

`cargo tauri dev` starts the Vite dev server on `http://localhost:5173` and opens the native desktop window pointing to it.

## Production bundle

```bash
cargo tauri build
```

This runs `npm run build:desktop` (building `dist/` at root base `/` with bundled PDF.js assets) and packages native installers for the current platform under `src-tauri/target/release/bundle/`.

## Native capabilities and security

- **Direct project file open and save**: Opening or saving `.planmeasure` files uses native OS file dialogs (`tauri-plugin-dialog`) and streams raw binary bytes directly over Tauri IPC.
- **OS file associations**: `.planmeasure` and `.pdf` files are registered in `src-tauri/tauri.conf.json` so opening a file from Finder/Explorer or CLI launches directly into Plan Measure.
- **Explicit path allowlist**: Rust only reads or writes file paths explicitly returned by a native file dialog or OS file-open event. Arbitrary filesystem paths are rejected.
- **Strict CSP**: Desktop builds enforce a self-contained Content Security Policy in `src-tauri/tauri.conf.json` with no external network hosts.

## Manual CI builds

Run the **Desktop Build** workflow (`.github/workflows/desktop.yml`) from the GitHub Actions tab (`workflow_dispatch`) to produce macOS (Apple Silicon and Intel), Windows, and Linux desktop artifacts on demand without slowing down regular web PR checks.
