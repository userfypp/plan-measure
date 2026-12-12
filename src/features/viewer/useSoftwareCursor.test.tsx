/* @vitest-environment jsdom */

import { act, useRef, type PointerEvent as ReactPointerEvent } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSoftwareCursor } from "./useSoftwareCursor";

let root: Root;
let container: HTMLDivElement;
const originalElementFromPoint = Object.getOwnPropertyDescriptor(document, "elementFromPoint");

function Harness({ cursor = "default" }: { cursor?: string }) {
  const viewerRef = useRef<HTMLDivElement>(null);
  const { softwareCursor, softwareCursorRef, updateSoftwareCursor, leaveSoftwareCursor } =
    useSoftwareCursor({ viewerRef, cursor });
  return (
    <div
      ref={viewerRef}
      data-testid="viewer"
      onPointerEnter={softwareCursor ? updateSoftwareCursor : undefined}
      onPointerMove={softwareCursor ? updateSoftwareCursor : undefined}
      onPointerLeave={softwareCursor ? leaveSoftwareCursor : undefined}
    >
      <div ref={softwareCursorRef} data-testid="software-cursor" data-cursor={cursor} />
      <button type="button" data-keyboard-controls="true">
        Controls
      </button>
    </div>
  );
}

function viewer(): HTMLDivElement {
  return container.querySelector<HTMLDivElement>('[data-testid="viewer"]')!;
}

function softwareCursorEl(): HTMLDivElement {
  return container.querySelector<HTMLDivElement>('[data-testid="software-cursor"]')!;
}

beforeEach(() => {
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  vi.spyOn(window.navigator, "vendor", "get").mockReturnValue("Apple Computer, Inc.");
  vi.spyOn(window.navigator, "userAgent", "get").mockReturnValue(
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15",
  );
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = "";
  if (originalElementFromPoint) {
    Object.defineProperty(document, "elementFromPoint", originalElementFromPoint);
  } else {
    delete (document as { elementFromPoint?: unknown }).elementFromPoint;
  }
  vi.restoreAllMocks();
});

describe("useSoftwareCursor", () => {
  function mount(cursor = "default") {
    act(() => root.render(<Harness cursor={cursor} />));
    vi.spyOn(viewer(), "getBoundingClientRect").mockReturnValue(new DOMRect(10, 20, 200, 150));
  }

  function movePointer(clientX: number, clientY: number, pointerType = "mouse") {
    act(() => {
      viewer().dispatchEvent(
        new PointerEvent("pointermove", {
          bubbles: true,
          clientX,
          clientY,
          pointerType,
        }) as unknown as ReactPointerEvent<HTMLDivElement> & Event,
      );
    });
  }

  it("tracks mouse pointer inside viewer and hides on touch, outside bounds, or leave", () => {
    mount();
    movePointer(50, 70);
    expect(softwareCursorEl().style.visibility).toBe("visible");
    expect(softwareCursorEl().style.transform).toBe("translate3d(40px, 50px, 0px)");

    movePointer(50, 70, "touch");
    expect(softwareCursorEl().style.visibility).toBe("hidden");

    movePointer(60, 80);
    expect(softwareCursorEl().style.visibility).toBe("visible");

    act(() => {
      viewer().dispatchEvent(
        new PointerEvent("pointerout", { bubbles: true, relatedTarget: document.body }),
      );
    });
    expect(softwareCursorEl().style.visibility).toBe("hidden");
  });

  it("revalidates and keeps cursor visible across keyboard tool change without pointermove, and hides when a dialog covers the pointer", () => {
    mount("default");
    const v = viewer();
    let hitElement: Element | null = v;
    let hovered = true;
    const origMatches = v.matches.bind(v);
    vi.spyOn(v, "matches").mockImplementation((sel) =>
      sel === ":hover" ? hovered : origMatches(sel),
    );
    Object.defineProperty(document, "elementFromPoint", {
      configurable: true,
      value: vi.fn(() => hitElement),
    });

    movePointer(50, 70);
    expect(softwareCursorEl().style.visibility).toBe("visible");

    // Simulate window blur (e.g. losing focus while Space-panning): cursor hides and stays hidden
    // even if a blur handler changes the tool cursor before focus returns.
    act(() => window.dispatchEvent(new Event("blur")));
    expect(softwareCursorEl().style.visibility).toBe("hidden");

    act(() => root.render(<Harness cursor="crosshair" />));
    expect(softwareCursorEl().style.visibility).toBe("hidden");
    expect(softwareCursorEl().getAttribute("data-cursor")).toBe("crosshair");

    act(() => window.dispatchEvent(new Event("focus")));
    expect(softwareCursorEl().style.visibility).toBe("visible");
    expect(softwareCursorEl().getAttribute("data-cursor")).toBe("crosshair");

    // A dialog opening over the remembered pointer position must hide the software cursor.
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    const dialogChild = document.createElement("button");
    dialog.append(dialogChild);
    v.append(dialog);
    hitElement = dialogChild;

    act(() => root.render(<Harness cursor="grab" />));
    expect(softwareCursorEl().style.visibility).toBe("hidden");

    // Restores when dialog closes and viewer is hovered again.
    hitElement = v;
    hovered = true;
    act(() => root.render(<Harness cursor="default" />));
    expect(softwareCursorEl().style.visibility).toBe("visible");
  });

  it("hides when pointerdown lands outside the viewer or inside an overlay, and removes listeners on unmount", () => {
    const addWin = vi.spyOn(window, "addEventListener");
    const remWin = vi.spyOn(window, "removeEventListener");
    const addDoc = vi.spyOn(document, "addEventListener");
    const remDoc = vi.spyOn(document, "removeEventListener");

    mount();
    movePointer(50, 70);
    expect(softwareCursorEl().style.visibility).toBe("visible");

    const external = document.createElement("button");
    document.body.append(external);
    act(() => {
      external.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    });
    expect(softwareCursorEl().style.visibility).toBe("hidden");

    act(() => root.unmount());
    for (const [type] of addWin.mock.calls) {
      expect(remWin.mock.calls.some(([remType]) => remType === type)).toBe(true);
    }
    for (const [type] of addDoc.mock.calls) {
      expect(remDoc.mock.calls.some(([remType]) => remType === type)).toBe(true);
    }
  });
});
