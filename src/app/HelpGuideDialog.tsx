import { useEffect, useId, useState, useRef } from "react";
import {
  Button,
  CollapseIcon,
  Dialog,
  ExpandIcon,
  IconButton,
  ScaleCheckIcon,
  Select,
} from "../components/ui";
import { requestSettingsDialog } from "./settingsDialogRequest";
import { preloadSettingsDialog } from "./SettingsButton";
import { useTheme } from "./themeState";
import styles from "./HelpGuideDialog.module.css";

const topics = [
  {
    id: "scale",
    label: "Scale",
    icon: <ScaleCheckIcon />,
    title: "Set a drawing scale",
    duration: 13,
    steps: [
      [0, "Find the printed ratio", "Open a PDF. On this floor plan the drawing title says 1:50."],
      [3, "Match the drawing", "In Scales, click Add scale and choose 1:50 under Standard ratios."],
      [
        9,
        "Check the active scale",
        "Look for Active beside the new scale. Measurements on this sheet will use it.",
      ],
    ],
    tip: "No printed scale? Choose Uniform and mark both ends of a known distance. Enter its real length.",
  },
  {
    id: "measure",
    label: "Measure",
    icon: (
      <svg viewBox="0 0 20 20">
        <path d="M7 4h6M16 7v6M13 16H7M4 13V7M2.5 2.5h3v3h-3zM14.5 2.5h3v3h-3zM14.5 14.5h3v3h-3zM2.5 14.5h3v3h-3z" />
      </svg>
    ),
    title: "Measure a room",
    duration: 11,
    steps: [
      [
        0,
        "Choose Rectangle",
        "With the scale active, select the rectangle tool to the left of the plan.",
      ],
      [
        3,
        "Mark the inside corners",
        "Click the top left corner, then the opposite corner. Follow the inside edges of the walls.",
      ],
      [
        8,
        "Read the label",
        "This room has a perimeter (P) of 19.63 m and an area (A) of 21.34 m².",
      ],
    ],
    tip: "For an irregular room, use Polygon. Click each corner, then click the first point to close the shape.",
  },
  {
    id: "takeoff",
    label: "Takeoff",
    icon: (
      <svg viewBox="0 0 20 20">
        <path d="M3 16.5h14M4 13V9h2v4zM9 13V3h2v10zM14 13V6h2v7z" />
      </svg>
    ),
    title: "Trace a project total",
    duration: 13,
    steps: [
      [0, "Open Takeoff", "Click Try a sample. From the menu above the scales, choose Takeoff."],
      [
        4,
        "Review quantities",
        "Check the totals across all sheets. Choose Open full workspace to see the breakdown by classification.",
      ],
      [
        8,
        "Expand Living",
        "Under House, expand the Living row to see which measurements contribute to its totals.",
      ],
    ],
    tip: "A hidden measurement still counts. Check Unclassified for measurements that need a group.",
  },
  {
    id: "rates",
    label: "Rates",
    icon: (
      <svg viewBox="0 0 20 20">
        <rect x="4" y="2.5" width="12" height="15" rx="1.5" />
        <path d="M7 6h6M7 10h.1M10 10h.1M13 10h.1M7 13.5h.1M10 13.5h.1M13 13.5h.1" />
      </svg>
    ),
    title: "Price a floor finish",
    duration: 17,
    steps: [
      [
        0,
        "Pick a group",
        "In Takeoff, click Manage beside Classifications. Choose Set rates on the Living row.",
      ],
      [
        5,
        "Set a unit price",
        "Enter 25, keep m² and Area, then choose Euro (EUR) for the project currency.",
      ],
      [
        11,
        "Save the rate",
        "Click Save. The Living row now shows 25.00 EUR/m². Its cost updates as the area changes.",
      ],
    ],
    tip: "To include another room, select its measurement and assign Living under House in Details.",
  },
  {
    id: "compare",
    label: "Compare",
    icon: (
      <svg viewBox="0 0 20 20">
        <rect x="2.5" y="2.5" width="10" height="10" rx="1" />
        <rect x="7.5" y="7.5" width="10" height="10" rx="1" />
      </svg>
    ),
    title: "Spot a revision",
    duration: 12,
    steps: [
      [
        0,
        "Start with the latest plan",
        "Open the sheet you want to check. Click View in the bottom toolbar.",
      ],
      [
        3,
        "Load the earlier revision",
        "Choose Compare with another PDF and open the older file. Match the sheet in the page menu.",
      ],
      [
        6,
        "Read the changes",
        "Removed marks the old study walls in red. Added marks new lines in green. Unchanged lines are grey.",
      ],
    ],
    tip: "If the plans are offset, choose Align. Pick the same corner on the earlier plan and then on the current one.",
  },
  {
    id: "export",
    label: "Export",
    icon: (
      <svg viewBox="0 0 20 20">
        <path d="M10 2.5v10M6 8.5l4 4 4-4M3 12v4.5h14V12" />
      </svg>
    ),
    title: "Share a takeoff",
    duration: 13,
    steps: [
      [
        0,
        "Choose a format",
        "Click Export. Keep CSV and Measurements to get one row per measurement.",
      ],
      [
        5,
        "Include a summary",
        "Under Takeoff summaries, select Project totals. This adds a second CSV with the overall quantities.",
      ],
      [
        9,
        "Download both files",
        "Click Export ZIP. Unzip the download to open the two tables in a spreadsheet.",
      ],
    ],
    tip: "Choose Annotated PDF to share the marked plan. For an editable copy, export a project backup from the save menu.",
  },
] as const;

