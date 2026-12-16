function shouldSkipIdlePreload(): boolean {
  if (typeof navigator === "undefined") return false;
  return Boolean(
    (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData,
  );
}

/** Runs `callback` after the page has loaded, or immediately when `load` already happened. */
export function afterPageLoad(callback: () => void): void {
  if (document.readyState === "complete") callback();
  else window.addEventListener("load", callback, { once: true });
}

/** Downloads `tasks` one by one while the browser is idle; returns a cancel function. */
export function preloadWhenIdle(tasks: readonly (() => Promise<unknown>)[]): () => void {
  if (tasks.length === 0 || shouldSkipIdlePreload()) return () => {};
  let cancelled = false;
  let index = 0;
  let idleHandle: number | null = null;
  let timeoutHandle: number | null = null;

  const clearScheduled = () => {
    if (idleHandle !== null && typeof window.cancelIdleCallback === "function") {
      window.cancelIdleCallback(idleHandle);
      idleHandle = null;
    }
    if (timeoutHandle !== null) {
      window.clearTimeout(timeoutHandle);
      timeoutHandle = null;
    }
  };

  const runNext = async () => {
    if (cancelled || index >= tasks.length) return;
    const task = tasks[index++];
    if (!task) return;
    try {
      await task();
    } catch {
      // A failed preload is retried by the regular on-demand path.
    }
    scheduleNext();
  };

  const scheduleNext = () => {
    if (cancelled || index >= tasks.length) return;
    if (typeof window.requestIdleCallback === "function") {
      idleHandle = window.requestIdleCallback(
        () => {
          idleHandle = null;
          void runNext();
        },
        { timeout: 4000 },
      );
      return;
    }
    timeoutHandle = window.setTimeout(() => {
      timeoutHandle = null;
      void runNext();
    }, 1000);
  };

  scheduleNext();

  return () => {
    cancelled = true;
    clearScheduled();
  };
}
