import releases from "virtual:release-notes";
import { Badge, Button, Dialog } from "../components/ui";
import type { ReleaseNote } from "../types/releaseNotes";
import { useAppPreferences } from "../utils/appPreferences";
import { formatSavedDate } from "../utils/dateFormat";
import styles from "./WhatsNew.module.css";

interface WhatsNewListProps {
  releases: readonly ReleaseNote[];
  /** Whether the newest release is one the user has not been shown yet. */
  highlightLatest: boolean;
}

/** The releases as a reading list: the version and its date lead, the entries follow in plain text. */
export function WhatsNewList({ releases, highlightLatest }: WhatsNewListProps) {
  const { dateFormat } = useAppPreferences();
  return (
    <div className={styles.releases}>
      {releases.map((release, index) => (
        <article
          key={release.version}
          className={styles.release}
          aria-labelledby={`release-${release.version}`}
        >
          <header className={styles.releaseHeader}>
            <h3 id={`release-${release.version}`} className={styles.version}>
              {release.version}
            </h3>
            {highlightLatest && index === 0 && <Badge variant="info">New</Badge>}
            <span className={styles.date}>
              {formatSavedDate(new Date(`${release.date}T12:00:00`).getTime(), dateFormat)}
            </span>
            {release.url && (
              <a
                className={styles.link}
                href={release.url}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`Release notes for ${release.version} on GitHub`}
              >
                Release notes
              </a>
            )}
          </header>
          {release.sections.map((section) => (
            <section key={section.title} className={styles.group}>
              <h4 className={styles.groupTitle}>{section.title}</h4>
              <ul className={styles.entries}>
                {section.entries.map((entry) => (
                  <li key={entry}>{entry}</li>
                ))}
              </ul>
            </section>
          ))}
          {release.more > 0 && (
            <p className={styles.more}>
              and {release.more} more {release.more === 1 ? "change" : "changes"}
            </p>
          )}
        </article>
      ))}
    </div>
  );
}

interface WhatsNewDialogProps {
  open: boolean;
  highlightLatest: boolean;
  onClose: () => void;
}

export default function WhatsNewDialog({ open, highlightLatest, onClose }: WhatsNewDialogProps) {
  return (
    <Dialog
      open={open}
      title="What's new"
      onClose={onClose}
      trapFocus
      actions={
        <Button variant="ghost" size="compact" onClick={onClose}>
          Close
        </Button>
      }
    >
      <WhatsNewList releases={releases} highlightLatest={highlightLatest} />
    </Dialog>
  );
}
