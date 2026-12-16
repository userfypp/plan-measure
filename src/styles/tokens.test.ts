import { describe, expect, it } from "vitest";
import { stylesheet } from "../test/cssTestUtils";

const tokens = stylesheet("tokens.css");

describe("text size tokens", () => {
  it.each(["110", "125"])(
    "scales the %s% blocks without touching micro text or glyph badges",
    (size) => {
      const selector = ':root[data-text-size="' + size + '"]';
      expect(tokens.selectors.filter((s) => s === selector)).toHaveLength(1);
      const body = tokens.rule(selector);
      expect(body).toHaveProperty("--font-size-base");
      expect(body).toHaveProperty("--line-height-base");
      expect(body).not.toHaveProperty("--font-size-micro");
      expect(body).not.toHaveProperty("--line-height-micro");
      expect(body).not.toHaveProperty("--font-size-glyph-badge");
    },
  );
});

it("keeps every line height an even number of pixels", () => {
  const heights = tokens.declarations.filter(({ prop }) => prop.startsWith("--line-height-"));
  expect(heights.length).toBeGreaterThan(0);
  for (const { prop, value } of heights) {
    expect(value.endsWith("px"), prop).toBe(true);
    expect(Number(value.slice(0, -2)) % 2, prop).toBe(0);
  }
});

it("reduces transitions and movement under either the OS or app preference", () => {
  const reduced = {
    "--transition-interactive": "none",
    "--transition-transform": "none",
    "--transition-opacity": "none",
    "--dialog-offset": "0px",
    "--dialog-scale-from": "1",
    "--dialog-duration-enter": "100ms",
    "--dialog-duration-exit": "80ms",
    "--overlay-duration-enter": "80ms",
  };
  expect(tokens.rule(":root", "@media (prefers-reduced-motion: reduce)")).toMatchObject(reduced);
  expect(tokens.rule(':root[data-motion="reduce"]')).toMatchObject(reduced);
  for (const suffix of ["", "::before", "::after"]) {
    expect(tokens.rule(':root[data-motion="reduce"] *' + suffix)).toMatchObject({
      "animation-duration": "0.001ms",
      "transition-duration": "0s",
    });
  }
});
