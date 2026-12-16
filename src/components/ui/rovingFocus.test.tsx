/* @vitest-environment jsdom */

import { act, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useRovingFocusGroup, type RovingFocusOrientation } from "./rovingFocus";
import { useManagedTabNavigation } from "./tabNavigation";

let root: Root;
let container: HTMLDivElement;

function Toolbar({
  orientation,
  suspended = false,
  disableLast = false,
}: {
  orientation: RovingFocusOrientation;
  suspended?: boolean;
  disableLast?: boolean;
}) {
  const app = useRef<HTMLDivElement>(null);
  const group = useRef<HTMLDivElement>(null);
  useManagedTabNavigation(app);
  const roving = useRovingFocusGroup(group, { orientation, suspendWhen: () => suspended });
  return (
    <div ref={app}>
      <button>Before</button>
      <div role="toolbar" ref={group} {...roving}>
        <button disabled>Unavailable</button>
        <button>First</button>
        <button style={{ display: "none" }}>Collapsed</button>
        <button disabled>Disabled</button>
        <div data-roving-focus-group="">
          <button tabIndex={-1}>Nested</button>
        </div>
        <button aria-disabled="true" disabled={disableLast}>
          Last
        </button>
      </div>
      <button>After</button>
    </div>
  );
}

function press(key: string, shiftKey = false) {
  const event = new KeyboardEvent("keydown", { key, shiftKey, bubbles: true, cancelable: true });
  act(() => document.activeElement!.dispatchEvent(event));
  return event.defaultPrevented;
}

function expectStop(label: string) {
  expect(document.activeElement?.textContent).toBe(label);
  const stops = container.querySelectorAll('[role="toolbar"] button[tabindex="0"]');
  expect(stops).toHaveLength(1);
  expect(stops[0]).toBe(document.activeElement);
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe.each([
  ["horizontal", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"],
  ["vertical", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"],
] as const)("%s roving focus", (orientation, previous, next, other1, other2) => {
  it("wraps only along its axis, skipping hidden, disabled and nested controls", () => {
    act(() => root.render(<Toolbar orientation={orientation} />));
    container.querySelector("button")!.focus();
    expect(press("Tab")).toBe(true);
    expectStop("First");
    for (const key of [other1, other2, "Enter"]) {
      expect(press(key)).toBe(false);
      expectStop("First");
    }
    for (const [key, label] of [
      [previous, "Last"],
      [next, "First"],
      ["End", "Last"],
      ["Home", "First"],
      [next, "Last"],
      [previous, "First"],
    ] as const) {
      expect(press(key)).toBe(true);
      expectStop(label);
    }
  });

  it("remembers the last focus across Shift+Tab, but not after disabling or suspending", () => {
    act(() => root.render(<Toolbar orientation={orientation} />));
    const after = container.querySelector<HTMLButtonElement>('[role="toolbar"] + button')!;
    after.focus();
    expect(press("Tab", true)).toBe(true);
    expectStop("First");
    press(next);
    expectStop("Last");
    expect(press("Tab")).toBe(true);
    expect(document.activeElement).toBe(after);
    expect(press("Tab", true)).toBe(true);
    expectStop("Last");
    press("Tab");
    act(() => root.render(<Toolbar orientation={orientation} disableLast />));
    press("Tab", true);
    expectStop("First");
    act(() => root.render(<Toolbar orientation={orientation} suspended />));
    expect(press(next)).toBe(false);
    expect(container.querySelector('[role="toolbar"] [tabindex="0"]')).toBeNull();
    after.focus();
    expect(press("Tab", true)).toBe(true);
    expect(document.activeElement?.textContent).toBe("Before");
  });
});
