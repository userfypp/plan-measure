/* @vitest-environment jsdom */

import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useWorkspaceState, WorkspaceProvider } from "./workspaceState";
import { WorkspacePanel } from "./WorkspacePanel";

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function renderPanel() {
  act(() => {
    root!.render(
      <WorkspaceProvider>
        <WorkspacePanel
          measurements={<div data-testid="measurements-pane">Measurements pane</div>}
          takeoff={<div data-testid="takeoff-pane">Takeoff pane</div>}
          scales={<div data-testid="scales-pane">Scales pane</div>}
          details={<div data-testid="details-pane">Details pane</div>}
        />
      </WorkspaceProvider>,
    );
  });
}

function StatefulMeasurements() {
  const [count, setCount] = useState(0);
  return (
    <button type="button" data-testid="local-state" onClick={() => setCount((value) => value + 1)}>
      Local {count}
    </button>
  );
}

function ProjectResetHarness() {
  const { workspaceVersion, resetWorkspace } = useWorkspaceState();
  return (
    <>
      <button onClick={() => resetWorkspace()}>Replace project</button>
      <WorkspacePanel
        measurements={<output data-version={workspaceVersion} />}
        takeoff={null}
        scales={null}
      />
    </>
  );
}

function DetailsLifecycleHarness() {
  const {
    selectedMeasurementId,
    measurementDetailsOpen,
    selectMeasurement,
    clearSelection,
    openMeasurementDetails,
    closeMeasurementDetails,
    setWorkspaceModule,
  } = useWorkspaceState();
  return (
    <>
      <button type="button" data-testid="select" onClick={() => selectMeasurement("line-1")}>
        Select
      </button>
      <button type="button" data-testid="open-details" onClick={openMeasurementDetails}>
        Open details
      </button>
      <button type="button" data-testid="close-details" onClick={closeMeasurementDetails}>
        Close details
      </button>
      <button type="button" data-testid="clear" onClick={clearSelection}>
        Clear
      </button>
      <button
        type="button"
        data-testid="show-takeoff"
        onClick={() => setWorkspaceModule("takeoff")}
      >
        Show Takeoff
      </button>
      <output data-testid="lifecycle-state">
        {selectedMeasurementId ?? "none"}:{measurementDetailsOpen ? "open" : "closed"}
      </output>
      <WorkspacePanel
        measurements={<StatefulMeasurements />}
        takeoff={<div data-testid="takeoff-pane">Takeoff</div>}
        scales={<div>Scales</div>}
        details={<div data-testid="details-pane">Details pane</div>}
      />
    </>
  );
}

function trigger(): HTMLButtonElement {
  const button = Array.from(container?.querySelectorAll<HTMLButtonElement>("button") ?? []).find(
    (candidate) => candidate.getAttribute("aria-label")?.startsWith("Workspace module:"),
  );
  if (!button) throw new Error("Workspace module trigger was not rendered.");
  return button;
}

function menuItems(): HTMLButtonElement[] {
  return Array.from(document.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]'));
}

function press(key: string) {
  act(() => {
    document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
  });
}

beforeEach(() => {
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value: vi.fn(),
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  renderPanel();
});

afterEach(() => {
  if (root) act(() => root?.unmount());
  container?.remove();
  document.querySelectorAll('[role="menu"]').forEach((element) => element.remove());
  root = null;
  container = null;
});

