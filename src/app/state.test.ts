import { describe, expect, it } from "vitest";
import { appReducer, initialAppState } from "./state";

describe("application state reducer", () => {
  it("starts without a visible error", () => {
    expect(initialAppState).toEqual({ error: null, errorNotifications: [], nextNotificationId: 0 });
  });

  it("queues every error, including repeated messages and errors in the same update", () => {
    let state = initialAppState;
    for (const message of ["First", "First", "Second"]) {
      state = appReducer(state, { type: "SET_ERROR", message });
    }
    expect(state.errorNotifications).toEqual([
      { id: 0, message: "First" },
      { id: 1, message: "First" },
      { id: 2, message: "Second" },
    ]);
    const dismissed = appReducer(state, { type: "DISMISS_ERROR", id: 0 });
    expect(dismissed.error).toBe("Second");
    expect(dismissed.errorNotifications.map(({ id }) => id)).toEqual([1, 2]);
  });

  it("keeps queued feedback when another action clears the current command error", () => {
    const state = appReducer(initialAppState, { type: "SET_ERROR", message: "Error" });
    const cleared = appReducer(state, { type: "SET_ERROR", message: null });
    expect(cleared.error).toBeNull();
    expect(cleared.errorNotifications).toEqual([{ id: 0, message: "Error" }]);
    expect(appReducer(cleared, { type: "DISMISS_ERROR", id: 0 }).errorNotifications).toEqual([]);
  });

  it("clears error when dismissing the latest notification and ignores unknown IDs", () => {
    let state = initialAppState;
    for (const message of ["First", "Second"]) {
      state = appReducer(state, { type: "SET_ERROR", message });
    }
    expect(state.error).toBe("Second");

    const unknown = appReducer(state, { type: "DISMISS_ERROR", id: 999 });
    expect(unknown).toEqual(state);

    const dismissedLast = appReducer(state, { type: "DISMISS_ERROR", id: 1 });
    expect(dismissedLast.error).toBeNull();
    expect(dismissedLast.errorNotifications).toEqual([{ id: 0, message: "First" }]);

    const dismissedFirst = appReducer(dismissedLast, { type: "DISMISS_ERROR", id: 0 });
    expect(dismissedFirst.error).toBeNull();
    expect(dismissedFirst.errorNotifications).toEqual([]);
  });

  it("assigns monotonic notification IDs across repeated SET_ERROR calls without dropping queued entries", () => {
    let state = initialAppState;
    for (let i = 0; i < 20; i += 1) {
      state = appReducer(state, { type: "SET_ERROR", message: `Error ${i}` });
    }
    expect(state.nextNotificationId).toBe(20);
    expect(state.errorNotifications).toHaveLength(20);
    expect(state.error).toBe("Error 19");
    expect(state.errorNotifications[0]).toEqual({ id: 0, message: "Error 0" });
    expect(state.errorNotifications[19]).toEqual({ id: 19, message: "Error 19" });
  });
});
