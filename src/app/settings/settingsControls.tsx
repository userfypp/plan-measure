import { useId, type ReactNode } from "react";
import { HelpTip, Select, Switch } from "../../components/ui";
import type { SelectOption } from "../../components/ui/Select";
import styles from "../SettingsDialog.module.css";

export const UNIT_OPTIONS = [
  { value: "mm", label: "Millimetres" },
  { value: "cm", label: "Centimetres" },
  { value: "m", label: "Metres" },
  { value: "in", label: "Inches" },
  { value: "ft", label: "Feet" },
  { value: "ft-in", label: "Feet & inches" },
] as const;

interface RowProps {
  label: string;
  /** Explanation shown from a keyboard-reachable "?" button; keeps rows single-line. */
  help?: string;
  /** Renders the control: receives the ids it must wire for labelling. */
  children: (ids: { controlId: string; labelId: string; helpId?: string }) => ReactNode;
}

/** Label (+ optional help tooltip) on the left, control on the right. */
export function Row({ label, help, children }: RowProps) {
  const controlId = useId();
  const labelId = useId();
  const helpId = useId();
  return (
    <div className={styles.settingRow}>
      <div className={styles.settingCopy}>
        {/* A span, not a <label for>: clicking the name must not activate the control. */}
        <span id={labelId} className={styles.settingLabel}>
          {label}
        </span>
        {help && <HelpTip label={label} help={help} helpId={helpId} />}
      </div>
      {children({ controlId, labelId, helpId: help ? helpId : undefined })}
    </div>
  );
}

export function SelectRow<T extends string>({
  label,
  help,
  value,
  options,
  onChange,
  className,
  disabled,
}: {
  label: string;
  help?: string;
  value: T;
  options: readonly SelectOption<T>[];
  onChange: (value: T) => void;
  className?: string;
  disabled?: boolean;
}) {
  return (
    <Row label={label} help={help}>
      {({ controlId, labelId, helpId }) => (
        <Select<T>
          id={controlId}
          className={[styles.select, className].filter(Boolean).join(" ")}
          label={label}
          labelledBy={labelId}
          describedBy={helpId}
          value={value}
          options={options}
          onChange={onChange}
          disabled={disabled}
        />
      )}
    </Row>
  );
}

export function SwitchRow({
  label,
  help,
  checked,
  onChange,
}: {
  label: string;
  help?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <Row label={label} help={help}>
      {({ controlId, helpId }) => (
        <Switch
          id={controlId}
          aria-label={label}
          aria-describedby={helpId}
          checked={checked}
          onChange={onChange}
        />
      )}
    </Row>
  );
}

/** Frames settings that belong together, apart from the app-wide rows around them. */
export function SettingsGroup({
  label,
  caption,
  children,
}: {
  label: string;
  caption: string;
  children: ReactNode;
}) {
  return (
    <div className={styles.projectGroup} role="group" aria-label={label}>
      <div className={styles.projectGroupHeader} aria-hidden="true">
        <span className={styles.projectGroupTitle}>{label}</span>
        <span className={styles.projectGroupCaption}>{caption}</span>
      </div>
      {children}
    </div>
  );
}

/** Frames the settings stored with the open plan, apart from the app-wide ones around them. */
export function ProjectGroup({ children }: { children: ReactNode }) {
  return (
    <SettingsGroup label="Project" caption="Saved with this plan">
      {children}
    </SettingsGroup>
  );
}
