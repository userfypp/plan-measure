/* @vitest-environment jsdom */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SavedProjectSummary } from "../services/persistence";
import buttonStyles from "../components/ui/Button.module.css";
import dialogStyles from "../components/ui/Dialog.module.css";
import { resetAppPreferences, setAppPreference } from "../utils/appPreferences";
import { ProjectLibraryDialog } from "./ProjectLibraryDialog";
import { stubDialogMethods } from "../test/domTestUtils";

const projects: SavedProjectSummary[] = [
  {
    id: "current",
    name: "Level 01.pdf",
    pageCount: 2,
    savedAt: 1_800_000_000_000,
    isCurrent: true,
    pdfAvailable: true,
  },
  {
    id: "other",
    name: "Level 02.pdf",
    pageCount: 4,
    savedAt: 1_799_000_000_000,
    isCurrent: false,
    pdfAvailable: true,
  },
];

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let restoreDialogMethods = () => {};

function render({
  savedProjects = projects,
  currentSessionLoaded = true,
  activeProjectId = "current",
  opening = false,
  discardsCurrentProject = false,
  onOpenProject = vi.fn(),
  onOpenPdf = vi.fn(),
  onImportProject = vi.fn(),
  onExportProject = vi.fn(),
  onRequestDiscard = vi.fn(),
  onConfirmDiscard = vi.fn(),
  onClose = vi.fn(),
}: {
  savedProjects?: SavedProjectSummary[];
  currentSessionLoaded?: boolean;
  activeProjectId?: string | null;
  opening?: boolean;
  discardsCurrentProject?: boolean;
  onOpenProject?: (id: string, options?: { discardUnsavedProject?: boolean }) => void;
  onOpenPdf?: () => void;
  onImportProject?: () => void;
  onExportProject?: (id?: string) => void;
  onRequestDiscard?: (id: string) => void;
  onConfirmDiscard?: (id: string) => void;
  onClose?: () => void;
} = {}) {
  act(() => {
    root!.render(
      <ProjectLibraryDialog
        open
        projects={savedProjects}
        currentSessionLoaded={currentSessionLoaded}
        activeProjectId={activeProjectId}
        opening={opening}
        discardsCurrentProject={discardsCurrentProject}
        pendingDiscardProjectId={null}
        onOpenProject={onOpenProject}
        onOpenPdf={onOpenPdf}
        onImportProject={onImportProject}
        onExportProject={onExportProject}
        onRequestDiscard={onRequestDiscard}
        onCancelDiscard={vi.fn()}
        onConfirmDiscard={onConfirmDiscard}
        onClose={onClose}
      />,
    );
  });
  return {
    onOpenProject,
    onOpenPdf,
    onImportProject,
    onExportProject,
    onRequestDiscard,
    onConfirmDiscard,
    onClose,
  };
}

beforeEach(() => {
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  restoreDialogMethods = stubDialogMethods();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root?.unmount());
  restoreDialogMethods();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  container?.remove();
  root = null;
  container = null;
});

