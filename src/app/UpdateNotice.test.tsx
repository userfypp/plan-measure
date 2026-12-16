/* @vitest-environment jsdom */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setSymbolCount } from "../features/symbolCount/symbolCountStore";
import { createSaveStatusStore } from "./saveStatus";
import { UpdateNotice } from "./UpdateNotice";

let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("navigator", { serviceWorker: new EventTarget() });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  setSymbolCount({ active: false });
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function setup() {
  const worker = Object.assign(new EventTarget(), { state: "installed", postMessage: vi.fn() });
  const store = createSaveStatusStore();
  store.set("saved");
  const reload = vi.fn();
  const dismiss = vi.fn();
  const canReload = vi.fn(() => true);
  const render = (blocked = false) =>
    act(() =>
      root.render(
        <UpdateNotice
          worker={worker as unknown as ServiceWorker}
          store={store}
          projectOpen
          blocked={blocked}
          canReload={canReload}
          reload={reload}
          dismiss={dismiss}
        />,
      ),
    );
  render();
  const [button, later] = container.querySelectorAll("button");
  if (!button || !later) throw new Error("Missing update actions");
  const change = (state: ServiceWorkerState) =>
    act(() => {
      worker.state = state;
      worker.dispatchEvent(new Event("statechange"));
    });
  return { button, later, worker, store, reload, dismiss, canReload, render, change };
}

it("does not request an update for an open draft or an unconfirmed save, and lets users defer", () => {
  const { button, later, worker, store, dismiss, render, canReload } = setup();
  render(true);
  expect(button.disabled).toBe(true);
  render(false);
  act(() => setSymbolCount({ active: true }));
  expect(button.disabled).toBe(true);
  act(() => setSymbolCount({ active: false }));
  for (const state of [
    "inactive",
    "saving",
    "failed",
    "conflict",
    "repair-required",
    "unavailable",
  ] as const) {
    act(() => store.set(state));
    expect(button.disabled).toBe(true);
    act(() => button.click());
  }
  act(() => store.set("saved"));
  expect(button.disabled).toBe(false);
  canReload.mockReturnValue(false);
  act(() => button.click());
  act(() => later.click());
  expect(dismiss).toHaveBeenCalledOnce();
  expect(worker.postMessage).not.toHaveBeenCalled();
});

it("only reloads once the requested worker is activated, not on controller change alone", () => {
  const { button, worker, reload, change } = setup();
  act(() => button.click());
  expect(worker.postMessage).toHaveBeenCalledExactlyOnceWith("planispan:update");
  change("activating");
  navigator.serviceWorker.dispatchEvent(new Event("controllerchange"));
  expect(reload).not.toHaveBeenCalled();
  change("activated");
  change("activated");
  expect(reload).toHaveBeenCalledOnce();
});

it("never silently reloads over a new draft or after its completion", () => {
  const { button, worker, reload, change, render } = setup();
  act(() => button.click());
  render(true);
  change("activated");
  render(false);
  expect(reload).not.toHaveBeenCalled();
  act(() => button.click());
  expect(reload).toHaveBeenCalledOnce();
  expect(worker.postMessage).toHaveBeenCalledOnce();
});

it("does not interrupt an inline editor opened during activation", () => {
  const { button, reload, change } = setup();
  act(() => button.click());
  const editor = document.createElement("textarea");
  container.append(editor);
  editor.focus();
  change("activated");
  expect(reload).not.toHaveBeenCalled();
});

it("rechecks the live project even if the prompt still shows saved", () => {
  const { button, canReload, reload, change } = setup();
  act(() => button.click());
  canReload.mockReturnValue(false);
  change("activated");
  expect(reload).not.toHaveBeenCalled();
});

it("allows retry after an unresponsive update and ignores late activation", () => {
  vi.useFakeTimers();
  const { button, reload, change } = setup();
  act(() => button.click());
  act(() => vi.advanceTimersByTime(10000));
  expect(container.textContent).toContain("Couldn’t update");
  expect(button.disabled).toBe(false);
  change("activated");
  expect(reload).not.toHaveBeenCalled();
});

it("recovers from a worker that disappears during handoff", () => {
  const { button, reload, worker } = setup();
  worker.postMessage.mockImplementation(() => {
    throw new Error("Worker gone");
  });
  act(() => button.click());
  expect(container.textContent).toContain("Couldn’t update");
  expect(button.disabled).toBe(false);
  expect(reload).not.toHaveBeenCalled();
});
