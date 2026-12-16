import { stylesheet } from "../../test/cssTestUtils";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import type { Measurement, PageState } from "../../types/domain";
import { resetAppPreferences, setAppPreference } from "../../utils/appPreferences";
import { MeasurementCollection } from "./MeasurementCollection";
import { MeasurementGroup } from "./MeasurementGroup";
import { MeasurementRow } from "./MeasurementRow";
import { MeasurementsHeader } from "./MeasurementsHeader";
import {
  createMeasurementViewModel,
  getMeasurementEmptyMessage,
  type MeasurementValueLabelCache,
  shouldRenderMeasurement,
} from "./measurementViewModels";

const measurementPanelCss = stylesheet("MeasurementPanel.module.css");
const measurementCollectionCss = stylesheet("MeasurementCollection.module.css");
const measurementGroupCss = stylesheet("MeasurementGroup.module.css");
const measurementRowCss = stylesheet("MeasurementRow.module.css");

const measurement: Measurement = {
  id: "line-1",
  type: "line",
  name: "Hallway",
  points: [
    { x: 0, y: 0 },
    { x: 10, y: 0 },
  ],
  calibrationId: "scale-1",
  classificationValueIds: [],
  visible: true,
};

const page: PageState = {
  pageNumber: 1,
  calibrations: [
    {
      id: "scale-1",
      name: "Main plan",
      mode: "uniform",
      start: { x: 0, y: 0 },
      end: { x: 10, y: 0 },
      referenceDistanceMm: 1000,
    },
  ],
  activeCalibrationId: "scale-1",
  nextCalibrationNumber: 2,
  measurements: [measurement],
  nextMeasurementNumber: {
    line: 2,
    polyline: 1,
    polygon: 1,
    rectangle: 1,
    ellipse: 1,
    cloud: 1,
    count: 1,
  },
};

function viewModel(selected = false, candidate = measurement) {
  return createMeasurementViewModel(page, candidate, "m", selected);
}

