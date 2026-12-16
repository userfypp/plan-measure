/* @vitest-environment jsdom */

import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppShell, LoadingOverlay } from "./AppShell";
import { AppProvider, useAppState } from "./state";

vi.mock("./AppBar", () => ({ AppBar: () => <header>Application bar</header> }));

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
});

function dismissButton() {
  return (
    Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(
      (button) => button.textContent === "Dismiss",
    ) ?? null
  );
}

function render(message: string | null, onDismiss?: () => void, actions?: ReactNode) {
  act(() =>
    root.render(
      <AppShell
        documentName={null}
        canExport={false}
        onExport={() => undefined}
        statusMessage={message}
        onDismissStatus={onDismiss}
        statusActions={actions}
      >
        <main>Workspace</main>
      </AppShell>,
    ),
  );
}

function advance(milliseconds: number) {
  act(() => vi.advanceTimersByTime(milliseconds));
}

function ErrorStackHarness() {
  const { state, setError, clearError, dismissError } = useAppState();
  return (
    <>
      <button data-error="First" onClick={() => setError("First")}>
        First error
      </button>
      <button data-error="Second" onClick={() => setError("Second")}>
        Second error
      </button>
      <button data-clear onClick={clearError}>
        Successful action
      </button>
      <AppShell
        documentName={null}
        canExport={false}
        onExport={() => undefined}
        errorNotifications={state.errorNotifications}
        onDismissError={dismissError}
        statusMessage="Autosave is unavailable."
        statusTone="warning"
        statusActions={<button>Retry saving</button>}
      >
        <main>Workspace</main>
      </AppShell>
    </>
  );
}

function renderStack() {
  act(() =>
    root.render(
      <AppProvider>
        <ErrorStackHarness />
      </AppProvider>,
    ),
  );
}

function triggerError(message: string) {
  act(() => container.querySelector<HTMLButtonElement>(`[data-error="${message}"]`)!.click());
}

function messages() {
  return Array.from(
    container.querySelectorAll('[role="alert"] > span'),
    (span) => span.textContent,
  );
}

describe("AppShell notifications", () => {
  it("stacks errors with independent expiry while keeping autosave recovery visible", () => {
    renderStack();
    triggerError("First");
    advance(2000);
    triggerError("Second");
    expect(messages()).toEqual(["Autosave is unavailable.", "First", "Second"]);
    advance(6000);
    expect(messages()).toEqual(["Autosave is unavailable.", "Second"]);
    advance(1999);
    expect(messages()).toContain("Second");
    advance(1);
    expect(messages()).toEqual(["Autosave is unavailable."]);
  });

  it("keeps repeated errors as separate notices and dismisses only the chosen one", () => {
    renderStack();
    triggerError("First");
    triggerError("First");
    triggerError("Second");
    act(() => container.querySelector<HTMLButtonElement>("[data-clear]")!.click());
    expect(messages()).toEqual(["Autosave is unavailable.", "First", "First", "Second"]);
    act(() => dismissButton()!.click());
    expect(messages()).toEqual(["Autosave is unavailable.", "First", "Second"]);
    advance(8000);
    expect(messages()).toEqual(["Autosave is unavailable."]);
  });

  it("pauses only the notice under interaction", () => {
    renderStack();
    triggerError("First");
    triggerError("Second");
    const second = container.querySelectorAll('[role="alert"]')[2]!;
    act(() => second.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })));
    advance(8000);
    expect(messages()).toEqual(["Autosave is unavailable.", "Second"]);
    act(() => second.dispatchEvent(new MouseEvent("mouseout", { bubbles: true })));
    advance(8000);
    expect(messages()).toEqual(["Autosave is unavailable."]);
  });

  it("dismisses a transient message after eight seconds", () => {
    const dismiss = vi.fn(() => render(null));
    render("Select a valid scale.", dismiss);
    advance(7999);
    expect(dismiss).not.toHaveBeenCalled();
    advance(1);
    expect(dismiss).toHaveBeenCalledOnce();
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it("keeps a tab warning visible until explicitly dismissed", () => {
    const dismiss = vi.fn();
    act(() =>
      root.render(
        <AppShell
          documentName="Plan.pdf"
          canExport
          onExport={() => undefined}
          statusMessage="Open in another tab."
          statusTone="warning"
          statusAutoDismiss={false}
          onDismissStatus={dismiss}
        >
          <main>Workspace</main>
        </AppShell>,
      ),
    );
    advance(60000);
    expect(dismiss).not.toHaveBeenCalled();
    expect(messages()).toEqual(["Open in another tab."]);
    act(() => dismissButton()!.click());
    expect(dismiss).toHaveBeenCalledOnce();
  });

  it("gives a new message a full timeout and cancels the previous timer", () => {
    const dismiss = vi.fn();
    render("First error", dismiss);
    advance(7000);
    render("Second error", dismiss);
    advance(1000);
    expect(dismiss).not.toHaveBeenCalled();
    advance(7000);
    expect(dismiss).toHaveBeenCalledOnce();
  });

  it("pauses dismissal while the mouse is over the notice", () => {
    const dismiss = vi.fn();
    render("Error", dismiss);
    const alert = container.querySelector('[role="alert"]')!;
    advance(7000);
    act(() => alert.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })));
    advance(10000);
    expect(dismiss).not.toHaveBeenCalled();
    act(() => alert.dispatchEvent(new MouseEvent("mouseout", { bubbles: true })));
    advance(8000);
    expect(dismiss).toHaveBeenCalledOnce();
  });

  it("pauses dismissal during keyboard interaction and preserves manual dismissal", () => {
    const dismiss = vi.fn();
    render("Error", dismiss);
    const button = dismissButton()!;
    act(() => button.focus());
    advance(10000);
    expect(dismiss).not.toHaveBeenCalled();
    act(() => button.blur());
    advance(7999);
    expect(dismiss).not.toHaveBeenCalled();
    act(() => button.click());
    expect(dismiss).toHaveBeenCalledOnce();
    render(null);
    advance(10000);
    expect(dismiss).toHaveBeenCalledOnce();
  });

  it("keeps persistent warnings and their recovery actions available", () => {
    const retry = vi.fn();
    render("Autosave is unavailable.", undefined, <button onClick={retry}>Retry saving</button>);
    advance(60000);
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("Autosave");
    expect(dismissButton()).toBeNull();
    act(() => container.querySelector<HTMLButtonElement>('[role="alert"] button')!.click());
    expect(retry).toHaveBeenCalledOnce();
  });
});

