import { Suspense, useEffect, useState } from "react";
import latestRelease from "virtual:latest-release";
import { Badge, Button } from "../components/ui";
import { preloadWhenIdle } from "./idlePreload";
import { recoverableLazy } from "./recoverableLazy";
import { retryableImport } from "./retryableImport";
import { readSeenRelease, writeSeenRelease } from "./whatsNewSeen";
import styles from "./EmptyWorkspaceState.module.css";

const LazyWhatsNewDialog = recoverableLazy(
  retryableImport(() => import("./WhatsNewDialog")),
  "What's new",
);

/**
 * The start screen's "What's new" button renders immediately using only the newest release version;
 * the changelog dialog itself stays in a lazy chunk preloaded while idle.
 */
export default function WhatsNew() {
  const [unseen, setUnseen] = useState(
    () => latestRelease !== null && readSeenRelease() !== latestRelease,
  );
  const [open, setOpen] = useState(false);
  const [hasOpened, setHasOpened] = useState(false);
  // Fixed while the dialog is open, so its badge does not vanish the moment it is read.
  const [highlightLatest, setHighlightLatest] = useState(false);

  useEffect(() => {
    if (latestRelease === null) return;
    return preloadWhenIdle([() => LazyWhatsNewDialog.preload()]);
  }, []);

  if (latestRelease === null) return null;
  const currentRelease = latestRelease;

  return (
    <>
      <Button
        variant="ghost"
        size="compact"
        className={styles.whatsNewTrigger}
        aria-haspopup="dialog"
        onPointerEnter={() => LazyWhatsNewDialog.preload()}
        onFocus={() => LazyWhatsNewDialog.preload()}
        onClick={() => {
          setHighlightLatest(unseen);
          setHasOpened(true);
          setOpen(true);
          writeSeenRelease(currentRelease);
          setUnseen(false);
        }}
      >
        What&apos;s new
        {unseen && (
          <Badge variant="info" className={styles.whatsNewBadge}>
            New
          </Badge>
        )}
      </Button>
      {hasOpened && (
        <Suspense fallback={null}>
          <LazyWhatsNewDialog
            open={open}
            highlightLatest={highlightLatest}
            onClose={() => setOpen(false)}
          />
        </Suspense>
      )}
    </>
  );
}
