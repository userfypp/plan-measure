import { createPortal } from "react-dom";
import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Button, Dialog, EyeIcon } from "../components/ui";
import type {
  ClassificationDimension,
  MeasurementDecimalPlaces,
  SessionSettings,
} from "../types/domain";
import { downloadExportFile } from "../services/exportDownload";
import {
  MAX_SETTINGS_FILE_SIZE_BYTES,
  exportAppPreferencesJson,
  importAppPreferencesJson,
  resetAppPreferences,
  useAppPreferences,
} from "../utils/appPreferences";
import {
  sanitizeRecoveredPlanStartupWorkspace,
  type RecoveredPlanStartupWorkspace,
} from "./recoveredPlanStartupPreference";
import {
  AccessibilitySettingsSection,
  CanvasSettingsSection,
  ConfirmationsSettingsSection,
  DrawingSettingsSection,
  InterfaceSettingsSection,
  PerformanceSettingsSection,
} from "./settings/AppSettingsSections";
import { FiltersSettingsSection } from "./settings/FiltersSettingsSection";
import { MeasurementsSettingsSection } from "./settings/MeasurementsSettingsSection";
import { ShortcutsSettings } from "./settings/ShortcutsSettings";
import { ViewSettingsSection } from "./settings/ViewSettingsSection";
import { sanitizeThemePreference, useTheme, type ThemePreference } from "./themeState";
import styles from "./SettingsDialog.module.css";

export type SettingsSectionId =
  | "interface"
  | "accessibility"
  | "measurements"
  | "drawing"
  | "filters"
  | "view"
  | "canvas"
  | "confirmations"
  | "shortcuts"
  | "performance";

/** Project-level view settings shown in Settings → View (also reachable from the viewer dock). */
export type ProjectViewSettings = Pick<
  SessionSettings,
  | "displayUnit"
  | "areaDisplay"
  | "currency"
  | "showLabels"
  | "showMeasurements"
  | "showCalibration"
  | "labelClassificationDimensionId"
  | "measureClouds"
  | "defaultMeasurementFilters"
>;

function Icon({ children }: { children: ReactNode }) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true" focusable="false">
      {children}
    </svg>
  );
}

/** Where a tab's settings live: saved with the open plan, or kept on this device for every project. */
type SettingsScope = "project" | "app";

/** Tabs in sidebar order: the project's own settings first, then those of the whole app. */
const SECTIONS: Array<{
  id: SettingsSectionId;
  label: string;
  scope: SettingsScope;
  icon: ReactNode;
}> = [
  {
    id: "view",
    label: "View",
    scope: "project",
    icon: <EyeIcon />,
  },
  {
    id: "interface",
    label: "Interface",
    scope: "app",
    icon: (
      <Icon>
        <rect x="3" y="4" width="14" height="12" rx="2" />
        <path d="M3 8h14M7.5 8v8" />
      </Icon>
    ),
  },
  {
    id: "accessibility",
    label: "Accessibility",
    scope: "app",
    icon: (
      <Icon>
        <circle cx="10" cy="10" r="7.5" />
        <circle cx="10" cy="6.3" r="1.1" fill="currentColor" stroke="none" />
        <path d="M6.3 8.8h7.4M10 8.8v2.6m0 0-1.7 3.1m1.7-3.1 1.7 3.1" />
      </Icon>
    ),
  },
  {
    id: "measurements",
    label: "Measurements",
    scope: "app",
    icon: (
      <Icon>
        <path d="m4 13.5 9.5-9.5 2.5 2.5L6.5 16H4Z" />
        <path d="m11 6.5 2.5 2.5M8.5 9l1.5 1.5" />
      </Icon>
    ),
  },
  {
    id: "drawing",
    label: "Drawing",
    scope: "app",
    icon: (
      <Icon>
        <path d="M4 16 16 4" />
        <circle cx="4.5" cy="15.5" r="1.5" />
        <circle cx="15.5" cy="4.5" r="1.5" />
      </Icon>
    ),
  },
  {
    id: "filters",
    label: "Filters",
    scope: "app",
    icon: (
      <Icon>
        <path d="M3.33 4.58h13.34l-5.21 6.25v4.17l-2.92 1.67v-5.84Z" />
      </Icon>
    ),
  },
  {
    id: "canvas",
    label: "Canvas",
    scope: "app",
    icon: (
      <Icon>
        <rect x="3" y="3" width="14" height="14" rx="2" />
        <path d="M3 7.67h14M3 12.33h14M7.67 3v14M12.33 3v14" />
      </Icon>
    ),
  },
  {
    id: "confirmations",
    label: "Confirmations",
    scope: "app",
    icon: (
      <Icon>
        <circle cx="10" cy="10" r="7" />
        <path d="m7 10.2 2.2 2.2L13.2 8" />
      </Icon>
    ),
  },
  {
    id: "shortcuts",
    label: "Shortcuts",
    scope: "app",
    icon: (
      <Icon>
        <rect x="2.5" y="4.5" width="15" height="11" rx="2" />
        <path d="M5.25 7.25h1.33M9.33 7.25h1.34M13.42 7.25h1.33M5.25 10h1.33M9.33 10h1.34M13.42 10h1.33M5.25 12.75h9.5" />
      </Icon>
    ),
  },
  {
    id: "performance",
    label: "Performance",
    scope: "app",
    icon: (
      <Icon>
        <path d="M3 14a7 7 0 1 1 14 0" />
        <path d="m10 14 3-4" />
      </Icon>
    ),
  },
];

