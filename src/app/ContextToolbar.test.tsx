/* @vitest-environment jsdom */

import { act, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { beginCalibrationFlow } from "./calibrationFlow";
import { ContextToolbar, type ContextToolbarProps } from "./ContextToolbar";
import {
  useViewerInteractionCommandRegistration,
  ViewerInteractionCommandsProvider,
} from "../features/viewer/ViewerInteractionCommands";
import { useWorkspaceState, WorkspaceProvider } from "./workspaceState";
import { stopSymbolCount } from "../features/symbolCount/symbolCountSession";
import { getSymbolCount } from "../features/symbolCount/symbolCountStore";
import {
  getPlanCompare,
  startPlanCompare,
  stopPlanCompare,
} from "../features/planCompare/planCompareStore";
import { resetAppPreferences, setAppPreference } from "../utils/appPreferences";
import {
  getSelectedCountItem,
  setSelectedCountItem,
} from "../features/measurements/countItemFocus";

// The item toolbar edits through the session: these stand in for its two commands.
const session = vi.hoisted(() => ({
  session: null as unknown,
  renameCountItem: vi.fn(),
  removeCountItem: vi.fn(),
}));
vi.mock("./sessionState", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./sessionState")>()),
  useSessionState: () => session,
}));

/** A session whose current page holds these measurements. */
function pageOf(measurements: unknown[]) {
  return { currentPage: 0, pages: [{ pageNumber: 1, measurements }] };
}

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let workspace: ReturnType<typeof useWorkspaceState> | null = null;

function WorkspaceProbe() {
  const current = useWorkspaceState();
  useLayoutEffect(() => {
    workspace = current;
    return () => {
      if (workspace === current) workspace = null;
    };
  }, [current]);
  return null;
}

function CommandRegistration({ onFinish }: { onFinish: () => void }) {
  const register = useViewerInteractionCommandRegistration();
  useLayoutEffect(() => register?.({ completeCurrentDraft: onFinish }), [onFinish, register]);
  return null;
}

function props(overrides: Partial<ContextToolbarProps> = {}): ContextToolbarProps {
  const selectedMeasurementName = overrides.selectedMeasurementName ?? null;
  return {
    selectedMeasurementId: selectedMeasurementName ? "line-1" : null,
    selectedMeasurementName,
    duplicateDisabled: false,
    referenceEditValid: true,
    measurementEditActive: false,
    calibrationDialogOpen: false,
    onDeleteSelectedMeasurement: vi.fn(),
    onDuplicateSelectedMeasurement: vi.fn(),
    onRenameSelectedMeasurement: vi.fn(),
    onMoveItem: vi.fn(),
    onOpenMeasurementDetails: () => workspace?.openMeasurementDetails(),
    onCloseMeasurementDetails: () => workspace?.closeMeasurementDetails(),
    onExitDrawingTool: () => workspace?.chooseTool("select"),
    onCancelCalibration: vi.fn(),
    onCancelReferenceEdit: vi.fn(),
    onSaveReferenceEdit: vi.fn(),
    ...overrides,
  };
}

function renderToolbar(
  toolbarProps: ContextToolbarProps = props(),
  onFinish: () => void = vi.fn(),
) {
  act(() => {
    root!.render(
      <WorkspaceProvider>
        <ViewerInteractionCommandsProvider>
          <WorkspaceProbe />
          <CommandRegistration onFinish={onFinish} />
          <ContextToolbar {...toolbarProps} />
        </ViewerInteractionCommandsProvider>
      </WorkspaceProvider>,
    );
  });
}

function buttonByLabel(label: string): HTMLButtonElement {
  const match = container?.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  if (!match) throw new Error(`Button ${label} was not rendered.`);
  return match;
}

function contextKind(): string | null {
  return container?.querySelector<HTMLElement>("[data-context-kind]")?.dataset.contextKind ?? null;
}

function toolbarButtons(): HTMLButtonElement[] {
  return Array.from(
    container?.querySelectorAll<HTMLButtonElement>('[role="toolbar"] button') ?? [],
  );
}

function press(key: string): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
  act(() => document.activeElement?.dispatchEvent(event));
  return event;
}

function renameTrigger(name: string): HTMLButtonElement {
  return buttonByLabel(`Rename selected measurement ${name}`);
}

function renameInput(name: string): HTMLInputElement {
  const input = container?.querySelector<HTMLInputElement>(`input[aria-label="Name for ${name}"]`);
  if (!input) throw new Error(`Rename input for ${name} was not rendered.`);
  return input;
}

