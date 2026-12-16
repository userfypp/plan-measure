const TAB_WARNING =
  "This project is open in another tab. Edit in only one tab to avoid save conflicts.";

// This lock signals presence only. Autosave still checks the IndexedDB revision on every write.
export function watchProjectTab(
  projectId: string,
  lifetime: AbortSignal,
  warn: (message: string | null) => void,
) {
  if (lifetime.aborted) return;
  const name = `planispan:project:${projectId}`;
  let visit: AbortController | undefined;

  async function enter() {
    if (visit) return;
    visit = new AbortController();
    const { signal } = visit;
    try {
      const locks = navigator.locks;
      if (!locks) return;
      const untilLeave = new Promise<void>((resolve) =>
        signal.addEventListener("abort", () => resolve(), { once: true }),
      );
      await locks.request(name, { ifAvailable: true }, (lock) => {
        if (signal.aborted) return;
        if (lock) return untilLeave;
        warn(TAB_WARNING);
        // Take over when the earlier tab goes away, even if this warning was dismissed.
        return locks.request(name, { signal }, () => {
          if (signal.aborted) return;
          warn(null);
          return untilLeave;
        });
      });
    } catch {
      // Locks may be denied, or a queued request cancelled when switching projects.
      if (!signal.aborted) warn(null);
    }
  }

  function leave() {
    visit?.abort();
    visit = undefined;
    warn(null);
  }

  // A document in the back/forward cache is not an editor until it becomes active again.
  window.addEventListener("pagehide", leave, { signal: lifetime });
  window.addEventListener("pageshow", enter, { signal: lifetime });
  lifetime.addEventListener("abort", leave, { once: true });
  void enter();
}