describe("measurement view models", () => {
  it("keeps row presentation independent from domain objects", () => {
    expect(viewModel(true)).toEqual({
      id: "line-1",
      type: "line",
      name: "Hallway",
      typeLabel: "Line",
      valueLabel: "1.00 m",
      calibrationSummary: "Main plan · Uniform",
      hasCalibration: true,
      visible: true,
      selected: true,
    });
  });

  it("reformats an existing measurement immediately when display precision changes", () => {
    expect(createMeasurementViewModel(page, measurement, "m", false, 2).valueLabel).toBe("1.00 m");
    expect(createMeasurementViewModel(page, measurement, "m", false, 6).valueLabel).toBe(
      "1.000000 m",
    );
    expect(measurement.points).toEqual([
      { x: 0, y: 0 },
      { x: 10, y: 0 },
    ]);
  });

  describe("value label cache", () => {
    afterEach(() => resetAppPreferences());

    function cachedLabel(
      cache: MeasurementValueLabelCache,
      candidatePage = page,
      candidate = measurement,
      displayUnit: "m" | "cm" = "m",
      decimals: 2 | 3 = 2,
    ) {
      return createMeasurementViewModel(
        candidatePage,
        candidate,
        displayUnit,
        false,
        decimals,
        "auto",
        cache,
      ).valueLabel;
    }

    it("reuses the value of an unchanged measurement", () => {
      const cache: MeasurementValueLabelCache = new WeakMap();
      expect(cachedLabel(cache)).toBe("1.00 m");
      const entry = cache.get(measurement);
      expect(cachedLabel(cache)).toBe("1.00 m");
      expect(cache.get(measurement)).toBe(entry);
    });

    it("recomputes the value when the scale, settings or number format change", () => {
      const cache: MeasurementValueLabelCache = new WeakMap();
      const longer: Measurement = {
        ...measurement,
        points: [
          { x: 0, y: 0 },
          { x: 12345, y: 0 },
        ],
      };
      const calibration = page.calibrations[0]!;
      if (calibration.mode !== "uniform") throw new Error("Expected uniform calibration.");
      const rescaled: PageState = {
        ...page,
        calibrations: [{ ...calibration, referenceDistanceMm: 2000 }],
      };
      // Each step changes one input from the previous one.
      expect(cachedLabel(cache, page, longer)).toBe("1234.50 m");
      expect(cachedLabel(cache, page, longer, "cm")).toBe("123450.00 cm");
      expect(cachedLabel(cache, page, longer, "cm", 3)).toBe("123450.000 cm");
      expect(cachedLabel(cache, rescaled, longer, "cm", 3)).toBe("246900.000 cm");
      setAppPreference("thousandsSeparator", "comma");
      expect(cachedLabel(cache, rescaled, longer, "cm", 3)).toBe("246,900.000 cm");
      setAppPreference("thousandsSeparator", "space");
      setAppPreference("decimalSeparator", "comma");
      const spaced = cachedLabel(cache, rescaled, longer, "cm", 3);
      setAppPreference("decimalSeparator", "point");
      expect(cachedLabel(cache, rescaled, longer, "cm", 3)).not.toBe(spaced);
      expect(cachedLabel(cache, { ...page, calibrations: [] }, longer)).toBe("Scale unavailable");
    });
  });

  it("formats decimal imperial and architectural values through the shared view model", () => {
    const baseCalibration = page.calibrations[0]!;
    if (baseCalibration.mode !== "uniform") throw new Error("Expected uniform calibration.");
    const imperialPage: PageState = {
      ...page,
      calibrations: [{ ...baseCalibration, referenceDistanceMm: 3048 }],
    };
    expect(createMeasurementViewModel(imperialPage, measurement, "ft").valueLabel).toBe("10.00 ft");
    expect(createMeasurementViewModel(imperialPage, measurement, "in").valueLabel).toBe(
      "120.00 in",
    );
    expect(createMeasurementViewModel(imperialPage, measurement, "ft-in").valueLabel).toBe("10'");
  });

  it("keeps hidden measurements in the collection and only renders visible ones", () => {
    const hidden = { ...measurement, id: "hidden-line", visible: false };
    const models = [
      ...[measurement, hidden].map((candidate) => createMeasurementViewModel(page, candidate, "m")),
    ];

    expect(models.map((model) => model.id)).toEqual(["line-1", "hidden-line"]);
    expect(shouldRenderMeasurement(measurement, true)).toBe(true);
    expect(shouldRenderMeasurement(hidden, true)).toBe(false);
    expect(shouldRenderMeasurement(measurement, false)).toBe(false);
  });

  it("keeps the empty-state guidance local to the current page", () => {
    expect(getMeasurementEmptyMessage(page)).toBe(
      "Choose Line, Polyline, Polygon, or Count to add a measurement.",
    );
    expect(getMeasurementEmptyMessage({ ...page, activeCalibrationId: null })).toBe(
      "Choose Count, or select an available scale to begin measuring.",
    );
  });

  it("formats line, polyline, and polygon selections consistently", () => {
    const polyline: Measurement = {
      ...measurement,
      type: "polyline",
      points: [...measurement.points, { x: 5, y: 5 }],
    };
    const polygon: Measurement = {
      ...measurement,
      type: "polygon",
      points: [...measurement.points, { x: 5, y: 5 }],
    };

    expect(
      [measurement, polyline, polygon].map(
        (candidate) => createMeasurementViewModel(page, candidate, "m").typeLabel,
      ),
    ).toEqual(["Line", "Polyline", "Polygon"]);
  });
});

