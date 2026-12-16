import { describe, expect, it } from "vitest";
import { stylesheet } from "../../test/cssTestUtils";

const css = stylesheet("PageBrowser.module.css");

describe("page browser visual contract", () => {
  it("uses existing tokens, truncates labels and keeps paper rasters contained without animation", () => {
    expect(css.rule(".label")).toMatchObject({
      "text-overflow": "ellipsis",
      "white-space": "nowrap",
    });
    expect(css.rule(".thumbnail canvas")["object-fit"]).toBe("contain");
    expect(css.rule(".list:focus-visible").outline).toBe("var(--focus-outline)");
    for (const { value, prop } of css.declarations) {
      for (const color of ["#", "rgb(", "rgba(", "hsl(", "hsla("])
        expect(value.toLowerCase()).not.toContain(color);
      expect(prop.startsWith("animation")).toBe(false);
    }
    expect(css.rule(".panel", "@media (max-width: 800px)").width).toContain(
      "--geometry-workspace-drawer-width",
    );
  });

  it("lays the header out as a search beside Close and the error in the danger colour", () => {
    expect(css.rule(".header")).toMatchObject({
      display: "flex",
      gap: "var(--space-4)",
      "border-bottom": "var(--border-width) solid var(--color-divider)",
    });
    expect(css.rule(".search")).toMatchObject({ flex: "1 1 auto", "min-width": "0" });
    expect(css.rule(".error").color).toBe("var(--color-danger-semantic)");
    expect(css.selectors).not.toContain(".heading");
  });

  it("clamps portrait and landscape previews inside the fixed thumbnail slot", () => {
    expect(css.rule(".thumbnail").display).toBe("flex");
    expect(css.rule(".thumbnail")).not.toHaveProperty("border");
    expect(css.rule(".thumbnail canvas")).toMatchObject({
      "max-height": "100%",
      "max-width": "100%",
    });
  });
});
