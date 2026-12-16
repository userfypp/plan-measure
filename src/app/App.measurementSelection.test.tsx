// @vitest-environment jsdom
import {
  lifecycleHarness,
  container,
  buildSession,
  uniformScale,
  currentSession,
  buttonByLabel,
  buttonByText,
  dialogButtonByText,
  setInputValue,
  renderApp,
  twoPageSession,
} from "./appInteractionHarness";
import {
  getSelectedCountItem,
  setSelectedCountItem,
} from "../features/measurements/countItemFocus";
import { CountItemToolbar } from "./countItemToolbarLazy";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

describe("App multiple measurement selection", () => {
  function assignedSession() {
    const session = twoPageSession();
    for (const page of Object.values(session.pages))
      page.measurements = [
        {
          id: page.pageNumber === 1 ? "page-one-line" : "page-two-line",
          name: "Line",
          type: "line",
          calibrationId: "scale",
          points: [
            { x: 0, y: 0 },
            { x: 10, y: 0 },
          ],
          visible: true,
          classificationValueIds: [],
        },
      ];
    return session;
  }

  it("selects the whole count when its sidebar row is pressed again from an item", async () => {
    const session = assignedSession();
    session.currentPage = 2;
    session.pages[2]!.measurements = [
      {
        id: "page-two-line",
        type: "count",
        name: "Lights",
        visible: true,
        calibrationId: null,
        classificationValueIds: [],
        points: [
          { x: 10, y: 20 },
          { x: 20, y: 20 },
        ],
      },
    ];
    await CountItemToolbar.preload();
    await renderApp(session);
    act(() => buttonByText("Select page 2 measurement").click());
    act(() => setSelectedCountItem({ measurementId: "page-two-line", index: 1 }));
    expect(buttonByLabel("Rename item 2")).toBeTruthy();
    act(() => buttonByText("Select page 2 measurement").click());
    expect(getSelectedCountItem()).toBeNull();
    expect(buttonByLabel("Add items")).toBeTruthy();
    expect(container!.querySelector('[data-testid="selected-measurements"]')!.textContent).toBe(
      "page-two-line",
    );
  });

  it("duplicates and copies a same-page group while rejecting mixed-page copies", async () => {
    const session = assignedSession();
    session.pages[1]!.calibrations = [{ ...uniformScale(), id: "scale" }];
    session.pages[1]!.activeCalibrationId = "scale";
    session.pages[1]!.measurements.push({
      ...session.pages[1]!.measurements[0]!,
      id: "page-one-second",
      points: [
        { x: 20, y: 20 },
        { x: 30, y: 20 },
      ],
    });
    await renderApp(session);
    act(() => buttonByText("Toggle page 1 measurement").click());
    act(() => buttonByText("Toggle second page 1 measurement").click());
    expect(buttonByLabel("Duplicate").disabled).toBe(false);
    act(() => buttonByLabel("Duplicate").click());
    expect(currentSession().pages[1]!.measurements).toHaveLength(4);
    const newIds = currentSession()
      .pages[1]!.measurements.slice(2)
      .map((measurement) => measurement.id);
    expect(container!.querySelector('[data-testid="selected-measurements"]')!.textContent).toBe(
      newIds.join(","),
    );
    act(() =>
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "c", ctrlKey: true, bubbles: true }),
      ),
    );
    act(() =>
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "v", ctrlKey: true, bubbles: true }),
      ),
    );
    expect(currentSession().pages[1]!.measurements).toHaveLength(6);
    act(() => buttonByText("Toggle page 2 measurement").click());
    expect(buttonByLabel("Duplicate").disabled).toBe(true);
    act(() =>
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "c", ctrlKey: true, bubbles: true }),
      ),
    );
    expect(document.querySelector('[role="alert"]')!.textContent).toContain("single page");
    expect(currentSession().pages[1]!.measurements).toHaveLength(6);
  });

  it("keeps cross-page additive selections and confirms deleting the captured selection", async () => {
    await renderApp(assignedSession());
    act(() => buttonByText("Toggle page 1 measurement").click());
    act(() => buttonByText("Toggle page 2 measurement").click());
    expect(currentSession().currentPage).toBe(1);
    expect(container!.querySelector('[data-testid="selected-measurements"]')!.textContent).toBe(
      "page-one-line,page-two-line",
    );
    act(() => buttonByLabel("Delete").click());
    expect(document.querySelector("dialog")!.textContent).toContain("Delete 2 measurements?");
    act(() => dialogButtonByText("Cancel").click());
    expect(currentSession().pages[1]!.measurements).toHaveLength(1);
    expect(currentSession().pages[2]!.measurements).toHaveLength(1);
    act(() => buttonByLabel("Delete").click());
    act(() => dialogButtonByText("Delete").click());
    expect(currentSession().pages[1]!.measurements).toEqual([]);
    expect(currentSession().pages[2]!.measurements).toEqual([]);
    expect(container!.querySelector('[data-testid="selected-measurements"]')!.textContent).toBe("");
  });

  it("deletes a single additive selection on another page via keyboard", async () => {
    await renderApp(assignedSession());
    act(() => buttonByText("Toggle page 2 measurement").click());
    act(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true })));
    expect(document.querySelector("dialog")!.textContent).toContain("Delete 1 measurement?");
    act(() => dialogButtonByText("Delete").click());
    expect(currentSession().pages[1]!.measurements).toHaveLength(1);
    expect(currentSession().pages[2]!.measurements).toEqual([]);
  });
});