describe("ProjectLibraryDialog", () => {
  it.each(["Close", "Escape"])("dismisses with %s without starting a project operation", (way) => {
    const callbacks = render();
    const dialog = container!.querySelector("dialog")!;
    expect(dialog.open).toBe(true);
    const close = Array.from(dialog.querySelectorAll("button")).find(
      (b) => b.textContent === "Close",
    )!;
    if (way === "Close") act(() => close.click());
    else
      act(() =>
        close.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
        ),
      );
    expect(callbacks.onClose).toHaveBeenCalledOnce();
    expect(callbacks.onOpenProject).not.toHaveBeenCalled();
    expect(callbacks.onRequestDiscard).not.toHaveBeenCalled();
  });

  it("formats each row's own date, page count and singular/plural label", () => {
    try {
      setAppPreference("dateFormat", "with-time");
      const savedProjects = [{ ...projects[0]!, pageCount: 1 }, projects[1]!];
      render({ savedProjects });
      const rows = container!.querySelectorAll('[aria-label="Saved projects"] > li');
      expect(rows).toHaveLength(2);
      const format = new Intl.DateTimeFormat(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      });
      savedProjects.forEach(({ savedAt, name }, index) => {
        expect(rows[index]!.querySelector("h3")!.textContent).toBe(name);
        expect(rows[index]!.querySelector("p")!.textContent).toBe(
          (index === 0 ? "1 page" : "4 pages") + " · Saved " + format.format(savedAt),
        );
      });
    } finally {
      act(() => resetAppPreferences());
    }
  });

  it("shows saved project details and opens a selected project", () => {
    const callbacks = render();

    expect(container?.textContent).not.toContain("Saved on this device");
    expect(container?.querySelector("dialog")?.classList.contains(dialogStyles.large!)).toBe(true);
    expect(container?.textContent).not.toContain("Open one to continue where you left off");
    expect(container?.textContent).toContain("Level 01.pdf");
    expect(container?.textContent).toContain("Current");
    expect(container?.textContent).toContain("4 pages");
    const currentButton = container?.querySelector<HTMLButtonElement>(
      'button[aria-label="Current project Level 01.pdf"]',
    );
    expect(currentButton).not.toBeNull();
    expect(currentButton?.getAttribute("aria-disabled")).toBe("true");
    const openButton = container?.querySelector<HTMLButtonElement>(
      'button[aria-label="Open project Level 02.pdf"]',
    );
    if (!openButton) throw new Error("The saved project action was not rendered.");
    const projectRows = container?.querySelectorAll('[aria-label="Saved projects"] > li');
    expect(projectRows).toHaveLength(2);
    expect([...(projectRows ?? [])].map((row) => row.querySelectorAll("button").length)).toEqual([
      3, 3,
    ]);
    const projectButtons = [...(projectRows ?? [])].flatMap((row) => [
      ...row.querySelectorAll<HTMLButtonElement>("button"),
    ]);
    expect(projectButtons).toHaveLength(6);
    expect(projectButtons.every((button) => button.textContent === "")).toBe(true);
    expect(
      [...(projectRows ?? [])].map((row) =>
        [...row.querySelectorAll("button")].map((button) => button.getAttribute("aria-label")),
      ),
    ).toEqual([
      [
        "Current project Level 01.pdf",
        "Export project Level 01.pdf",
        "Discard project Level 01.pdf",
      ],
      ["Open project Level 02.pdf", "Export project Level 02.pdf", "Discard project Level 02.pdf"],
    ]);
    act(() => openButton.click());

    expect(callbacks.onOpenProject).toHaveBeenCalledWith("other");
    const exportButton = projectRows?.[1]?.querySelector<HTMLButtonElement>(
      'button[aria-label="Export project Level 02.pdf"]',
    );
    if (!exportButton) throw new Error("The project export action was not rendered.");
    act(() => exportButton.click());
    expect(callbacks.onExportProject).toHaveBeenCalledWith("other");
    const discardButton = projectRows?.[1]?.querySelector<HTMLButtonElement>(
      'button[aria-label="Discard project Level 02.pdf"]',
    );
    if (!discardButton) throw new Error("The project discard action was not rendered.");
    act(() => discardButton.click());
    expect(callbacks.onRequestDiscard).toHaveBeenCalledWith("other");
  });

  it("only lets a project that lost its PDF be discarded", () => {
    const lost = { ...projects[1]!, pdfAvailable: false };
    const callbacks = render({ savedProjects: [projects[0]!, lost] });
    const [intact, unavailable] = container?.querySelectorAll("li") ?? [];
    const action = (label: string) =>
      unavailable?.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);

    expect(unavailable?.textContent).toContain("PDF unavailable");
    expect(intact?.textContent).not.toContain("PDF unavailable");
    expect(action("Open project Level 02.pdf")?.getAttribute("aria-disabled")).toBe("true");
    expect(action("Export project Level 02.pdf")?.getAttribute("aria-disabled")).toBe("true");
    expect(action("Discard project Level 02.pdf")?.getAttribute("aria-disabled")).toBeNull();
    expect(unavailable?.textContent).toContain(
      "The PDF of this project is no longer on this device.",
    );

    act(() => action("Open project Level 02.pdf")?.click());
    act(() => action("Export project Level 02.pdf")?.click());
    act(() => action("Discard project Level 02.pdf")?.click());

    expect(callbacks.onOpenProject).not.toHaveBeenCalled();
    expect(callbacks.onExportProject).not.toHaveBeenCalled();
    expect(callbacks.onRequestDiscard).toHaveBeenCalledWith("other");
  });

  it("asks before opening a project over one that exists only in memory", () => {
    const callbacks = render({ discardsCurrentProject: true });
    const open = () =>
      container!.querySelector<HTMLButtonElement>(
        'button[aria-label="Open project Level 02.pdf"]',
      )!;

    act(() => open().click());
    expect(callbacks.onOpenProject).not.toHaveBeenCalled();
    expect(container?.textContent).toContain("Discard unsaved project?");

    const cancel = [...container!.querySelectorAll("button")].find(
      (b) => b.textContent === "Cancel",
    )!;
    act(() => cancel.click());
    expect(callbacks.onOpenProject).not.toHaveBeenCalled();
    expect(container?.textContent).toContain("Level 02.pdf");

    act(() => open().click());
    const confirm = [...container!.querySelectorAll("button")].find(
      (b) => b.textContent === "Discard and open",
    )!;
    act(() => confirm.click());
    expect(callbacks.onOpenProject).toHaveBeenCalledWith("other", { discardUnsavedProject: true });
  });

  it("opens a project whose id is still active after the session was lost (Fast Refresh desync)", () => {
    const stale = projects.map((project) => ({ ...project, isCurrent: false }));
    const callbacks = render({
      savedProjects: stale,
      currentSessionLoaded: false,
      activeProjectId: "current",
    });
    const button = container?.querySelector<HTMLButtonElement>(
      'button[aria-label="Open project Level 01.pdf"]',
    );
    if (!button) throw new Error("The open action was not rendered.");
    expect(button.getAttribute("aria-disabled")).toBeNull();
    act(() => button.click());
    expect(callbacks.onOpenProject).toHaveBeenCalledWith("current");
  });

  it("keeps the already-open reason out of the layout until the active project button is hovered", () => {
    const matches = Element.prototype.matches;
    vi.spyOn(Element.prototype, "matches").mockImplementation(function (
      this: Element,
      selector: string,
    ) {
      return selector === ":focus-visible" ? false : matches.call(this, selector);
    });
    const callbacks = render();
    const button = container?.querySelector<HTMLButtonElement>(
      'button[aria-label="Current project Level 01.pdf"]',
    );
    if (!button) throw new Error("The current project action was not rendered.");
    const reason = container?.querySelector<HTMLElement>(
      `[id="${button.getAttribute("aria-describedby")}"]`,
    );
    expect(reason?.hidden).toBe(true);
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
    act(() => button.parentElement?.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })));
    expect(document.querySelector('[role="tooltip"]')?.textContent).toBe(
      "This project is already open.",
    );
    act(() => button.click());
    expect(callbacks.onOpenProject).not.toHaveBeenCalled();
  });

  it("does not show the already-open reason when the dialog moves focus to its first action", () => {
    const matches = Element.prototype.matches;
    vi.spyOn(Element.prototype, "matches").mockImplementation(function (
      this: Element,
      selector: string,
    ) {
      return selector === ":focus-visible" ? true : matches.call(this, selector);
    });
    render();
    const button = container?.querySelector<HTMLButtonElement>(
      'button[aria-label="Current project Level 01.pdf"]',
    );
    expect(document.activeElement).toBe(button);
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
    act(() => button?.blur());
    act(() => button?.focus());
    expect(document.querySelector('[role="tooltip"]')?.textContent).toBe(
      "This project is already open.",
    );
  });

  it("offers a continue action before restoring the current project and supports an empty library", () => {
    const onOpenPdf = vi.fn();
    const callbacks = render({ currentSessionLoaded: false, onOpenPdf });
    const continueButton = container?.querySelector<HTMLButtonElement>(
      'button[aria-label="Continue project Level 01.pdf"]',
    );
    if (!continueButton) throw new Error("The current project continue action was not rendered.");
    act(() => continueButton.click());
    expect(callbacks.onOpenProject).toHaveBeenCalledWith("current");

    const emptyCallbacks = render({ savedProjects: [], onOpenPdf });
    expect(container?.textContent).toContain("No saved projects");
    const openPdf = [...(container?.querySelectorAll("button") ?? [])].find(
      (button) => button.textContent === "Open PDF",
    );
    if (!openPdf) throw new Error("The new project action was not rendered.");
    act(() => openPdf.click());
    expect(callbacks.onOpenPdf).toHaveBeenCalledOnce();
    const importProject = [...(container?.querySelectorAll("button") ?? [])].find(
      (button) => button.textContent === "Import project",
    );
    if (!importProject) throw new Error("The project import action was not rendered.");
    const close = [...(container?.querySelectorAll("button") ?? [])].find(
      (button) => button.textContent === "Close",
    );
    if (!close) throw new Error("The project close action was not rendered.");
    const exportCurrent = [...(container?.querySelectorAll("button") ?? [])].find(
      (button) => button.textContent === "Export current project",
    );
    if (!exportCurrent) throw new Error("The current project export action was not rendered.");
    expect(
      [close, exportCurrent, importProject, openPdf].every((button) =>
        button.classList.contains(buttonStyles.compact!),
      ),
    ).toBe(true);
    act(() => importProject.click());
    expect(emptyCallbacks.onImportProject).toHaveBeenCalledOnce();
  });

  it("disables project actions while a project operation is pending", () => {
    render({ opening: true });

    const projectButtons = container?.querySelectorAll<HTMLButtonElement>(
      '[aria-label="Saved projects"] button',
    );
    expect(projectButtons).toHaveLength(6);
    expect(
      [...projectButtons!].every(
        (button) => button.disabled || button.getAttribute("aria-disabled") === "true",
      ),
    ).toBe(true);
    const openPdf = [...(container?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find(
      (button) => button.textContent === "Open PDF",
    );
    expect(openPdf?.disabled).toBe(true);
    const controls = Array.from(container!.querySelectorAll("button"));
    expect(controls.find((b) => b.textContent === "Import project")?.disabled).toBe(true);
    expect(controls.find((b) => b.textContent === "Close")?.disabled).toBe(false);
  });

  it("offers export for an open project even when it is absent from local storage", () => {
    const onExportProject = vi.fn();
    render({ savedProjects: projects, activeProjectId: "unsaved-project", onExportProject });
    expect(container?.querySelector('[aria-label="Current project Level 01.pdf"]')).toBeNull();
    const exportCurrent = [...(container?.querySelectorAll("button") ?? [])].find(
      (button) => button.textContent === "Export current project",
    );
    if (!exportCurrent) throw new Error("The current project export action was not rendered.");
    act(() => exportCurrent.click());
    expect(onExportProject).toHaveBeenCalledWith();
  });

  it("confirms removal of the pending current project while keeping other projects", () => {
    const onCancelDiscard = vi.fn();
    const onConfirmDiscard = vi.fn();
    act(() => {
      root!.render(
        <ProjectLibraryDialog
          open
          projects={projects}
          currentSessionLoaded={false}
          activeProjectId="current"
          opening={false}
          pendingDiscardProjectId="current"
          onOpenProject={vi.fn()}
          onOpenPdf={vi.fn()}
          onImportProject={vi.fn()}
          onExportProject={vi.fn()}
          onRequestDiscard={vi.fn()}
          onCancelDiscard={onCancelDiscard}
          onConfirmDiscard={onConfirmDiscard}
          onClose={vi.fn()}
        />,
      );
    });
    expect(container?.textContent).toContain("Level 01.pdf");
    expect(container?.textContent).toContain("Other projects stay saved.");
    const discardDialog = container?.querySelector("dialog");
    expect(discardDialog?.classList.contains(dialogStyles.dialog!)).toBe(true);
    expect(discardDialog?.classList.contains(dialogStyles.large!)).toBe(false);
    const keep = [...(container?.querySelectorAll("button") ?? [])].find(
      (button) => button.textContent === "Keep project",
    );
    const discard = [...(container?.querySelectorAll("button") ?? [])].find(
      (button) => button.textContent === "Discard",
    );
    if (!keep || !discard)
      throw new Error("Project discard confirmation actions were not rendered.");
    act(() => keep.click());
    act(() => discard.click());
    expect(onCancelDiscard).toHaveBeenCalledOnce();
    expect(onConfirmDiscard).toHaveBeenCalledWith("current");
  });

  it.each([
    [true, "Remove Level 02.pdf and its PDF from this device? Other projects stay saved."],
    [false, "Remove Level 02.pdf from this device? Other projects stay saved."],
  ])("states what discarding removes when the PDF availability is %s", (pdfAvailable, text) => {
    act(() => {
      root!.render(
        <ProjectLibraryDialog
          open
          projects={[projects[0]!, { ...projects[1]!, pdfAvailable }]}
          currentSessionLoaded={false}
          activeProjectId="current"
          opening={false}
          pendingDiscardProjectId="other"
          onOpenProject={vi.fn()}
          onOpenPdf={vi.fn()}
          onImportProject={vi.fn()}
          onExportProject={vi.fn()}
          onRequestDiscard={vi.fn()}
          onCancelDiscard={vi.fn()}
          onConfirmDiscard={vi.fn()}
          onClose={vi.fn()}
        />,
      );
    });

    expect(container?.querySelector("p")?.textContent).toBe(text);
  });

  it("limits the list to the most recent projects when the preference asks for it", () => {
    const many: SavedProjectSummary[] = Array.from({ length: 12 }, (_, index) => ({
      id: `project-${index}`,
      name: `Plan ${index}.pdf`,
      pageCount: 1,
      savedAt: 1_800_000_000_000 - index,
      isCurrent: false,
      pdfAvailable: true,
    }));
    const rows = () => container?.querySelectorAll('[aria-label="Saved projects"] > li').length;
    render({ savedProjects: many });
    expect(rows()).toBe(12);
    expect(container?.textContent).not.toContain("most recent");
    try {
      setAppPreference("projectsShown", "10");
      render({ savedProjects: many });
      expect(rows()).toBe(10);
      expect(container?.textContent).toContain("Showing the 10 most recent of 12 projects.");
      setAppPreference("projectsShown", "25");
      render({ savedProjects: many });
      expect(rows()).toBe(12);
    } finally {
      resetAppPreferences();
    }
  });
});
