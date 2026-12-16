/* @vitest-environment jsdom */

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Badge } from "./Badge";
import styles from "./Badge.module.css";
import { ChevronDownIcon } from "./ChevronDownIcon";
import * as icons from "./icons";

describe("Badge", () => {
  it.each([undefined, "info", "warning", "success", "danger"] as const)(
    "keeps the status text and caller's accessible name for %s",
    (variant) => {
      const host = document.createElement("div");
      host.innerHTML = renderToStaticMarkup(
        <Badge variant={variant} role="status" aria-label="Project status" className="project">
          Saved locally
        </Badge>,
      );
      const badge = host.querySelector<HTMLElement>('[role="status"]')!;
      expect(badge.textContent).toBe("Saved locally");
      expect(badge.getAttribute("aria-label")).toBe("Project status");
      expect(badge.classList.contains("project")).toBe(true);
      expect(badge.classList.contains(styles[variant ?? "neutral"]!)).toBe(true);
      expect(badge.tabIndex).toBe(-1);
    },
  );
});

describe("shared icons", () => {
  it("leaves naming and focus to the owning control for every glyph", () => {
    const host = document.createElement("div");
    for (const [name, Glyph] of Object.entries({ ...icons, ChevronDownIcon })) {
      host.innerHTML = renderToStaticMarkup(<Glyph className="glyph" />);
      const svg = host.querySelector("svg.glyph");
      expect(svg?.getAttribute("aria-hidden"), name).toBe("true");
      expect(svg?.getAttribute("focusable"), name).toBe("false");
      expect(svg?.hasAttribute("tabindex"), name).toBe(false);
      expect(svg?.getAttribute("viewBox"), name).toBe("0 0 20 20");
      expect(svg?.childElementCount, name).toBeGreaterThan(0);
    }
  });

  it("distinguishes visible, hidden and mixed visibility and defaults to visible", () => {
    const glyphs = ["visible", "hidden", "mixed"] as const;
    const variants = glyphs.map((state) => renderToStaticMarkup(<icons.EyeIcon state={state} />));
    expect(new Set(variants).size).toBe(3);
    expect(renderToStaticMarkup(<icons.EyeIcon />)).toBe(variants[0]);
  });
});
