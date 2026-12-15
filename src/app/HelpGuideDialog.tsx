import { useId, useState, useRef } from "react";
import { Button, Dialog } from "../components/ui";
import { requestSettingsDialog } from "./settingsDialogRequest";
import styles from "./HelpGuideDialog.module.css";

const topics = [
  {
    id: "scale",
    label: "Scale",
    title: "Set the scale",
    steps: [
      <>Open a PDF and find the printed scale on your sheet.</>,
      <>
        In <strong>Scales</strong>, choose <strong>Add scale</strong> and select the ratio. This
        plan uses 1:50.
      </>,
      <>
        No printed ratio? Choose <strong>Uniform</strong>, mark a known distance and enter its real
        length.
      </>,
    ],
    tip: "Try a sample opens a calibrated plan. For scans stretched in one direction, use separate X/Y references.",
  },
  {
    id: "measure",
    label: "Measure",
    title: "Measure a room",
    steps: [
      <>
        Select <strong>Rectangle</strong> on the left of the plan.
      </>,
      <>Click two opposite inside corners. The label shows perimeter (P) and area (A).</>,
      <>
        For irregular rooms, use <strong>Polygon</strong>. Select the result and add a cutout to
        subtract an opening.
      </>,
    ],
    tip: "Turn on Snap for precise points on vector plans. Use Count for fixtures or Find similar for repeated symbols.",
  },
  {
    id: "rates",
    label: "Takeoff",
    title: "Price a group of rooms",
    steps: [
      <>
        Open <strong>Takeoff</strong> from the panel menu. Check totals across all sheets.
      </>,
      <>
        Choose <strong>Manage</strong> beside Classifications. Group rooms by use or trade and
        assign each measurement in Details.
      </>,
      <>
        Select <strong>Set rates</strong> beside a value. Choose Area and enter a price per square
        metre.
      </>,
    ],
    tip: "Hidden measurements still count. Check the breakdown before sharing your estimate.",
  },
  {
    id: "compare",
    label: "Compare",
    title: "Check a revision",
    steps: [
      <>
        Choose <strong>View → Compare with another PDF</strong> and open the earlier plan.
      </>,
      <>
        Match the page. <strong>Added</strong> marks new lines and <strong>Removed</strong> marks
        lines found only in the other plan.
      </>,
      <>
        If the drawings are offset, choose <strong>Align</strong>. Pick the same corner on the other
        plan, then on this one.
      </>,
    ],
    tip: "Compare leaves your measurements on the current plan. Press Escape to return to drawing.",
  },
  {
    id: "export",
    label: "Export",
    title: "Share the results",
    steps: [
      <>
        Open <strong>Export</strong>. Choose CSV, XLSX or ODS for spreadsheets, or JSON for
        geometry.
      </>,
      <>
        Select columns and include <strong>Project totals</strong> for a summary. Multiple CSV files
        arrive in a ZIP.
      </>,
      <>
        Choose <strong>Annotated PDF</strong> to share a drawing with its visible measurements.
      </>,
    ],
    tip: "To keep editing elsewhere, use the save status menu to export a .planispan backup with the original PDF.",
  },
];

export default function HelpGuideDialog({ onClose }: { onClose: () => void }) {
  const [index, setIndex] = useState(0);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const id = useId();
  const topic = topics[index]!;
  return (
    <Dialog
      open
      size="large"
      title="Help & getting started"
      className={styles.dialog}
      bodyClassName={styles.body}
      onClose={onClose}
      actions={
        <>
          <a
            className={styles.link}
            href="https://github.com/planispan/planispan/blob/main/docs/user-guide.md"
            target="_blank"
            rel="noopener noreferrer"
          >
            User guide ↗
          </a>
          <a
            className={styles.link}
            href="https://github.com/planispan/planispan/discussions/1"
            target="_blank"
            rel="noopener noreferrer"
          >
            Feedback ↗
          </a>
          <Button
            size="compact"
            variant="ghost"
            onClick={() => {
              onClose();
              requestSettingsDialog("shortcuts");
            }}
          >
            Keyboard shortcuts
          </Button>
          <Button size="compact" onClick={onClose}>
            Done
          </Button>
        </>
      }
    >
      <div
        role="tablist"
        aria-label="Guide topics"
        className={styles.tabs}
        onKeyDown={(event) => {
          const last = topics.length - 1;
          const next =
            event.key === "ArrowRight"
              ? (index + 1) % topics.length
              : event.key === "ArrowLeft"
                ? (index + last) % topics.length
                : event.key === "Home"
                  ? 0
                  : event.key === "End"
                    ? last
                    : null;
          if (next === null) return;
          event.preventDefault();
          event.stopPropagation();
          setIndex(next);
          tabs.current[next]?.focus();
        }}
      >
        {topics.map(({ label }, i) => (
          <button
            type="button"
            ref={(el) => {
              tabs.current[i] = el;
            }}
            role="tab"
            id={id + i}
            key={label}
            aria-controls={id}
            aria-selected={index === i}
            tabIndex={index === i ? 0 : -1}
            onClick={() => setIndex(i)}
          >
            {label}
          </button>
        ))}
      </div>
      <div id={id} role="tabpanel" aria-labelledby={id + index} className={styles.panel}>
        <video
          key={topic.id}
          aria-label={topic.title}
          controls
          muted
          playsInline
          preload="metadata"
          poster={new URL(`../../assets/guide/${topic.id}.jpg`, import.meta.url).href}
          src={new URL(`../../assets/guide/${topic.id}.mp4`, import.meta.url).href}
        />
        <div>
          <h2>{topic.title}</h2>
          <ol>
            {topic.steps.map((step, i) => (
              <li key={i}>{step}</li>
            ))}
          </ol>
          <p>{topic.tip}</p>
        </div>
      </div>
    </Dialog>
  );
}
