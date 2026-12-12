import { useEffect, useState } from "react";
import { setAppPreference, type AppPreferences } from "../../utils/appPreferences";
import type { RecoveredPlanStartupWorkspace } from "../recoveredPlanStartupPreference";
import type { ThemePreference } from "../themeState";
import styles from "../SettingsDialog.module.css";
import { Row, SelectRow, SwitchRow } from "./settingsControls";

const THEME_OPTIONS: Array<{ value: ThemePreference; label: string }> = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

const DATE_FORMAT_OPTIONS = [
  { value: "short", label: "Short" },
  { value: "medium", label: "Medium" },
  { value: "with-time", label: "With time" },
] as const;

const DEFAULT_ZOOM_OPTIONS = [
  { value: "fit-page", label: "Fit page" },
  { value: "fit-width", label: "Fit width" },
  { value: "actual", label: "100%" },
] as const;

const ZOOM_STEP_OPTIONS = [
  { value: "fine", label: "Fine" },
  { value: "normal", label: "Normal" },
  { value: "coarse", label: "Coarse" },
] as const;

const WHEEL_BEHAVIOR_OPTIONS = [
  { value: "zoom", label: "Zoom" },
  { value: "pan", label: "Scroll" },
] as const;

const RECOVERED_PLAN_STARTUP_OPTIONS: Array<{
  value: RecoveredPlanStartupWorkspace;
  label: string;
}> = [
  { value: "scales", label: "Scales" },
  { value: "measurements", label: "Measurements" },
  { value: "takeoff", label: "Takeoff" },
];

const PROJECTS_SHOWN_OPTIONS = [
  { value: "10", label: "10" },
  { value: "25", label: "25" },
  { value: "all", label: "All" },
] as const;

const TEXT_SIZE_OPTIONS = [
  { value: "100", label: "100%" },
  { value: "110", label: "110%" },
  { value: "125", label: "125%" },
] as const;

const FOCUS_RING_OPTIONS = [
  { value: "normal", label: "Normal" },
  { value: "thick", label: "Thick" },
] as const;

const TOOLTIP_DELAY_OPTIONS = [
  { value: "instant", label: "Instant" },
  { value: "fast", label: "Fast" },
  { value: "normal", label: "Normal" },
  { value: "slow", label: "Slow" },
] as const;

const MOTION_OPTIONS = [
  { value: "system", label: "Follow system" },
  { value: "reduce", label: "Always reduce" },
] as const;

const AFTER_FINISHING_OPTIONS = [
  { value: "keep", label: "Keep tool" },
  { value: "select", label: "Select" },
] as const;

const SENSITIVITY_OPTIONS = [
  { value: "low", label: "Low" },
  { value: "normal", label: "Normal" },
  { value: "high", label: "High" },
] as const;

const DUPLICATE_OFFSET_OPTIONS = [
  { value: "small", label: "Small" },
  { value: "normal", label: "Normal" },
  { value: "large", label: "Large" },
] as const;

const SIMILAR_MATCH_OPTIONS = [
  { value: "exact", label: "Exact" },
  { value: "high", label: "High" },
  { value: "balanced", label: "Balanced" },
  { value: "loose", label: "Loose" },
] as const;

const LINE_THICKNESS_OPTIONS = [
  { value: "thin", label: "Thin" },
  { value: "normal", label: "Normal" },
  { value: "thick", label: "Thick" },
] as const;

const FILL_OPACITY_OPTIONS = [
  { value: "light", label: "Light" },
  { value: "normal", label: "Normal" },
  { value: "strong", label: "Strong" },
] as const;

const LABEL_SIZE_OPTIONS = [
  { value: "small", label: "Small" },
  { value: "normal", label: "Normal" },
  { value: "large", label: "Large" },
] as const;

const LABEL_BACKGROUND_OPTIONS = [
  { value: "solid", label: "Solid" },
  { value: "translucent", label: "Translucent" },
  { value: "none", label: "None" },
] as const;

const LABEL_TEXT_COLOR_OPTIONS = [
  { value: "auto", label: "Auto" },
  { value: "black", label: "Black" },
  { value: "white", label: "White" },
  { value: "blue", label: "Blue" },
  { value: "red", label: "Red" },
] as const;

