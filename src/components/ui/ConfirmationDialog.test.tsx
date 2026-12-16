/* @vitest-environment jsdom */

import { act, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stubDialogMethods } from "../../test/domTestUtils";
import styles from "./Button.module.css";
import { ConfirmationDialog } from "./ConfirmationDialog";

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

describe("ConfirmationDialog", () => {
  it.each(["cancel", "Escape", "confirm"])(
    "routes %s exactly once and focuses the safe choice first",
    (action) => {
      const onCancel = vi.fn();
      const onConfirm = vi.fn();
      act(() =>
        root.render(
          <ConfirmationDialog
            open
            title="Delete plan?"
            description="This removes the local copy."
            confirmLabel="Delete"
            intent="destructive"
            onConfirm={onConfirm}
            onCancel={onCancel}
          />,
        ),
      );
      const dialog = container.querySelector("dialog[open]")!;
      expect(document.getElementById(dialog.getAttribute("aria-labelledby")!)?.textContent).toBe(
        "Delete plan?",
      );
      expect(document.getElementById(dialog.getAttribute("aria-describedby")!)?.textContent).toBe(
        "This removes the local copy.",
      );
      const [cancel, confirm] = dialog.querySelectorAll("button");
      expect(cancel!.textContent).toBe("Cancel");
      expect(confirm!.textContent).toBe("Delete");
      expect(confirm!.classList.contains(styles.danger!)).toBe(true);
      expect(document.activeElement).toBe(cancel);
      act(() => {
        if (action === "Escape")
          cancel!.dispatchEvent(
            new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
          );
        else if (action === "cancel") cancel!.click();
        else confirm!.click();
      });
      expect(onConfirm).toHaveBeenCalledTimes(action === "confirm" ? 1 : 0);
      expect(onCancel).toHaveBeenCalledTimes(action === "confirm" ? 0 : 1);
    },
  );

  it("uses the supplied initial focus and lets the owner close without a second cancellation", () => {
    const input = createRef<HTMLInputElement>();
    const onCancel = vi.fn();
    function show(open: boolean) {
      act(() =>
        root.render(
          <ConfirmationDialog
            open={open}
            title="Save a copy"
            description="Choose a new name."
            initialFocus={input}
            cancelLabel="Back"
            confirmLabel="Save"
            onConfirm={vi.fn()}
            onCancel={onCancel}
          >
            <input ref={input} aria-label="Project name" />
          </ConfirmationDialog>,
        ),
      );
    }
    show(true);
    expect(document.activeElement).toBe(input.current);
    const [cancel, confirm] = container.querySelectorAll("button");
    expect(cancel!.textContent).toBe("Back");
    expect(confirm!.classList.contains(styles.primary!)).toBe(true);
    act(() => cancel!.click());
    show(false);
    expect(container.querySelector("dialog")!.open).toBe(false);
    expect(onCancel).toHaveBeenCalledOnce();
  });
});
