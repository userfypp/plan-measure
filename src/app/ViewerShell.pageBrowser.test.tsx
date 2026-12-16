// @vitest-environment jsdom
import { act, useLayoutEffect, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AppProvider } from "./state";
import * as pageModel from "../features/pages/pageBrowserModel";
import { ViewerShell } from "./ViewerShell";
import { createEmptySession, SessionProvider, useSessionState } from "./sessionState";
import { WorkspaceProvider } from "./workspaceState";
import { useViewerNavigationRegistration } from "../features/viewer/ViewerNavigation";
import { stubMatchMedia, stubResizeObserver } from "../test/domTestUtils";

let root: Root, container: HTMLDivElement;
const shapes = vi.fn(),
  measurements = vi.fn(),
  pageChange = vi.fn();
const getPage = vi.fn(
  async () =>
    ({
      getViewport: ({ scale }: { scale: number }) => ({ width: 800 * scale, height: 600 * scale }),
      render: () => ({ promise: Promise.resolve(), cancel: vi.fn() }),
      cleanup: vi.fn(),
    }) as unknown as PDFPageProxy,
);
let pdf: PDFDocumentProxy;
function ViewerProbe() {
  shapes();
  const register = useViewerNavigationRegistration();
  const [zoom, setZoom] = useState(1);
  const { session, updatePage } = useSessionState();
  useLayoutEffect(() => {
    if (session)
      register?.({
        pageNumber: session.currentPage,
        pageCount: session.pageCount,
        zoom,
        onPageChange: (number) => {
          pageChange(number);
          updatePage(number);
        },
        onZoomIn: () => setZoom((current) => current + 1),
        onZoomOut: vi.fn(),
        onFit: vi.fn(),
      });
  }, [register, session, updatePage, zoom]);
  return <div data-testid="shapes" />;
}
function MeasurementProbe() {
  measurements();
  return <div>Measurements</div>;
}
function Harness() {
  const { loadSession, session } = useSessionState();
  const [document, setDocument] = useState(pdf);
  useLayoutEffect(() => {
    if (!session)
      loadSession(createEmptySession({ name: "500.pdf", size: 1, lastModified: 1 }, 500));
  }, [loadSession, session]);
  if (!session) return null;
  return (
    <>
      <MeasurementProbe />
      <button
        onClick={() => setDocument({ numPages: 500, getPage } as unknown as PDFDocumentProxy)}
      >
        Replace test document
      </button>
      <button onClick={() => setDocument(pdf)}>Restore test document</button>
      <ViewerShell pdfDocument={document} sourcePageLabels={null}>
        <ViewerProbe />
      </ViewerShell>
    </>
  );
}
async function click(name: string) {
  const button = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(
    (b) => b.textContent === name || b.getAttribute("aria-label") === name,
  )!;
  await act(async () => button.click());
}
beforeEach(() => {
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  stubResizeObserver();
  stubMatchMedia();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
  // Queues retain thumbnails by document identity, including across panel remounts.
  pdf = { numPages: 500, getPage } as unknown as PDFDocumentProxy;
  getPage.mockClear();
  shapes.mockClear();
  measurements.mockClear();
  pageChange.mockClear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
async function renderShell() {
  await act(async () =>
    root.render(
      <AppProvider>
        <SessionProvider>
          <WorkspaceProvider>
            <Harness />
          </WorkspaceProvider>
        </SessionProvider>
      </AppProvider>,
    ),
  );
  await act(async () => vi.dynamicImportSettled());
}

it.each(["focus", "hover"])(
  "prepares Pages previews on %s without opening the panel",
  async (event) => {
    const host = await import("../features/pages/PageBrowserHost");
    const prefetch = vi.spyOn(host, "prefetchPageThumbnails").mockImplementation(() => {});
    await renderShell();
    await click("Next page");
    expect(prefetch).not.toHaveBeenCalled();
    const pages = container.querySelector<HTMLButtonElement>('button[aria-label="Pages"]')!;
    const prepare = async () => {
      await act(async () => {
        if (event === "focus") pages.focus();
        else pages.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
        await vi.dynamicImportSettled();
      });
    };
    await prepare();
    expect(prefetch).toHaveBeenCalledOnce();
    expect(prefetch).toHaveBeenCalledWith(pdf, 1, 2, window.innerHeight);
    expect(pages.getAttribute("aria-pressed")).toBe("false");
    await click("Pages");
    await act(async () => vi.dynamicImportSettled());
    expect(pages.getAttribute("aria-pressed")).toBe("true");
    act(() => pages.blur());
    await prepare();
    expect(prefetch).toHaveBeenCalledOnce();
  },
);

it("updates the dock during zoom without rebuilding the open Pages rows", async () => {
  const labels = vi.spyOn(pageModel, "pageBrowserLabel");
  await renderShell();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  await click("Pages");
  await act(async () => vi.dynamicImportSettled());
  await act(async () => vi.runAllTimersAsync());
  expect(labels).toHaveBeenCalled();
  labels.mockClear();
  await click("Zoom in");
  expect(container.querySelector('[aria-label="Zoom controls"]')?.textContent).toContain("200%");
  expect(labels).not.toHaveBeenCalled();
  await click("Next page");
  expect(container.querySelector('[aria-current="page"]')?.getAttribute("data-page-number")).toBe(
    "2",
  );
});

it("isolates Pages state/thumbnail updates from shapes and measurements, with no requests while closed", async () => {
  await renderShell();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  expect(getPage).not.toHaveBeenCalled();
  const shapeCount = shapes.mock.calls.length,
    measurementCount = measurements.mock.calls.length;
  await click("Pages");
  await act(async () => vi.dynamicImportSettled());
  await act(async () => vi.runAllTimersAsync());
  expect(getPage).toHaveBeenCalled();
  const search = container.querySelector<HTMLInputElement>('[aria-label="Search labels"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "500");
    search.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(shapes).toHaveBeenCalledTimes(shapeCount);
  expect(measurements).toHaveBeenCalledTimes(measurementCount);
  await act(async () =>
    search.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })),
  );
  expect(pageChange).toHaveBeenLastCalledWith(500);
  await click("Close pages");
  expect(container.querySelector('aside[aria-label="Pages"]')).toBeNull();
  expect(document.activeElement?.getAttribute("aria-controls")).toBe("page-browser");
  getPage.mockClear();
  await act(async () => vi.runAllTimersAsync());
  expect(getPage).not.toHaveBeenCalled();
  await click("Previous page");
  expect(pageChange).toHaveBeenLastCalledWith(499);
  await click("Next page");
  expect(pageChange).toHaveBeenLastCalledWith(500);
  await click("Pages");
  await act(async () => vi.dynamicImportSettled());
  await click("Replace test document");
  expect(container.querySelector('aside[aria-label="Pages"]')).toBeNull();
  expect(
    container.querySelector('[aria-controls="page-browser"]')?.getAttribute("aria-pressed"),
  ).toBe("false");
  // Replacing the PDF must forget the old open panel, not just hide it while the PDF differs.
  await click("Restore test document");
  expect(container.querySelector('aside[aria-label="Pages"]')).toBeNull();
});
it("fades the page browser in once per opening, whether its skeleton or the panel mounts first", async () => {
  const animate = vi.fn();
  const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "animate");
  Object.defineProperty(HTMLElement.prototype, "animate", { configurable: true, value: animate });
  try {
    await renderShell();
    animate.mockClear();
    await click("Pages");
    await act(async () => vi.dynamicImportSettled());
    expect(container.querySelector("aside#page-browser")).not.toBeNull();
    const panelFades = () =>
      animate.mock.contexts.filter((element) =>
        (element as Element).hasAttribute("data-page-browser"),
      ).length;
    expect(panelFades()).toBe(1);
    await click("Close pages");
    await click("Pages");
    expect(panelFades()).toBe(2);
  } finally {
    if (original) Object.defineProperty(HTMLElement.prototype, "animate", original);
    else Reflect.deleteProperty(HTMLElement.prototype, "animate");
  }
});
