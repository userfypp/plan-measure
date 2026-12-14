<img src="assets/planispan-logo.svg" alt="" width="68" height="68" />

# Planispan

Free, private PDF plan measurement and quantity takeoff, in your browser or on desktop.

**[Open Planispan (Web App)](https://planispan.github.io/planispan/)** · **[Try Interactive Sample](https://planispan.github.io/planispan/?sample=1)** · **[Download for desktop](https://github.com/planispan/planispan/releases)**

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/planispan-overview-dark.webp" />
  <img src="assets/screenshots/planispan-overview.webp" alt="Planispan showing Orchard House with Measurements filtered to This page on the ground floor plan" />
</picture>

## Why Planispan?

Measure a single room or take off a complete drawing set without setting up an account, buying a subscription, or uploading plans. Calibrate directly from a known dimension on the sheet, then group measurements and apply unit rates to put together a quick estimate.

PDFs and edits stay on your device. Install the web app for offline use, or use the macOS, Windows, or Linux desktop build. Planispan is free and open source under the [MIT license](LICENSE).

## What you can do

- Calibrate each PDF sheet by a known distance, drawing ratio, or separate X and Y distances.
- Snap to PDF vector geometry for precise points on vector drawings.
- Draw lines, polylines, polygons with cutouts, rectangles, ellipses, and revision clouds.
- Count symbols manually or use **Find similar** to find and review matching symbols.
- Group quantities by classification and apply unit prices in **Takeoff**.
- Compare drawing revisions visually with **Plan Compare**.
- Use customizable keyboard shortcuts and export CSV, XLSX, ODS, JSON, or annotated PDF. Create a `.planispan` backup to keep the PDF and editable measurements together.

## Quick start

1. **Open a PDF** or [try the sample](https://planispan.github.io/planispan/?sample=1).
2. **Set the scale** using a known distance or the sheet's printed scale.
3. **Measure and count** on the drawing. Turn on vector snap when precise geometry is available.
4. **Review Takeoff** for quantities and prices, then export your results or an editable backup.

## Good to know

- Autosave stores projects in your current browser profile or desktop app. Export a backup before clearing site data or switching devices.
- **Moving from Plan Measure?** [Export from the old app and import into Planispan](docs/user-guide.md#moving-from-plan-measure). Existing `.planmeasure` backups still open.
- Open plans that need extra PDF resources once online before relying on them offline. See [the user guide](docs/user-guide.md#install-the-app-and-use-it-offline).
- For installation and platform-specific notes, see [Desktop](docs/DESKTOP.md).

## Development

[![CI](https://github.com/planispan/planispan/actions/workflows/ci.yml/badge.svg)](https://github.com/planispan/planispan/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/planispan/planispan)](https://github.com/planispan/planispan/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-2c5e6b)](LICENSE)

Use Node.js 24:

```sh
npm ci
npm run dev
npm test
```

[Architecture](docs/ARCHITECTURE.md) · [Contributing](docs/CONTRIBUTING.md) · [Performance](docs/PERFORMANCE.md) · [Roadmap](docs/ROADMAP.md) · [Changelog](CHANGELOG.md)

Created and maintained by Álex. See [Credits](docs/CREDITS.md).
