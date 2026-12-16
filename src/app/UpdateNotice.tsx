import { useEffect, useEffectEvent, useState, useSyncExternalStore } from "react";
import { Button } from "../components/ui";
import { useSymbolCount } from "../features/symbolCount/symbolCountStore";
import { isBlockingOverlayOpen } from "../utils/shortcuts/dispatcher";
import styles from "./AppShell.module.css";
import type { SaveStatusStore } from "./saveStatus";

interface Props {
  worker: ServiceWorker;
  store: SaveStatusStore;
  projectOpen: boolean;
  blocked: boolean;
  canReload: () => boolean;
  reload: () => void;
  dismiss: () => void;
}

export function UpdateNotice({
  worker,
  store,
  projectOpen,
  blocked,
  canReload,
  reload,
  dismiss,
}: Props) {
  const { state } = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const findingSymbols = useSymbolCount().active;
  const disabled = blocked || findingSymbols || (projectOpen && state !== "saved");
  const safe = () => !disabled && canReload() && !isBlockingOverlayOpen();

  // An edit may have begun, or autosave may have failed, since the user clicked Reload.
  const activated = useEffectEvent(() => {
    if (
      safe() &&
      !document.activeElement?.closest("input, textarea, select, [contenteditable=true]")
    )
      reload();
    else setPending(false);
  });

  useEffect(() => {
    if (!pending) return;
    const controller = new AbortController();
    const { signal } = controller;
    const fail = (message: string) => {
      controller.abort();
      setProblem(message);
      setPending(false);
    };
    const failure = "Couldn’t update. Try again or reopen Planispan.";
    const changed = () => {
      if (worker.state === "activated") {
        controller.abort();
        activated();
      } else if (worker.state === "redundant") fail(failure);
    };
    const timer = window.setTimeout(() => fail(failure), 10000);
    signal.addEventListener("abort", () => window.clearTimeout(timer), { once: true });
    worker.addEventListener("statechange", changed, { signal });
    navigator.serviceWorker.addEventListener(
      "message",
      (event) => {
        if (event.source === worker && event.data === "planispan:other-windows") {
          fail("Close other Planispan tabs and windows, then try again.");
        }
      },
      { signal },
    );
    try {
      if (worker.state === "installed") worker.postMessage("planispan:update");
      else changed();
    } catch {
      fail(failure);
    }
    return () => controller.abort();
  }, [pending, worker]);

  return (
    <div className={styles.updateNotice} role="status">
      <span>
        {pending
          ? "Updating Planispan…"
          : (problem ??
            (disabled
              ? "Update available. Finish your edits and save before reloading."
              : "Update available"))}
      </span>
      <div className={styles.updateActions}>
        <Button
          size="compact"
          variant="ghost"
          disabled={pending || disabled}
          onClick={() => {
            if (!safe()) return;
            setProblem(null);
            setPending(true);
          }}
        >
          Reload
        </Button>
        <Button size="compact" variant="ghost" disabled={pending} onClick={dismiss}>
          Later
        </Button>
      </div>
    </div>
  );
}
