import { allStylesheets, stylesheet } from "../../test/cssTestUtils";
import { describe, expect, it } from "vitest";

const globalCss = stylesheet("global.css");
const tokensCss = stylesheet("tokens.css");
const scrollSurfaceCss = stylesheet("scrollSurface.css");
const controlStatesCss = stylesheet("controlStates.css");
const selectCss = stylesheet("Select.module.css");
const popoverCss = stylesheet("Popover.module.css");
const buttonCss = stylesheet("Button.module.css");
const iconButtonCss = stylesheet("IconButton.module.css");
const inputCss = stylesheet("Input.module.css");
const textareaCss = stylesheet("Textarea.module.css");
const switchCss = stylesheet("Switch.module.css");
const menuCss = stylesheet("AnchoredMenu.module.css");
const disclosureCss = stylesheet("Disclosure.module.css");
const measurementRowCss = stylesheet("MeasurementRow.module.css");
const settingsCss = stylesheet("SettingsDialog.module.css");

const enabled = ':not(:disabled):not([data-disabled="true"])';
const coarseSize = { width: "var(--target-coarse)", height: "var(--target-coarse)" };

function expectNoStateBorders(sheet: ReturnType<typeof stylesheet>) {
  for (const state of ["hover", "active"]) {
    const border = "--color-control-" + state + "-border";
    expect(
      sheet.declarations.filter(({ prop, value }) => prop === border || value.includes(border)),
    ).toEqual([]);
  }
}