function setInputValue(input: HTMLInputElement, value: string) {
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

beforeEach(() => {
  session.renameCountItem.mockClear();
  session.removeCountItem.mockClear();
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  workspace = null;
});

afterEach(() => {
  setSelectedCountItem(null);
  stopSymbolCount();
  stopPlanCompare();
  resetAppPreferences();
  if (root) act(() => root?.unmount());
  container?.remove();
  workspace = null;
  root = null;
  container = null;
});

describe("ContextToolbar V2", () => {
  it("offers Add items for a selected count and respects drawing restrictions", () => {
    const onAddCountItems = vi.fn();
    const count = {
      id: "count",
      name: "Plug",
      type: "count" as const,
      calibrationId: null,
      points: [{ x: 1, y: 2 }],
      classificationValueIds: [],
      visible: true,
    };
    const selection = props({
      selectedMeasurements: [count],
      selectedMeasurementId: count.id,
      selectedMeasurementName: count.name,
      onAddCountItems,
    });
    renderToolbar(selection);
    act(() => buttonByLabel("Add items").click());
    expect(onAddCountItems).toHaveBeenCalledOnce();
    renderToolbar({
      ...selection,
      addCountItemsDisabledReason: "Show this count before adding items",
    });
    act(() => buttonByLabel("Add items").click());
    expect(onAddCountItems).toHaveBeenCalledOnce();
  });

  it("renders item controls on the first selection without mounting count actions", () => {
    const count = {
      id: "count",
      name: "Plug",
      type: "count" as const,
      calibrationId: null,
      points: [{ x: 1, y: 2 }],
      classificationValueIds: [],
      visible: true,
    };
    session.session = pageOf([count]);
    setSelectedCountItem({ measurementId: count.id, index: 0 });
    renderToolbar(
      props({
        selectedMeasurements: [count],
        selectedMeasurementId: count.id,
        selectedMeasurementName: count.name,
        onMoveItem: vi.fn(),
        onAddCountItems: vi.fn(),
      }),
    );
    expect(buttonByLabel("Rename item 1")).toBeTruthy();
    expect(container?.querySelector('[aria-label="Selected measurement controls"]')).toBeNull();
  });

  it("swaps the count's controls for the picked item's rename, move and delete", () => {
    const count = {
      id: "count",
      name: "Plug",
      type: "count" as const,
      calibrationId: null,
      points: [
        { x: 1, y: 2 },
        { x: 3, y: 4 },
        { x: 5, y: 6 },
      ],
      itemNames: ["", "Gate", ""],
      classificationValueIds: [],
      visible: true,
    };
    session.session = pageOf([count, { ...count, id: "windows", name: "Windows" }]);
    const onMoveItem = vi.fn();
    const onDeleteSelectedMeasurement = vi.fn();
    renderToolbar(
      props({
        selectedMeasurements: [count],
        selectedMeasurementId: count.id,
        selectedMeasurementName: count.name,
        onAddCountItems: vi.fn(),
        onMoveItem,
        onDeleteSelectedMeasurement,
      }),
    );
    expect(container?.querySelector('button[aria-label="Add items"]')).not.toBeNull();

    act(() => workspace!.selectMeasurement(count.id));
    act(() => setSelectedCountItem({ measurementId: "count", index: 1 }));
    expect(container?.querySelector('button[aria-label="Add items"]')).toBeNull();
    expect(buttonByLabel("Rename item 2").textContent).toBe("Gate");

    act(() => buttonByLabel("Details").click());
    expect(workspace?.measurementDetailsOpen).toBe(true);
    expect(getSelectedCountItem()).toEqual({ measurementId: "count", index: 1 });
    expect(container?.querySelector('button[aria-label="Details"]')).toBeNull();
    act(() => workspace!.closeMeasurementDetails());
    expect(buttonByLabel("Details")).toBeTruthy();

    act(() => buttonByLabel("Rename item 2").click());
    const input = container!.querySelector<HTMLInputElement>(
      'input[aria-label="Name for item 2"]',
    )!;
    setInputValue(input, "  Main gate ");
    act(() =>
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
      ),
    );
    expect(session.renameCountItem).toHaveBeenCalledWith({
      pageNumber: 1,
      id: "count",
      itemIndex: 1,
      name: "Main gate",
    });

    act(() => buttonByLabel("Delete item 2").click());
    expect(session.removeCountItem).toHaveBeenCalledExactlyOnceWith({
      pageNumber: 1,
      id: "count",
      itemIndex: 1,
    });
    expect(onDeleteSelectedMeasurement).not.toHaveBeenCalled();
    // The item after the removed one is picked in its place.
    expect(getSelectedCountItem()).toEqual({ measurementId: "count", index: 1 });
    // Delete on the keyboard removes the item too, never the count.
    act(() =>
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Delete", bubbles: true, cancelable: true }),
      ),
    );
    expect(session.removeCountItem).toHaveBeenCalledTimes(2);
    expect(onDeleteSelectedMeasurement).not.toHaveBeenCalled();

    act(() => buttonByLabel("Back to Plug").click());
    expect(container?.querySelector('button[aria-label="Add items"]')).not.toBeNull();

    // Moving the item hands it over and returns to the count's own controls.
    act(() => setSelectedCountItem({ measurementId: "count", index: 1 }));
    act(() => buttonByLabel("Move item 2 to another count").click());
    const target = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]')).find(
      (item) => item.textContent === "Windows",
    )!;
    act(() => target.click());
    expect(onMoveItem).toHaveBeenCalledWith(1, "windows");

    expect(getSelectedCountItem()).toBeNull();
  });

  it("restores the default item name when the rename is emptied", () => {
    const count = {
      id: "count",
      name: "Plug",
      type: "count" as const,
      calibrationId: null,
      points: [{ x: 1, y: 2 }],
      itemNames: ["Gate"],
      classificationValueIds: [],
      visible: true,
    };
    session.session = pageOf([count]);
    act(() => setSelectedCountItem({ measurementId: "count", index: 0 }));
    renderToolbar(
      props({
        selectedMeasurements: [count],
        selectedMeasurementId: count.id,
        selectedMeasurementName: count.name,
        onMoveItem: vi.fn(),
      }),
    );
    act(() => buttonByLabel("Rename item 1").click());
    const input = container!.querySelector<HTMLInputElement>(
      'input[aria-label="Name for item 1"]',
    )!;
    expect(input.placeholder).toBe("Item 1");
    setInputValue(input, "   ");
    act(() =>
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
      ),
    );
    expect(session.renameCountItem).toHaveBeenCalledWith({
      pageNumber: 1,
      id: "count",
      itemIndex: 0,
      name: "",
    });
  });

  it("shows explicit Count creation and completion controls without path drawing aids", () => {
    renderToolbar();
    act(() => workspace!.chooseTool("count"));
    expect(container!.textContent).toContain("Click to start a count");
    expect(container!.querySelector('button[aria-label^="Snap"]')).toBeNull();
    expect(container!.querySelector('button[aria-label^="Ortho"]')).toBeNull();
    expect(
      toolbarButtons().map(
        (button) => button.getAttribute("aria-label") ?? button.textContent?.trim(),
      ),
    ).toEqual(["Find similar", "New count", "Done"]);
  });

  it("swaps the Count controls for Find similar symbols until it is cancelled", async () => {
    renderToolbar();
    act(() => workspace!.chooseTool("count"));
    await act(async () => buttonByLabel("Find similar").click());
    expect(getSymbolCount().active).toBe(true);
    await vi.waitFor(() =>
      expect(container!.textContent).toContain("Drag a box around one symbol"),
    );
    expect(container!.querySelector('[role="toolbar"]')?.getAttribute("aria-label")).toBe(
      "Find similar symbols controls",
    );
    expect(container!.querySelector('button[aria-label="New count"]')).toBeNull();
    await act(async () => {
      Array.from(container!.querySelectorAll("button"))
        .find((button) => button.textContent === "Cancel")
        ?.click();
    });
    expect(getSymbolCount().active).toBe(false);
    expect(container!.textContent).toContain("Click to start a count");
  });

  it("swaps the contextual controls for the plan comparison until it is closed", async () => {
    renderToolbar();
    act(() => workspace!.chooseTool("count"));
    await act(async () => startPlanCompare(new File(["x"], "notes.txt", { type: "text/plain" })));
    await vi.waitFor(() =>
      expect(container!.querySelector('[role="toolbar"]')?.getAttribute("aria-label")).toBe(
        "Compare plans controls",
      ),
    );
    expect(container!.querySelector('button[aria-label="New count"]')).toBeNull();
    await act(async () => {
      Array.from(container!.querySelectorAll("button"))
        .find((button) => button.textContent === "Close")
        ?.click();
    });
    expect(getPlanCompare().active).toBe(false);
    expect(container!.textContent).toContain("Click to start a count");
  });

  it("starts another count explicitly and finishes adding items", () => {
    const clear = vi.fn();
    const count = {
      id: "count",
      name: "Plug",
      type: "count" as const,
      calibrationId: null,
      points: [{ x: 1, y: 2 }],
      classificationValueIds: [],
      visible: true,
    };
    renderToolbar(
      props({
        selectedMeasurements: [count],
        selectedMeasurementId: count.id,
        selectedMeasurementName: count.name,
        onClearMeasurementSelection: clear,
      }),
    );
    act(() => workspace!.chooseTool("count"));
    expect(container!.textContent).toContain("Click to add items");
    expect(buttonByLabel("Rename selected measurement Plug")).toBeTruthy();
    act(() => buttonByLabel("New count").click());
    expect(clear).toHaveBeenCalledOnce();
    act(() => buttonByLabel("Done").click());
    expect(workspace!.activeTool).toBe("select");
  });

  it("is absent in idle Select without a selection", () => {
    renderToolbar();
    expect(contextKind()).toBeNull();
  });

  it("shows armed Line aids and a Discard points action without inventing Finish", () => {
    renderToolbar();
    act(() => workspace!.chooseTool("line"));

    expect(contextKind()).toBe("drawing");
    expect(container?.querySelector('[aria-label="Line drawing controls"]')).not.toBeNull();
    expect(buttonByLabel("Snap").getAttribute("aria-pressed")).toBe("false");
    expect(buttonByLabel("Ortho").getAttribute("aria-pressed")).toBe("false");
    expect(container?.querySelector('button[aria-label="Finish"]')).toBeNull();
    expect(buttonByLabel("Discard points").getAttribute("aria-disabled")).toBe("true");

    act(() =>
      workspace!.startDraft({
        type: "path",
        measurementType: "line",
        points: [{ x: 1, y: 1 }],
      }),
    );
    expect(container?.querySelector('button[aria-label="Finish"]')).toBeNull();
    expect(buttonByLabel("Discard points").getAttribute("aria-disabled")).toBeNull();
  });

  it("renders no divider before Snap while no measurement is drawn", () => {
    renderToolbar(props({ selectedMeasurementName: null }));
    act(() => workspace!.chooseTool("line"));
    const toolbar = container!.querySelector('[aria-label="Line drawing controls"]')!;
    const snap = buttonByLabel("Snap");
    expect(toolbar.querySelector('[class*="divider"]')?.compareDocumentPosition(snap)).toBe(
      Node.DOCUMENT_POSITION_PRECEDING,
    );
  });

  it("renders the name and divider before Snap once a measurement is drawn", () => {
    renderToolbar(props({ selectedMeasurementName: "Line 1" }));
    act(() => workspace!.chooseTool("line"));
    act(() => workspace!.selectMeasurement("line-1"));
    const toolbar = container!.querySelector('[aria-label="Line drawing controls"]')!;
    expect(
      toolbar.querySelector('[class*="divider"]')?.compareDocumentPosition(buttonByLabel("Snap")),
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(container!.textContent).toContain("Line 1");
  });

  it.each([
    ["rectangle", "square"],
    ["ellipse", "circle"],
  ] as const)("shows a live Shift %s hint while the %s tool is active", (tool, constraint) => {
    renderToolbar();
    expect(container?.querySelector("[data-active]")).toBeNull();
    act(() => workspace!.chooseTool(tool));

    const hint = container!.querySelector<HTMLElement>("[data-active]")!;
    expect(hint.textContent).toBe(`Shift ${constraint}`);
    expect(hint.querySelector("kbd")?.textContent).toBe("Shift");
    expect(hint.dataset.active).toBe("false");

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift", bubbles: true }));
    });
    expect(hint.dataset.active).toBe("true");
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keyup", { key: "Shift", bubbles: true }));
    });
    expect(hint.dataset.active).toBe("false");

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift", bubbles: true }));
      window.dispatchEvent(new Event("blur"));
    });
    expect(hint.dataset.active).toBe("false");
  });

  it("does not show the Shift hint for tools without a constrained shape", () => {
    renderToolbar();
    for (const tool of ["line", "polygon", "cloud", "count"] as const) {
      act(() => workspace!.chooseTool(tool));
      expect(container?.querySelector("[data-active]")).toBeNull();
    }
  });

  it("shows the Snap and Ortho keys, follows rebinding and drops them when cleared", () => {
    const tooltipOf = (button: HTMLElement) => {
      act(() => setAppPreference("tooltipDelay", "instant"));
      act(() => button.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })));
      const text = document.querySelector('[role="tooltip"]')?.textContent;
      act(() => button.dispatchEvent(new MouseEvent("mouseout", { bubbles: true })));
      return text;
    };
    renderToolbar();
    act(() => workspace!.chooseTool("polyline"));

    expect(tooltipOf(buttonByLabel("Snap"))).toBe("Snap (S)");
    expect(buttonByLabel("Snap").getAttribute("aria-keyshortcuts")).toBe("S");
    expect(tooltipOf(buttonByLabel("Ortho"))).toBe("Ortho (O)");
    expect(buttonByLabel("Ortho").getAttribute("aria-keyshortcuts")).toBe("O");

    act(() => setAppPreference("shortcutBindings", { "mode.snap": ["G"], "mode.orthogonal": [] }));

    expect(tooltipOf(buttonByLabel("Snap"))).toBe("Snap (G)");
    expect(buttonByLabel("Snap").getAttribute("aria-keyshortcuts")).toBe("G");
    expect(tooltipOf(buttonByLabel("Ortho"))).toBe("Ortho");
    expect(buttonByLabel("Ortho").hasAttribute("aria-keyshortcuts")).toBe(false);
  });

  it("keeps Snap and Ortho independent and finishes/cancels Polyline through canonical commands", () => {
    const finish = vi.fn();
    renderToolbar(props(), finish);
    act(() => workspace!.chooseTool("polyline"));
    act(() => workspace!.chooseTool("polyline"));
    act(() =>
      workspace!.startDraft({
        type: "path",
        measurementType: "polyline",
        points: [{ x: 1, y: 1 }],
      }),
    );

    expect(buttonByLabel("Finish").disabled).toBe(false);
    expect(buttonByLabel("Finish").getAttribute("aria-disabled")).toBe("true");
    expect(buttonByLabel("Finish").getAttribute("aria-describedby")).not.toBeNull();
    act(() => buttonByLabel("Snap").click());
    act(() => buttonByLabel("Ortho").click());
    expect(buttonByLabel("Snap").getAttribute("aria-pressed")).toBe("true");
    expect(buttonByLabel("Ortho").getAttribute("aria-pressed")).toBe("true");

    act(() =>
      workspace!.updateDraft({
        type: "path",
        measurementType: "polyline",
        points: [
          { x: 1, y: 1 },
          { x: 10, y: 1 },
        ],
      }),
    );
    expect(buttonByLabel("Finish").disabled).toBe(false);
    expect(buttonByLabel("Finish").getAttribute("aria-describedby")).toBeNull();
    act(() => buttonByLabel("Finish").click());
    expect(finish).toHaveBeenCalledOnce();

    act(() => buttonByLabel("Discard points").click());
    expect(workspace?.draft).toBeNull();
    expect(workspace?.activeTool).toBe("polyline");
  });

  it("uses one horizontal roving Tab stop and keeps contextually disabled actions discoverable", () => {
    const finishCommand = vi.fn();
    renderToolbar(props(), finishCommand);
    act(() => workspace!.chooseTool("polyline"));
    act(() =>
      workspace!.startDraft({
        type: "path",
        measurementType: "polyline",
        points: [{ x: 1, y: 1 }],
      }),
    );

    const snap = buttonByLabel("Snap");
    const ortho = buttonByLabel("Ortho");
    const finish = buttonByLabel("Finish");
    const discard = buttonByLabel("Discard points");
    expect(finish.disabled).toBe(false);
    expect(finish.getAttribute("aria-disabled")).toBe("true");
    act(() => finish.click());
    expect(finishCommand).not.toHaveBeenCalled();
    expect(toolbarButtons().filter((button) => button.tabIndex === 0)).toEqual([snap]);

    act(() => snap.focus());
    press("ArrowRight");
    expect(document.activeElement).toBe(ortho);
    press("ArrowRight");
    expect(document.activeElement).toBe(finish);
    expect(finish.getAttribute("aria-disabled")).toBe("true");
    press("ArrowRight");
    expect(document.activeElement).toBe(discard);
    press("ArrowRight");
    expect(document.activeElement).toBe(snap);
    press("End");
    expect(document.activeElement).toBe(discard);
    press("Home");
    expect(document.activeElement).toBe(snap);
    press("ArrowLeft");
    expect(document.activeElement).toBe(discard);
    expect(toolbarButtons().filter((button) => button.tabIndex === 0)).toEqual([discard]);

    expect(press("Enter").defaultPrevented).toBe(false);
    expect(press(" ").defaultPrevented).toBe(false);
  });

  it("hands focus to the Viewer owner after Finish tears down drawing context", () => {
    const finish = vi.fn();
    const viewer = document.createElement("div");
    viewer.tabIndex = 0;
    viewer.dataset.dialogFocusFallback = "true";
    document.body.append(viewer);
    const originalRequestAnimationFrame = window.requestAnimationFrame;
    Object.defineProperty(window, "requestAnimationFrame", {
      configurable: true,
      value: (callback: FrameRequestCallback) => {
        callback(0);
        return 1;
      },
    });

    try {
      renderToolbar(props(), finish);
      act(() => workspace!.chooseTool("polyline"));
      act(() =>
        workspace!.startDraft({
          type: "path",
          measurementType: "polyline",
          points: [
            { x: 1, y: 1 },
            { x: 2, y: 2 },
          ],
        }),
      );
      const finishButton = buttonByLabel("Finish");
      act(() => {
        finishButton.focus();
        finishButton.click();
      });
      expect(finish).toHaveBeenCalledOnce();
      expect(document.activeElement).toBe(viewer);
    } finally {
      viewer.remove();
      Object.defineProperty(window, "requestAnimationFrame", {
        configurable: true,
        value: originalRequestAnimationFrame,
      });
    }
  });

  it("repairs the roving Tab stop when the first action is truly disabled", () => {
    renderToolbar(
      props({
        selectedMeasurementName: "Line 1",
        duplicateDisabled: true,
      }),
    );
    act(() => workspace!.selectMeasurement("line-1"));

    const duplicate = buttonByLabel("Duplicate");
    const details = buttonByLabel("Details");
    const rename = renameTrigger("Line 1");
    expect(duplicate.disabled).toBe(true);
    expect(duplicate.tabIndex).toBe(-1);
    expect(rename.tabIndex).toBe(0);
    expect(details.tabIndex).toBe(-1);
    expect(toolbarButtons().filter((button) => button.tabIndex === 0)).toEqual([rename]);
  });

  it.each([
    ["line", "Line 1"],
    ["polyline", "Polyline 1"],
    ["polygon", "Polygon 1"],
  ] as const)(
    "renames a newly completed %s inline without leaving the drawing tool",
    (tool, name) => {
      const rename = vi.fn();
      renderToolbar(
        props({
          selectedMeasurementId: `${tool}-1`,
          selectedMeasurementName: name,
          onRenameSelectedMeasurement: rename,
        }),
      );
      act(() => workspace!.chooseTool(tool));

      expect(contextKind()).toBe("drawing");
      act(() => renameTrigger(name).click());
      const input = renameInput(name);
      setInputValue(input, `${name} renamed`);
      act(() => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));

      expect(rename).toHaveBeenCalledWith(`${name} renamed`);
      expect(workspace?.activeTool).toBe(tool);
    },
  );

  it("renames an existing selected measurement with Enter, trims it, and returns focus", () => {
    const rename = vi.fn();
    renderToolbar(
      props({ selectedMeasurementName: "Line 1", onRenameSelectedMeasurement: rename }),
    );
    act(() => workspace!.selectMeasurement("line-1"));

    const trigger = renameTrigger("Line 1");
    act(() => trigger.focus());
    act(() => trigger.click());
    const input = renameInput("Line 1");
    expect(document.activeElement).toBe(input);
    expect(input.tabIndex).toBe(0);
    expect(toolbarButtons().every((button) => button.tabIndex === -1)).toBe(true);
    setInputValue(input, "  Main hallway  ");
    const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    act(() => input.dispatchEvent(enter));

    expect(rename).toHaveBeenCalledWith("Main hallway");
    expect(container?.querySelector("input")).toBeNull();
    expect(document.activeElement).toBe(renameTrigger("Line 1"));
  });

  it("keeps the rename editor open when Enter confirms an IME composition", () => {
    const rename = vi.fn();
    renderToolbar(
      props({ selectedMeasurementName: "Line 1", onRenameSelectedMeasurement: rename }),
    );
    act(() => workspace!.selectMeasurement("line-1"));

    act(() => renameTrigger("Line 1").click());
    const input = renameInput("Line 1");
    setInputValue(input, "にほん");
    act(() =>
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true }),
      ),
    );

    expect(rename).not.toHaveBeenCalled();
    expect(container?.querySelector("input")).toBe(input);
  });

  it("supports pointer confirmation through the inline Save action", () => {
    const rename = vi.fn();
    renderToolbar(
      props({ selectedMeasurementName: "Line 1", onRenameSelectedMeasurement: rename }),
    );
    act(() => workspace!.selectMeasurement("line-1"));

    act(() => renameTrigger("Line 1").click());
    setInputValue(renameInput("Line 1"), "Pointer name");
    act(() => buttonByLabel("Save").click());

    expect(rename).toHaveBeenCalledWith("Pointer name");
    expect(container?.querySelector("input")).toBeNull();
    expect(document.activeElement).toBe(renameTrigger("Line 1"));
  });

  it("cancels inline rename with Escape and restores focus without renaming", () => {
    const rename = vi.fn();
    renderToolbar(
      props({ selectedMeasurementName: "Line 1", onRenameSelectedMeasurement: rename }),
    );
    act(() => workspace!.selectMeasurement("line-1"));

    act(() => renameTrigger("Line 1").click());
    const input = renameInput("Line 1");
    setInputValue(input, "Temporary name");
    const escape = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    });
    act(() => input.dispatchEvent(escape));

    expect(escape.defaultPrevented).toBe(true);
    expect(rename).not.toHaveBeenCalled();
    expect(container?.querySelector("input")).toBeNull();
    expect(document.activeElement).toBe(renameTrigger("Line 1"));
  });

  it("keeps blank names in edit mode under the canonical validation rule", () => {
    const rename = vi.fn();
    renderToolbar(
      props({ selectedMeasurementName: "Line 1", onRenameSelectedMeasurement: rename }),
    );
    act(() => workspace!.selectMeasurement("line-1"));

    act(() => renameTrigger("Line 1").click());
    const input = renameInput("Line 1");
    setInputValue(input, "   ");
    act(() => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));

    expect(rename).not.toHaveBeenCalled();
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(input.getAttribute("aria-describedby")!)?.textContent).toBe(
      "Measurement name cannot be empty.",
    );
    expect(document.activeElement).toBe(input);
  });

  it("leaves tool shortcut letters and Space native while the measurement name field is active", () => {
    renderToolbar(props({ selectedMeasurementName: "Line 1" }));
    act(() => workspace!.selectMeasurement("line-1"));
    act(() => renameTrigger("Line 1").click());
    const input = renameInput("Line 1");

    for (const key of ["l", "p", "s", " "]) {
      const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
      act(() => input.dispatchEvent(event));
      expect(event.defaultPrevented).toBe(false);
    }
  });

  it.each(["rectangle", "ellipse"] as const)(
    "shows Snap and the constraint hint while drawing a %s",
    (tool) => {
      renderToolbar();
      act(() => workspace!.chooseTool(tool));
      act(() =>
        workspace!.startDraft({ type: "path", measurementType: tool, points: [{ x: 1, y: 1 }] }),
      );
      expect(buttonByLabel("Snap").disabled).toBe(false);
      expect(container!.textContent).toContain(tool === "rectangle" ? "square" : "circle");
      expect(container!.querySelector('[aria-label="Ortho"]')).toBeNull();
      expect(container!.querySelector('[aria-label="Finish"]')).toBeNull();
      act(() => buttonByLabel("Snap").click());
      expect(buttonByLabel("Snap").getAttribute("aria-pressed")).toBe("true");
      act(() => buttonByLabel("Discard points").click());
      expect(workspace!.draft).toBeNull();
      expect(workspace!.activeTool).toBe(tool);
    },
  );

  it.each([
    ["polygon", "Add at least three vertices before finishing the polygon."],
    ["polyline", "Add at least two vertices before finishing the polyline."],
  ] as const)(
    "explains why %s cannot finish and protects both the draft and the previous name",
    (tool, reason) => {
      const finish = vi.fn();
      const rename = vi.fn();
      renderToolbar(
        props({ selectedMeasurementName: "Line 1", onRenameSelectedMeasurement: rename }),
        finish,
      );
      act(() => workspace!.chooseTool(tool));
      act(() => renameTrigger("Line 1").click());
      const input = renameInput("Line 1");
      setInputValue(input, "Mistake");
      press("Escape");
      expect(rename).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(renameTrigger("Line 1"));
      const draft = { type: "path" as const, measurementType: tool, points: [{ x: 1, y: 1 }] };
      act(() => workspace!.startDraft(draft));
      expect(container!.querySelector('[aria-label^="Rename selected measurement"]')).toBeNull();
      const control = buttonByLabel("Finish");
      expect(control.getAttribute("aria-disabled")).toBe("true");
      expect(document.getElementById(control.getAttribute("aria-describedby")!)?.textContent).toBe(
        reason,
      );
      act(() => control.click());
      expect(finish).not.toHaveBeenCalled();
      expect(workspace!.draft).toEqual(draft);
      act(() => buttonByLabel("Discard points").click());
      expect(renameTrigger("Line 1")).toBeDefined();
    },
  );

  it("shows Polygon Finish only after a real draft and enables it at the canonical minimum", () => {
    renderToolbar();
    act(() => workspace!.chooseTool("polygon"));
    expect(container?.querySelector('button[aria-label="Finish"]')).toBeNull();

    act(() =>
      workspace!.startDraft({
        type: "path",
        measurementType: "polygon",
        points: [
          { x: 1, y: 1 },
          { x: 10, y: 1 },
          { x: 10, y: 10 },
        ],
      }),
    );
    expect(buttonByLabel("Finish").disabled).toBe(false);
    expect(container?.querySelector('[data-drawing-tool="polygon"]')).not.toBeNull();
  });

  it("shows selection actions only in Select and suppresses redundant Details while Details is open", () => {
    const remove = vi.fn();
    const duplicate = vi.fn();
    renderToolbar(
      props({
        selectedMeasurementName: "Line 1",
        onDeleteSelectedMeasurement: remove,
        onDuplicateSelectedMeasurement: duplicate,
      }),
    );
    act(() => workspace!.selectMeasurement("line-1"));

    expect(contextKind()).toBe("selection");
    expect(container!.querySelector('button[aria-label="Edit"]')).toBeNull();
    act(() => buttonByLabel("Duplicate").click());
    expect(duplicate).toHaveBeenCalledOnce();
    expect(buttonByLabel("Details")).toBeTruthy();
    act(() => buttonByLabel("Delete").click());
    expect(remove).toHaveBeenCalledOnce();
    act(() => buttonByLabel("Details").click());
    expect(workspace?.measurementDetailsOpen).toBe(true);
    expect(container!.querySelector('button[aria-label="Details"]')).toBeNull();
    expect(container!.querySelector('button[aria-label="Edit"]')).toBeNull();
    expect(buttonByLabel("Duplicate")).toBeTruthy();
    expect(buttonByLabel("Delete")).toBeTruthy();

    act(() => workspace!.chooseTool("hand"));
    expect(contextKind()).toBeNull();
  });

  it("keeps the remaining selected-measurement actions in roving keyboard order", () => {
    renderToolbar(props({ selectedMeasurementName: "Line 1" }));
    act(() => workspace!.selectMeasurement("line-1"));

    const rename = renameTrigger("Line 1");
    const duplicate = buttonByLabel("Duplicate");
    const details = buttonByLabel("Details");
    const remove = buttonByLabel("Delete");
    act(() => rename.focus());

    press("ArrowRight");
    expect(document.activeElement).toBe(duplicate);
    press("ArrowRight");
    expect(document.activeElement).toBe(details);
    press("ArrowRight");
    expect(document.activeElement).toBe(remove);
    press("ArrowRight");
    expect(document.activeElement).toBe(rename);
    expect(toolbarButtons().filter((button) => button.tabIndex === 0)).toEqual([rename]);
  });

  it("gives direct manipulation priority over ordinary selection actions", () => {
    renderToolbar(
      props({
        selectedMeasurementName: "Line 1",
        measurementEditActive: true,
      }),
    );
    act(() => workspace!.selectMeasurement("line-1"));

    expect(contextKind()).toBe("direct-manipulation");
    expect(container?.textContent).toContain("Editing geometry");
    expect(container!.querySelector('button[aria-label="Duplicate"]')).toBeNull();
    expect(container!.querySelector('button[aria-label="Details"]')).toBeNull();
    expect(container!.querySelector('button[aria-label="Delete"]')).toBeNull();
  });

  it("distinguishes Uniform, X, and Y calibration contexts and routes only calibration Cancel", () => {
    const cancel = vi.fn();
    renderToolbar(props({ onCancelCalibration: cancel }));
    act(() => workspace!.startCalibration(beginCalibrationFlow(1, null, "uniform")));
    expect(contextKind()).toBe("calibration");
    expect(container?.textContent).toContain("Calibrating scale · Select two points");
    act(() => buttonByLabel("Cancel").click());
    expect(cancel).toHaveBeenCalledOnce();

    act(() => workspace!.cancelCalibration());
    act(() => workspace!.startCalibration(beginCalibrationFlow(1, null, "xy")));
    expect(container?.textContent).toContain(
      "Calibrating X reference (1 of 2) · Select two points on a horizontal line",
    );
    act(() =>
      workspace!.advanceCalibrationStep({
        ...beginCalibrationFlow(1, null, "xy"),
        phase: "y",
      }),
    );
    expect(container?.textContent).toContain(
      "Calibrating Y reference (2 of 2) · Select two points on a vertical line",
    );
  });

  it("hides stale point-selection guidance while the calibration dialog owns the next step", () => {
    renderToolbar(props({ calibrationDialogOpen: true }));
    act(() => workspace!.startCalibration(beginCalibrationFlow(1, null, "uniform")));

    expect(contextKind()).toBeNull();
    expect(container?.textContent).not.toContain("Select two points");

    renderToolbar(props({ calibrationDialogOpen: false }));
    expect(contextKind()).toBe("calibration");
    expect(container?.textContent).toContain("Calibrating scale · Select two points");
  });

  it("distinguishes reference-edit ownership and exposes Save/Cancel without collapsing X/Y", () => {
    const save = vi.fn();
    const cancel = vi.fn();
    renderToolbar(
      props({
        referenceEditValid: false,
        onSaveReferenceEdit: save,
        onCancelReferenceEdit: cancel,
      }),
    );
    act(() =>
      workspace!.startReferenceEdit({
        pageNumber: 1,
        calibrationId: "scale-1",
        reference: "x",
        points: [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
        ],
      }),
    );

    expect(contextKind()).toBe("reference-edit");
    expect(container?.textContent).toContain("Editing X reference");
    expect(buttonByLabel("Save").disabled).toBe(false);
    expect(buttonByLabel("Save").getAttribute("aria-disabled")).toBe("true");
    expect(buttonByLabel("Save").getAttribute("aria-describedby")).not.toBeNull();
    act(() => buttonByLabel("Cancel").click());
    expect(cancel).toHaveBeenCalledOnce();

    act(() => workspace!.cancelReferenceEdit());
    act(() =>
      workspace!.startReferenceEdit({
        pageNumber: 1,
        calibrationId: "scale-1",
        reference: "y",
        points: [
          { x: 0, y: 0 },
          { x: 0, y: 10 },
        ],
      }),
    );
    expect(container?.textContent).toContain("Editing Y reference");
    act(() => buttonByLabel("Save").click());
    expect(save).not.toHaveBeenCalled();
    renderToolbar(
      props({ referenceEditValid: true, onSaveReferenceEdit: save, onCancelReferenceEdit: cancel }),
    );
    expect(buttonByLabel("Save").hasAttribute("aria-disabled")).toBe(false);
    act(() => buttonByLabel("Save").click());
    expect(save).toHaveBeenCalledOnce();
    expect(cancel).toHaveBeenCalledOnce();
  });
});