describe("MeasurementRow accessibility", () => {
  it("offers whole-count selection on a selected count without changing its pressed state", () => {
    const markup = renderToStaticMarkup(
      <MeasurementRow
        viewModel={{ ...viewModel(true), type: "count", typeLabel: "Count", valueLabel: "2 items" }}
        onSelectMeasurement={() => undefined}
        onToggleVisibility={() => undefined}
      />,
    );
    expect(markup).toContain('title="Select entire count"');
    expect(markup).toContain('aria-pressed="true"');
  });

  it("shows Count metadata without a missing-scale warning", () => {
    const markup = renderToStaticMarkup(
      <MeasurementRow
        viewModel={{
          ...viewModel(),
          type: "count",
          typeLabel: "Count",
          valueLabel: "3 items",
          calibrationSummary: "No scale required",
          hasCalibration: false,
        }}
        onSelectMeasurement={() => undefined}
        onToggleVisibility={() => undefined}
      />,
    );
    expect(markup).toContain('title="Count"');
    expect(markup).not.toContain("No scale required");
    expect(markup).not.toContain("unavailable");
  });

  it("exposes selection and visibility without legacy rename/delete row actions", () => {
    const measurementWithPage = { ...viewModel(), pageLabel: "A-101" };
    const markup = renderToStaticMarkup(
      <MeasurementRow
        viewModel={measurementWithPage}
        onSelectMeasurement={() => undefined}
        onToggleVisibility={() => undefined}
      />,
    );

    expect(markup).toContain('role="listitem"');
    expect(markup).toContain('type="button"');
    expect(markup).toContain('aria-label="Select measurement Hallway"');
    expect(markup).toContain('aria-pressed="false"');
    expect(markup).toContain('aria-describedby="measurement-details-line-1"');
    expect(markup).toContain("Line · Main plan · A-101");
    expect(markup).toContain('title="Line · Main plan · A-101"');
    expect(markup).not.toContain('aria-label="Rename Hallway"');
    expect(markup).not.toContain('aria-label="Delete Hallway"');
    expect(markup).toContain('aria-label="Hide measurement Hallway"');
    expect(markup).toContain('aria-pressed="true"');
    expect(markup).not.toContain('aria-label="Name for Hallway"');
  });

  it("announces the selected state", () => {
    const markup = renderToStaticMarkup(
      <MeasurementRow
        viewModel={viewModel(true)}
        onSelectMeasurement={() => undefined}
        onToggleVisibility={() => undefined}
      />,
    );

    expect(markup).toContain('aria-label="Selected measurement Hallway"');
    expect(markup).toContain('aria-pressed="true"');
  });

  it("announces the action to restore a hidden measurement", () => {
    const hidden = { ...measurement, visible: false };
    const markup = renderToStaticMarkup(
      <MeasurementRow
        viewModel={viewModel(false, hidden)}
        onSelectMeasurement={() => undefined}
        onToggleVisibility={() => undefined}
      />,
    );

    expect(markup).toContain('aria-label="Show measurement Hallway"');
    expect(markup).toContain('aria-pressed="false"');
    expect(markup).toContain('aria-label="Select measurement Hallway"');
  });

  it("keeps Polygon perimeter and area values intact while exposing them as compact quantity lines", () => {
    const polygon: Measurement = {
      ...measurement,
      id: "polygon-1",
      type: "polygon",
      name: "Room",
      points: [...measurement.points, { x: 10, y: 10 }],
    };
    const model = createMeasurementViewModel(page, polygon, "m", false);
    const markup = renderToStaticMarkup(
      <MeasurementRow
        viewModel={model}
        onSelectMeasurement={() => undefined}
        onToggleVisibility={() => undefined}
      />,
    );

    const quantityParts = model.valueLabel.split(" · ");
    expect(quantityParts).toHaveLength(2);
    expect(markup).toContain(`>${quantityParts[0]}<`);
    expect(markup).toContain(`>${quantityParts[1]}<`);
    const visibleDetails = markup.slice(markup.indexOf('id="measurement-details-polygon-1"'));
    expect(visibleDetails.indexOf(model.name)).toBeLessThan(
      visibleDetails.indexOf(quantityParts[0]!),
    );
    expect(visibleDetails.indexOf(quantityParts[0]!)).toBeLessThan(
      visibleDetails.indexOf(model.typeLabel),
    );
  });

  it("keeps Polygon perimeter architectural while acres changes only the area quantity", () => {
    const polygon: Measurement = {
      ...measurement,
      id: "polygon-acre",
      type: "polygon",
      points: [
        { x: 0, y: 0 },
        { x: 66, y: 0 },
        { x: 66, y: 660 },
        { x: 0, y: 660 },
      ],
    };
    const baseCalibration = page.calibrations[0]!;
    if (baseCalibration.mode !== "uniform") throw new Error("Expected uniform calibration.");
    const acrePage: PageState = {
      ...page,
      calibrations: [
        {
          ...baseCalibration,
          end: { x: 1, y: 0 },
          referenceDistanceMm: 1524 / 5,
        },
      ],
    };
    const model = createMeasurementViewModel(acrePage, polygon, "ft-in", false, 2, "ac");
    expect(model.valueLabel).toBe("P 1452' · A 1.00 ac");
  });

  it("keeps quantity alignment and visibility target sizing independent from the optical eye", () => {
    expect(measurementRowCss.rule(".value")["text-align"]).toBe("right");
    // The eye is centred vertically in its column and pinned to its start.
    expect(measurementRowCss.rule(".actions")).toMatchObject({
      display: "grid",
      "align-items": "center",
      "justify-items": "start",
    });
    expect(measurementRowCss.rule(".visibilityButton svg")).toMatchObject({
      width: "var(--geometry-icon-size-small)",
      height: "var(--geometry-icon-size-small)",
    });
    expect(measurementRowCss.rule(".actions .visibilityButton")).toMatchObject({
      width: "var(--control-height-compact)",
      height: "var(--control-height-compact)",
    });
  });

  it("extends the row state surface to the container edge without changing row or Eye geometry", () => {
    expect(measurementCollectionCss.rule(".list")["--measurement-selection-marker-width"]).toBe(
      "0px",
    );
    expect(
      measurementCollectionCss.declarations.some(({ prop, value }) =>
        [prop, value].some((s) => s.includes("--measurement-row-inline-bleed")),
      ),
    ).toBe(false);
    expect(measurementRowCss.rule(".row::before")).toMatchObject({
      inset: "0",
      "pointer-events": "none",
    });
    expect(measurementRowCss.rule(".row::after")).toMatchObject({
      width: expect.stringContaining("var(--tree-row-depth, 0)"),
      "pointer-events": "none",
    });
    expect(measurementRowCss.rule(".row")["grid-template-columns"]).toBe(
      "minmax(0, 1fr) calc(var(--control-height-compact) + var(--tree-edge-end, 0px))",
    );
    // The eye is a visual square and its own hit area: no ::after bleeds clicks outside it.
    expect(measurementRowCss.rule(".actions .visibilityButton")).toMatchObject({
      width: "var(--control-height-compact)",
      height: "var(--control-height-compact)",
    });
    expect(
      Object.values(measurementRowCss.rule(".actions .visibilityButton")).some((v) =>
        v.includes("tree-edge-end"),
      ),
    ).toBe(false);
    expect(measurementRowCss.selectors.some((s) => s.includes(".visibilityButton::after"))).toBe(
      false,
    );
    expect(measurementRowCss.rule(".glyph")["margin-inline-start"]).toBe(
      "calc(-1 * var(--space-4))",
    );
  });
});

