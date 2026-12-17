// @vitest-environment jsdom
import { act, Suspense, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { recoverableLazy } from "./recoverableLazy";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((fulfill) => {
    resolve = fulfill;
  });
  return { promise, resolve };
}

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

it("shows a centered alert without a retry button and keeps surrounding state after a failed import", async () => {
  const load = vi.fn().mockRejectedValue(new Error("Network unavailable"));
  const Module = recoverableLazy(load, "pages");
  function Shell() {
    const [draft, setDraft] = useState("Unsaved project");
    return (
      <>
        <input
          aria-label="Draft"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
        <Suspense fallback={<p>Loading</p>}>
          <Module />
        </Suspense>
      </>
    );
  }
  await act(async () => root.render(<Shell />));
  const input = container.querySelector("input")!;
  expect(input.value).toBe("Unsaved project");
  const alert = container.querySelector('[role="alert"]')!;
  expect(alert.textContent).toContain("Could not open pages");
  expect(alert.textContent).toContain("Reload the page to try again.");
  expect(container.querySelector("button")).toBeNull();
  expect(container.querySelector("input")).toBe(input);
  expect(load).toHaveBeenCalledTimes(1);
});

it("renders the loaded module when the import succeeds", async () => {
  const Module = recoverableLazy(
    () => Promise.resolve({ default: ({ text }: { text: string }) => <p>{text}</p> }),
    "pages",
  );
  await act(async () =>
    root.render(
      <Suspense fallback={null}>
        <Module text="Pages ready" />
      </Suspense>,
    ),
  );
  expect(container.textContent).toContain("Pages ready");
  expect(container.querySelector('[role="alert"]')).toBeNull();
});

it("renders a preloaded module without suspending", async () => {
  const load = vi.fn(() =>
    Promise.resolve({ default: ({ text }: { text: string }) => <p>{text}</p> }),
  );
  const Module = recoverableLazy(load, "pages");
  await Module.preload();
  act(() =>
    root.render(
      <Suspense fallback={<p>Loading</p>}>
        <Module text="Pages ready" />
      </Suspense>,
    ),
  );
  // Rendered in the same commit: no fallback, no throttled Suspense reveal.
  expect(container.textContent).toBe("Pages ready");
  await Module.preload();
  expect(load).toHaveBeenCalledTimes(1);
});

it("keeps a suspended mount on the lazy component once the import resolves", async () => {
  function Counter({ text }: { text: string }) {
    const [count, setCount] = useState(0);
    return <button onClick={() => setCount(count + 1)}>{`${text} ${count}`}</button>;
  }
  let resolve!: (module: { default: typeof Counter }) => void;
  const Module = recoverableLazy(
    () => new Promise<{ default: typeof Counter }>((done) => (resolve = done)),
    "pages",
  );
  act(() =>
    root.render(
      <Suspense fallback={<p>Loading</p>}>
        <Module text="Pages" />
      </Suspense>,
    ),
  );
  expect(container.textContent).toBe("Loading");
  await act(async () => resolve({ default: Counter }));
  act(() => container.querySelector("button")!.click());
  // A re-render after the module resolved must not swap the component type and reset state.
  act(() =>
    root.render(
      <Suspense fallback={<p>Loading</p>}>
        <Module text="Pages" />
      </Suspense>,
    ),
  );
  expect(container.textContent).toBe("Pages 1");
});

it("propagates preload rejection and still renders the error alert if mounted afterward", async () => {
  const load = vi.fn().mockRejectedValue(new Error("Chunk load failed"));
  const Module = recoverableLazy(load, "viewer");
  await expect(Module.preload()).rejects.toThrow("Chunk load failed");

  await act(async () =>
    root.render(
      <Suspense fallback={<p>Loading</p>}>
        <Module />
      </Suspense>,
    ),
  );
  const alert = container.querySelector('[role="alert"]');
  expect(alert?.textContent).toContain("Could not open viewer");
  expect(alert?.textContent).toContain("Reload the page to try again.");
});

it("commits an on-demand dialog directly, sharing an in-flight intent preload", async () => {
  const request = deferred<{ default: typeof Content }>();
  const load = vi.fn(() => request.promise);
  function Content({ text }: { text: string }) {
    const [count, setCount] = useState(0);
    return (
      <button onClick={() => setCount(count + 1)}>
        {text}: {count}
      </button>
    );
  }
  const Dialog = recoverableLazy(load, "dialog", "direct");
  const intent = Dialog.preload();
  function render(text: string) {
    root.render(
      <Suspense fallback={<p>Loading</p>}>
        <Dialog text={text} />
      </Suspense>,
    );
  }
  act(() => render("First"));
  // Null content does not suspend the surrounding tree or commit a fallback.
  expect(container.textContent).toBe("");
  expect(load).toHaveBeenCalledOnce();
  act(() => render("Current"));
  await act(async () => {
    request.resolve({ default: Content });
    await intent;
  });
  const button = container.querySelector("button")!;
  expect(button.textContent).toBe("Current: 0");
  act(() => button.click());
  act(() => render("Later"));
  expect(container.querySelector("button")).toBe(button);
  expect(button.textContent).toBe("Later: 1");
});

it("does not reopen a closed dialog when a prepared module resolves", async () => {
  const request = deferred<{ default: () => React.JSX.Element }>();
  const Dialog = recoverableLazy(() => request.promise, "dialog", "direct");
  act(() => root.render(<Dialog />));
  act(() => root.render(<p>Closed</p>));
  await act(async () => request.resolve({ default: () => <div role="dialog">Ready</div> }));
  expect(container.querySelector('[role="dialog"]')).toBeNull();
  expect(container.textContent).toBe("Closed");
  act(() => root.render(<Dialog />));
  expect(container.querySelector('[role="dialog"]')?.textContent).toBe("Ready");
});

it("retains the page and reports the normal error when a direct import fails", async () => {
  const Dialog = recoverableLazy(
    () => Promise.reject(new Error("network error")),
    "dialog",
    "direct",
  );
  act(() => root.render(<input aria-label="Draft" defaultValue="Keep" />));
  const input = container.querySelector("input");
  await act(async () =>
    root.render(
      <>
        <input aria-label="Draft" defaultValue="Keep" />
        <Dialog />
      </>,
    ),
  );
  expect(container.querySelector("input")).toBe(input);
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("Could not open dialog");
});

it("keeps the existing loading UI visible until a direct module is ready", async () => {
  const request = deferred<{ default: () => React.JSX.Element }>();
  const Pages = recoverableLazy(
    () => request.promise,
    "pages",
    () => <p role="status">Loading pages</p>,
  );
  act(() => root.render(<Pages />));
  expect(container.querySelector('[role="status"]')?.textContent).toBe("Loading pages");
  await act(async () => request.resolve({ default: () => <button>Page 1</button> }));
  expect(container.querySelector('[role="status"]')).toBeNull();
  expect(container.querySelector("button")?.textContent).toBe("Page 1");
});