describe("selection actions in the context bar", () => {
  const selectedMeasurements = ["one", "two"].map((id) => ({
    id,
    name: id,
    type: "line" as const,
    points: [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
    ],
    calibrationId: "scale",
    visible: true,
    classificationValueIds: [],
  }));
  it("keeps bulk editing in the selection context and hides single-only actions", () => {
    const onEdit = vi.fn(() => true),
      onDelete = vi.fn(),
      onClear = vi.fn();
    renderToolbar(
      props({
        selectedMeasurements,
        classificationCatalog: { dimensions: [] },
        onEditSelectedMeasurements: onEdit,
        onDeleteSelectedMeasurement: onDelete,
        onClearMeasurementSelection: onClear,
      }),
    );
    expect(contextKind()).toBe("selection");
    expect(container!.textContent).toContain("2 selected");
    expect(buttonByLabel("Duplicate")).toBeTruthy();
    expect(container!.querySelector('button[aria-label="Details"]')).toBeNull();
    const buttons = toolbarButtons();
    expect(buttons.indexOf(buttonByLabel("Delete"))).toBeLessThan(
      buttons.indexOf(buttonByLabel("Hide selected measurements")),
    );
    expect(buttons.indexOf(buttonByLabel("Hide selected measurements"))).toBeLessThan(
      buttons.indexOf(buttonByLabel("Clear selection")),
    );
    act(() => buttonByLabel("Hide selected measurements").click());
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(onEdit).toHaveBeenCalledWith({
      measurementIds: ["one", "two"],
      operation: { type: "visibility", visible: false },
    });
    act(() => buttonByLabel("Delete").click());
    expect(onDelete).toHaveBeenCalledOnce();
    act(() => buttonByLabel("Clear selection").click());
    expect(onClear).toHaveBeenCalledOnce();
  });

  it.each([false, true])(
    "shows the whole selection directly when a measurement is hidden (mixed: %s)",
    (mixed) => {
      const onEdit = vi.fn(() => true);
      renderToolbar(
        props({
          selectedMeasurements: selectedMeasurements.map((measurement, index) => ({
            ...measurement,
            visible: mixed && index === 0,
          })),
          onEditSelectedMeasurements: onEdit,
        }),
      );
      act(() => buttonByLabel("Show selected measurements").click());
      expect(onEdit).toHaveBeenCalledWith({
        measurementIds: ["one", "two"],
        operation: { type: "visibility", visible: true },
      });
      expect(document.querySelector('[role="menu"]')).toBeNull();
    },
  );

  it("keeps classification alongside single-measurement actions without bulk visibility", () => {
    renderToolbar(
      props({
        selectedMeasurementName: "one",
        selectedMeasurements: selectedMeasurements.slice(0, 1),
        classificationCatalog: { dimensions: [] },
        onEditSelectedMeasurements: vi.fn(() => true),
      }),
    );
    expect(buttonByLabel("Duplicate")).toBeTruthy();
    expect(buttonByLabel("Details")).toBeTruthy();
    expect(buttonByLabel("Classify")).toBeTruthy();
    expect(container!.querySelector('button[aria-label="Hide selected measurements"]')).toBeNull();
  });
});