const PAGE_GRID_OPTIONS = [
  { value: "off", label: "Off" },
  { value: "fine", label: "Fine" },
  { value: "coarse", label: "Coarse" },
] as const;

const MAX_ZOOM_OPTIONS = [
  { value: "4", label: "4×" },
  { value: "8", label: "8×" },
  { value: "16", label: "16×" },
] as const;

const RENDER_DELAY_OPTIONS = [
  { value: "50", label: "50 ms" },
  { value: "90", label: "90 ms" },
  { value: "150", label: "150 ms" },
  { value: "250", label: "250 ms" },
] as const;

const RENDER_QUALITY_OPTIONS = [
  { value: "fast", label: "Fast" },
  { value: "balanced", label: "Balanced" },
  { value: "sharp", label: "Sharp" },
] as const;

const RASTER_CACHE_OPTIONS = [
  { value: "small", label: "Small" },
  { value: "normal", label: "Normal" },
  { value: "large", label: "Large" },
] as const;

const UNDO_DEPTH_OPTIONS = [
  { value: "50", label: "50 steps" },
  { value: "100", label: "100 steps" },
  { value: "200", label: "200 steps" },
  { value: "500", label: "500 steps" },
] as const;

const HIT_TOLERANCE_OPTIONS = [
  { value: "tight", label: "Tight" },
  { value: "normal", label: "Normal" },
  { value: "wide", label: "Wide" },
] as const;

const AUTOSAVE_DELAY_OPTIONS = [
  { value: "300", label: "0.3 s" },
  { value: "1000", label: "1 s" },
  { value: "3000", label: "3 s" },
  { value: "10000", label: "10 s" },
] as const;

const BYTES_PER_MIB = 1024 * 1024;

function set<K extends keyof AppPreferences>(key: K) {
  return (value: AppPreferences[K]) => setAppPreference(key, value);
}

/** Read-only browser storage estimate; falls back to a note when the API is missing or fails. */
function StorageUsageRow() {
  const [text, setText] = useState("Checking…");
  useEffect(() => {
    let cancelled = false;
    const unavailable = () => {
      if (!cancelled) setText("Not available in this browser");
    };
    const estimate = typeof navigator === "undefined" ? undefined : navigator.storage?.estimate;
    if (typeof estimate !== "function") {
      unavailable();
      return;
    }
    void estimate
      .call(navigator.storage)
      .then(({ usage, quota }) => {
        if (cancelled) return;
        if (typeof usage !== "number" || typeof quota !== "number" || quota <= 0) {
          unavailable();
          return;
        }
        setText(
          `Using ${(usage / BYTES_PER_MIB).toFixed(1)} MiB of ${Math.round(quota / BYTES_PER_MIB)} MiB`,
        );
      })
      .catch(unavailable);
    return () => {
      cancelled = true;
    };
  }, []);
  return (
    <Row label="Storage used">
      {({ controlId, labelId }) => (
        <output id={controlId} aria-labelledby={labelId} className={styles.storageUsage}>
          {text}
        </output>
      )}
    </Row>
  );
}

