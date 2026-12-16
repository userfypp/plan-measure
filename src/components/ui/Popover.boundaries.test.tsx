/* @vitest-environment jsdom */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installOverlayScrollbars, OVERLAY_SCROLL_CLASS } from "../../app/overlayScrollbars";
import { stubDialogMethods } from "../../test/domTestUtils";
import { Dialog } from "./Dialog";
import { Popover, type PopoverPlacement } from "./Popover";

let root: Root;
let container: HTMLDivElement;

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

function open(placement: PopoverPlacement = "bottom-start") {
  act(() =>
    root.render(
      <Popover trigger="Tools" placement={placement} dismissOnFocusLeave>
        <button disabled>Disabled</button>
        <button>First</button>
        <button>Last</button>
        <button hidden>Hidden</button>
      </Popover>,
    ),
  );
  const trigger = container.querySelector("button")!;
  act(() => trigger.click());
  const content = document.getElementById(trigger.getAttribute("aria-controls")!)!;
  return { trigger, content };
}

function press(key: string, shiftKey = false) {
  const event = new KeyboardEvent("keydown", { key, shiftKey, bubbles: true, cancelable: true });
  act(() => document.activeElement!.dispatchEvent(event));
  return event;
}

describe("Popover boundaries", () => {
  it.each([
    // 20 x 20 trigger, 100 x 80 panel, 4px gap and 8px viewport margin.
    ["bottom-start", 285, 165, 212, 81],
    ["top-end", 15, 15, 8, 39],
    // Neither side fits. Stay on the requested side and clamp vertically.
    ["bottom-end", 100, 89, 20, 112],
    ["top-end", 100, 89, 20, 8],
  ] as const)("flips or clamps %s at (%i, %i)", (placement, x, y, left, top) => {
    vi.stubGlobal("innerWidth", 320);
    vi.stubGlobal("innerHeight", 200);
    const { trigger, content } = open(placement);
    vi.spyOn(trigger, "getBoundingClientRect").mockReturnValue(new DOMRect(x, y, 20, 20));
    vi.spyOn(content, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 100, 80));
    act(() => window.dispatchEvent(new Event("resize")));
    expect(content.style.left).toBe(`${left}px`);
    expect(content.style.top).toBe(`${top}px`);
  });

  it("keeps a drag on either overlay thumb inside, but dismisses on an outside tap", async () => {
    const { content, trigger } = open();
    // jsdom provides neither CSS-module composition nor layout. Let the real overlay create the thumbs.
    content.classList.add(OVERLAY_SCROLL_CLASS);
    content.style.overflowX = content.style.overflowY = "auto";
    Object.defineProperties(content, {
      clientHeight: { value: 100 },
      scrollHeight: { value: 400 },
      clientWidth: { value: 100 },
      scrollWidth: { value: 400 },
    });
    const uninstall = installOverlayScrollbars();
    try {
      await new Promise(requestAnimationFrame);
      for (const axis of ["x", "y"]) {
        const thumb = document.querySelector<HTMLElement>(
          `.overlayScrollThumb[data-axis="${axis}"]`,
        )!;
        Object.defineProperties(thumb, { offsetWidth: { value: 25 }, offsetHeight: { value: 25 } });
        for (const type of ["pointerdown", "pointermove", "pointerup"]) {
          const delta = type === "pointerdown" ? 0 : 25;
          act(() =>
            thumb.dispatchEvent(
              new PointerEvent(type, {
                bubbles: true,
                clientX: delta,
                clientY: delta,
                pointerType: "mouse",
              }),
            ),
          );
        }
        expect(axis === "x" ? content.scrollLeft : content.scrollTop).toBe(100);
        expect(trigger.getAttribute("aria-expanded")).toBe("true");
      }
      act(() =>
        document.body.dispatchEvent(
          new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" }),
        ),
      );
      expect(content.isConnected).toBe(false);
      expect(trigger.getAttribute("aria-expanded")).toBe("false");
    } finally {
      uninstall();
    }
  });

  it("lets Escape dismiss only the topmost layer inside a focus-trapped dialog", ({
    onTestFinished,
  }) => {
    onTestFinished(stubDialogMethods());
    const onClose = vi.fn();
    act(() =>
      root.render(
        <Dialog title="Settings" open trapFocus onClose={onClose}>
          <Popover trigger="Units">
            <button>Metres</button>
          </Popover>
        </Dialog>,
      ),
    );
    const trigger = container.querySelector("button")!;
    act(() => trigger.click());
    expect(document.activeElement?.textContent).toBe("Metres");
    expect(press("Escape").defaultPrevented).toBe(true);
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(trigger);
    expect(onClose).not.toHaveBeenCalled();
    press("Escape");
    expect(onClose).toHaveBeenCalledOnce();
  });

  it.each([true, false])(
    "closes at the document edge without trapping Tab (shift: %s)",
    (shift) => {
      const { content } = open();
      const [first, last] = content.querySelectorAll<HTMLButtonElement>(
        "button:not(:disabled):not([hidden])",
      );
      expect(document.activeElement).toBe(first);
      if (!shift) last!.focus();
      expect(press("Tab", shift).defaultPrevented).toBe(false);
      expect(content.isConnected).toBe(false);
    },
  );

  it.each(["close", "unmount"])("releases capture and positioning listeners on %s", (end) => {
    const addDocument = vi.spyOn(document, "addEventListener");
    const removeDocument = vi.spyOn(document, "removeEventListener");
    const addWindow = vi.spyOn(window, "addEventListener");
    const removeWindow = vi.spyOn(window, "removeEventListener");
    const { trigger } = open();
    if (end === "close") act(() => trigger.click());
    else act(() => root.render(null));
    for (const type of ["pointerdown", "mousedown", "focusin", "keydown"]) {
      const registrations = addDocument.mock.calls.filter(
        ([name, , capture]) => name === type && capture === true,
      );
      expect(registrations).toHaveLength(1);
      expect(removeDocument.mock.calls).toContainEqual(registrations[0]);
    }
    for (const type of ["resize", "scroll"]) {
      const registrations = addWindow.mock.calls.filter(([name]) => name === type);
      expect(registrations).toHaveLength(1);
      expect(removeWindow.mock.calls).toContainEqual(registrations[0]);
    }
  });
});
