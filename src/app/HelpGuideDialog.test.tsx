/* @vitest-environment jsdom */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import HelpGuideDialog from "./HelpGuideDialog";
import { ThemeProvider } from "./themeState";
import { stubDialogMethods, stubMatchMedia } from "../test/domTestUtils";

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let restoreDialogMethods = () => {};
let play: ReturnType<typeof vi.spyOn>;
let load: ReturnType<typeof vi.spyOn>;

function video(): HTMLVideoElement {
  const element = document.querySelector("video");
  if (!element) throw new Error("Video was not rendered.");
  return element;
}

function buttonByText(text: string): HTMLButtonElement {
  const button = Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find(
    (candidate) => candidate.textContent?.trim() === text,
  );
  if (!button) throw new Error(`Button ${text} was not rendered.`);
  return button;
}

function buttonByLabel(label: string): HTMLButtonElement {
  const button = document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  if (!button) throw new Error(`Button ${label} was not rendered.`);
  return button;
}

function setMediaDuration(seconds: number) {
  Object.defineProperty(video(), "duration", { configurable: true, value: seconds });
}

function render() {
  act(() =>
    root!.render(
      <ThemeProvider>
        <HelpGuideDialog onClose={vi.fn()} />
      </ThemeProvider>,
    ),
  );
}

beforeEach(() => {
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  stubMatchMedia();
  restoreDialogMethods = stubDialogMethods();
  play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
  load = vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => undefined);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root?.unmount());
  restoreDialogMethods();
  container?.remove();
  root = null;
  container = null;
  vi.restoreAllMocks();
});

describe("HelpGuideDialog playback", () => {
  it("defers a step seek until metadata arrives and adopts the real duration", () => {
    render();
    const steps = document.querySelectorAll<HTMLButtonElement>("dialog ol button");

    act(() => steps[2]!.click());
    expect(video().currentTime).toBe(9);
    expect(video().preload).toBe("none");

    setMediaDuration(12.6);
    act(() => video().dispatchEvent(new Event("loadedmetadata")));

    expect(video().currentTime).toBe(9);
    expect(document.querySelector<HTMLInputElement>('input[type="range"]')?.max).toBe("12.6");
    expect(document.querySelector("dialog")?.textContent).toContain("0:09 / 0:12");
  });

  it("switches to Replay at the media duration and restarts from the beginning", () => {
    render();
    setMediaDuration(12.6);
    act(() => video().dispatchEvent(new Event("loadedmetadata")));

    video().currentTime = 12.6;
    act(() => video().dispatchEvent(new Event("timeupdate")));
    expect(buttonByText("Replay")).toBeTruthy();

    act(() => buttonByText("Replay").click());
    expect(video().currentTime).toBe(0);
    expect(play).toHaveBeenCalledOnce();
  });

  it("loads the media before applying a slider seek", () => {
    render();
    const slider = document.querySelector<HTMLInputElement>('input[type="range"]')!;
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(slider, "5");
      slider.dispatchEvent(new Event("input", { bubbles: true }));
    });

    expect(video().preload).toBe("auto");
    expect(load).toHaveBeenCalledOnce();
    expect(video().currentTime).toBe(5);

    setMediaDuration(13);
    act(() => video().dispatchEvent(new Event("loadedmetadata")));
    expect(video().currentTime).toBe(5);
  });

  it("reflects fullscreen state and exits fullscreen instead of closing on Escape", () => {
    const requestFullscreen = vi.fn(() => Promise.resolve());
    const exitFullscreen = vi.fn(() => Promise.resolve());
    Object.defineProperty(document, "fullscreenEnabled", { configurable: true, value: true });
    Object.defineProperty(HTMLElement.prototype, "requestFullscreen", {
      configurable: true,
      value: requestFullscreen,
    });
    Object.defineProperty(document, "exitFullscreen", {
      configurable: true,
      value: exitFullscreen,
    });
    let fullscreenElement: Element | null = null;
    Object.defineProperty(document, "fullscreenElement", {
      configurable: true,
      get: () => fullscreenElement,
    });
    try {
      render();
      const button = buttonByLabel("Enter fullscreen");
      expect(button.getAttribute("aria-pressed")).toBe("false");

      act(() => button.click());
      expect(requestFullscreen).toHaveBeenCalledOnce();

      fullscreenElement = video().closest("div");
      act(() => document.dispatchEvent(new Event("fullscreenchange")));
      expect(buttonByLabel("Exit fullscreen").getAttribute("aria-pressed")).toBe("true");

      act(() =>
        document
          .querySelector("dialog")!
          .dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })),
      );

      expect(exitFullscreen).toHaveBeenCalledOnce();
      expect(document.querySelector("dialog[open]")).not.toBeNull();
    } finally {
      delete (document as { fullscreenEnabled?: boolean }).fullscreenEnabled;
      delete (document as { fullscreenElement?: Element | null }).fullscreenElement;
      delete (document as { exitFullscreen?: () => Promise<void> }).exitFullscreen;
      delete (HTMLElement.prototype as { requestFullscreen?: () => Promise<void> })
        .requestFullscreen;
    }
  });
});