describe("AppShell info notice", () => {
  function renderNotice(
    notice: string | null,
    onDismissNotice?: () => void,
    statusMessage?: string,
  ) {
    act(() =>
      root.render(
        <AppShell
          documentName={null}
          canExport={false}
          onExport={() => undefined}
          noticeMessage={notice}
          noticeActions={notice ? <button>Review</button> : undefined}
          onDismissNotice={onDismissNotice}
          statusMessage={statusMessage}
          statusTone="warning"
        >
          <main>Workspace</main>
        </AppShell>,
      ),
    );
  }

  it("announces politely, without the alert role", () => {
    renderNotice("Shortcuts updated.", vi.fn());
    const notice = container.querySelector('[role="status"]')!;
    expect(notice.querySelector("span")!.textContent).toBe("Shortcuts updated.");
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it("dismisses itself after eight seconds and pauses while hovered", () => {
    const dismiss = vi.fn(() => renderNotice(null));
    renderNotice("Shortcuts updated.", dismiss);
    const notice = container.querySelector('[role="status"]')!;
    advance(7000);
    act(() => notice.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })));
    advance(10000);
    expect(dismiss).not.toHaveBeenCalled();
    act(() => notice.dispatchEvent(new MouseEvent("mouseout", { bubbles: true })));
    advance(8000);
    expect(dismiss).toHaveBeenCalledOnce();
    expect(container.querySelector('[role="status"]')).toBeNull();
  });

  it("offers Dismiss and its action next to the message", () => {
    const dismiss = vi.fn();
    renderNotice("Shortcuts updated.", dismiss);
    const buttons = Array.from(
      container.querySelectorAll<HTMLButtonElement>('[role="status"] button'),
      (button) => button.textContent,
    );
    expect(buttons).toEqual(["Dismiss", "Review"]);
    act(() => dismissButton()!.click());
    expect(dismiss).toHaveBeenCalledOnce();
  });

  it("sits beside the autosave warning without replacing it", () => {
    renderNotice("Shortcuts updated.", vi.fn(), "Autosave is unavailable.");
    expect(container.querySelector('[role="alert"] > span')?.textContent).toBe(
      "Autosave is unavailable.",
    );
    expect(container.querySelector('[role="status"] > span')?.textContent).toBe(
      "Shortcuts updated.",
    );
  });

  it("renders nothing without a message", () => {
    renderNotice(null);
    expect(container.querySelector('[role="status"]')).toBeNull();
  });
});

it("blocks application key handlers only while the loading overlay is mounted", () => {
  const handler = vi.fn();
  window.addEventListener("keydown", handler);
  try {
    act(() => root.render(<LoadingOverlay>Loading PDF…</LoadingOverlay>));
    const event = new KeyboardEvent("keydown", { key: "r", ctrlKey: true, cancelable: true });
    window.dispatchEvent(event);
    expect(handler).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
    act(() => root.render(<div />));
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true }));
    expect(handler).toHaveBeenCalledOnce();
  } finally {
    window.removeEventListener("keydown", handler);
  }
});

it("lets an open dialog handle keys while the loading overlay is mounted", () => {
  const handler = vi.fn();
  const dialog = document.createElement("dialog");
  dialog.open = true;
  document.body.append(dialog);
  window.addEventListener("keydown", handler);
  try {
    act(() => root.render(<LoadingOverlay>Loading PDF…</LoadingOverlay>));
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(handler).toHaveBeenCalledOnce();
  } finally {
    window.removeEventListener("keydown", handler);
    dialog.remove();
  }
});