export function InterfaceSettingsSection({
  preferences,
  themePreference,
  onThemePreferenceChange,
  keyboardAuthoringEnabled,
  onKeyboardAuthoringEnabledChange,
  recoveredPlanStartupWorkspace,
  onRecoveredPlanStartupWorkspaceChange,
}: {
  preferences: AppPreferences;
  themePreference: ThemePreference;
  onThemePreferenceChange: (preference: ThemePreference) => void;
  keyboardAuthoringEnabled: boolean;
  onKeyboardAuthoringEnabledChange?: (enabled: boolean) => void;
  recoveredPlanStartupWorkspace: RecoveredPlanStartupWorkspace;
  onRecoveredPlanStartupWorkspaceChange?: (workspace: RecoveredPlanStartupWorkspace) => void;
}) {
  return (
    <div className={styles.settingList}>
      <SelectRow<ThemePreference>
        label="Appearance"
        value={themePreference}
        options={THEME_OPTIONS}
        onChange={onThemePreferenceChange}
      />
      <SelectRow
        label="Date format"
        value={preferences.dateFormat}
        options={DATE_FORMAT_OPTIONS}
        onChange={set("dateFormat")}
      />
      <SwitchRow
        label="Wider sidebar"
        checked={preferences.widerSidebar}
        onChange={set("widerSidebar")}
      />
      <SelectRow
        label="Default zoom"
        value={preferences.defaultZoom}
        options={DEFAULT_ZOOM_OPTIONS}
        onChange={set("defaultZoom")}
      />
      <SelectRow
        label="Zoom step"
        value={preferences.zoomStep}
        options={ZOOM_STEP_OPTIONS}
        onChange={set("zoomStep")}
      />
      <SelectRow
        label="Mouse wheel"
        value={preferences.wheelBehavior}
        options={WHEEL_BEHAVIOR_OPTIONS}
        onChange={set("wheelBehavior")}
      />
      <SwitchRow
        label="Right-click context menu"
        checked={preferences.viewerContextMenu}
        onChange={set("viewerContextMenu")}
      />
      {onKeyboardAuthoringEnabledChange && (
        <SwitchRow
          label="Keyboard drawing and editing"
          help="Use arrows to move a cursor, Space to place points and E to edit measurements."
          checked={keyboardAuthoringEnabled}
          onChange={onKeyboardAuthoringEnabledChange}
        />
      )}
      {onRecoveredPlanStartupWorkspaceChange && (
        <SelectRow<RecoveredPlanStartupWorkspace>
          label="Recovered plan workspace"
          help="Workspace shown after restoring a saved plan."
          value={recoveredPlanStartupWorkspace}
          options={RECOVERED_PLAN_STARTUP_OPTIONS}
          onChange={onRecoveredPlanStartupWorkspaceChange}
        />
      )}
      <SelectRow
        label="Saved projects shown"
        value={preferences.projectsShown}
        options={PROJECTS_SHOWN_OPTIONS}
        onChange={set("projectsShown")}
      />
    </div>
  );
}

export function AccessibilitySettingsSection({ preferences }: { preferences: AppPreferences }) {
  return (
    <div className={styles.settingList}>
      <SelectRow
        label="Text size"
        value={preferences.textSize}
        options={TEXT_SIZE_OPTIONS}
        onChange={set("textSize")}
      />
      <SwitchRow
        label="High contrast"
        checked={preferences.contrast === "more"}
        onChange={(enabled) => setAppPreference("contrast", enabled ? "more" : "normal")}
      />
      <SelectRow
        label="Focus ring"
        value={preferences.focusRing}
        options={FOCUS_RING_OPTIONS}
        onChange={set("focusRing")}
      />
      <SwitchRow
        label="Larger touch targets"
        checked={preferences.largeTargets}
        onChange={set("largeTargets")}
      />
      <SwitchRow label="Show tooltips" checked={preferences.tooltips} onChange={set("tooltips")} />
      <SelectRow
        label="Tooltip delay"
        value={preferences.tooltipDelay}
        options={TOOLTIP_DELAY_OPTIONS}
        onChange={set("tooltipDelay")}
        disabled={!preferences.tooltips}
      />
      <SelectRow
        label="Reduce motion"
        value={preferences.motion}
        options={MOTION_OPTIONS}
        onChange={set("motion")}
      />
    </div>
  );
}