describe("App Takeoff source navigation", () => {
  function sourceSession() {
    const session = twoPageSession();
    session.pages[2]!.measurements = [
      {
        id: "hidden-source",
        name: "Hidden source",
        type: "line",
        calibrationId: "gone",
        points: [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
        ],
        visible: false,
        classificationValueIds: [],
      },
    ];
    return session;
  }
  it("navigates to an excluded hidden source and opens details without changing it", async () => {
    const session = sourceSession();
    const before = structuredClone(session.pages);
    await renderApp(session);
    act(() => buttonByLabel("Inspect excluded measurements").click());
    act(() => buttonByLabel("Open Hidden source on page 2").click());
    expect(currentSession().currentPage).toBe(2);
    expect(container!.querySelector('[data-testid="selected-measurements"]')!.textContent).toBe(
      "hidden-source",
    );
    expect(container!.querySelector('[data-testid="details-open"]')!.textContent).toBe("true");
    expect(currentSession().pages).toEqual(before);
  });
  it("preserves a pending drawing when source navigation is attempted", async () => {
    await renderApp(sourceSession());
    act(() => buttonByLabel("Inspect excluded measurements").click());
    act(() => buttonByText("Start pending drawing").click());
    expect(buttonByLabel("Open Hidden source on page 2").disabled).toBe(true);
    act(() => buttonByLabel("Open Hidden source on page 2").click());
    expect(currentSession().currentPage).toBe(1);
    expect(container!.querySelector('[data-testid="pending-draft"]')!.textContent).toBe("path:1");
    expect(container!.querySelector('[data-testid="details-open"]')!.textContent).toBe("false");
  });
});

describe("App page browser navigation purity", () => {
  beforeEach(() =>
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      },
    ),
  );
  afterEach(() => vi.unstubAllGlobals());
  it("keeps opening/search local and uses the same navigation effects as the viewer controls", async () => {
    const session = buildSession(uniformScale(), { withMeasurement: true });
    session.pageCount = 2;
    session.pages[2] = { ...session.pages[1]!, pageNumber: 2, measurements: [] };
    const pagesBefore = structuredClone(session.pages);
    await renderApp(session);
    await act(async () => vi.dynamicImportSettled());
    lifecycleHarness.autosave.mockClear();
    act(() => buttonByText("Pages").click());
    const search = container!.querySelector<HTMLInputElement>('[aria-label="Search labels"]')!;
    setInputValue(search, " ii ");
    expect(currentSession().pages).toEqual(pagesBefore);
    expect(container!.querySelector('[data-testid="history"]')!.textContent).toBe("false:false");
    expect(lifecycleHarness.autosave).not.toHaveBeenCalled();
    act(() => search.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(currentSession().currentPage).toBe(2);
    expect(currentSession().pages).toEqual(pagesBefore);
    expect(container!.querySelector('[data-testid="history"]')!.textContent).toBe("false:false");
    expect(container!.querySelector('[data-testid="selected-measurements"]')!.textContent).toBe("");
    expect(lifecycleHarness.autosave).toHaveBeenCalledTimes(1);
    expect(lifecycleHarness.autosave).toHaveBeenLastCalledWith(currentSession());
  });
  it("blocks page-browser navigation during a draft exactly as the existing previous/next controls", async () => {
    await renderApp(twoPageSession());
    await act(async () => vi.dynamicImportSettled());
    act(() => buttonByText("Pages").click());
    act(() => buttonByText("Start pending drawing").click());
    const search = container!.querySelector<HTMLInputElement>('[aria-label="Search labels"]')!;
    setInputValue(search, "ii");
    lifecycleHarness.autosave.mockClear();
    act(() => search.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(currentSession().currentPage).toBe(1);
    expect(container!.querySelector('[data-testid="pending-draft"]')!.textContent).toBe("path:1");
    expect(lifecycleHarness.autosave).not.toHaveBeenCalled();
    act(() => buttonByText("Next viewer page").click());
    expect(currentSession().currentPage).toBe(2);
    expect(container!.querySelector('[data-testid="pending-draft"]')!.textContent).toBe("");
    expect(container!.querySelector('[data-testid="history"]')!.textContent).toBe("false:false");
  });
});