export interface SettingsDialogProps {
  onClose: () => void;
  /** The section shown when the dialog opens; the first available one when omitted. */
  initialSection?: SettingsSectionId;
  measurementDecimalPlaces?: MeasurementDecimalPlaces | null;
  /** Null when no project is open: project view settings are then shown disabled. */
  viewSettings?: ProjectViewSettings | null;
  /** Classification dimensions offered by "Label classification". */
  classificationDimensions?: readonly ClassificationDimension[];
  /** Whether any classification value has a price; the currency cannot be cleared then. */
  projectHasPrices?: boolean;
  keyboardAuthoringEnabled?: boolean;
  confirmMeasurementDeletion?: boolean;
  confirmValueDeletion?: boolean;
  confirmDimensionDeletion?: boolean;
  confirmScaleDeletion?: boolean;
  recoveredPlanStartupWorkspace?: RecoveredPlanStartupWorkspace;
  onMeasurementDecimalPlacesChange?: (decimalPlaces: MeasurementDecimalPlaces) => void;
  onViewSettingsChange?: (settings: Partial<ProjectViewSettings>) => void;
  onKeyboardAuthoringEnabledChange?: (enabled: boolean) => void;
  onConfirmMeasurementDeletionChange?: (enabled: boolean) => void;
  onConfirmValueDeletionChange?: (enabled: boolean) => void;
  onConfirmDimensionDeletionChange?: (enabled: boolean) => void;
  onConfirmScaleDeletionChange?: (enabled: boolean) => void;
  onRecoveredPlanStartupWorkspaceChange?: (workspace: RecoveredPlanStartupWorkspace) => void;
}

