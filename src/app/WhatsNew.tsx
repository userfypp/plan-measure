import { Suspense, useState } from "react";
import latestRelease from "virtual:latest-release";
import { Badge, Button } from "../components/ui";
import { recoverableLazy } from "./recoverableLazy";
import { retryableImport } from "./retryableImport";
import { readSeenRelease, writeSeenRelease } from "./whatsNewSeen";
import styles from "./EmptyWorkspaceState.module.css";

const LazyWhatsNewDialog = recoverableLazy(
  retryableImport(() => import("./WhatsNewDialog")),
  "What's new",
  "direct",
);

const prepareWhatsNew = () => LazyWhatsNewDialog.preload().catch(() => undefined);

/** The changelog stays lazy and can begin loading when the trigger is approached. */
export default function WhatsNew() {
  const [unseen, setUnseen] = useState(
    () => latestRelease !== null && readSeenRelease() !== latestRelease,
  );
  const [open, setOpen] = useState(false);
  const [hasOpened, setHasOpened] = useState(false);
  // Fixed while the dialog is open, so its badge does not vanish the moment it is read.
  const [highlightLatest, setHighlightLatest] = useState(false);

  if (latestRelease === null) return null;
  const currentRelease = latestRelease;

  return (
    <>
      <Button
        variant="ghost"
        size="compact"
        className={styles.whatsNewTrigger}
        aria-haspopup="dialog"
        onPointerEnter={prepareWhatsNew}
        onFocus={prepareWhatsNew}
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