export function DrawingSettingsSection({ preferences }: { preferences: AppPreferences }) {
  return (
    <div className={styles.settingList}>
      <SwitchRow
        label="Snap on by default"
        help="Starts every session with snapping to existing points and edges enabled."
        checked={preferences.snapDefault}
        onChange={set("snapDefault")}
      />
      <SwitchRow
        label="Snap to plan geometry"
        help="When Snap is on, also snap to vector line endpoints, midpoints, intersections, and edges from the PDF."
        checked={preferences.snapToPdfGeometry}
        onChange={set("snapToPdfGeometry")}
      />
      <SwitchRow
        label="Ortho on by default"
        help="Starts every session with horizontal and vertical constraints enabled."
        checked={preferences.orthoDefault}
        onChange={set("orthoDefault")}
      />
      <SelectRow
        label="After finishing"
        help="Tool used after completing a measurement. Count always stays active."
        value={preferences.afterFinishing}
        options={AFTER_FINISHING_OPTIONS}
        onChange={set("afterFinishing")}
      />
      <SwitchRow
        label="Finish on double-click"
        checked={preferences.finishOnDoubleClick}
        onChange={set("finishOnDoubleClick")}
      />
      <SelectRow
        label="Snap sensitivity"
        help="How close the pointer must be to a target to snap. Higher catches targets from farther away."
        value={preferences.snapSensitivity}
        options={SENSITIVITY_OPTIONS}
        onChange={set("snapSensitivity")}
      />
      <SelectRow
        label="Polygon close sensitivity"
        help="How close the pointer must be to the first point to close a polygon."
        value={preferences.closeSensitivity}
        options={SENSITIVITY_OPTIONS}
        onChange={set("closeSensitivity")}
      />
      <SwitchRow
        label="Crosshair cursor"
        checked={preferences.crosshairCursor}
        onChange={set("crosshairCursor")}
      />
      <SwitchRow
        label="Live segment length"
        checked={preferences.liveLength}
        onChange={set("liveLength")}
      />
      <SelectRow
        label="Duplicate offset"
        help="How far a duplicate or a paste on the same page sits from the original."
        value={preferences.duplicateOffset}
        options={DUPLICATE_OFFSET_OPTIONS}
        onChange={set("duplicateOffset")}
      />
      <SelectRow
        label="Keyboard cursor step"
        help="Distance the arrow keys move the keyboard cursor. Shift moves it faster."
        value={preferences.keyboardStep}
        options={ZOOM_STEP_OPTIONS}
        onChange={set("keyboardStep")}
      />
      <SelectRow
        label="Find similar match"
        help="How alike a region must be to the boxed symbol to count. Adjustable while reviewing."
        value={preferences.similarMatch}
        options={SIMILAR_MATCH_OPTIONS}
        onChange={set("similarMatch")}
      />
      <SwitchRow
        label="Find similar rotated symbols"
        help="Also finds rotated and mirrored copies of the boxed symbol."
        checked={preferences.similarRotated}
        onChange={set("similarRotated")}
      />
    </div>
  );
}

export function CanvasSettingsSection({ preferences }: { preferences: AppPreferences }) {
  return (
    <div className={styles.settingList}>
      <SelectRow
        label="Line thickness"
        value={preferences.lineThickness}
        options={LINE_THICKNESS_OPTIONS}
        onChange={set("lineThickness")}
      />
      <SelectRow
        label="Fill opacity"
        value={preferences.fillOpacity}
        options={FILL_OPACITY_OPTIONS}
        onChange={set("fillOpacity")}
      />
      <SelectRow
        label="Handle size"
        value={preferences.handleSize}
        options={LABEL_SIZE_OPTIONS}
        onChange={set("handleSize")}
      />
      <SelectRow
        label="Label size"
        value={preferences.labelSize}
        options={LABEL_SIZE_OPTIONS}
        onChange={set("labelSize")}
      />
      <SelectRow
        label="Label background"
        value={preferences.labelBackground}
        options={LABEL_BACKGROUND_OPTIONS}
        onChange={set("labelBackground")}
      />
      <SelectRow
        label="Label text"
        help="Auto keeps labels readable on the plan: white on solid labels, dark where the plan shows through."
        value={preferences.labelTextColor}
        options={LABEL_TEXT_COLOR_OPTIONS}
        onChange={set("labelTextColor")}
      />
      <SelectRow
        label="Page grid"
        value={preferences.pageGrid}
        options={PAGE_GRID_OPTIONS}
        onChange={set("pageGrid")}
      />
    </div>
  );
}

