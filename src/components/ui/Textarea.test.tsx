/* @vitest-environment jsdom */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Textarea } from "./Textarea";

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

describe("Textarea", () => {
  it("requires a non-empty accessible name", () => {
    expect(() =>
      act(() => root!.render(<Textarea label="   " value="" onChange={() => undefined} />)),
    ).toThrow("Textarea requires a label, aria-label, or aria-labelledby.");
    expect(() =>
      act(() => root!.render(<Textarea aria-label="" value="" onChange={() => undefined} />)),
    ).toThrow("Textarea requires a label, aria-label, or aria-labelledby.");
    expect(() =>
      act(() =>
        root!.render(<Textarea aria-labelledby="  " value="" onChange={() => undefined} />),
      ),
    ).toThrow("Textarea requires a label, aria-label, or aria-labelledby.");
  });

  it("wires label, description, error, and caller aria-describedby", () => {
    act(() =>
      root!.render(
        <Textarea
          id="notes"
          label="Notes"
          description="Visible in exports"
          error="Too long"
          aria-describedby="hint"
          value="abc"
          onChange={() => undefined}
        />,
      ),
    );
    const textarea = container!.querySelector("textarea")!;
    const label = container!.querySelector("label")!;
    const alert = container!.querySelector('[role="alert"]')!;

    expect(label.getAttribute("for")).toBe("notes");
    expect(textarea.getAttribute("aria-describedby")).toBe("hint notes-description notes-error");
    expect(textarea.getAttribute("aria-invalid")).toBe("true");
    expect(alert.id).toBe("notes-error");
    expect(alert.textContent).toBe("Too long");
  });

  it("preserves caller aria-invalid when no error message is rendered", () => {
    act(() =>
      root!.render(
        <Textarea aria-label="Notes" aria-invalid="true" value="" onChange={() => undefined} />,
      ),
    );
    const textarea = container!.querySelector("textarea")!;
    expect(textarea.getAttribute("aria-invalid")).toBe("true");
  });

  it("respects aria-invalid='false' when error is absent and omits it when neither is set", () => {
    act(() =>
      root!.render(
        <Textarea aria-label="Notes" aria-invalid="false" value="" onChange={() => undefined} />,
      ),
    );
    expect(container!.querySelector("textarea")!.getAttribute("aria-invalid")).toBe("false");

    act(() => root!.render(<Textarea aria-label="Notes" value="" onChange={() => undefined} />));
    expect(container!.querySelector("textarea")!.hasAttribute("aria-invalid")).toBe(false);
  });
});