describe("shared interactive-state contract", () => {
  it("uses a pointer for available buttons without overriding disabled semantics", () => {
    expect(globalCss.rule('button:not(:disabled):not([aria-disabled="true"])').cursor).toBe(
      "pointer",
    );
    for (const selector of ["button:disabled", 'button[aria-disabled="true"]'])
      expect(globalCss.rule(selector).cursor).toBe("not-allowed");
    expect(globalCss.declarations).not.toContainEqual({
      prop: "cursor",
      value: "default",
      important: true,
    });
    for (const { selectors, declarations } of globalCss.rules)
      if (selectors.some((s) => s.includes("button") && s.endsWith("*")))
        expect(declarations.some((d) => d.prop === "cursor")).toBe(false);
  });

  it("keeps neutral Button hover and active states borderless through shared surface roles", () => {
    for (const state of ["hover", "active"])
      expect(buttonCss.rule(".ghost:" + state + enabled)["background-color"]).toBe(
        "var(--color-control-" + state + "-surface)",
      );
    expectNoStateBorders(buttonCss);
  });

  it("keeps native select styling out of the global stylesheet now that every select is the custom Select", () => {
    expect(
      globalCss.selectors.filter((s) =>
        s.split(" ").some((part) => part === "select" || part.startsWith("select:")),
      ),
    ).toEqual([]);
  });

  it("keeps OFF switches visibly bounded and gives both switch states transient feedback", () => {
    expect(tokensCss.rule(":root")).toHaveProperty("--color-switch-off-track");
    expect(switchCss.rule(".track")).toMatchObject({
      border: "0",
      "background-color": "var(--color-switch-off-track)",
    });
    for (const state of ["hover", "active"]) {
      const target = '.target:not([data-disabled="true"]) ';
      expect(switchCss.rule(target + ".track:" + state)).toHaveProperty("background-color");
      expect(switchCss.rule(target + ".input:checked + .track:" + state)["background-color"]).toBe(
        "var(--color-accent-fill-" + state + ")",
      );
    }
    expect(switchCss.selectors).toContain(".input:focus-visible + .track");
    expect(switchCss.selectors).toContain('.target[data-disabled="true"] .track');
  });

  it("keeps fine-pointer switch feedback on the visible track while preserving a coarse target", () => {
    for (const selector of [".target", ".track"])
      expect(switchCss.rule(selector)).toMatchObject({
        width: "var(--switch-width)",
        height: "var(--switch-height)",
      });
    expect(switchCss.rule(".target", "@media (any-pointer: coarse)")).toMatchObject(coarseSize);
    expect(switchCss.atRules).not.toContain("@media (pointer: coarse)");
    for (const { selectors, declarations } of switchCss.rules)
      if (selectors.some((s) => s.startsWith(".target")))
        expect(declarations).not.toContainEqual(
          expect.objectContaining({ prop: "cursor", value: "pointer" }),
        );
    expect(switchCss.selectors.some((s) => s.includes(".input:hover"))).toBe(false);
  });

  it("drops the Appearance segmented control CSS now that it is a Select", () => {
    for (const selector of [".appearanceOption", ".appearanceGroup"])
      expect(settingsCss.selectors.some((s) => s.includes(selector))).toBe(false);
  });

  it("preserves IconButton selected state cleanly without hover or active borders", () => {
    expect(iconButtonCss.rule(".button").border).toBe("var(--border-width) solid transparent");
    for (const state of ["hover", "active"])
      expect(iconButtonCss.rule(".button.pressed:" + state + enabled)).toMatchObject({
        color: "var(--color-accent-" + state + "-semantic)",
        "background-color": "var(--color-selection-surface)",
      });
    expectNoStateBorders(iconButtonCss);
  });

  it("gives the primary IconButton the same accent states as the primary Button", () => {
    for (const state of ["", "hover", "active"]) {
      const selector = state ? ".primary:" + state + enabled : ".primary";
      const fill = "var(--color-accent-fill" + (state ? "-" + state : "") + ")";
      for (const sheet of [buttonCss, iconButtonCss])
        expect(sheet.rule(selector)).toMatchObject({
          "background-color": fill,
          "border-color": fill,
        });
    }
  });

  it("does not suppress the shared IconButton border on measurement visibility controls", () => {
    expect(measurementRowCss.rule(".actions .visibilityButton")["border-color"]).toBe(
      "transparent",
    );
    expect(measurementRowCss.rule(".actions .visibilityButton").border).not.toBe("0");
  });

  it("gives menu items the shared hover/active language and preserves expanded disclosure state", () => {
    for (const state of ["hover", "active"])
      expect(menuCss.rule(".item:" + state + ':not([aria-disabled="true"])')).toMatchObject({
        "border-color": "transparent",
        background: "var(--color-control-" + state + "-surface)",
      });
    expect(menuCss.rule('.item[aria-disabled="true"]').cursor).toBe("not-allowed");
    expect(menuCss.declarations.filter((d) => d.important)).toEqual([]);
    expect(disclosureCss.rule(".toggle:hover")["background-color"]).toBe(
      "var(--color-control-hover-surface)",
    );
    expect(disclosureCss.selectors.some((s) => s.includes(".root:has(> .header:hover)"))).toBe(
      false,
    );
    expect(disclosureCss.rule(".toggle")["min-height"]).toBe("var(--control-height-compact)");
  });

  it("insets a disclosure toggle's focus ring with a selector that outranks the shared ring", () => {
    expect(disclosureCss.rule(".root .toggle:focus-visible")["outline-offset"]).toBe(
      "calc(-1 * var(--focus-offset))",
    );
    expect(disclosureCss.selectors).not.toContain(".toggle:focus-visible");
  });

  it("lays disclosures out as full-width panel blocks framed by hairlines and set apart by the workspace tone", () => {
    expect(disclosureCss.rule(".list").gap).toBe("var(--space-8)");
    expect(disclosureCss.rule(".item")).toMatchObject({
      "border-block": "var(--border-width) solid var(--color-divider)",
      background: "var(--color-surface-panel)",
    });
    expect(disclosureCss.rule(".root")).not.toHaveProperty("border-radius");
    expect(disclosureCss.rule(".toggle").padding).toBe("0 var(--space-8)");
    expect(disclosureCss.rule(".body")).toMatchObject({
      display: "grid",
      gap: "var(--space-8)",
      padding: "0 var(--space-4) var(--space-4)",
    });
    // The open block is framed in the accent; the hairlines of the others stay neutral.
    expect(disclosureCss.rule(".item:has(> .root[data-selected])")["border-block-color"]).toBe(
      "var(--color-accent)",
    );
  });

  it("keeps disclosure header buttons borderless at rest and on header hover", () => {
    expectNoStateBorders(disclosureCss);
    for (const { selectors, declarations } of disclosureCss.rules)
      if (selectors.some((s) => s.includes(".header:hover)") && s.includes(".header button")))
        expect(declarations.some((d) => d.prop === "border-color")).toBe(false);
    expect(disclosureCss.rule(".root .header :where(button)")["border-color"]).toBe("transparent");
    expect(
      disclosureCss.rule('.root .body :where(button:not([type="submit"]))')["border-color"],
    ).toBe("transparent");
  });

  it("keeps selection menus compact on fine pointers without reducing the coarse target", () => {
    expect(menuCss.rule(".item")["min-height"]).toBe("var(--target-current)");
    expect(menuCss.rule(".selectionMenu .items").gap).toBe("0");
    for (const attribute of ["checked", "current"])
      expect(
        menuCss.rule(".item[aria-" + attribute + '="true"]:not([aria-disabled="true"])').background,
      ).toBe("var(--color-selection-surface)");
    expect(
      menuCss.selectors.filter((s) => s.includes(".marker") || s.includes(".selectionCheck")),
    ).toEqual([]);
    expect(tokensCss.rule(":root")).toMatchObject({
      "--target-fine": "32px",
      "--target-coarse": "44px",
    });
    expect(tokensCss.rule(":root", "@media (any-pointer: coarse)")["--target-current"]).toBe(
      "var(--target-coarse)",
    );
  });

  it("gives Textarea the same borderless state contract as Input and Select", () => {
    for (const css of [inputCss, textareaCss]) {
      expect(css.rule(".control").composes).toBe("focusRing disabledSurface from global");
      for (const selector of [
        ".control:hover:not(:disabled)",
        ".control:active:not(:disabled)",
        '.control[aria-invalid="true"]:not(:disabled)',
      ])
        expect(css.selectors).toContain(selector);
      expectNoStateBorders(css);
    }
    expectNoStateBorders(selectCss);
    expect(textareaCss.rule(".control").resize).toBe("vertical");
  });

  it("shares a thin overlay-style scrollbar that never reserves a gutter", () => {
    expect(scrollSurfaceCss.rule(".scrollSurface")).toMatchObject({
      "scrollbar-width": "thin",
      "scrollbar-color": "var(--color-scrollbar-thumb) transparent",
    });
    expect(scrollSurfaceCss.values("scrollbar-gutter")).toEqual([]);
    expect(scrollSurfaceCss.rule(".overlayScroll")["overscroll-behavior"]).toBe("none");
    expect(tokensCss.values("--color-scrollbar-thumb")).toHaveLength(2);
    for (const sheet of [popoverCss, selectCss])
      expect(sheet.values("composes")).toContain("scrollSurface overlayScroll from global");
  });

  it("never re-enables the elastic bounce on a stylesheet-level scroller", () => {
    for (const { file, declarations } of allStylesheets()) {
      expect(
        declarations.filter(
          ({ prop, value }) =>
            prop.startsWith("overscroll-behavior") &&
            value.split(" ").some((v) => v === "auto" || v === "contain"),
        ),
        file,
      ).toEqual([]);
    }
  });

  it("keeps the Select trigger as the only hit target so the cursor is uniform", () => {
    expect(selectCss.rule(".trigger > *")["pointer-events"]).toBe("none");
    expect(selectCss.rule(".trigger").cursor).toBe("pointer");
  });

  it("mirrors the coarse-pointer sizing under the larger touch targets preference", () => {
    expect(tokensCss.rule(':root[data-targets="large"]')).toMatchObject({
      "--target-current": "var(--target-coarse)",
      "--control-height-compact": "44px",
    });
    expect(switchCss.rule(':global(:root[data-targets="large"]) .target')).toMatchObject(
      coarseSize,
    );
  });

  it("slides a select value wider than its trigger only with motion allowed, and never moves a short one", () => {
    const motion = "@media (prefers-reduced-motion: no-preference)";
    const trigger =
      ':global(:root:not([data-motion="reduce"])) .trigger:is(:hover, :focus-visible):not(:disabled) ';
    const animation = " var(--select-marquee-duration) linear infinite alternate";
    expect(selectCss.rule(trigger + ".valueRun", motion).animation).toBe("marquee-run" + animation);
    expect(selectCss.rule(trigger + ".valueText", motion)).toMatchObject({
      width: "max-content",
      "min-width": "100%",
      animation: "marquee-text" + animation,
    });
    expect(selectCss.rule("100%", "@keyframes marquee-run").transform).toBe("translateX(100%)");
    expect(selectCss.rule("100%", "@keyframes marquee-text").transform).toBe("translateX(-100%)");
    expect(selectCss.values("will-change")).toEqual([]);
    expect(selectCss.values("transition").some((v) => v.startsWith("all"))).toBe(false);
  });

  it("sizes a select from its value, so a trigger that hugs its content never collapses to the chevron", () => {
    for (const prop of ["container-type", "contain"]) expect(selectCss.values(prop)).toEqual([]);
    expect(selectCss.rule(".value")).toMatchObject({ "min-width": "0", overflow: "hidden" });
  });

  it("gives every select one width token, scaled with the text size", () => {
    for (const suffix of ["narrow", "regular", "wide"])
      expect(tokensCss.values("--geometry-select-width-" + suffix)).toEqual([]);
    expect(tokensCss.values("--geometry-select-width")).toHaveLength(3);
    expect(settingsCss.rule(".select").width).toBe("var(--geometry-select-width)");
  });

  it("draws no focus ring after a press on controls or text fields, and leaves dialogs their quiet focus", () => {
    expect(tokensCss.rule(":root")["--focus-outline"]).toBe("var(--focus-outline-visible)");
    const pressed = ':root:is([data-input-modality="pointer"], [data-input-modality="text"])';
    expect(controlStatesCss.rule(pressed)["--focus-outline"]).toBe("none");
    expect(controlStatesCss.rule(pressed + " :focus-visible").outline).toBe("none");
    for (const mode of ["pointer", "text"])
      expect(
        controlStatesCss.selectors.some((s) =>
          s.includes(':root[data-input-modality="' + mode + '"] :is(textarea'),
        ),
      ).toBe(false);
    expect(controlStatesCss.rule(":root [data-quiet-focus]:focus-visible").outline).toBe("none");
  });

  it("draws every ring from the focus token, so the keyboard-only rule reaches it", () => {
    for (const sheet of allStylesheets()) {
      if (sheet === tokensCss || sheet === controlStatesCss) continue;
      expect(
        sheet.values("outline").filter((v) => v !== "none" && v !== "var(--focus-outline)"),
        sheet.file,
      ).toEqual([]);
    }
  });
});