describe("measurement grouping surfaces", () => {
  it("keeps advanced controls out of the list layout and bounds their responsive popovers", () => {
    expect(measurementPanelCss.rule(".panel")["grid-template-rows"]).toBe("auto minmax(0, 1fr)");
    expect(measurementPanelCss.rule(".toolbar")).toMatchObject({
      "grid-template-columns": "minmax(0, 1fr)",
      "grid-auto-columns": "auto",
      "grid-auto-flow": "column",
      gap: "var(--space-4)",
      padding: "var(--space-4)",
    });
    // Icon-only triggers with IconButton geometry; an applied filter or grouping looks pressed.
    expect(measurementPanelCss.rule(".toolbarButton")).toMatchObject({
      "min-width": "var(--control-height-compact)",
      "min-height": "var(--control-height-compact)",
      border: "var(--border-width) solid transparent",
      background: "transparent",
    });
    expect(measurementPanelCss.selectors).not.toContain(".toolbarButton::after");
    expect(measurementPanelCss.rule(".toolbarButton.active")).toMatchObject({
      background: "var(--color-selection-surface)",
      color: "var(--color-accent)",
    });
    // One toolbar row at every sidebar width: no wrap rule, no truncated trigger text.
    expect(measurementPanelCss.atRules.some((s) => s.includes("max-width: 439px"))).toBe(false);
    for (const name of ["groupingPrefix", "groupingName", "groupingCount", "filterRow"])
      expect(measurementPanelCss.selectors.some((s) => s.includes(name))).toBe(false);
    // Popover bodies: label | control rows sharing one control column, clear action in a footer.
    expect(measurementPanelCss.rule(".fields")).toMatchObject({
      display: "grid",
      "grid-template-columns": "max-content minmax(0, 1fr)",
    });
    expect(measurementPanelCss.rule(".field")["grid-template-columns"]).toBe("subgrid");
    expect(measurementPanelCss.rule(".popoverFooter")["border-top"]).toBe(
      "var(--border-width) solid var(--color-divider)",
    );
    expect(measurementPanelCss.rule(".controlsPopover").width).toBe(
      "min(var(--geometry-measurement-popover-width), calc(100vw - var(--space-16)))",
    );
    expect(measurementPanelCss.rule(".panel")["container-name"]).toBe("measurement-panel");
  });

  it("keeps grouped layout bound to the Measurement Panel container without the old wrap rule", () => {
    expect(measurementPanelCss.rule(".panel")).toMatchObject({
      "container-name": "measurement-panel",
      "container-type": "inline-size",
    });
    expect(measurementGroupCss.atRules).not.toContain(
      "@container measurement-panel (max-width: 330px)",
    );
  });

  it("keeps Group by out of the header when the catalog has no dimensions", () => {
    const markup = renderToStaticMarkup(
      <MeasurementsHeader
        dimensions={[]}
        groupByDimensionIds={[]}
        onGroupByDimensionsChange={() => undefined}
      />,
    );

    expect(markup).toBe("");
    expect(markup).not.toContain("Group by");
  });

  it("renders Group by options, including archived dimensions, without hijacking select keys", () => {
    const markup = renderToStaticMarkup(
      <MeasurementsHeader
        dimensions={[
          { id: "trade", name: "Trade", archived: false },
          { id: "legacy", name: "Legacy trade", archived: true },
        ]}
        groupByDimensionIds={["trade"]}
        onGroupByDimensionsChange={() => undefined}
      />,
    );

    expect(markup).not.toContain("Measurements");
    expect(markup).not.toContain("<h2");
    expect(markup).not.toContain('aria-label="1 measurements"');
    expect(markup).toContain("Group by");
    expect(markup).toContain('aria-label="Group by"');
    expect(markup).toContain('aria-haspopup="menu"');
    expect(markup).toContain(">Trade</span>");
  });

  it("retains the flat MeasurementRow markup", () => {
    const markup = renderToStaticMarkup(
      <MeasurementCollection
        measurements={[viewModel(true)]}
        emptyMessage="Empty"
        onSelectMeasurement={() => undefined}
        onToggleVisibility={() => undefined}
      />,
    );

    expect(markup).toContain('role="list"');
    expect(markup).toContain('role="listitem"');
    expect(markup).toContain('aria-label="Selected measurement Hallway"');
  });

  it("renders a compact accessible grouped header with one bulk visibility control", () => {
    const markup = renderToStaticMarkup(
      <MeasurementCollection
        key="trade"
        measurements={[viewModel(true)]}
        emptyMessage="Empty"
        groups={[
          {
            key: "dimension:trade:value:electrical",
            dimensionLabel: "Trade",
            label: "Electrical",
            archived: true,
            unassigned: false,
            measurementIds: ["line-1"],
            visibility: "mixed",
          },
        ]}
        groupByDimensionId="trade"
        onSelectMeasurement={() => undefined}
        onToggleVisibility={() => undefined}
        onSetMeasurementsVisibility={() => undefined}
      />,
    );

    expect(markup).toContain("Electrical (archived)");
    expect(markup).toContain('aria-label="Trade · Electrical measurement group"');
    expect(markup).toContain('title="Trade · Electrical (archived)"');
    expect(markup.match(/>Electrical \(archived\)<\/span>/g)).toHaveLength(1);
    expect(markup).toContain('aria-expanded="true"');
    expect(markup).toMatch(/aria-controls="[^"]+-measurements"/);
    expect(markup).toContain(
      'aria-label="Show all measurements in Trade · Electrical; currently mixed visibility"',
    );
    expect(markup).toContain('data-group-visibility="mixed"');
    expect(markup).toContain('d="M7.5 10h5"');
    expect(markup).not.toContain('d="M4 4l12 12"');
    expect(markup).not.toContain(">Mixed<");
    expect(markup).toContain('role="listitem"');
    expect(markup).toContain('aria-label="Selected measurement Hallway"');
  });

  it("renders the tree with one-line headers, inset-based indentation and full-width guides", () => {
    expect(measurementGroupCss.rule(".group")).not.toHaveProperty("border-bottom");
    for (const name of ["rootHeader", "headerWithoutMeta", "childHeader", "deepHeader"])
      expect(measurementGroupCss.selectors.some((s) => s.includes(name))).toBe(false);
    expect(measurementGroupCss.values("text-transform")).not.toContain("uppercase");
    expect(measurementGroupCss.rule(".header")).toMatchObject({
      "grid-template-columns":
        "var(--target-current) minmax(0, 1fr) minmax(var(--geometry-tree-count-min-width), auto) calc(var(--control-height-compact) + var(--tree-edge-end, 0px))",
      "min-height": "var(--target-current)",
    });
    expect(measurementGroupCss.rule(".header")["padding-inline"]).toBe(
      "calc(var(--geometry-tree-inset-start) + var(--tree-depth, 0) * var(--tree-indent)) 0",
    );
    // A root header opens its block inside its own (measured) top border: an 8px strip of the
    // collection's tone, whose last pixel is the block's hairline.
    expect(measurementGroupCss.rule('.header[data-group-depth="0"]')["border-top"]).toBe(
      "calc(var(--space-8) + var(--border-width)) solid var(--color-surface-viewer)",
    );
    expect(measurementGroupCss.rule('.header[data-group-depth="0"]::before')).toMatchObject({
      inset: "calc(-1 * var(--border-width)) 0 auto",
      height: "var(--border-width)",
      background: "var(--color-divider)",
      "pointer-events": "none",
    });
    // Selectors across modules never match (class names are hashed per file).
    expect(measurementGroupCss.selectors.some((s) => s.includes(".groups >"))).toBe(false);
    expect(measurementGroupCss.rule(".childGroups").position).toBe("relative");
    expect(
      Object.keys(measurementGroupCss.rule(".childGroups")).some(
        (prop) => prop.startsWith("border") || prop.startsWith("padding"),
      ),
    ).toBe(false);
    const guide = measurementGroupCss.rule(".childGroups::after");
    expect(guide.background).toContain("repeating-linear-gradient");
    expect(guide.background).toContain("var(--color-divider)");
    expect(guide["pointer-events"]).toBe("none");
    expect(measurementGroupCss.rule(".title")).toMatchObject({
      display: "flex",
      "flex-wrap": "nowrap",
    });
    expect(measurementGroupCss.rule(".dimensionName")).toMatchObject({
      flex: "0 100 auto",
      "font-size": "var(--font-size-secondary)",
    });
    expect(measurementGroupCss.rule(".dimensionName::after").content).toBe('":"');
    expect(measurementGroupCss.rule(".toggle")["border-radius"]).toBe("var(--radius-control)");
    // Square eye whose cell hugs the button: only the button is clickable.
    expect(measurementGroupCss.rule(".header > :last-child")).toMatchObject({
      "align-self": "center",
      "justify-self": "start",
    });
    expect(measurementGroupCss.rule(".visibilityControl")).toMatchObject({
      width: "var(--control-height-compact)",
      height: "var(--control-height-compact)",
    });
    expect(
      Object.values(measurementGroupCss.rule(".visibilityControl")).some((v) =>
        v.includes("tree-edge-end"),
      ),
    ).toBe(false);
    expect(measurementGroupCss.selectors.some((s) => s.includes(".visibilityControl::after"))).toBe(
      false,
    );
    expect(measurementGroupCss.rule(".count")).toMatchObject({
      "margin-inline": "var(--space-8)",
      "text-align": "right",
    });
    expect(measurementGroupCss.rule(".list")).toMatchObject({
      "--tree-row-depth": "calc(var(--tree-depth, 0) + 1)",
      "--measurement-row-content-indent":
        "calc(var(--tree-row-depth) * var(--tree-indent) + var(--space-8))",
      "--measurement-selection-marker-width": "0px",
      padding: "0",
    });
    expect(measurementCollectionCss.rule(".collection")["--tree-indent"]).toBe(
      "calc(var(--target-current) / 2)",
    );
    expect(measurementCollectionCss.rule(".collection")["scrollbar-gutter"]).toBe("auto");
    expect(measurementCollectionCss.rule(".collection")["--tree-edge-end"]).toBe(
      "var(--geometry-tree-inset-end)",
    );
    expect(
      measurementCollectionCss.declarations.some(({ prop, value }) =>
        [prop, value].some((s) => s.includes("edge-reserve")),
      ),
    ).toBe(false);
    expect(measurementGroupCss.rule(".list")).not.toHaveProperty("border-left");
    // The measurements list sits flush on the panel surface right under the search toolbar.
    expect(measurementCollectionCss.rule(".collection").background).toBe(
      "var(--color-surface-panel)",
    );
    expect(measurementCollectionCss.rule(".list")).not.toHaveProperty("margin-top");
    expect(measurementCollectionCss.rule(".list").background).toBe("var(--color-surface-panel)");
    expect(measurementCollectionCss.rule(".empty")).toMatchObject({
      margin: "0",
      background: "var(--color-surface-panel)",
    });
    // A root group is one panel block; the groups' own lists are transparent and its closing
    // hairline lies behind the rows (a row's own hairline is that line when a row ends the block).
    expect(measurementGroupCss.rule(".rootGroup")).toMatchObject({
      position: "relative",
      isolation: "isolate",
      background: "var(--color-surface-panel)",
    });
    expect(measurementGroupCss.rule(".rootGroup::after")).toMatchObject({
      position: "absolute",
      "z-index": "-1",
      inset: "auto 0 0",
      height: "var(--border-width)",
      background: "var(--color-divider)",
      "pointer-events": "none",
    });
    expect(measurementGroupCss.rule(".list")).not.toHaveProperty("background");
    expect(measurementRowCss.rule(".selectionMarker").width).toBe(
      "var(--measurement-selection-marker-width, var(--geometry-measurement-selection-marker-width))",
    );
    expect(measurementRowCss.rule(".selection").padding).toBe(
      "var(--space-4) var(--space-8) var(--space-4) calc(var(--geometry-tree-inset-start) + var(--measurement-row-content-indent, var(--space-8)))",
    );
    // The selection surface is the feedback; the name keeps its weight.
    expect(measurementRowCss.selectors).not.toContain(".selected .name");
  });

  it("keeps a collapsed group's controlled list mounted and hidden", () => {
    const markup = renderToStaticMarkup(
      <MeasurementGroup
        group={{
          key: "dimension:trade:value:electrical",
          dimensionLabel: "Trade",
          label: "Electrical",
          archived: false,
          unassigned: false,
          measurementIds: ["line-1"],
          visibility: "visible",
        }}
        measurements={[viewModel(true)]}
        collapsed
        onToggleCollapsed={() => undefined}
        onSelectMeasurement={() => undefined}
        onToggleVisibility={() => undefined}
        onSetMeasurementsVisibility={() => undefined}
      />,
    );

    expect(markup).toContain('aria-expanded="false"');
    expect(markup).toContain('aria-label="Expand Trade · Electrical group"');
    expect(markup).toContain('aria-label="Trade · Electrical measurement group"');
    const controlledId = markup.match(/aria-controls="([^"]+-measurements)"/)?.[1];
    expect(controlledId).toBeTruthy();
    expect(markup).toContain(`id="${controlledId}"`);
    expect(markup).toMatch(new RegExp(`<div id="${controlledId}"[^>]*hidden=""`));
    expect(markup).toContain('d="m6 8 4 4 4-4"');
    expect(markup).not.toContain("▸");
    expect(markup).not.toContain("▾");
  });

  it('renders a composed Unclassified chain as one section folded into "No A · B"', () => {
    const none = (key: string, dimensionLabel: string) => ({
      key,
      dimensionLabel,
      label: "Unclassified",
      archived: false,
      unassigned: true,
      measurementIds: ["line-1"],
      visibility: "visible" as const,
    });
    const markup = renderToStaticMarkup(
      <MeasurementCollection
        measurements={[viewModel(true)]}
        emptyMessage="Empty"
        groups={[
          {
            ...none("a:unclassified", "Inside"),
            children: [
              {
                ...none("a:unclassified/b:unclassified", "FDS"),
                children: [none("a:unclassified/b:unclassified/c:unclassified", "GAGRE")],
              },
            ],
          },
        ]}
        groupByDimensionId="inside"
        onSelectMeasurement={() => undefined}
        onToggleVisibility={() => undefined}
        onSetMeasurementsVisibility={() => undefined}
      />,
    );
    expect(markup.match(/<section/g)?.filter(Boolean)).toHaveLength(2); // collection + one group
    expect(markup).toContain("No Inside · FDS · GAGRE");
    expect(markup).not.toContain("Unclassified</span>");
  });
});
