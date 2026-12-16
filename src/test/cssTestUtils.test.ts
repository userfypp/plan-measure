import { expect, it } from "vitest";
import { parseStylesheet, stylesheet } from "./cssTestUtils";

it("keeps grouped selectors, nested conditions, comments and repeated rules distinct", () => {
  const css = parseStylesheet(
    '/* .a { fake: 1 } */ .a, :is(.x, .y) { content: ";}"; color:red } .a { color:blue } @media print { .a { color:green } }',
    "fixture.css",
  );
  expect(css.rule(".a")).toEqual({ content: '";}"', color: "blue" });
  expect(css.rule(":is(.x, .y)")).toEqual({ content: '";}"', color: "red" });
  expect(css.rule(".a", "@media print")).toEqual({ color: "green" });
  expect(() => css.rule(".x")).toThrow("missing");
});

it("resolves the actual raw module rather than an empty CSS mock", () => {
  expect(stylesheet("Button.module.css").rule(".button").composes).toContain("focusRing");
});
