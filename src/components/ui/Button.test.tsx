/* @vitest-environment jsdom */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Button } from "./Button";
import { IconButton } from "./IconButton";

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

describe("shared disabled control semantics", () => {
  it("keeps a contextually disabled Button focusable, described, and non-activating", () => {
    const onClick = vi.fn();
    act(() =>
      root!.render(
        <Button disabled disabledReason="Finish the current workflow first." onClick={onClick}>
          Recalculate
        </Button>,
      ),
    );
    const button = container!.querySelector<HTMLButtonElement>("button")!;

    expect(button.disabled).toBe(false);
    expect(button.getAttribute("aria-disabled")).toBe("true");
    const descriptionId = button.getAttribute("aria-describedby");
    expect(descriptionId).not.toBeNull();
    expect(document.getElementById(descriptionId!)?.textContent).toBe(
      "Finish the current workflow first.",
    );

    act(() => button.focus());
    expect(document.activeElement).toBe(button);
    expect(document.querySelector('[role="tooltip"]')?.textContent).toBe(
      "Finish the current workflow first.",
    );
    act(() => button.click());
    expect(onClick).not.toHaveBeenCalled();
  });

  it("keeps ordinary disabled Buttons natively disabled when no contextual reason is required", () => {
    act(() => root!.render(<Button disabled>Unavailable</Button>));
    const button = container!.querySelector<HTMLButtonElement>("button")!;
    expect(button.disabled).toBe(true);
    expect(button.getAttribute("aria-disabled")).toBeNull();
  });

  it("applies the same discoverable non-activation contract to IconButton", () => {
    const onClick = vi.fn();
    act(() =>
      root!.render(
        <IconButton
          icon={<span>i</span>}
          aria-label="Precision action"
          disabled
          disabledReason="A fine pointer is required."
          onClick={onClick}
        />,
      ),
    );
    const button = container!.querySelector<HTMLButtonElement>("button")!;
    expect(button.disabled).toBe(false);
    expect(button.getAttribute("aria-disabled")).toBe("true");
    const descriptionId = button.getAttribute("aria-describedby");
    expect(document.getElementById(descriptionId!)?.textContent).toBe(
      "A fine pointer is required.",
    );
    act(() => {
      button.focus();
      button.click();
    });
    expect(onClick).not.toHaveBeenCalled();
  });

  it.each(["Button", "IconButton"])(
    "links the %s to its tooltip without replacing a description",
    (kind) => {
      vi.useFakeTimers();
      try {
        const props = { "aria-describedby": "help", tooltip: "Export (Ctrl+E)" };
        act(() =>
          root!.render(
            <>
              <span id="help">Choose a format</span>
              {kind === "Button" ? (
                <Button {...props}>Export</Button>
              ) : (
                <IconButton {...props} icon={<span />} aria-label="Export" />
              )}
            </>,
          ),
        );
        const button = container!.querySelector("button")!;
        act(() => button.focus());
        act(() => vi.runAllTimers());
        const bubble = document.querySelector('[role="tooltip"]');
        expect(bubble?.textContent).toBe("Export (Ctrl+E)");
        expect(button.getAttribute("aria-describedby")).toBe(`help ${bubble!.id}`);
        expect(button.hasAttribute("title")).toBe(false);
        act(() => button.blur());
        expect(bubble!.isConnected).toBe(false);
        expect(button.getAttribute("aria-describedby")).toBe("help");
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it("marks a quiet IconButton so it rests without a border", () => {
    act(() =>
      root!.render(
        <>
          <IconButton icon={<span>i</span>} aria-label="Plain" />
          <IconButton quiet icon={<span>i</span>} aria-label="Quiet" />
        </>,
      ),
    );
    const [plain, quiet] = Array.from(container!.querySelectorAll("button"));
    expect(plain!.className).not.toBe(quiet!.className);
    expect(quiet!.className).toMatch(/quiet/);
  });
});

it("blocks submission while loading and restores the requested type when ready", () => {
  const submit = vi.fn();
  const render = (loading: boolean) =>
    act(() =>
      root!.render(
        <form
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <Button loading={loading} type="submit">
            Save
          </Button>
          <Button>Cancel</Button>
        </form>,
      ),
    );
  render(true);
  const [save, cancel] = container!.querySelectorAll("button");
  expect(cancel!.type).toBe("button");
  expect(save!.type).toBe("submit");
  expect(save!.disabled).toBe(true);
  expect(save!.getAttribute("aria-busy")).toBe("true");
  act(() => save!.click());
  expect(submit).not.toHaveBeenCalled();
  render(false);
  expect(save!.disabled).toBe(false);
  expect(save!.hasAttribute("aria-busy")).toBe(false);
  act(() => save!.click());
  expect(submit).toHaveBeenCalledOnce();
});
it("distinguishes an unpressed icon toggle from an ordinary action", () => {
  for (const pressed of [false, true, undefined]) {
    act(() => root!.render(<IconButton icon={<span />} aria-label="Snap" pressed={pressed} />));
    expect(container!.querySelector("button")!.getAttribute("aria-pressed")).toBe(
      pressed === undefined ? null : String(pressed),
    );
  }
});
