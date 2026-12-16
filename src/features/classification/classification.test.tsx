// @vitest-environment jsdom
import { stylesheet } from "../../test/cssTestUtils";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ClassificationCatalog } from "../../types/domain";
import { ClassificationAssignment } from "./ClassificationAssignment";
import { ClassificationManager } from "./ClassificationManager";
import { ClassificationWorkspace } from "./ClassificationWorkspace";

const managerCss = stylesheet("ClassificationManager.module.css");

const workspaceCss = stylesheet("ClassificationWorkspace.module.css");

const inlineFieldCss = stylesheet("InlineField.module.css");
const inputCss = stylesheet("Input.module.css");

const catalog: ClassificationCatalog = {
  dimensions: [
    {
      id: "trade",
      name: "Trade",
      archived: false,
      values: [
        { id: "electrical", name: "Electrical", archived: false },
        { id: "legacy", name: "Legacy", archived: true },
      ],
    },
  ],
};

const archivedCatalog: ClassificationCatalog = {
  dimensions: [
    {
      id: "trade",
      name: "Trade",
      archived: true,
      values: [
        { id: "electrical", name: "Electrical", archived: false },
        { id: "plumbing", name: "Plumbing", archived: false },
        { id: "legacy", name: "Legacy", archived: true },
      ],
    },
  ],
};

const largeCatalog: ClassificationCatalog = {
  dimensions: Array.from({ length: 5 }, (_, dimensionIndex) => ({
    id: `dimension-${dimensionIndex}`,
    name: `Long classification dimension ${dimensionIndex} ${"x".repeat(32)}`,
    archived: dimensionIndex === 4,
    values: Array.from({ length: 6 }, (_, valueIndex) => ({
      id: `dimension-${dimensionIndex}-value-${valueIndex}`,
      name: `Long classification value ${dimensionIndex}-${valueIndex} ${"y".repeat(40)}`,
      archived: valueIndex === 5,
    })),
  })),
};

