// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppShell } from "./AppShell";
import { SaveStatusIndicator } from "./SaveStatusIndicator";
import { createSaveStatusStore, SAVE_STATUS_TEXT, type SaveState } from "./saveStatus";
import { SessionProvider, useMeasurementCommands } from "./sessionState";
import { AppProvider } from "./state";
import { ThemeProvider } from "./themeState";
import { stubMatchMedia } from "../test/domTestUtils";

let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  stubMatchMedia();
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("save status and backups", () => {
  it("forwards the active project, history availability, actions and preloads to the real application bar", () => {
    const handlers = {
      onUndo: vi.fn(),
      onRedo: vi.fn(),
      onPrepareExport: vi.fn(),
      onPrepareProjects: vi.fn(),
      onExport: vi.fn(),
      onOpenProjects: vi.fn(),
      onCloseProject: vi.fn(),
    };
    function render(canUndo: boolean) {
      act(() =>
        root.render(
          <ThemeProvider>
            <AppProvider>
              <SessionProvider>
                <AppShell
                  documentName="Plan.pdf"
                  savedProjectCount={3}
                  canExport
                  canUndo={canUndo}
                  canRedo={!canUndo}
                  {...handlers}
                >
                  <main />
                </AppShell>
              </SessionProvider>
            </AppProvider>
          </ThemeProvider>,
        ),
      );
    }
    render(true);
    const header = container.querySelector('header[aria-label="Application bar"]')!;
    expect(header.querySelector('[title="Plan.pdf"]')).not.toBeNull();
    const action = (name: string) =>
      Array.from(header.querySelectorAll("button")).find(
        (b) => (b.ariaLabel ?? b.textContent) === name,
      )!;
    expect(action("Undo").disabled).toBe(false);
    expect(action("Redo").disabled).toBe(true);
    act(() => action("Undo").click());
    expect(handlers.onUndo).toHaveBeenCalledOnce();
    render(false);
    expect(action("Undo").disabled).toBe(true);
    expect(action("Redo").disabled).toBe(false);
    act(() => action("Redo").click());
    expect(handlers.onRedo).toHaveBeenCalledOnce();
    act(() => action("Export").focus());
    expect(handlers.onPrepareExport).toHaveBeenCalledOnce();
    act(() => action("Export").click());
    expect(handlers.onExport).toHaveBeenCalledOnce();
    act(() => action("Projects, 3 saved").focus());
    expect(handlers.onPrepareProjects).toHaveBeenCalledOnce();
    act(() => action("Projects, 3 saved").click());
    expect(handlers.onOpenProjects).toHaveBeenCalledOnce();
    act(() => action("Close project").click());
    expect(handlers.onCloseProject).toHaveBeenCalledOnce();
  });

  it.each([
    "inactive",
    "saving",
    "saved",
    "failed",
    "conflict",
    "repair-required",
    "unavailable",
  ] as const)("renders %s as visible text with a polite status region", (state) => {
    const store = createSaveStatusStore();
    store.set(state);
    act(() =>
      root.render(
        <SaveStatusIndicator
          store={store}
          pending={false}
          canRetry={false}
          onExport={vi.fn()}
          onRetry={vi.fn()}
          onReload={vi.fn()}
        />,
      ),
    );
    expect(container.querySelector("button")!.textContent).toBe(SAVE_STATUS_TEXT[state]);
    expect(container.querySelector('[role="status"]')!.getAttribute("aria-live")).toBe("polite");
    act(() => container.querySelector("button")!.click());
    const details = document.querySelector('[role="dialog"]')!;
    expect(details.querySelector("h2")!.textContent).toBe("Local autosave");
    expect(details.textContent).toContain("only in this browser");
    expect(details.textContent).toContain("Clearing site data removes saved projects");
    expect(details.textContent).toContain("PDF and editable project data");
    const actions = Array.from(details.querySelectorAll("button"), (button) => button.textContent);
    expect(actions).toEqual([
      ...(state === "conflict" ? ["Reload saved projects"] : []),
      "Export backup (.planispan)",
    ]);
    if (state === "conflict")
      expect(details.textContent).toContain("Export your edits before reloading saved projects");
    if (state === "repair-required")
      expect(details.textContent).toContain(
        "Repair the reported data to resume autosave automatically",
      );
    if (state === "unavailable")
      expect(details.textContent).toContain("Browser recovery is unavailable");
  });

  it("announces problems and recovery without announcing routine autosaves", () => {
    const store = createSaveStatusStore();
    act(() =>
      root.render(
        <SaveStatusIndicator
          store={store}
          pending={false}
          canRetry={false}
          onExport={vi.fn()}
          onRetry={vi.fn()}
          onReload={vi.fn()}
        />,
      ),
    );
    const status = () => container.querySelector('[role="status"]')!.textContent;
    for (const state of ["saving", "saved", "saving", "saved"] as SaveState[])
      act(() => store.set(state));
    expect(status()).toBe("");
    act(() => store.set("failed"));
    expect(status()).toBe("Couldn't save");
    act(() => store.set("saving"));
    expect(status()).toBe("Couldn't save");
    act(() => store.set("saved"));
    expect(status()).toBe("Saving recovered. Saved on this device.");
    act(() => store.set("saving"));
    act(() => store.set("saved"));
    expect(status()).toBe("Saving recovered. Saved on this device.");
  });

  it("keeps instant saves readable without delaying the confirmed state or flickering", () => {
    vi.useFakeTimers();
    const store = createSaveStatusStore();
    store.set("saved");
    act(() =>
      root.render(
        <SaveStatusIndicator
          store={store}
          pending={false}
          canRetry={false}
          onExport={vi.fn()}
          onRetry={vi.fn()}
          onReload={vi.fn()}
        />,
      ),
    );
    act(() => store.set("saving"));
    act(() => store.set("saved"));
    expect(store.getSnapshot().state).toBe("saved");
    expect(container.querySelector("button")!.textContent).toBe("Saving…");
    act(() => vi.advanceTimersByTime(499));
    expect(container.querySelector("button")!.textContent).toBe("Saving…");
    act(() => vi.advanceTimersByTime(1));
    expect(container.querySelector("button")!.textContent).toBe("Saved on this device");
  });

  it("provides keyboard access, backup, retry and the existing reload confirmation callback", () => {
    const store = createSaveStatusStore();
    store.set("conflict");
    const onExport = vi.fn(),
      onRetry = vi.fn(),
      onReload = vi.fn();
    act(() =>
      root.render(
        <SaveStatusIndicator
          store={store}
          pending={false}
          canRetry={true}
          onExport={onExport}
          onRetry={onRetry}
          onReload={onReload}
        />,
      ),
    );
    const trigger = container.querySelector("button")!;
    act(() => {
      trigger.focus();
      trigger.click();
    });
    const buttons = Array.from(
      document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'),
    );
    expect(document.activeElement).toBe(buttons[0]);
    const button = (label: string) => buttons.find((candidate) => candidate.textContent === label)!;
    act(() => button("Retry saving").click());
    expect(onRetry).toHaveBeenCalledOnce();
    expect(onExport).not.toHaveBeenCalled();
    act(() => button("Reload saved projects").click());
    expect(onReload).toHaveBeenCalledOnce();
    act(() => button("Export backup (.planispan)").click());
    expect(onExport).toHaveBeenCalledOnce();
    expect(onRetry).toHaveBeenCalledOnce();
    expect(onReload).toHaveBeenCalledOnce();
    act(() =>
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })),
    );
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("disables actions during project operations", () => {
    const store = createSaveStatusStore();
    store.set("conflict");
    act(() =>
      root.render(
        <SaveStatusIndicator
          store={store}
          pending={true}
          onSaveToFile={vi.fn()}
          canRetry={true}
          onExport={vi.fn()}
          onRetry={vi.fn()}
          onReload={vi.fn()}
        />,
      ),
    );
    act(() => container.querySelector("button")!.click());
    const buttons = Array.from(
      document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'),
    );
    expect(buttons.map((b) => b.textContent)).toEqual([
      "Retry saving",
      "Reload saved projects",
      "Save to file…",
      "Export backup (.planispan)",
    ]);
    for (const button of buttons) expect(button.disabled).toBe(true);
  });

  it("keeps shape command consumers and the panel isolated from every save update", () => {
    const store = createSaveStatusStore();
    let shapeRenders = 0,
      panelRenders = 0;
    function Shape() {
      useMeasurementCommands();
      shapeRenders++;
      return null;
    }
    function Panel() {
      panelRenders++;
      return null;
    }
    act(() =>
      root.render(
        <ThemeProvider>
          <AppProvider>
            <SessionProvider>
              <AppShell
                documentName="plan.pdf"
                canExport
                onExport={vi.fn()}
                saveStatus={
                  <SaveStatusIndicator
                    store={store}
                    pending={false}
                    canRetry={false}
                    onExport={vi.fn()}
                    onRetry={vi.fn()}
                    onReload={vi.fn()}
                  />
                }
              >
                <Shape />
                <Panel />
              </AppShell>
            </SessionProvider>
          </AppProvider>
        </ThemeProvider>,
      ),
    );
    for (const state of [
      "saving",
      "saved",
      "failed",
      "repair-required",
      "conflict",
      "unavailable",
      "saved",
    ] as SaveState[])
      act(() => store.set(state));
    expect(shapeRenders).toBe(1);
    expect(panelRenders).toBe(1);
    const header = container.querySelector('header[aria-label="Application bar"]');
    expect(header).not.toBeNull();
    const statusButton = container.querySelector('button[aria-label$=". Save status and backups"]');
    expect(statusButton).not.toBeNull();
    expect(statusButton!.parentElement!.querySelector('[role="status"]')).not.toBeNull();
    expect(header!.contains(statusButton)).toBe(false);
  });

  it.each([
    [null, "Save to file…"],
    ["house.planmeasure", "Save to house.planmeasure"],
  ])("offers direct disk save with linked file %s", (linkedFileName, expected) => {
    const store = createSaveStatusStore();
    store.set("saved");
    const onSaveToFile = vi.fn();
    act(() =>
      root.render(
        <SaveStatusIndicator
          store={store}
          pending={false}
          canRetry={false}
          linkedFileName={linkedFileName}
          onSaveToFile={onSaveToFile}
          onExport={vi.fn()}
          onRetry={vi.fn()}
          onReload={vi.fn()}
        />,
      ),
    );
    act(() => container.querySelector("button")!.click());
    const buttons = Array.from(
      document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'),
    );
    const saveButton = buttons.find((button) => button.textContent === expected);
    expect(saveButton).toBeDefined();
    act(() => saveButton!.click());
    expect(onSaveToFile).toHaveBeenCalledOnce();
  });
});