type Topic = (typeof topics)[number];
const timestamp = (seconds: number) =>
  Math.floor(seconds / 60) + ":" + String(Math.floor(seconds % 60)).padStart(2, "0");

function Lesson({ topic, clip }: { topic: Topic; clip: string }) {
  const video = useRef<HTMLVideoElement>(null);
  const player = useRef<HTMLDivElement>(null);
  const pendingSeek = useRef<number | null>(null);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState<number>(topic.duration);
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const finished = time >= duration;
  const active = topic.steps.filter(([start]) => time >= start).length - 1;
  const action = playing && !finished ? "Pause" : finished ? "Replay" : "Play";

  useEffect(() => {
    const onChange = () => setFullscreen(document.fullscreenElement === player.current);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  function play(start?: number) {
    const node = video.current;
    if (!node) return;
    if (start === undefined && !node.paused && !finished) {
      node.pause();
      return;
    }
    if (start === undefined && (node.ended || finished)) start = 0;
    const reloading = failed;
    if (reloading) {
      setFailed(false);
      node.load();
    }
    if (start !== undefined) {
      setTime(start);
      pendingSeek.current = start;
      // Ignored before metadata arrives; onLoadedMetadata applies it again.
      node.currentTime = start;
      if (node.readyState > 0) pendingSeek.current = null;
      else if (!reloading) node.load();
    }
    void node.play().catch((error: Error) => {
      if (error.name !== "AbortError") setFailed(true);
    });
  }

  function seek(next: number) {
    setTime(next);
    const node = video.current;
    if (!node) return;
    pendingSeek.current = next;
    node.currentTime = next;
    if (node.readyState > 0) {
      pendingSeek.current = null;
    } else if (node.preload !== "auto" || failed) {
      node.preload = "auto";
      node.load();
    }
  }

  return (
    <>
      <div ref={player} className={styles.player}>
        <button
          type="button"
          className={styles.screen}
          aria-label={action + " " + topic.label}
          tabIndex={-1}
          onClick={() => play()}
        >
          <video
            ref={video}
            aria-label={topic.title}
            playsInline
            muted
            preload="none"
            poster={new URL(`../../assets/guide/${clip}.jpg`, import.meta.url).href}
            src={new URL(`../../assets/guide/${clip}.mp4`, import.meta.url).href}
            onError={() => setFailed(true)}
            onLoadedMetadata={(event) => {
              const node = event.currentTarget;
              setFailed(false);
              setDuration(
                Number.isFinite(node.duration) && node.duration > 0
                  ? node.duration
                  : topic.duration,
              );
              const seek = pendingSeek.current;
              if (seek !== null) {
                pendingSeek.current = null;
                node.currentTime = seek;
                setTime(seek);
              }
            }}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onEnded={(event) => {
              setPlaying(false);
              setTime(event.currentTarget.duration || duration);
            }}
            onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
          />
        </button>
        <div className={styles.controls}>
          <Button size="compact" variant="ghost" onClick={() => play()}>
            <span className={styles.playback}>
              <svg viewBox="0 0 20 20" aria-hidden="true">
                {action === "Replay" ? (
                  <path
                    d="M4 4v5h5M4 9a6.5 6.5 0 1 1 1.4 5"
                    fill="none"
                    stroke="currentColor"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                ) : (
                  <path
                    fill="currentColor"
                    d={playing ? "M5 4h3v12H5zM12 4h3v12h-3z" : "M5 3l11 7-11 7z"}
                  />
                )}
              </svg>
              {action}
            </span>
          </Button>
          <input
            type="range"
            min="0"
            max={duration}
            step="0.1"
            value={time}
            aria-label="Video position"
            aria-valuetext={timestamp(time)}
            onChange={(e) => seek(e.target.valueAsNumber)}
          />
          <span>
            {timestamp(time)} / {timestamp(duration)}
          </span>
          {document.fullscreenEnabled && (
            <IconButton
              quiet
              aria-label={fullscreen ? "Exit fullscreen" : "Enter fullscreen"}
              tooltip={fullscreen ? "Exit fullscreen" : "Enter fullscreen"}
              pressed={fullscreen}
              icon={fullscreen ? <CollapseIcon /> : <ExpandIcon />}
              onClick={() => {
                void (
                  document.fullscreenElement
                    ? document.exitFullscreen()
                    : player.current?.requestFullscreen()
                )?.catch(() => undefined);
              }}
            />
          )}
        </div>
        {failed && (
          <p role="status">Video unavailable. Follow the steps or try again when connected.</p>
        )}
      </div>
      <div className={styles.instructions}>
        <h3>{topic.title}</h3>
        <ol>
          {topic.steps.map(([start, title, text], i) => (
            <li key={start}>
              <button
                type="button"
                aria-current={active === i ? "step" : undefined}
                onClick={() => play(start)}
              >
                <span className={styles.number}>{i + 1}</span>
                <strong>{title}</strong>
                <span className={styles.time}>{timestamp(start)}</span>
                <span className={styles.detail}>{text}</span>
              </button>
            </li>
          ))}
        </ol>
        <p>{topic.tip}</p>
      </div>
    </>
  );
}

export default function HelpGuideDialog({ onClose }: { onClose: () => void }) {
  const { resolvedTheme } = useTheme();
  const [index, setIndex] = useState(0);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const id = useId();
  const topic = topics[index]!;
  const clip = topic.id + "-" + resolvedTheme;
  return (
    <Dialog
      open
      size="large"
      title="Help & getting started"
      className={styles.dialog}
      bodyClassName={styles.body}
      onClose={() => {
        if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
        else onClose();
      }}
      actions={
        <>
          <a
            className={styles.link}
            href="https://github.com/planispan/planispan/blob/main/docs/user-guide.md"
            target="_blank"
            rel="noopener noreferrer"
          >
            User guide
          </a>
          <a
            className={styles.link}
            href="https://github.com/planispan/planispan/discussions/1"
            target="_blank"
            rel="noopener noreferrer"
          >
            Feedback
          </a>
          <Button
            size="compact"
            variant="ghost"
            onPointerEnter={preloadSettingsDialog}
            onFocus={preloadSettingsDialog}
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
        {topics.map(({ label, icon }, i) => (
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
            <span className={styles.tabContent}>
              <span aria-hidden="true">{icon}</span>
              {label}
            </span>
          </button>
        ))}
      </div>
      <Select
        className={styles.mobile}
        label="Guide topic"
        value={String(index)}
        options={topics.map(({ label }, i) => ({ label, value: String(i) }))}
        onChange={(value) => setIndex(Number(value))}
      />
      <div id={id} role="tabpanel" aria-labelledby={id + index} className={styles.panel}>
        <Lesson key={clip} topic={topic} clip={clip} />
      </div>
    </Dialog>
  );
}
