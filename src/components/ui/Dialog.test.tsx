/* @vitest-environment jsdom */

import { act, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stubDialogMethods } from "../../test/domTestUtils";
import { Modal } from "../Modal";
import { Dialog } from "./Dialog";

let root: Root;
let container: HTMLDivElement;

beforeEach(({ onTestFinished }) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  onTestFinished(stubDialogMethods());
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function tab(shiftKey = false) {
  const event = new KeyboardEvent("keydown", {
    key: "Tab",
    shiftKey,
    bubbles: true,
    cancelable: true,
  });
  act(() => document.activeElement!.dispatchEvent(event));
  return event.defaultPrevented;
}

function renderDialog(onClose: () => void) {
  act(() => {
    root.render(
      <Dialog open title="Example" onClose={onClose}>
        <input aria-label="Name" />
      </Dialog>,
    );
  });
  return container.querySelector<HTMLInputElement>("input")!;
}

describe("Dialog", () => {
  it("cancels the native dismissal and delegates a single close request", () => {
    const onClose = vi.fn();
    const dialog = renderDialog(onClose).closest("dialog")!;
    const event = new Event("cancel", { cancelable: true });
    act(() => dialog.dispatchEvent(event));
    expect(event.defaultPrevented).toBe(true);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("focuses the first input and restores the opener on native close", () => {
    const opener = document.createElement("button");
    document.body.append(opener);
    try {
      opener.focus();
      const onClose = vi.fn();
      const input = renderDialog(onClose);
      expect(document.activeElement).toBe(input);
      const dialog = input.closest("dialog")!;
      act(() => dialog.close());
      expect(onClose).toHaveBeenCalledOnce();
      expect(document.activeElement).toBe(opener);
    } finally {
      opener.remove();
    }
  });

  it("ignores Escape while an IME composition is in progress", () => {
    const onClose = vi.fn();
    const input = renderDialog(onClose);
    const escape = (isComposing: boolean) =>
      act(() => {
        input.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "Escape",
            isComposing,
            bubbles: true,
            cancelable: true,
          }),
        );
      });

    escape(true);
    expect(onClose).not.toHaveBeenCalled();
    escape(false);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("uses explicit focus, traps both edges, and doesn't echo a controlled close", () => {
    const onClose = vi.fn();
    const requested = createRef<HTMLInputElement>();
    function render(open: boolean) {
      act(() =>
        root.render(
          <Dialog open={open} title="Edit" initialFocus={requested} onClose={onClose} trapFocus>
            <button disabled>Disabled</button>
            <button>Previous</button>
            <input ref={requested} aria-label="Name" />
            <button disabled>Unavailable</button>
          </Dialog>,
        ),
      );
    }
    const opener = document.createElement("button");
    container.before(opener);
    try {
      opener.focus();
      render(true);
      const first = container.querySelector("button:enabled")!;
      expect(document.activeElement).toBe(requested.current);
      expect(requested.current!.hasAttribute("data-quiet-focus")).toBe(true);
      expect(tab()).toBe(true);
      expect(document.activeElement).toBe(first);
      expect(requested.current!.hasAttribute("data-quiet-focus")).toBe(false);
      expect(tab(true)).toBe(true);
      expect(document.activeElement).toBe(requested.current);
      opener.focus();
      expect(document.activeElement).toBe(requested.current);
      render(false);
      expect(onClose).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(opener);
    } finally {
      opener.remove();
    }
  });

  it("keeps an empty trap focusable, falling back to the viewer when the opener disappears", async () => {
    const opener = document.createElement("button");
    const viewer = document.createElement("main");
    viewer.tabIndex = -1;
    viewer.dataset.dialogFocusFallback = "";
    container.before(opener, viewer);
    try {
      opener.focus();
      act(() =>
        root.render(
          <Dialog open title="Loading" onClose={vi.fn()} trapFocus>
            <button disabled>Wait</button>
          </Dialog>,
        ),
      );
      const dialog = container.querySelector("dialog")!;
      expect(document.activeElement).toBe(dialog);
      expect(tab()).toBe(true);
      expect(tab(true)).toBe(true);
      expect(document.activeElement).toBe(dialog);
      opener.remove();
      await act(async () => root.render(null));
      expect(document.activeElement).toBe(viewer);
    } finally {
      opener.remove();
      viewer.remove();
    }
  });
});

describe("Modal", () => {
  it("opens as a named modal dialog and routes native cancellation to its owner", () => {
    const onCancel = vi.fn();
    act(() =>
      root.render(
        <Modal title="Recover" onCancel={onCancel} actions={<button>Save</button>}>
          Draft
        </Modal>,
      ),
    );
    const dialog = container.querySelector("dialog[open]")!;
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(document.getElementById(dialog.getAttribute("aria-labelledby")!)?.textContent).toBe(
      "Recover",
    );
    expect(dialog.textContent).toContain("Draft");
    expect(document.activeElement?.textContent).toBe("Save");
    act(() => dialog.dispatchEvent(new Event("cancel", { cancelable: true })));
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it("honours an explicit focus trap without modal semantics", () => {
    act(() =>
      root.render(
        <Modal title="Preview" modal={false} trapFocus actions={<button>Finish</button>}>
          <button>Start</button>
        </Modal>,
      ),
    );
    const dialog = container.querySelector("dialog[open]")!;
    expect(dialog.hasAttribute("aria-modal")).toBe(false);
    expect(document.activeElement?.textContent).toBe("Start");
    expect(tab(true)).toBe(true);
    expect(document.activeElement?.textContent).toBe("Finish");
  });
});
