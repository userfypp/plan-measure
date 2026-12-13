// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

describe("main entry bootstrap", () => {
  afterEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    vi.doUnmock("react-dom/client");
    vi.doUnmock("./app/App");
    vi.doUnmock("./app/overlayScrollbars");
    vi.doUnmock("./app/scrollHover");
    vi.doUnmock("./utils/inputModality");
    vi.doUnmock("./utils/clickFocus");
    document.body.innerHTML = "";
  });

  it("throws when #root is missing", async () => {
    vi.resetModules();
    document.body.innerHTML = "";
    const createRoot = vi.fn();
    vi.doMock("react-dom/client", () => ({ createRoot }));

    await expect(import("./main")).rejects.toThrow("Application root element was not found.");
    expect(createRoot).not.toHaveBeenCalled();
  });

  it("installs global interaction helpers and renders App into #root", async () => {
    vi.resetModules();
    const rootEl = document.createElement("div");
    rootEl.id = "root";
    document.body.append(rootEl);

    const render = vi.fn();
    const createRoot = vi.fn(() => ({ render }));
    const installOverlayScrollbars = vi.fn();
    const installScrollHover = vi.fn();
    const installInputModality = vi.fn();
    const installClickFocus = vi.fn();
    const App = () => null;

    vi.doMock("react-dom/client", () => ({ createRoot }));
    vi.doMock("./app/App", () => ({ App }));
    vi.doMock("./app/overlayScrollbars", () => ({ installOverlayScrollbars }));
    vi.doMock("./app/scrollHover", () => ({ installScrollHover }));
    vi.doMock("./utils/inputModality", () => ({ installInputModality }));
    vi.doMock("./utils/clickFocus", () => ({ installClickFocus }));

    await import("./main");

    expect(installOverlayScrollbars).toHaveBeenCalledOnce();
    expect(installScrollHover).toHaveBeenCalledOnce();
    expect(installInputModality).toHaveBeenCalledOnce();
    expect(installClickFocus).toHaveBeenCalledOnce();
    expect(createRoot).toHaveBeenCalledWith(rootEl);
    expect(render).toHaveBeenCalledOnce();
  });
});