describe("WorkspacePanel", () => {
  it("starts in Scales and exposes the workspace modules as radio menu items", () => {
    expect(trigger().getAttribute("aria-label")).toBe("Workspace module: Scales");
    expect(
      container?.querySelector('[data-testid="measurements-pane"]')?.closest("[hidden]"),
    ).not.toBeNull();
    expect(
      container?.querySelector('[data-testid="takeoff-pane"]')?.closest("[hidden]"),
    ).not.toBeNull();
    expect(container?.querySelector('[data-testid="scales-pane"]')?.closest("[hidden]")).toBeNull();

    act(() => trigger().click());
    const items = menuItems();
    expect(items).toHaveLength(3);
    expect(items.map((item) => item.textContent?.trim())).toEqual([
      "Measurements",
      "Takeoff",
      "Scales",
    ]);
    expect(items.map((item) => item.getAttribute("aria-checked"))).toEqual([
      "false",
      "false",
      "true",
    ]);
    expect(document.body.textContent).not.toContain("Future module");
  });

  it("switches modules with composite keyboard navigation and restores focus to the trigger", () => {
    const workspaceTrigger = trigger();
    act(() => workspaceTrigger.click());
    expect(document.activeElement).toBe(menuItems()[2]);

    press("Home");
    expect(document.activeElement).toBe(menuItems()[0]);
    press("Enter");

    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(workspaceTrigger);
    expect(trigger().getAttribute("aria-label")).toBe("Workspace module: Measurements");
    expect(
      container?.querySelector('[data-testid="scales-pane"]')?.closest("[hidden]"),
    ).not.toBeNull();
    expect(
      container?.querySelector('[data-testid="measurements-pane"]')?.closest("[hidden]"),
    ).toBeNull();
  });

  it("opens the module list at the full width of the trigger", () => {
    const workspaceTrigger = trigger();
    vi.spyOn(workspaceTrigger, "getBoundingClientRect").mockReturnValue(
      new DOMRect(10, 10, 220, 32),
    );
    act(() => workspaceTrigger.click());
    expect(document.querySelector<HTMLElement>('[role="menu"]')!.style.minWidth).toBe("220px");
  });

  it("supports Arrow navigation, Home, and Escape without changing the active module", () => {
    const workspaceTrigger = trigger();
    act(() => workspaceTrigger.click());

    press("ArrowDown");
    expect(document.activeElement).toBe(menuItems()[0]);
    press("Home");
    expect(document.activeElement).toBe(menuItems()[0]);
    press("Escape");

    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(workspaceTrigger);
    expect(trigger().getAttribute("aria-label")).toBe("Workspace module: Scales");
  });

  it("releases hidden module content on project replacement without remounting the header", () => {
    act(() =>
      root!.render(
        <WorkspaceProvider>
          <ProjectResetHarness />
        </WorkspaceProvider>,
      ),
    );
    const previous = container!.querySelector("output")!;
    const workspaceTrigger = trigger();
    expect(previous.closest("[hidden]")).not.toBeNull();
    act(() => container!.querySelector<HTMLButtonElement>("button")!.click());
    expect(previous.isConnected).toBe(false);
    expect(container!.querySelector("output")?.dataset.version).toBe("1");
    expect(trigger()).toBe(workspaceTrigger);
  });

  it("keeps module-local UI state mounted through explicit Details lifecycle and closes safely on selection invalidation", () => {
    act(() => {
      root!.render(
        <WorkspaceProvider>
          <DetailsLifecycleHarness />
        </WorkspaceProvider>,
      );
    });
    const byTestId = (id: string) => container?.querySelector<HTMLElement>(`[data-testid="${id}"]`);
    const local = byTestId("local-state") as HTMLButtonElement | undefined;
    if (!local) throw new Error("Stateful Measurements pane did not render.");
    act(() => local.click());
    expect(local.textContent).toBe("Local 1");

    act(() => (byTestId("select") as HTMLButtonElement).click());
    act(() => (byTestId("open-details") as HTMLButtonElement).click());
    expect(byTestId("lifecycle-state")?.textContent).toBe("line-1:open");
    expect(byTestId("details-pane")?.closest("[hidden]")).toBeNull();
    expect(local.closest("[hidden]")).not.toBeNull();

    act(() => (byTestId("show-takeoff") as HTMLButtonElement).click());
    expect(byTestId("lifecycle-state")?.textContent).toBe("line-1:closed");
    expect(byTestId("details-pane")?.closest("[hidden]")).not.toBeNull();
    expect(byTestId("takeoff-pane")?.closest("[hidden]")).toBeNull();

    act(() => (byTestId("open-details") as HTMLButtonElement).click());
    expect(byTestId("lifecycle-state")?.textContent).toBe("line-1:open");
    act(() => (byTestId("close-details") as HTMLButtonElement).click());
    expect(byTestId("lifecycle-state")?.textContent).toBe("line-1:closed");
    expect(byTestId("local-state")?.textContent).toBe("Local 1");

    act(() => (byTestId("open-details") as HTMLButtonElement).click());
    act(() => (byTestId("clear") as HTMLButtonElement).click());
    expect(byTestId("lifecycle-state")?.textContent).toBe("none:closed");
  });
});
