// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { ToolIcon } from "./ToolIcon";
import { toolRegistry } from "./toolRegistry";

it("gives every tool distinct, theme-aware artwork without a second focus stop or name", () => {
  const drawings = new Set<string>();
  for (const { icon } of toolRegistry) {
    const host = document.createElement("div");
    host.innerHTML = renderToStaticMarkup(<ToolIcon name={icon} />);
    const svg = host.querySelector("svg")!;
    expect(svg.getAttribute("viewBox"), icon).toBe("0 0 20 20");
    expect(svg.getAttribute("aria-hidden"), icon).toBe("true");
    expect(svg.getAttribute("focusable"), icon).toBe("false");
    expect(
      host.querySelector('[fill="currentColor"],[stroke="currentColor"]'),
      icon,
    ).not.toBeNull();
    expect(svg.querySelector("rect,ellipse,circle,path[d]"), icon).not.toBeNull();
    drawings.add(svg.innerHTML);
  }
  expect(drawings.size).toBe(toolRegistry.length);
});
