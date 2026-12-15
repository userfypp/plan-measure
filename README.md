<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/planispan-logo-dark.svg" />
    <img align="right" src="assets/planispan-logo.png" alt="" width="40" height="40" />
  </picture>
  Planispan
</h1>

Planispan is a free, open-source tool for measuring PDF plans and estimating costs. Your drawings stay on your device. No account required.

[Open Planispan](https://planispan.github.io/planispan/) · [Try the sample](https://planispan.github.io/planispan/?sample=1) · [Download for desktop](https://github.com/planispan/planispan/releases)

<picture>
  <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme: dark)" srcset="assets/screenshots/planispan-overview-dark.webp" />
  <source media="(prefers-reduced-motion: reduce)" srcset="assets/screenshots/planispan-overview.webp" />
  <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/planispan-demo-dark.webp" />
  <img src="assets/screenshots/planispan-demo.webp" alt="Tracing the L-shaped living room in Orchard House. Measurements lists the area and perimeter for the current floor plan." />
</picture>

## Measure your first room

1. Open a PDF and set the scale using a known distance or the printed drawing scale. The [sample project](https://planispan.github.io/planispan/?sample=1) is already calibrated.
2. Press `P` for Polygon. Click each corner, then click the first one again to close the outline.
3. Give the room a name. In Measurements, choose the “This page” filter to see the area and perimeter of each room on the sheet.

## Build a quantity takeoff

- Measure lengths, trace areas and subtract openings. Snap to lines in vector PDFs or set separate horizontal and vertical scales for distorted scans.
- Count symbols individually or use Find similar to review matches across a drawing.
- Group measurements by classification in Takeoff and enter unit prices to estimate costs.
- Compare revisions in Plan Compare and mark changes with revision clouds.
- Export quantities to CSV, XLSX, ODS or JSON. Share an annotated PDF with your team.

## Keep your work

Protected PDFs open for viewing and measuring. Planispan asks for the password again when you reopen the project. Encrypted PDFs cannot be exported as annotated PDFs.

Planispan saves projects in the current browser profile or desktop app. Before switching devices or clearing site data, export a `.planispan` backup. It includes the PDF and your editable measurements.

[Moving from Plan Measure?](docs/user-guide.md#moving-from-plan-measure) You can still open `.planmeasure` backups.

To [work offline](docs/user-guide.md#install-the-app-and-use-it-offline), open each PDF once while connected so Planispan can cache any extra resources it needs. You can also [install the desktop app](docs/DESKTOP.md) on macOS, Windows or Linux.

## Development

[![CI](https://github.com/planispan/planispan/actions/workflows/ci.yml/badge.svg)](https://github.com/planispan/planispan/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/planispan/planispan)](https://github.com/planispan/planispan/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-2c5e6b)](LICENSE)

Use Node.js 24.

```sh
npm ci
npm run dev
npm test
```

[Architecture](docs/ARCHITECTURE.md) · [Contributing](docs/CONTRIBUTING.md) · [Performance](docs/PERFORMANCE.md) · [Roadmap](docs/ROADMAP.md) · [Changelog](CHANGELOG.md)

Created and maintained by [Álex](docs/CREDITS.md).
