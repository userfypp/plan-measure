/* @vitest-environment jsdom */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stubDialogMethods } from "../../test/domTestUtils";
import { resetAppPreferences, setAppPreference } from "../../utils/appPreferences";
import { Dialog } from "./Dialog";
import { Tooltip } from "./Tooltip";

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  resetAppPreferences();
});

function bubble() {
  return document.querySelector<HTMLElement>('[role="tooltip"]');
}

function advance(ms: number) {
  act(() => vi.advanceTimersByTime(ms));
}

describe("Tooltip focus", () => {
  it("portals into the open dialog, ignoring its automatic focus", ({ onTestFinished }) => {
    onTestFinished(stubDialogMethods());
    act(() =>
      root.render(
        <Dialog title="Settings" open onClose={vi.fn()}>
          <Tooltip content="Help" delay={100}>
            <button>?</button>
          </Tooltip>
        </Dialog>,
      ),
    );
    const trigger = container.querySelector("button")!;
    expect(document.activeElement).toBe(trigger);
    advance(100);
    expect(bubble()).toBeNull();
    act(() => trigger.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })));
    advance(100);
    expect(bubble()?.parentElement).toBe(container.querySelector("dialog"));
    expect(trigger.getAttribute("aria-describedby")).toBe(bubble()?.id);
  });

  it("doesn't show when the browser says focused but not focus-visible", () => {
    act(() =>
      root.render(
        <Tooltip content="Help" delay={0}>
          <button>?</button>
        </Tooltip>,
      ),
    );
    const trigger = container.querySelector("button")!;
    const matches = trigger.matches.bind(trigger);
    const check = vi
      .spyOn(trigger, "matches")
      .mockImplementation((selector) => selector !== ":focus-visible" && matches(selector));
    act(() => trigger.focus());
    expect(document.activeElement).toBe(trigger);
    expect(check).toHaveBeenCalledWith(":focus-visible");
    expect(bubble()).toBeNull();
  });
});

describe("Tooltip on touch", () => {
  function render() {
    const activate = vi.fn();
    act(() =>
      root.render(
        <Tooltip content="Save changes" delay={0}>
          <button onClick={activate}>Save</button>
        </Tooltip>,
      ),
    );
    const trigger = container.querySelector("button")!;
    function touch(type: string, target: HTMLElement = trigger) {
      act(() =>
        target.dispatchEvent(
          new PointerEvent(type, { bubbles: true, pointerType: "touch", isPrimary: true }),
        ),
      );
    }
    function release() {
      touch("pointerup");
      // A touch release can produce mouse compatibility events, even after a long press.
      act(() => {
        trigger.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
        trigger.dispatchEvent(
          new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }),
        );
      });
    }
    return { activate, touch, release, trigger };
  }

  it("shows a held hint without activating the control, then dismisses on the next tap", () => {
    const { activate, touch, release } = render();
    touch("pointerdown");
    advance(499);
    expect(bubble()).toBeNull();
    advance(1);
    expect(bubble()?.textContent).toBe("Save changes");
    release();
    expect(activate).not.toHaveBeenCalled();
    expect(bubble()).not.toBeNull();
    touch("pointerdown", document.body);
    expect(bubble()).toBeNull();

    touch("pointerdown");
    release();
    expect(activate).toHaveBeenCalledOnce();
    advance(1000);
    expect(bubble()).toBeNull();
  });

  it("does not mistake an already visible hover hint for a long press", () => {
    const { activate, touch, release, trigger } = render();
    act(() => trigger.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })));
    expect(bubble()).not.toBeNull();
    touch("pointerdown");
    release();
    expect(activate).toHaveBeenCalledOnce();
  });

  it("never intercepts an activation with tooltips disabled", () => {
    setAppPreference("tooltips", false);
    const { activate, touch, release } = render();
    touch("pointerdown");
    advance(1000);
    release();
    expect(bubble()).toBeNull();
    expect(activate).toHaveBeenCalledOnce();
  });

  it("abandons a cancelled gesture before a scroll can show a hint", () => {
    const { touch } = render();
    touch("pointerdown");
    advance(200);
    touch("pointercancel");
    advance(1000);
    expect(bubble()).toBeNull();
  });
});