describe("selection shortcuts", () => {
  const line = (id: string, visible = true) => ({
    id,
    name: id,
    type: "line" as const,
    points: [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
    ],
    calibrationId: "scale",
    visible,
    classificationValueIds: [],
  });
  const pair = [line("one"), line("two")];

  function pressKey(key: string, init: KeyboardEventInit = {}): KeyboardEvent {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
    act(() => document.body.dispatchEvent(event));
    return event;
  }

  function bind(shortcutBindings: Record<string, string[]>) {
    act(() => setAppPreference("shortcutBindings", shortcutBindings));
  }

  function tooltipOf(button: HTMLElement) {
    act(() => setAppPreference("tooltipDelay", "instant"));
    act(() => button.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })));
    const text = document.querySelector('[role="tooltip"]')?.textContent;
    act(() => {
      button.dispatchEvent(new MouseEvent("mouseout", { bubbles: true }));
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    return text;
  }

  function withOverlay(run: () => void) {
    const dialog = document.createElement("dialog");
    dialog.setAttribute("open", "");
    document.body.append(dialog);
    try {
      run();
    } finally {
      dialog.remove();
    }
  }

  function renderSingle(overrides: Partial<ContextToolbarProps> = {}) {
    renderToolbar(props({ selectedMeasurementName: "Line 1", ...overrides }));
    act(() => workspace!.selectMeasurement("line-1"));
  }

  describe("edit.duplicate", () => {
    it("duplicates like the Duplicate button and follows rebinding", () => {
      const duplicate = vi.fn();
      renderSingle({ onDuplicateSelectedMeasurement: duplicate });

      expect(pressKey("d", { ctrlKey: true }).defaultPrevented).toBe(true);
      expect(duplicate).toHaveBeenCalledOnce();
      expect(pressKey("d", { metaKey: true }).defaultPrevented).toBe(true);
      expect(duplicate).toHaveBeenCalledTimes(2);
      // Held keys act once per press.
      pressKey("d", { ctrlKey: true, repeat: true });
      expect(duplicate).toHaveBeenCalledTimes(2);

      bind({ "edit.duplicate": ["Mod+G"] });
      expect(pressKey("d", { ctrlKey: true }).defaultPrevented).toBe(false);
      pressKey("g", { ctrlKey: true });
      expect(duplicate).toHaveBeenCalledTimes(3);
    });

    it("duplicates a multiple selection as the button does", () => {
      const duplicate = vi.fn();
      renderToolbar(
        props({ selectedMeasurements: pair, onDuplicateSelectedMeasurement: duplicate }),
      );
      pressKey("d", { ctrlKey: true });
      expect(duplicate).toHaveBeenCalledOnce();
    });

    it("does nothing when the button is disabled or absent, or an overlay is open", () => {
      const duplicate = vi.fn();
      renderSingle({ duplicateDisabled: true, onDuplicateSelectedMeasurement: duplicate });
      expect(pressKey("d", { ctrlKey: true }).defaultPrevented).toBe(false);

      renderSingle({ onDuplicateSelectedMeasurement: duplicate });
      withOverlay(() => {
        expect(pressKey("d", { ctrlKey: true }).defaultPrevented).toBe(false);
      });
      act(() => workspace!.chooseTool("line"));
      expect(pressKey("d", { ctrlKey: true }).defaultPrevented).toBe(false);
      act(() => workspace!.chooseTool("select"));
      act(() => workspace!.clearSelection());
      renderToolbar(props({ onDuplicateSelectedMeasurement: duplicate }));
      expect(pressKey("d", { ctrlKey: true }).defaultPrevented).toBe(false);
      expect(duplicate).not.toHaveBeenCalled();
    });

    it("shows its key on the button and drops it when unbound", () => {
      renderSingle();
      expect(tooltipOf(buttonByLabel("Duplicate"))).toBe("Duplicate (Ctrl+D)");
      expect(buttonByLabel("Duplicate").getAttribute("aria-keyshortcuts")).toBe("Control+D Meta+D");

      bind({ "edit.duplicate": [] });
      expect(tooltipOf(buttonByLabel("Duplicate"))).toBe("Duplicate");
      expect(buttonByLabel("Duplicate").hasAttribute("aria-keyshortcuts")).toBe(false);
    });
  });

  describe("measurement.toggleDetails", () => {
    it("opens and closes the details of a single selection", () => {
      const close = vi.fn(() => workspace!.closeMeasurementDetails());
      renderSingle({ onCloseMeasurementDetails: close });
      bind({ "measurement.toggleDetails": ["D"] });

      expect(pressKey("d").defaultPrevented).toBe(true);
      expect(workspace?.measurementDetailsOpen).toBe(true);
      expect(pressKey("d").defaultPrevented).toBe(true);
      expect(close).toHaveBeenCalledOnce();
      expect(workspace?.measurementDetailsOpen).toBe(false);

      bind({ "measurement.toggleDetails": ["J"] });
      expect(pressKey("d").defaultPrevented).toBe(false);
      pressKey("j");
      expect(workspace?.measurementDetailsOpen).toBe(true);
    });

    it("is unbound by default and does nothing without a single selection or with an overlay", () => {
      renderSingle();
      expect(pressKey("d").defaultPrevented).toBe(false);
      expect(workspace?.measurementDetailsOpen).toBe(false);

      bind({ "measurement.toggleDetails": ["D"] });
      withOverlay(() => {
        expect(pressKey("d").defaultPrevented).toBe(false);
      });
      expect(workspace?.measurementDetailsOpen).toBe(false);

      renderToolbar(props({ selectedMeasurements: pair }));
      expect(pressKey("d").defaultPrevented).toBe(false);
      act(() => workspace!.chooseTool("line"));
      expect(pressKey("d").defaultPrevented).toBe(false);
      expect(workspace?.measurementDetailsOpen).toBe(false);
    });

    it("labels the Details button only while a key is bound", () => {
      renderSingle();
      expect(tooltipOf(buttonByLabel("Details"))).toBe("Details");
      expect(buttonByLabel("Details").hasAttribute("aria-keyshortcuts")).toBe(false);

      bind({ "measurement.toggleDetails": ["D"] });
      expect(tooltipOf(buttonByLabel("Details"))).toBe("Details (D)");
      expect(buttonByLabel("Details").getAttribute("aria-keyshortcuts")).toBe("D");
    });
  });

  describe("measurement.toggleVisibility", () => {
    it("hides and shows the selection like the visibility button", () => {
      const onEdit = vi.fn(() => true);
      renderToolbar(props({ selectedMeasurements: pair, onEditSelectedMeasurements: onEdit }));
      bind({ "measurement.toggleVisibility": ["J"] });

      expect(pressKey("j").defaultPrevented).toBe(true);
      expect(onEdit).toHaveBeenLastCalledWith({
        measurementIds: ["one", "two"],
        operation: { type: "visibility", visible: false },
      });

      renderToolbar(
        props({
          selectedMeasurements: [line("one"), line("two", false)],
          onEditSelectedMeasurements: onEdit,
        }),
      );
      pressKey("j");
      expect(onEdit).toHaveBeenLastCalledWith({
        measurementIds: ["one", "two"],
        operation: { type: "visibility", visible: true },
      });
      expect(onEdit).toHaveBeenCalledTimes(2);

      bind({ "measurement.toggleVisibility": ["Mod+Shift+H"] });
      expect(pressKey("j").defaultPrevented).toBe(false);
      pressKey("h", { ctrlKey: true, shiftKey: true });
      expect(onEdit).toHaveBeenCalledTimes(3);
    });

    it("does nothing without a bulk selection, an editor or while an overlay is open", () => {
      const onEdit = vi.fn(() => true);
      bind({ "measurement.toggleVisibility": ["J"] });
      renderSingle({
        selectedMeasurements: [line("line-1")],
        onEditSelectedMeasurements: onEdit,
      });
      expect(pressKey("j").defaultPrevented).toBe(false);

      renderToolbar(props({ selectedMeasurements: pair }));
      expect(pressKey("j").defaultPrevented).toBe(false);

      renderToolbar(props({ selectedMeasurements: pair, onEditSelectedMeasurements: onEdit }));
      withOverlay(() => {
        expect(pressKey("j").defaultPrevented).toBe(false);
      });
      expect(onEdit).not.toHaveBeenCalled();
    });

    it("labels the button with the key for Hide and Show and drops it when unbound", () => {
      renderToolbar(
        props({ selectedMeasurements: pair, onEditSelectedMeasurements: vi.fn(() => true) }),
      );
      expect(tooltipOf(buttonByLabel("Hide selected measurements"))).toBe(
        "Hide selected measurements",
      );

      bind({ "measurement.toggleVisibility": ["J"] });
      expect(tooltipOf(buttonByLabel("Hide selected measurements"))).toBe(
        "Hide selected measurements (J)",
      );
      expect(buttonByLabel("Hide selected measurements").getAttribute("aria-keyshortcuts")).toBe(
        "J",
      );
    });
  });

  describe("count.addItems", () => {
    const count = {
      id: "count",
      name: "Plug",
      type: "count" as const,
      calibrationId: null,
      points: [{ x: 1, y: 2 }],
      classificationValueIds: [],
      visible: true,
    };
    const countProps = (overrides: Partial<ContextToolbarProps> = {}) =>
      props({
        selectedMeasurements: [count],
        selectedMeasurementId: count.id,
        selectedMeasurementName: count.name,
        onAddCountItems: vi.fn(),
        ...overrides,
      });

    it("adds items like the Add items button and follows rebinding", () => {
      const onAddCountItems = vi.fn();
      renderToolbar(countProps({ onAddCountItems }));

      expect(pressKey("a").defaultPrevented).toBe(true);
      expect(onAddCountItems).toHaveBeenCalledOnce();

      bind({ "count.addItems": ["J"] });
      expect(pressKey("a").defaultPrevented).toBe(false);
      pressKey("j");
      expect(onAddCountItems).toHaveBeenCalledTimes(2);
    });

    it("does nothing while the button is disabled or absent, or an overlay is open", () => {
      const onAddCountItems = vi.fn();
      renderToolbar(
        countProps({ onAddCountItems, addCountItemsDisabledReason: "Show this count first" }),
      );
      expect(pressKey("a").defaultPrevented).toBe(false);

      renderToolbar(countProps({ onAddCountItems }));
      withOverlay(() => {
        expect(pressKey("a").defaultPrevented).toBe(false);
      });

      renderToolbar(props({ selectedMeasurements: pair, onAddCountItems }));
      expect(pressKey("a").defaultPrevented).toBe(false);
      expect(onAddCountItems).not.toHaveBeenCalled();
    });

    it("shows its key on the button and drops it when unbound", () => {
      renderToolbar(countProps());
      expect(tooltipOf(buttonByLabel("Add items"))).toBe("Add items (A)");
      expect(buttonByLabel("Add items").getAttribute("aria-keyshortcuts")).toBe("A");

      bind({ "count.addItems": [] });
      expect(tooltipOf(buttonByLabel("Add items"))).toBe("Add items");
      expect(buttonByLabel("Add items").hasAttribute("aria-keyshortcuts")).toBe(false);
    });
  });

  describe("count.findSimilar", () => {
    it("starts Find similar from the Count tool and follows rebinding", () => {
      renderToolbar();
      act(() => workspace!.chooseTool("count"));

      expect(pressKey("y").defaultPrevented).toBe(true);
      expect(getSymbolCount().active).toBe(true);
      act(() => stopSymbolCount());

      bind({ "count.findSimilar": ["J"] });
      expect(pressKey("y").defaultPrevented).toBe(false);
      expect(getSymbolCount().active).toBe(false);
      pressKey("j");
      expect(getSymbolCount().active).toBe(true);
    });

    it("does nothing outside the Count tool or while an overlay is open", () => {
      renderToolbar();
      expect(pressKey("y").defaultPrevented).toBe(false);

      act(() => workspace!.chooseTool("count"));
      withOverlay(() => {
        expect(pressKey("y").defaultPrevented).toBe(false);
      });
      expect(getSymbolCount().active).toBe(false);
    });

    it("shows its key on the button and drops it when unbound", () => {
      renderToolbar();
      act(() => workspace!.chooseTool("count"));
      expect(tooltipOf(buttonByLabel("Find similar"))).toBe("Find similar (Y)");
      expect(buttonByLabel("Find similar").getAttribute("aria-keyshortcuts")).toBe("Y");

      bind({ "count.findSimilar": [] });
      expect(tooltipOf(buttonByLabel("Find similar"))).toBe("Find similar");
      expect(buttonByLabel("Find similar").hasAttribute("aria-keyshortcuts")).toBe(false);
    });
  });

  describe("edit.rename", () => {
    it("starts renaming the single selected measurement with focus in the field", () => {
      renderSingle();

      expect(pressKey("F2").defaultPrevented).toBe(true);
      const input = renameInput("Line 1");
      expect(document.activeElement).toBe(input);
      expect(input.value).toBe("Line 1");
      // Already editing: the key is plain input there.
      const inField = new KeyboardEvent("keydown", { key: "F2", bubbles: true, cancelable: true });
      act(() => input.dispatchEvent(inField));
      expect(inField.defaultPrevented).toBe(false);
    });

    it("also renames while a drawing tool shows the name", () => {
      renderSingle();
      act(() => workspace!.chooseTool("line"));
      expect(pressKey("F2").defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(renameInput("Line 1"));
    });

    it("follows rebinding", () => {
      renderSingle();
      bind({ "edit.rename": ["F3"] });

      expect(pressKey("F2").defaultPrevented).toBe(false);
      expect(container?.querySelector("input")).toBeNull();
      pressKey("F3");
      expect(document.activeElement).toBe(renameInput("Line 1"));
    });

    it("does nothing without a single selection or while an overlay is open", () => {
      renderToolbar(props({ selectedMeasurements: pair }));
      expect(pressKey("F2").defaultPrevented).toBe(false);
      expect(container?.querySelector("input")).toBeNull();

      act(() => root!.unmount());
      root = createRoot(container!);
      renderToolbar();
      expect(pressKey("F2").defaultPrevented).toBe(false);

      renderSingle();
      withOverlay(() => {
        expect(pressKey("F2").defaultPrevented).toBe(false);
      });
      expect(container?.querySelector("input")).toBeNull();
    });

    it("names the Delete key in the Delete button tooltip", () => {
      renderSingle();
      expect(tooltipOf(buttonByLabel("Delete"))).toBe("Delete (Delete)");

      bind({ "edit.delete": [] });
      expect(tooltipOf(buttonByLabel("Delete"))).toBe("Delete");
    });

    it("shows its key on the name button and drops it when unbound", () => {
      renderSingle();
      const trigger = () => renameTrigger("Line 1");
      expect(tooltipOf(trigger())).toBe("Rename Line 1 (F2)");
      expect(trigger().getAttribute("aria-keyshortcuts")).toBe("F2");

      bind({ "edit.rename": [] });
      expect(tooltipOf(trigger())).toBe("Rename Line 1");
      expect(trigger().hasAttribute("aria-keyshortcuts")).toBe(false);
    });
  });

  describe("area cutouts in the context bar", () => {
    it("starts Subtract area as a normal button with S and Shift+shape shortcuts, and shows active state plus shape selector while active", () => {
      const startCutout = vi.fn();
      const switchShape = vi.fn();
      const exitDrawing = vi.fn();
      for (const type of ["polygon", "rectangle", "ellipse"] as const) {
        renderToolbar(
          props({
            selectedMeasurementId: `${type}-1`,
            selectedMeasurementName: `Area ${type}`,
            selectedMeasurements: [
              {
                id: `${type}-1`,
                name: `Area ${type}`,
                type,
                points: [
                  { x: 0, y: 0 },
                  { x: 100, y: 0 },
                  { x: 100, y: 100 },
                  { x: 0, y: 100 },
                ],
                calibrationId: "scale",
                visible: true,
                classificationValueIds: [],
              },
            ],
            onStartPolygonCutout: startCutout,
            onSwitchCutoutShape: switchShape,
            onExitDrawingTool: exitDrawing,
          }),
        );
        act(() => workspace!.selectMeasurement(`${type}-1`));
        const subtractBtn = buttonByLabel("Subtract area");
        expect(subtractBtn.getAttribute("aria-haspopup")).toBeNull();
        expect(tooltipOf(subtractBtn)).toBe("Subtract area (S)");
        act(() => subtractBtn.click());
        expect(startCutout).toHaveBeenLastCalledWith();
      }

      // Contextual shortcuts while an area measurement is selected: S, Shift+P, Shift+R, Shift+I
      startCutout.mockClear();
      expect(pressKey("s").defaultPrevented).toBe(true);
      expect(startCutout).toHaveBeenLastCalledWith();

      expect(pressKey("R", { shiftKey: true }).defaultPrevented).toBe(true);
      expect(startCutout).toHaveBeenLastCalledWith("rectangle");

      expect(pressKey("I", { shiftKey: true }).defaultPrevented).toBe(true);
      expect(startCutout).toHaveBeenLastCalledWith("ellipse");

      expect(pressKey("P", { shiftKey: true }).defaultPrevented).toBe(true);
      expect(startCutout).toHaveBeenLastCalledWith("polygon");

      // Bare P/R/I in Select mode still pass through (not intercepted)
      expect(pressKey("r").defaultPrevented).toBe(false);

      // In cutout mode: Subtract area button is pressed, shape Select is visible, and P/R/I switch shape
      act(() => {
        workspace!.chooseTool("polygon", { keepSelection: true });
        workspace!.startDraft({
          type: "path",
          measurementType: "polygon",
          points: [],
          cutoutTargetId: "ellipse-1",
        });
      });
      const activeSubtractBtn = buttonByLabel("Subtract area");
      expect(activeSubtractBtn.getAttribute("aria-pressed")).toBe("true");
      const shapeTrigger = container!.querySelector<HTMLButtonElement>(
        'button[aria-label="Cutout shape"]',
      )!;
      expect(shapeTrigger).not.toBeNull();
      expect(shapeTrigger.textContent).toContain("Polygon");

      // Switching via dropdown
      act(() => shapeTrigger.click());
      const menuItems = Array.from(
        document.body.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]'),
      );
      expect(menuItems.map((item) => item.textContent?.trim())).toEqual([
        "Polygon",
        "Rectangle",
        "Ellipse",
      ]);
      act(() => menuItems[2]!.click());
      expect(switchShape).toHaveBeenCalledWith("ellipse");

      // Switching via P / R / I keyboard shortcuts takes priority in Subtract mode
      switchShape.mockClear();
      expect(pressKey("r").defaultPrevented).toBe(true);
      expect(switchShape).toHaveBeenCalledWith("rectangle");
      expect(pressKey("i").defaultPrevented).toBe(true);
      expect(switchShape).toHaveBeenCalledWith("ellipse");
      expect(pressKey("p").defaultPrevented).toBe(true);
      expect(switchShape).toHaveBeenCalledWith("polygon");

      // Clicking the active Subtract button exits cutout mode
      act(() => activeSubtractBtn.click());
      expect(exitDrawing).toHaveBeenCalled();
    });
  });
});
