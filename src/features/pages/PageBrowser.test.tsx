// @vitest-environment jsdom
import { act, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stubResizeObserver } from "../../test/domTestUtils";
import { AppProvider } from "../../app/state";
import { createEmptySession, SessionProvider, useSessionState } from "../../app/sessionState";
import { WorkspaceProvider } from "../../app/workspaceState";
import { PageBrowser } from "./PageBrowser";
import { PageBrowserHost, prefetchPageThumbnails } from "./PageBrowserHost";
import { PAGE_OVERSCAN, PAGE_ROW_HEIGHT } from "./pageBrowserModel";
import { DEFERRED_PREVIEW_FILE_BYTES, parkedThumbnails } from "./thumbnailQueue";
import { releaseRetainedThumbnails } from "./thumbnailRetention";
import { resetAppPreferences, setAppPreference } from "../../utils/appPreferences";

let root: Root, container: HTMLDivElement;
let pdf: PDFDocumentProxy;
const navigate = vi.fn(),
  close = vi.fn();
const labels = Array.from({ length: 500 }, (_, index) =>
  index === 3 ? "iv" : index === 5 ? "Plan  A" : String(index + 1),
);
labels[399] =
  "Architectural drawings — Level four — Reflected ceiling layout with building services";
function list() {
  return container.querySelector<HTMLDivElement>('[role="listbox"]')!;
}
function input(name: string) {
  return container.querySelector<HTMLInputElement>(`[aria-label="${name}"]`)!;
}
async function change(field: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function key(target: HTMLElement, value: string) {
  await act(async () =>
    target.dispatchEvent(
      new KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true }),
    ),
  );
}
async function mount(currentPage = 1, disabled = false, count = 500) {
  pdf = { ...pdf, numPages: count } as PDFDocumentProxy;
  await act(async () =>
    root.render(
      <PageBrowser
        document={pdf}
        labels={labels.slice(0, count)}
        currentPage={currentPage}
        navigationDisabled={disabled}
        onNavigate={navigate}
        onClose={close}
      />,
    ),
  );
  await act(async () => vi.advanceTimersByTimeAsync(10));
}
beforeEach(() => {
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  navigate.mockClear();
  close.mockClear();
  stubResizeObserver();
  vi.stubGlobal("innerWidth", 1200);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(320);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
  const page = {
    rotate: 0,
    getViewport: ({ scale }: { scale: number }) => ({ width: 800 * scale, height: 600 * scale }),
    render: vi.fn(() => ({ promise: Promise.resolve(), cancel: vi.fn() })),
    cleanup: vi.fn(),
  } as unknown as PDFPageProxy;
  pdf = { numPages: 500, getPage: vi.fn(async () => page) } as unknown as PDFDocumentProxy;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  resetAppPreferences();
  await act(async () => root.unmount());
  releaseRetainedThumbnails();
  container.remove();
  await vi.advanceTimersByTimeAsync(1);
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it("prefers project overrides, then PDF labels, then physical page numbers in both rows and search", async () => {
  pdf = { ...pdf, numPages: 4 } as PDFDocumentProxy;
  const initial = createEmptySession({ name: "plans.pdf", size: 1, lastModified: 1 }, 4);
  initial.pageLabelOverrides = { 1: "Lobby" };
  function Host() {
    const { session, loadSession, setPageLabelOverride } = useSessionState();
    useLayoutEffect(() => {
      if (!session) loadSession(initial);
    }, [session, loadSession]);
    return (
      <>
        <button onClick={() => setPageLabelOverride(1, "")}>Reset label</button>
        <PageBrowserHost
          document={pdf}
          sourceLabels={["Cover", "Floors", "  "]}
          onNavigate={navigate}
          onClose={close}
        />
      </>
    );
  }
  await act(async () =>
    root.render(
      <AppProvider>
        <SessionProvider>
          <WorkspaceProvider>
            <Host />
          </WorkspaceProvider>
        </SessionProvider>
      </AppProvider>,
    ),
  );
  const rows = () =>
    Array.from(container.querySelectorAll('[role="option"]'), (row) =>
      row.getAttribute("aria-label"),
    );
  expect(rows()).toEqual(["Lobby, Page 1, current page", "Floors, Page 2", "Page 3", "Page 4"]);
  await change(input("Search labels"), "Cover");
  expect(rows()).toEqual([]);
  const reset = Array.from(container.querySelectorAll("button")).find(
    (button) => button.textContent === "Reset label",
  )!;
  await act(async () => reset.click());
  expect(rows()).toEqual(["Cover, Page 1, current page"]);
});

describe("page browser", () => {
  it("pauses previews of a large PDF behind one panel-level Load previews button", async () => {
    await act(async () =>
      root.render(
        <PageBrowser
          document={pdf}
          labels={null}
          fileBytes={DEFERRED_PREVIEW_FILE_BYTES}
          currentPage={1}
          navigationDisabled={false}
          onNavigate={navigate}
          onClose={close}
        />,
      ),
    );
    await act(async () => vi.advanceTimersByTimeAsync(10));
    expect(pdf.getPage).not.toHaveBeenCalled();
    const buttons = [...container.querySelectorAll("button")].filter(
      (button) => button.textContent === "Load previews",
    );
    expect(buttons).toHaveLength(1);
    expect(list().contains(buttons[0]!)).toBe(false);
    const description = document.getElementById(buttons[0]!.getAttribute("aria-describedby")!);
    expect(description?.textContent).toMatch(/Previews are paused/);
    await act(async () => buttons[0]!.click());
    await act(async () => vi.advanceTimersByTimeAsync(10));
    expect(pdf.getPage).toHaveBeenCalled();
    expect(container.textContent).not.toContain("Load previews");
    expect(document.activeElement).toBe(list());
  });
  it("mounts only the 500-page visible window plus margin, with fixed-height rows and bounded DOM", async () => {
    await mount(400);
    const rows = container.querySelectorAll<HTMLElement>('[role="option"]');
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.length).toBeLessThanOrEqual(
      Math.ceil(320 / PAGE_ROW_HEIGHT) + PAGE_OVERSCAN * 2 + 1,
    );
    expect(container.querySelectorAll("*").length).toBeLessThan(100);
    rows.forEach((row) => expect(row.style.height).toBe(`${PAGE_ROW_HEIGHT}px`));
    expect(container.querySelector('[aria-current="page"]')?.getAttribute("data-page-number")).toBe(
      "400",
    );
    expect(container.querySelector('[aria-current="page"]')?.textContent).toContain("Current page");
    expect(list().scrollTop).toBeGreaterThan(0);
    expect(list().style.maxHeight).toBe("3040px");
    expect(pdf.getPage).toHaveBeenCalledTimes(rows.length);
    expect(input("Search labels")).toBe(document.activeElement);
    expect(container.querySelector(`[title="${labels[399]}"]`)).not.toBeNull();
  });
  it("keeps a distant thumbnail under the pointer when the list receives focus", async () => {
    await mount();
    // The pressed row is only partly visible; revealing either option
    // before mouseup can move it away from the original click.
    const top = 498 * PAGE_ROW_HEIGHT - 50;
    await act(async () => {
      list().scrollTop = top;
      list().dispatchEvent(new Event("scroll"));
    });
    const row = container.querySelector<HTMLElement>('[data-page-number="500"]')!;
    expect(document.activeElement).toBe(input("Search labels"));
    // The browser moves focus between mousedown and click, not after click.
    await act(async () => {
      row.firstElementChild!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    });
    await act(async () => list().focus());
    expect(list().scrollTop).toBe(top);
    expect(row.isConnected).toBe(true);
    expect(navigate).not.toHaveBeenCalled();
    await act(async () => row.click());
    expect(navigate).toHaveBeenCalledExactlyOnceWith(500);
    expect(list().getAttribute("aria-activedescendant")).toBe(row.id);
    // Focusing the list again by keyboard still reveals its active option.
    await act(async () => {
      input("Search labels").focus();
      list().scrollTop = 0;
      list().dispatchEvent(new Event("scroll"));
    });
    await act(async () => list().focus());
    expect(list().scrollTop).toBe(498 * PAGE_ROW_HEIGHT);
    expect(list().getAttribute("aria-activedescendant")).toBe(row.id);
  });
  it("requests only the new window on fast scroll and stops all requests on unmount", async () => {
    await mount();
    await act(async () => {
      list().scrollTop = 499 * PAGE_ROW_HEIGHT;
      list().dispatchEvent(new Event("scroll", { bubbles: true }));
    });
    await act(async () => vi.advanceTimersByTimeAsync(10));
    expect(container.querySelectorAll('[role="option"]').length).toBeLessThanOrEqual(7);
    expect(container.querySelector('[data-page-number="500"]')).not.toBeNull();
    expect(pdf.getPage).toHaveBeenCalledTimes(7); // Four initial rows and three near the end.
    await act(async () => root.render(null));
    const requests = vi.mocked(pdf.getPage).mock.calls.length;
    await vi.advanceTimersByTimeAsync(50);
    expect(pdf.getPage).toHaveBeenCalledTimes(requests);
  });
  it("searches labels case/space-insensitively and physical numbers; Enter navigates a unique result", async () => {
    await mount();
    await change(input("Search labels"), "  PLAN   a  ");
    expect(container.querySelectorAll('[role="option"]')).toHaveLength(1);
    expect(container.querySelector('[title="Plan  A"]')).not.toBeNull();
    expect(container.querySelector('[role="status"]')?.textContent).toBe("1 page matches");
    await key(input("Search labels"), "Enter");
    expect(navigate).toHaveBeenCalledWith(6);
    await change(input("Search labels"), "4");
    expect(container.querySelector('[data-page-number="4"]')?.textContent).toContain("iv");
    expect(container.querySelector('[data-page-number="4"]')?.textContent).toContain("Page 4");
  });
  it("announces an empty result and restores the list using Clear search", async () => {
    await mount();
    await change(input("Search labels"), "absent");
    expect(container.textContent).toContain("No pages match");
    expect(list()).toBeNull();
    expect(container.querySelector('[role="status"]')?.textContent).toBe("0 pages match");
    await act(async () =>
      Array.from(container.querySelectorAll("button"))
        .find((button) => button.textContent === "Clear search")!
        .click(),
    );
    expect(list()).not.toBeNull();
    expect(input("Search labels").value).toBe("");
  });
  it("puts the search beside Close pages in an untitled header and Go to page in its own band", async () => {
    await mount(1, false, 12);
    const panel = container.querySelector("aside")!;
    expect(panel.querySelector("h2")).toBeNull();
    const header = panel.querySelector("header")!;
    expect(header.querySelector('input[type="search"]')).toBe(input("Search labels"));
    expect(header.querySelector('[aria-label="Close pages"]')).not.toBeNull();
    const field = panel.querySelector<HTMLInputElement>('input[type="number"]')!;
    expect(header.contains(field)).toBe(false);
    const goTo = field.closest("form")!;
    expect(goTo.querySelector("label")?.textContent).toBe("Go to page");
    expect(document.getElementById(field.getAttribute("aria-labelledby")!)).toBe(
      goTo.querySelector("label"),
    );
    expect(goTo.textContent).toContain("of 12");
    expect(panel.querySelector('[role="alert"]')).toBeNull();
    await act(async () =>
      Array.from(container.querySelectorAll("button"))
        .find((button) => button.getAttribute("aria-label") === "Close pages")!
        .click(),
    );
    expect(close).toHaveBeenCalledTimes(1);
  });
  it("shows the Pages shortcut on Close pages and follows a rebinding", async () => {
    await mount(1, false, 12);
    const button = () => container.querySelector<HTMLElement>('[aria-label="Close pages"]')!;
    const tooltipOf = async () => {
      await act(async () => setAppPreference("tooltipDelay", "instant"));
      await act(async () => button().dispatchEvent(new MouseEvent("mouseover", { bubbles: true })));
      const text = document.querySelector('[role="tooltip"]')?.textContent;
      await act(async () => button().dispatchEvent(new MouseEvent("mouseout", { bubbles: true })));
      return text;
    };
    expect(await tooltipOf()).toBe("Close pages (T)");
    expect(button().getAttribute("aria-keyshortcuts")).toBe("T");
    await act(async () => setAppPreference("shortcutBindings", { "page.panel": ["Y"] }));
    expect(await tooltipOf()).toBe("Close pages (Y)");
    expect(button().getAttribute("aria-keyshortcuts")).toBe("Y");
    await act(async () => setAppPreference("shortcutBindings", { "page.panel": [] }));
    expect(await tooltipOf()).toBe("Close pages");
    expect(button().hasAttribute("aria-keyshortcuts")).toBe(false);
  });

  it("validates physical page range separately from PDF labels", async () => {
    await mount();
    const field = container.querySelector<HTMLInputElement>('input[type="number"]')!;
    for (const value of ["0", "501", "2.5", ""]) {
      await change(field, value);
      await act(async () =>
        field.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
      );
      expect(field.getAttribute("aria-invalid")).toBe("true");
      expect(navigate).not.toHaveBeenCalled();
      expect(container.querySelector('[role="alert"]')?.textContent).toContain("1 to 500");
    }
    await change(field, "4");
    await act(async () =>
      field.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
    );
    expect(navigate).toHaveBeenCalledWith(4);
    expect(field.hasAttribute("aria-invalid")).toBe(false);
  });
  it.each(["altKey", "ctrlKey", "metaKey", "isComposing"])(
    "leaves list navigation and activation alone with %s",
    async (guard) => {
      await mount(2);
      const target = list();
      const activePage = () =>
        container.querySelector('[aria-selected="true"]')?.getAttribute("data-page-number");
      await key(target, "ArrowDown");
      expect(activePage()).toBe("3");
      for (const key of ["ArrowLeft", "Home", "End", "Enter"]) {
        const event = new KeyboardEvent("keydown", {
          key,
          [guard]: true,
          cancelable: true,
          bubbles: true,
        });
        await act(async () => {
          target.dispatchEvent(event);
        });
        expect(event.defaultPrevented).toBe(false);
        expect(activePage()).toBe("3");
      }
      expect(navigate).not.toHaveBeenCalled();
      await key(target, "Enter");
      expect(navigate).toHaveBeenCalledExactlyOnceWith(3);
    },
  );

  it("does not commit a single search match while the user is composing", async () => {
    await mount();
    const search = input("Search labels");
    await change(search, "Plan A");
    const enter = new KeyboardEvent("keydown", {
      key: "Enter",
      isComposing: true,
      cancelable: true,
      bubbles: true,
    });
    await act(async () => {
      search.dispatchEvent(enter);
    });
    expect(enter.defaultPrevented).toBe(false);
    expect(navigate).not.toHaveBeenCalled();
    await key(search, "Enter");
    expect(navigate).toHaveBeenCalledExactlyOnceWith(6);
  });

  it("uses one list tab stop, arrows, Home/End and Enter without global shortcut conflicts", async () => {
    await mount(4);
    const globalKey = vi.fn();
    window.addEventListener("keydown", globalKey);
    await act(async () => list().focus());
    expect(container.querySelectorAll('[role="option"][tabindex="0"]')).toHaveLength(0);
    await key(list(), "ArrowDown");
    await key(list(), "Enter");
    expect(navigate).toHaveBeenLastCalledWith(5);
    await key(list(), "End");
    expect(list().getAttribute("aria-activedescendant")).toContain("page-500");
    expect(container.querySelector('[data-page-number="500"]')).not.toBeNull();
    await key(list(), "Home");
    await key(list(), "Enter");
    expect(navigate).toHaveBeenLastCalledWith(1);
    await key(list(), "ArrowRight");
    await key(list(), "ArrowLeft");
    await key(list(), "v");
    expect(globalKey).not.toHaveBeenCalled();
    window.removeEventListener("keydown", globalKey);
  });
  it.each([4, 400])(
    "follows external navigation to page %i while the panel stays open",
    async (page) => {
      await mount(3);
      await key(list(), "ArrowDown");
      await key(list(), "ArrowDown");
      // A rerender without navigation preserves the pending keyboard selection.
      await mount(3);
      expect(list().getAttribute("aria-activedescendant")).toContain("page-5");

      for (const currentPage of [page, 3]) {
        await mount(currentPage);
        const selected = container.querySelector<HTMLElement>('[aria-selected="true"]')!;
        expect(selected.getAttribute("data-page-number")).toBe(String(currentPage));
        expect(selected.getAttribute("data-active")).toBe("true");
        expect(list().getAttribute("aria-activedescendant")).toBe(selected.id);
        navigate.mockClear();
        await key(list(), "Enter");
        expect(navigate).not.toHaveBeenCalled();
        await key(list(), "ArrowDown");
        await key(list(), "Enter");
        expect(navigate).toHaveBeenLastCalledWith(currentPage + 1);
      }
    },
  );
  it("preserves the drawing/scale workflow navigation guard and does not navigate the current page", async () => {
    await mount(1, true);
    await key(list(), "ArrowDown");
    await key(list(), "Enter");
    await change(input("Search labels"), "iv");
    await key(input("Search labels"), "Enter");
    expect(navigate).not.toHaveBeenCalled();
    expect(container.textContent).toContain("Finish or cancel");
    await mount(1, false);
    await change(input("Search labels"), "");
    await key(list(), "Home");
    await key(list(), "Enter");
    expect(navigate).not.toHaveBeenCalled();
  });
  it("closes with Escape, outside pointer and navigation in the narrow layout; supports one page", async () => {
    vi.stubGlobal("innerWidth", 500);
    await mount(1, false, 1);
    expect(container.textContent).toContain("1 page");
    await key(input("Search labels"), "Escape");
    expect(close).toHaveBeenCalledTimes(1);
    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(close).toHaveBeenCalledTimes(2);
    await act(async () => container.querySelector<HTMLElement>('[role="option"]')!.click());
    expect(close).toHaveBeenCalledTimes(3);
    expect(navigate).not.toHaveBeenCalled();
  });
  it("leaves Escape to an existing dialog even when it dismisses before the window listener", async () => {
    await mount();
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    const control = document.createElement("button");
    dialog.append(control);
    document.body.append(dialog);
    const dismiss = () => dialog.remove();
    document.addEventListener("keydown", dismiss, { capture: true, once: true });
    await key(control, "Escape");
    expect(close).not.toHaveBeenCalled();
    await key(input("Search labels"), "Escape");
    expect(close).toHaveBeenCalledOnce();
  });
});
describe("previews across openings", () => {
  function render(currentPage: number) {
    return act(async () =>
      root.render(
        <PageBrowser
          document={pdf}
          labels={labels}
          currentPage={currentPage}
          navigationDisabled={false}
          onNavigate={navigate}
          onClose={close}
        />,
      ),
    );
  }
  function thumbnails() {
    return [...container.querySelectorAll("canvas")].map((canvas) =>
      Number(canvas.getAttribute("aria-label")!.replace(/\D+/g, "")),
    );
  }
  it("mounts the cached canvases themselves, detaching without either copying or discarding them", async () => {
    await render(1);
    await act(async () => vi.advanceTimersByTimeAsync(10));
    const first = container.querySelector<HTMLCanvasElement>(
      'canvas[aria-label="Thumbnail for page 1"]',
    )!;
    expect(first.width).toBeGreaterThan(0);
    await act(async () => root.render(null));
    expect(parkedThumbnails(pdf).get(1)).toBe(first);
    expect(first.parentNode).toBeNull();
    expect(first.width).toBeGreaterThan(0);

    await render(1);
    expect(container.querySelector('[data-page-number="1"] canvas')).toBe(first);
    await act(async () => root.render(null));
    releaseRetainedThumbnails();
    expect([first.width, first.height]).toEqual([0, 0]);
  });
  it("paints the previews of an earlier opening in its first frame without rendering again", async () => {
    await render(250);
    await act(async () => vi.advanceTimersByTimeAsync(10));
    const shown = thumbnails();
    expect(shown.length).toBeGreaterThan(0);
    const requests = vi.mocked(pdf.getPage).mock.calls.length;
    await act(async () => root.render(null));

    await render(250);
    expect(thumbnails()).toEqual(shown); // Before any queued work runs.
    await act(async () => vi.advanceTimersByTimeAsync(10));
    expect(pdf.getPage).toHaveBeenCalledTimes(requests);
  });
  it("prefetches exactly the previews a new panel shows first", async () => {
    const expected = [249, 250, 247, 248, 251, 252]; // Visible pages first, then overscan.
    prefetchPageThumbnails(pdf, 0, 250, 320);
    await act(async () => vi.advanceTimersByTimeAsync(10));
    expect(vi.mocked(pdf.getPage).mock.calls.map(([number]) => number)).toEqual(expected);

    await render(250);
    expect(thumbnails().sort((a, b) => a - b)).toEqual([...expected].sort((a, b) => a - b));
    await act(async () => vi.advanceTimersByTimeAsync(10));
    expect(pdf.getPage).toHaveBeenCalledTimes(expected.length);
  });
});
