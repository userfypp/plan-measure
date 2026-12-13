/* @vitest-environment jsdom */

import { renderToStaticMarkup } from "react-dom/server";
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Input } from "./Input";

let root: Root | null = null;
let container: HTMLDivElement | null = null;

beforeEach(() => {
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  if (root) act(() => root?.unmount());
  container?.remove();
  root = null;
  container = null;
});

function SearchField({ initial }: { initial: string }) {
  const [value, setValue] = useState(initial);
  return (
    <Input
      type="search"
      aria-label="Search labels"
      value={value}
      onChange={(event) => setValue(event.target.value)}
      onClear={() => setValue("")}
    />
  );
}

const clearButton = () =>
  container!.querySelector<HTMLButtonElement>('button[aria-label="Clear search"]');

describe("Input onClear", () => {
  it("shows one clear button only while the field has text and empties it", () => {
    act(() => root!.render(<SearchField initial="" />));
    expect(clearButton()).toBeNull();

    act(() => root!.render(<SearchField key="filled" initial="A-1" />));
    const input = container!.querySelector("input")!;
    expect(container!.querySelectorAll("button")).toHaveLength(1);

    act(() => clearButton()!.click());
    expect(input.value).toBe("");
    expect(clearButton()).toBeNull();
    expect(container!.querySelector("input")).toBe(input);
  });

  it("hides the button on a disabled field", () => {
    act(() =>
      root!.render(
        <Input
          aria-label="Search"
          value="x"
          disabled
          onChange={() => undefined}
          onClear={() => undefined}
        />,
      ),
    );
    expect(clearButton()).toBeNull();
  });
});

describe("Input leading", () => {
  it("renders the glyph before the field and keeps the field mounted while clearing", () => {
    function Field() {
      const [value, setValue] = useState("A-1");
      return (
        <Input
          type="search"
          aria-label="Search"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          onClear={() => setValue("")}
          leading={<svg data-testid="glyph" />}
        />
      );
    }
    act(() => root!.render(<Field />));
    const input = container!.querySelector("input")!;
    const glyph = container!.querySelector('[data-testid="glyph"]')!;

    expect(input.className).toMatch(/hasLeading/);
    expect(glyph.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    act(() => clearButton()!.click());
    expect(input.value).toBe("");
    expect(container!.querySelector("input")).toBe(input);
    expect(container!.querySelector('[data-testid="glyph"]')).toBe(glyph);
  });
});

it("rejects a whitespace-only accessible name", () => {
  expect(() => renderToStaticMarkup(<Input aria-label="  " />)).toThrow(
    "Input requires a label, aria-label, or aria-labelledby.",
  );
});
it("preserves caller descriptions and removes stale validation feedback", () => {
  const render = (error?: string) =>
    act(() =>
      root!.render(
        <Input
          id="scale"
          label="Scale"
          aria-describedby="unit"
          description="Reference"
          error={error}
        />,
      ),
    );
  render("Missing");
  const field = container!.querySelector("input")!;
  expect(field.labels![0]!.textContent).toBe("Scale");
  expect(field.getAttribute("aria-invalid")).toBe("true");
  const ids = field.getAttribute("aria-describedby")!.split(" ");
  expect(ids[0]).toBe("unit");
  expect(ids.slice(1).map((id) => document.getElementById(id)?.textContent)).toEqual([
    "Reference",
    "Missing",
  ]);
  render();
  expect(field.hasAttribute("aria-invalid")).toBe(false);
  expect(field.getAttribute("aria-describedby")).toBe(ids.slice(0, 2).join(" "));
  expect(document.getElementById(ids[2]!)).toBeNull();
});
