import { afterEach, describe, expect, it, vi } from "vitest";
import { createSaveStatusStore, SAVE_STATUS_TEXT, type SaveState } from "./saveStatus";

afterEach(() => {
  vi.useRealTimers();
});

describe("SAVE_STATUS_TEXT", () => {
  it("defines distinct, accurate labels for every SaveState", () => {
    expect(SAVE_STATUS_TEXT).toEqual({
      inactive: "Autosave off",
      saving: "Saving…",
      saved: "Saved on this device",
      failed: "Couldn't save",
      conflict: "Changed in another tab",
      "repair-required": "Autosave paused: repair needed",
      unavailable: "Storage unavailable",
    });
  });
});

describe("createSaveStatusStore", () => {
  it("starts inactive and ignores redundant transitions to the current state", () => {
    const store = createSaveStatusStore();
    expect(store.getSnapshot()).toEqual({
      state: "inactive",
      announcement: "",
      savingStartedAt: null,
    });

    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);
    store.set("inactive");
    expect(listener).not.toHaveBeenCalled();

    store.set("saving");
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    store.set("saved");
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("tracks savingStartedAt across saving and saved, clearing it on other states", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    const store = createSaveStatusStore();

    store.set("saving");
    expect(store.getSnapshot().savingStartedAt).toBe(Date.UTC(2026, 0, 1, 0, 0, 0));

    vi.advanceTimersByTime(250);
    store.set("saved");
    expect(store.getSnapshot().savingStartedAt).toBe(Date.UTC(2026, 0, 1, 0, 0, 0));

    store.set("failed");
    expect(store.getSnapshot().savingStartedAt).toBeNull();
  });

  it.each(["failed", "conflict", "repair-required", "unavailable"] as const satisfies SaveState[])(
    "announces problem state %s, announces recovery on saved, and clears on inactive",
    (problem) => {
      const store = createSaveStatusStore();
      store.set(problem);
      expect(store.getSnapshot().announcement).toBe(SAVE_STATUS_TEXT[problem]);

      store.set("saving");
      expect(store.getSnapshot().announcement).toBe(SAVE_STATUS_TEXT[problem]);

      store.set("saved");
      expect(store.getSnapshot().announcement).toBe("Saving recovered. Saved on this device.");

      store.set("saving");
      store.set("saved");
      expect(store.getSnapshot().announcement).toBe("Saving recovered. Saved on this device.");

      store.set("inactive");
      expect(store.getSnapshot()).toEqual({
        state: "inactive",
        announcement: "",
        savingStartedAt: null,
      });

      // Returning to saved after inactive without a problem does not emit a recovery message.
      store.set("saved");
      expect(store.getSnapshot().announcement).toBe("");
    },
  );
});
