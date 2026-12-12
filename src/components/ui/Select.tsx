import { useId, type ReactNode } from "react";
import { AnchoredMenu, type AnchoredMenuItem } from "./AnchoredMenu";
import { ChevronDownIcon } from "./ChevronDownIcon";
import type { PopoverTriggerProps } from "./Popover";
import styles from "./Select.module.css";

export interface SelectOption<T extends string> {
  value: T;
  label: string;
  disabled?: boolean;
  /** Explains the option on hover or keyboard focus while the list is open. */
  tooltip?: ReactNode;
}

export interface SelectProps<T extends string> {
  id?: string;
  value: T;
  options: readonly SelectOption<T>[];
  onChange: (value: T) => void;
  label: string;
  labelledBy?: string;
  describedBy?: string;
  disabled?: boolean;
  className?: string;
  triggerProps?: PopoverTriggerProps &
    Record<`data-${string}`, string | undefined> & {
      name?: string;
    };
}

/** Lets viewer shortcuts ignore typing on the trigger, as they do for a native select. */
const SELECT_TRIGGER_ATTRIBUTES = { "data-select-trigger": "true" };

export function Select<T extends string>({
  id,
  value,
  options,
  onChange,
  label,
  labelledBy,
  describedBy,
  disabled = false,
  className,
  triggerProps,
}: SelectProps<T>) {
  const generatedId = useId();
  const triggerId = id ?? generatedId;
  const selected = options.find((option) => option.value === value);
  const items: AnchoredMenuItem[] = options.map((option) => ({
    id: option.value,
    label: option.label,
    role: "menuitemradio",
    checked: option.value === value,
    disabled: option.disabled,
    tooltip: option.tooltip,
    onSelect: () => onChange(option.value),
  }));
  const { className: triggerClassName, ...restTriggerProps } = triggerProps ?? {};

  return (
    <AnchoredMenu
      trigger={
        <>
          <span className={styles.value}>
            <span className={styles.valueRun}>
              <span className={styles.valueText}>{selected?.label ?? ""}</span>
            </span>
          </span>
          <ChevronDownIcon />
        </>
      }
      triggerProps={{
        ...restTriggerProps,
        ...SELECT_TRIGGER_ATTRIBUTES,
        id: triggerId,
        disabled,
        "aria-label": labelledBy ? undefined : label,
        "aria-labelledby": labelledBy ? `${labelledBy} ${triggerId}` : undefined,
        "aria-describedby": describedBy,
        className: [styles.trigger, className, triggerClassName].filter(Boolean).join(" "),
      }}
      label={label}
      items={items}
      placement="bottom-start"
      matchTriggerWidth
      className={styles.list}
    />
  );
}
