// @vitest-environment jsdom
import {
  container,
  currentSession,
  buttonByText,
  renderApp,
  twoPageSession,
} from "./appInteractionHarness";
import { act } from "react";
import { describe, expect, it } from "vitest";

describe("App page navigation", () => {
  it("preserves pending drawing work when a measurement on another page is selected", async () => {
    await renderApp(twoPageSession());
    act(() => buttonByText("Start pending drawing").click());

    expect(container?.querySelector('[data-testid="pending-draft"]')?.textContent).toBe("path:1");
    act(() => buttonByText("Select page 2 measurement").click());

    expect(currentSession().currentPage).toBe(1);
    expect(container?.querySelector('[data-testid="pending-draft"]')?.textContent).toBe("path:1");
    expect(container?.querySelector('[role="alert"]')?.textContent).toBe(
      "Finish or cancel the current measurement or scale workflow before switching pages.",
    );
  });
});