describe("classification surfaces", () => {
  it("renders catalog dimensions and distinguishes active and archived status", () => {
    const markup = renderToStaticMarkup(
      <ClassificationManager
        catalog={catalog}
        onCreateDimension={() => undefined}
        onRenameDimension={() => undefined}
        onDeleteDimension={() => undefined}
        onArchiveDimension={() => undefined}
        onRestoreDimension={() => undefined}
        onCreateValue={() => undefined}
        onRenameValue={() => undefined}
        onDeleteValue={() => undefined}
        onArchiveValue={() => undefined}
        onRestoreValue={() => undefined}
      />,
    );
    expect(markup).toContain("Classification catalog");
    expect(markup).toContain("Trade");
    expect(markup).toContain("2 values · 1 archived");
    expect(markup).toContain('aria-label="Actions for dimension Trade"');
    expect(markup).toContain('title="Trade"');
    // Dimensions start closed: the values, their menus and the new-value field wait in the body.
    expect(markup).toContain('aria-expanded="false"');
    expect(markup).not.toContain('aria-expanded="true"');
    expect(markup).not.toContain("Electrical");
    expect(markup).not.toContain('aria-label="Actions for value Electrical"');
    expect(markup).not.toContain('aria-label="New value for Trade"');
    expect(markup).not.toContain("Create dimensions to organize measurements.");
    expect(markup).not.toContain("never change measurement scales");
    expect(markup).not.toContain(">Classifications<");
    expect(markup).not.toContain("active dimensions");
    expect(markup).not.toContain("archived dimensions");
  });

  it("keeps the folding dimensions, value rows and contextual creation styling", () => {
    for (const name of ["list", "item"]) {
      const composed = managerCss.rule("." + name).composes!;
      expect(composed.startsWith(name + " from ")).toBe(true);
      expect(composed.endsWith('Disclosure.module.css"')).toBe(true);
    }
    // The list sits on the viewer tone; its blocks are the panel's own surface, set apart by 8px of it.
    expect(managerCss.rule(".body")).toMatchObject({
      gap: "var(--space-8)",
      "padding-block": "var(--space-8)",
      background: "var(--color-surface-viewer)",
    });
    expect(managerCss.rule(".body")).not.toHaveProperty("padding");
    expect(managerCss.rule(".valueList")).toMatchObject({ display: "grid", gap: "0" });
    expect(managerCss.rule(".valueRow")).toMatchObject({
      "grid-template-columns": "minmax(0, 1fr) auto",
      gap: "var(--space-4)",
    });
    expect(managerCss.rule(".valueActions")).toMatchObject({
      display: "flex",
      "align-items": "center",
    });
    expect(managerCss.rule(".valueOpen")).toMatchObject({
      "min-height": "var(--control-height-compact)",
      padding:
        "var(--space-4) var(--space-8) var(--space-4) calc(var(--space-24) - var(--border-width))",
    });
    expect(managerCss.rule(".valueStatic")).toMatchObject({
      "min-height": "var(--control-height-compact)",
      padding:
        "var(--space-4) var(--space-8) var(--space-4) calc(var(--space-24) - var(--border-width))",
    });
    // One line per value: the name, then its rule right-aligned, so rows share one height.
    expect(managerCss.rule(".valueText")).toMatchObject({
      display: "flex",
      "align-items": "baseline",
    });
    expect(managerCss.rule(".valueSummary")).toMatchObject({ flex: "1 1 0", "text-align": "end" });
    expect(managerCss.rule(".valueName")).toMatchObject({
      "font-size": "var(--font-size-base)",
      "font-weight": "var(--font-weight-medium)",
    });
    expect(managerCss.rule(".valueSummary")).toMatchObject({
      "font-size": "var(--font-size-secondary)",
      "font-variant-numeric": "tabular-nums",
    });
    for (const retired of [
      ".valueChipTrigger",
      ".valueChipContent",
      ".archivedValueChip",
      ".itemHeader",
      ".itemTitle",
      ".valueSection",
      ".compactInput",
      ".inlineForm",
      ".inlineLabel",
      ".create",
      ".renameForm",
    ]) {
      expect(managerCss.selectors).not.toContain(retired);
    }
    expect(managerCss.values("flex-wrap")).toEqual([]);
    expect(managerCss.atRules.some((rule) => rule.startsWith("@container "))).toBe(false);
    expect(inlineFieldCss.rule(".row")).toMatchObject({
      padding: "var(--space-4)",
      "border-block": "var(--border-width) solid var(--color-divider)",
      background: "var(--color-surface-panel)",
    });
    expect(inlineFieldCss.rule(".row label")).toMatchObject({
      "padding-inline": "var(--space-8)",
      "font-size": "var(--font-size-heading)",
      "font-weight": "var(--font-weight-semibold)",
    });
    // Text in a body sits on the 12px text edge; its controls keep the 4px edge.
    expect(managerCss.rule(".archivedNote")["padding-inline"]).toBe("var(--space-8)");
    expect(workspaceCss.rule(".preview")["padding-inline"]).toBe("var(--space-4)");
    expect(workspaceCss.rule(".confirmBar").padding).toBe("var(--space-8) var(--space-12)");
    // The empty state is a block of the panel titled like a list item and a composer.
    expect(workspaceCss.rule(".emptyState")).toMatchObject({
      "border-block": "var(--border-width) solid var(--color-divider)",
      background: "var(--color-surface-panel)",
    });
    expect(workspaceCss.rule(".emptyState h3")).toMatchObject({
      "font-size": "var(--font-size-heading)",
      "line-height": "var(--line-height-heading)",
      "font-weight": "var(--font-weight-semibold)",
    });
  });

  it("keeps action menus and create controls compact at the real panel widths", () => {
    expect(managerCss.rule(".menuTrigger")).toMatchObject({
      width: "var(--control-height-compact)",
      height: "var(--control-height-compact)",
    });
    expect(inputCss.rule(".row")).toMatchObject({
      display: "flex",
      "min-width": "0",
      gap: "var(--space-8)",
    });
    expect(inputCss.rule(".trailing")).toMatchObject({ flex: "0 0 auto", gap: "var(--space-8)" });
    expect(managerCss.atRules).not.toContain("@container (max-width: 320px)");
  });

  it("renders archived dimensions with restore, actions, and preserved-assignment guidance", () => {
    const markup = renderToStaticMarkup(
      <ClassificationManager
        catalog={archivedCatalog}
        onCreateDimension={() => undefined}
        onRenameDimension={() => undefined}
        onDeleteDimension={() => undefined}
        onArchiveDimension={() => undefined}
        onRestoreDimension={() => undefined}
        onCreateValue={() => undefined}
        onRenameValue={() => undefined}
        onDeleteValue={() => undefined}
        onArchiveValue={() => undefined}
        onRestoreValue={() => undefined}
      />,
    );

    expect(markup).toContain("Trade");
    expect(markup).toContain("Archived · 3 values");
    expect(markup).toContain('aria-label="Actions for dimension Trade"');
    expect(markup).toContain('aria-expanded="false"');
    expect(markup).not.toContain("Assignments are preserved. Restore to edit or assign.");
    expect(markup).not.toContain("Electrical");
    expect(markup).not.toContain("Legacy");
    expect(markup).not.toContain("Add value");
    expect(markup).not.toContain(">Rename<");
    expect(markup).not.toContain(">Archive<");
    expect(markup).not.toContain("active dimensions");
    expect(markup).not.toContain("archived dimensions");
  });

  it("shows one assignment selector per dimension and preserves an archived assignment", () => {
    const markup = renderToStaticMarkup(
      <ClassificationAssignment
        measurementId="line-1"
        appliedValueIds={["legacy"]}
        catalog={catalog}
        onAssign={() => undefined}
      />,
    );
    expect(markup).toContain("Assigned values");
    expect(markup).toContain("Trade: Legacy (archived)");
    expect(markup).toContain("aria-haspopup");
  });

  it("marks assignments from an archived dimension without duplicating the suffix", () => {
    const markup = renderToStaticMarkup(
      <ClassificationAssignment
        measurementId="line-1"
        appliedValueIds={["electrical"]}
        catalog={archivedCatalog}
        onAssign={() => undefined}
      />,
    );

    expect(markup).toContain("Trade: Electrical (archived)");
    expect(markup).toContain("Trade (archived)");
    expect(markup).not.toContain("(archived) (archived)");
  });

  it("hides archived dimension selectors without a historical assignment", () => {
    const markup = renderToStaticMarkup(
      <ClassificationAssignment
        measurementId="line-1"
        appliedValueIds={[]}
        catalog={archivedCatalog}
        onAssign={() => undefined}
      />,
    );

    expect(markup).not.toContain("aria-haspopup");
    expect(markup).toContain(
      "Restore a classification dimension in the catalog to assign classifications.",
    );
  });

  it("limits an archived dimension selector to Unclassified and its current value", () => {
    const markup = renderToStaticMarkup(
      <ClassificationAssignment
        measurementId="line-1"
        appliedValueIds={["electrical"]}
        catalog={archivedCatalog}
        onAssign={() => undefined}
      />,
    );

    expect(markup).toContain("aria-haspopup");
    expect(markup).toContain("Trade (archived)");
    expect(markup).toContain("Electrical");
  });

  it("shows the empty catalog assignment message", () => {
    const markup = renderToStaticMarkup(
      <ClassificationAssignment
        measurementId="line-1"
        appliedValueIds={[]}
        catalog={{ dimensions: [] }}
        onAssign={() => undefined}
      />,
    );

    expect(markup).toContain("Create a classification dimension in the catalog first.");
  });

  it("shows the catalog empty state", () => {
    const markup = renderToStaticMarkup(
      <ClassificationManager
        catalog={{ dimensions: [] }}
        onCreateDimension={() => undefined}
        onRenameDimension={() => undefined}
        onDeleteDimension={() => undefined}
        onArchiveDimension={() => undefined}
        onRestoreDimension={() => undefined}
        onCreateValue={() => undefined}
        onRenameValue={() => undefined}
        onDeleteValue={() => undefined}
        onArchiveValue={() => undefined}
        onRestoreValue={() => undefined}
      />,
    );

    expect(markup).not.toContain("Create dimensions to organize measurements.");
    expect(markup).toContain("New dimension");
    expect(markup).not.toContain("Create a dimension such as Trade, Status, or Area.");
    expect(markup).not.toContain("Create reusable values.");
  });

  it("keeps the classifications workspace focused on catalog management", () => {
    const markup = renderToStaticMarkup(
      <ClassificationWorkspace
        catalog={catalog}
        onCreateDimension={() => undefined}
        onRenameDimension={() => undefined}
        onDeleteDimension={() => undefined}
        onArchiveDimension={() => undefined}
        onRestoreDimension={() => undefined}
        onCreateValue={() => undefined}
        onRenameValue={() => undefined}
        onDeleteValue={() => undefined}
        onArchiveValue={() => undefined}
        onRestoreValue={() => undefined}
      />,
    );

    expect(markup).toContain("Classification catalog");
    expect(markup).toContain("Trade");
    expect(markup).not.toContain("Classification assignment");
    expect(markup).not.toContain("Selected measurement");
  });

  it("keeps disabled state on manager controls and assignment selectors", () => {
    const managerMarkup = renderToStaticMarkup(
      <ClassificationManager
        catalog={catalog}
        onCreateDimension={() => undefined}
        onRenameDimension={() => undefined}
        onDeleteDimension={() => undefined}
        onArchiveDimension={() => undefined}
        onRestoreDimension={() => undefined}
        onCreateValue={() => undefined}
        onRenameValue={() => undefined}
        onDeleteValue={() => undefined}
        onArchiveValue={() => undefined}
        onRestoreValue={() => undefined}
        disabled
      />,
    );
    const assignmentMarkup = renderToStaticMarkup(
      <ClassificationAssignment
        measurementId="line-1"
        appliedValueIds={["electrical"]}
        catalog={catalog}
        onAssign={() => undefined}
        disabled
      />,
    );

    const doc = new DOMParser().parseFromString(managerMarkup + assignmentMarkup, "text/html");
    expect(
      doc.querySelector<HTMLInputElement>(
        '[aria-label="Classification catalog"] input[placeholder="Dimension name"]',
      )?.disabled,
    ).toBe(true);
    expect(
      doc.querySelector<HTMLButtonElement>(
        '[aria-label="Classification assignment"] button[aria-label="Trade"]',
      )?.disabled,
    ).toBe(true);
  });

  it("renders long catalog names and several dimensions without throwing", () => {
    const markup = renderToStaticMarkup(
      <ClassificationManager
        catalog={largeCatalog}
        onCreateDimension={() => undefined}
        onRenameDimension={() => undefined}
        onDeleteDimension={() => undefined}
        onArchiveDimension={() => undefined}
        onRestoreDimension={() => undefined}
        onCreateValue={() => undefined}
        onRenameValue={() => undefined}
        onDeleteValue={() => undefined}
        onArchiveValue={() => undefined}
        onRestoreValue={() => undefined}
      />,
    );

    const longDimension = largeCatalog.dimensions[0]!.name;
    const longValue = largeCatalog.dimensions[0]!.values[0]!.name;
    expect(markup).toContain(`title="${longDimension}"`);
    expect(markup).toContain(`aria-label="Actions for dimension ${longDimension}"`);
    expect(markup).not.toContain(`aria-label="New value for ${longDimension}"`);
    expect(markup).not.toContain(`title="${longValue}"`);
    expect(markup).not.toContain(`aria-label="Actions for value ${longValue}"`);
    expect(markup).not.toContain('aria-expanded="true"');
  });

  it("generates unique field IDs when multiple assignment instances are mounted", () => {
    const markup = renderToStaticMarkup(
      <>
        <ClassificationAssignment
          measurementId="line-1"
          appliedValueIds={[]}
          catalog={catalog}
          onAssign={() => undefined}
        />
        <ClassificationAssignment
          measurementId="line-1"
          appliedValueIds={[]}
          catalog={catalog}
          onAssign={() => undefined}
        />
      </>,
    );
    const ids = [...markup.matchAll(/<button[^>]*? id="([^"]+)"/g)].map((match) => match[1]);

    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