export function SettingsDialog({
  onClose,
  initialSection,
  measurementDecimalPlaces = null,
  viewSettings = null,
  classificationDimensions = [],
  projectHasPrices = false,
  keyboardAuthoringEnabled = false,
  confirmMeasurementDeletion = true,
  confirmValueDeletion = true,
  confirmDimensionDeletion = true,
  confirmScaleDeletion = true,
  recoveredPlanStartupWorkspace = "scales",
  onMeasurementDecimalPlacesChange,
  onViewSettingsChange,
  onKeyboardAuthoringEnabledChange,
  onConfirmMeasurementDeletionChange,
  onConfirmValueDeletionChange,
  onConfirmDimensionDeletionChange,
  onConfirmScaleDeletionChange,
  onRecoveredPlanStartupWorkspaceChange,
}: SettingsDialogProps) {
  const [chosenSection, setSection] = useState<SettingsSectionId | undefined>(initialSection);
  const [confirmingReset, setConfirmingReset] = useState(false);
  const [importStatus, setImportStatus] = useState("");
  const settingsFileInputRef = useRef<HTMLInputElement>(null);
  const { preference, setPreference } = useTheme();
  const preferences = useAppPreferences();
  const tabIdPrefix = useId();
  const tabRefs = useRef<Partial<Record<SettingsSectionId, HTMLButtonElement | null>>>({});

  /** The project's own tab needs an open project; without one it is disabled and never shown. */
  const isAvailable = (item: (typeof SECTIONS)[number]) => item.scope === "app" || !!viewSettings;
  const section =
    SECTIONS.find((item) => item.id === chosenSection && isAvailable(item))?.id ??
    SECTIONS.find(isAvailable)!.id;
  /** Focus starts on the open tab, so the ring never sits on a tab that is not shown. */
  const selectedTabRef = useRef<HTMLButtonElement | null>(null);

  function selectSection(next: SettingsSectionId) {
    setSection(next);
    setConfirmingReset(false);
    setImportStatus("");
  }

  function exportSettingsFile() {
    downloadExportFile(
      exportAppPreferencesJson({
        appearance: preference,
        keyboardAuthoring: keyboardAuthoringEnabled,
        confirmMeasurementDeletion,
        confirmValueDeletion,
        confirmDimensionDeletion,
        confirmScaleDeletion,
        recoveredPlanStartupWorkspace,
      }),
      "plan-measure-settings.json",
      "application/json;charset=utf-8",
    );
  }

  /** Restores the settings stored outside `AppPreferences`; missing or invalid fields stay as they are. */
  function applyImportedExtras(extras: unknown) {
    if (!extras || typeof extras !== "object" || Array.isArray(extras)) return;
    const values = extras as Record<string, unknown>;
    const applyBoolean = (value: unknown, apply?: (enabled: boolean) => void) => {
      if (typeof value === "boolean") apply?.(value);
    };
    if (
      typeof values.appearance === "string" &&
      sanitizeThemePreference(values.appearance) === values.appearance
    ) {
      setPreference(values.appearance as ThemePreference);
    }
    applyBoolean(values.keyboardAuthoring, onKeyboardAuthoringEnabledChange);
    applyBoolean(values.confirmMeasurementDeletion, onConfirmMeasurementDeletionChange);
    applyBoolean(values.confirmValueDeletion, onConfirmValueDeletionChange);
    applyBoolean(values.confirmDimensionDeletion, onConfirmDimensionDeletionChange);
    applyBoolean(values.confirmScaleDeletion, onConfirmScaleDeletionChange);
    if (
      typeof values.recoveredPlanStartupWorkspace === "string" &&
      (sanitizeRecoveredPlanStartupWorkspace(values.recoveredPlanStartupWorkspace) ===
        values.recoveredPlanStartupWorkspace ||
        values.recoveredPlanStartupWorkspace === "classifications")
    ) {
      onRecoveredPlanStartupWorkspaceChange?.(
        sanitizeRecoveredPlanStartupWorkspace(values.recoveredPlanStartupWorkspace),
      );
    }
  }

  async function importSettingsFile(file: File) {
    if (file.size > MAX_SETTINGS_FILE_SIZE_BYTES) {
      setImportStatus("Couldn't import: the settings file is larger than the 1 MiB limit");
      return;
    }
    const text = await file.text().catch(() => null);
    setImportStatus(
      text !== null && importAppPreferencesJson(text, applyImportedExtras)
        ? "Settings imported"
        : "Couldn't import: not a valid settings file",
    );
  }

  function handleNavKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const keys = ["ArrowDown", "ArrowUp", "ArrowRight", "ArrowLeft", "Home", "End"];
    if (!keys.includes(event.key)) return;
    event.preventDefault();
    const available = SECTIONS.filter(isAvailable);
    const index = available.findIndex((candidate) => candidate.id === section);
    const last = available.length - 1;
    const nextIndex =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? last
          : event.key === "ArrowDown" || event.key === "ArrowRight"
            ? (index + 1) % available.length
            : (index - 1 + available.length) % available.length;
    const next = available[nextIndex]!.id;
    selectSection(next);
    tabRefs.current[next]?.focus();
  }

  function resetAll() {
    resetAppPreferences();
    setPreference("system");
    onKeyboardAuthoringEnabledChange?.(false);
    onConfirmMeasurementDeletionChange?.(true);
    onConfirmValueDeletionChange?.(true);
    onConfirmDimensionDeletionChange?.(true);
    onConfirmScaleDeletionChange?.(true);
    onRecoveredPlanStartupWorkspaceChange?.("scales");
    setConfirmingReset(false);
  }

  return (
    <>
      {createPortal(
        <Dialog
          open
          title="Settings"
          size="large"
          className={styles.dialog}
          bodyClassName={styles.dialogBody}
          initialFocus={selectedTabRef}
          onClose={onClose}
          actions={
            <>
              <div className={styles.footerTools}>
                <Button size="compact" variant="ghost" onClick={exportSettingsFile}>
                  Export settings
                </Button>
                <Button
                  size="compact"
                  variant="ghost"
                  onClick={() => settingsFileInputRef.current?.click()}
                >
                  Import settings
                </Button>
                <input
                  ref={settingsFileInputRef}
                  className={styles.visuallyHidden}
                  type="file"
                  tabIndex={-1}
                  accept="application/json,.json"
                  aria-label="Settings file to import"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) void importSettingsFile(file);
                    event.target.value = "";
                  }}
                />
                {confirmingReset ? (
                  <>
                    <Button
                      size="compact"
                      variant="ghost"
                      onClick={() => setConfirmingReset(false)}
                    >
                      Cancel
                    </Button>
                    <Button size="compact" variant="danger" onClick={resetAll}>
                      Reset
                    </Button>
                  </>
                ) : (
                  <Button
                    size="compact"
                    variant="ghost"
                    tooltip="Restores every option on this device to its default. Projects are not changed."
                    onClick={() => setConfirmingReset(true)}
                  >
                    Reset…
                  </Button>
                )}
                <span className={styles.footerStatus} role="status">
                  {importStatus}
                </span>
              </div>
              <Button size="compact" variant="primary" onClick={onClose}>
                Done
              </Button>
            </>
          }
        >
          <div className={styles.layout}>
            <div
              className={styles.nav}
              role="tablist"
              aria-label="Settings sections"
              aria-orientation="vertical"
              onKeyDown={handleNavKeyDown}
            >
              {SECTIONS.map((item) => (
                <button
                  key={item.id}
                  ref={(element) => {
                    tabRefs.current[item.id] = element;
                    if (section === item.id) selectedTabRef.current = element;
                  }}
                  type="button"
                  role="tab"
                  id={`${tabIdPrefix}-tab-${item.id}`}
                  aria-selected={section === item.id}
                  aria-controls={`${tabIdPrefix}-panel`}
                  tabIndex={section === item.id ? 0 : -1}
                  disabled={!isAvailable(item)}
                  className={styles.navItem}
                  onClick={() => selectSection(item.id)}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              ))}
            </div>

            <div
              // The overlay scrollbar is decided once per scroller, so the contained panel is a new element.
              key={section === "shortcuts" ? "contained" : "scrolling"}
              className={[styles.panel, section === "shortcuts" ? styles.panelContained : ""]
                .filter(Boolean)
                .join(" ")}
              role="tabpanel"
              id={`${tabIdPrefix}-panel`}
              aria-labelledby={`${tabIdPrefix}-tab-${section}`}
            >
              {section === "interface" && (
                <InterfaceSettingsSection
                  preferences={preferences}
                  themePreference={preference}
                  onThemePreferenceChange={setPreference}
                  keyboardAuthoringEnabled={keyboardAuthoringEnabled}
                  onKeyboardAuthoringEnabledChange={onKeyboardAuthoringEnabledChange}
                  recoveredPlanStartupWorkspace={recoveredPlanStartupWorkspace}
                  onRecoveredPlanStartupWorkspaceChange={onRecoveredPlanStartupWorkspaceChange}
                />
              )}
              {section === "accessibility" && (
                <AccessibilitySettingsSection preferences={preferences} />
              )}
              {section === "measurements" && (
                <MeasurementsSettingsSection
                  preferences={preferences}
                  viewSettings={viewSettings}
                  measurementDecimalPlaces={measurementDecimalPlaces}
                  classificationDimensions={classificationDimensions}
                />
              )}
              {section === "drawing" && <DrawingSettingsSection preferences={preferences} />}
              {section === "filters" && (
                <FiltersSettingsSection
                  preferences={preferences}
                  viewSettings={viewSettings}
                  classificationDimensions={classificationDimensions}
                  onViewSettingsChange={onViewSettingsChange}
                />
              )}
              {section === "view" && (
                <ViewSettingsSection
                  viewSettings={viewSettings}
                  measurementDecimalPlaces={measurementDecimalPlaces}
                  classificationDimensions={classificationDimensions}
                  projectHasPrices={projectHasPrices}
                  onViewSettingsChange={onViewSettingsChange}
                  onMeasurementDecimalPlacesChange={onMeasurementDecimalPlacesChange}
                />
              )}
              {section === "canvas" && <CanvasSettingsSection preferences={preferences} />}
              {section === "confirmations" && (
                <ConfirmationsSettingsSection
                  preferences={preferences}
                  confirmMeasurementDeletion={confirmMeasurementDeletion}
                  confirmScaleDeletion={confirmScaleDeletion}
                  confirmValueDeletion={confirmValueDeletion}
                  confirmDimensionDeletion={confirmDimensionDeletion}
                  onConfirmMeasurementDeletionChange={onConfirmMeasurementDeletionChange}
                  onConfirmScaleDeletionChange={onConfirmScaleDeletionChange}
                  onConfirmValueDeletionChange={onConfirmValueDeletionChange}
                  onConfirmDimensionDeletionChange={onConfirmDimensionDeletionChange}
                />
              )}
              {section === "shortcuts" && <ShortcutsSettings />}
              {section === "performance" && (
                <PerformanceSettingsSection preferences={preferences} />
              )}
            </div>
          </div>
        </Dialog>,
        document.body,
      )}
    </>
  );
}