export function ConfirmationsSettingsSection({
  preferences,
  confirmMeasurementDeletion,
  confirmScaleDeletion,
  confirmValueDeletion,
  confirmDimensionDeletion,
  onConfirmMeasurementDeletionChange,
  onConfirmScaleDeletionChange,
  onConfirmValueDeletionChange,
  onConfirmDimensionDeletionChange,
}: {
  preferences: AppPreferences;
  confirmMeasurementDeletion: boolean;
  confirmScaleDeletion: boolean;
  confirmValueDeletion: boolean;
  confirmDimensionDeletion: boolean;
  onConfirmMeasurementDeletionChange?: (enabled: boolean) => void;
  onConfirmScaleDeletionChange?: (enabled: boolean) => void;
  onConfirmValueDeletionChange?: (enabled: boolean) => void;
  onConfirmDimensionDeletionChange?: (enabled: boolean) => void;
}) {
  return (
    <div className={styles.settingList}>
      {onConfirmMeasurementDeletionChange && (
        <SwitchRow
          label="Confirm before deleting measurements"
          checked={confirmMeasurementDeletion}
          onChange={onConfirmMeasurementDeletionChange}
        />
      )}
      {onConfirmScaleDeletionChange && (
        <SwitchRow
          label="Confirm before deleting scales"
          checked={confirmScaleDeletion}
          onChange={onConfirmScaleDeletionChange}
        />
      )}
      {onConfirmValueDeletionChange && (
        <SwitchRow
          label="Confirm before deleting values"
          checked={confirmValueDeletion}
          onChange={onConfirmValueDeletionChange}
        />
      )}
      {onConfirmDimensionDeletionChange && (
        <SwitchRow
          label="Confirm before deleting dimensions"
          checked={confirmDimensionDeletion}
          onChange={onConfirmDimensionDeletionChange}
        />
      )}
      <SwitchRow
        label="Confirm before closing unsaved work"
        checked={preferences.confirmBeforeClosing}
        onChange={set("confirmBeforeClosing")}
      />
    </div>
  );
}

export function PerformanceSettingsSection({ preferences }: { preferences: AppPreferences }) {
  return (
    <div className={styles.settingList}>
      <SelectRow
        label="Maximum zoom"
        help="Highest magnification of the plan viewer. Higher values render more detail but use more memory."
        value={String(preferences.maxZoom)}
        options={MAX_ZOOM_OPTIONS}
        onChange={(value) =>
          setAppPreference("maxZoom", Number(value) as AppPreferences["maxZoom"])
        }
      />
      <SelectRow
        label="Render delay"
        help="Wait after zooming or panning before the plan is redrawn sharply. Lower is crisper sooner, higher is lighter on slow devices."
        value={String(preferences.renderDelayMs)}
        options={RENDER_DELAY_OPTIONS}
        onChange={(value) =>
          setAppPreference("renderDelayMs", Number(value) as AppPreferences["renderDelayMs"])
        }
      />
      <SelectRow
        label="Render quality"
        help="Sharpness of the plan raster. Sharp uses more memory; Fast is lighter on slow devices."
        value={preferences.renderQuality}
        options={RENDER_QUALITY_OPTIONS}
        onChange={set("renderQuality")}
      />
      <SelectRow
        label="Raster cache"
        help="How many recent renders are kept for instant zoom changes. Larger uses more memory."
        value={preferences.rasterCache}
        options={RASTER_CACHE_OPTIONS}
        onChange={set("rasterCache")}
      />
      <SelectRow
        label="Undo history"
        help="How many edits can be undone. Longer histories use more memory on large projects."
        value={String(preferences.undoDepth)}
        options={UNDO_DEPTH_OPTIONS}
        onChange={(value) =>
          setAppPreference("undoDepth", Number(value) as AppPreferences["undoDepth"])
        }
      />
      <SelectRow
        label="Click tolerance"
        help="How close to a measurement a click still selects it."
        value={preferences.hitTolerance}
        options={HIT_TOLERANCE_OPTIONS}
        onChange={set("hitTolerance")}
      />
      <SwitchRow
        label="Debug overlay"
        help="Shows frame rate, render time, cache use and canvas size over the plan."
        checked={preferences.debugOverlay}
        onChange={set("debugOverlay")}
      />
      <SelectRow
        label="Autosave delay"
        value={String(preferences.autosaveDelayMs)}
        options={AUTOSAVE_DELAY_OPTIONS}
        onChange={(value) =>
          setAppPreference("autosaveDelayMs", Number(value) as AppPreferences["autosaveDelayMs"])
        }
      />
      <StorageUsageRow />
    </div>
  );
}
