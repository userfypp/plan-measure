import { useId, useRef, useState, type FormEvent } from "react";
import type { LinearUnit } from "../../types/domain";
import {
  architecturalSixteenthsToMillimetres,
  MAX_SAFE_ARCHITECTURAL_SIXTEENTHS,
} from "../../utils/format";
import { toMillimetres } from "../../utils/units";
import { Button, Dialog, Input, Select } from "../../components/ui";
import styles from "./CalibrationDialog.module.css";

export type CalibrationInputUnit = LinearUnit | "ft-in";

interface CalibrationDialogProps {
  initialName: string;
  /** Opens on this unit, so the steps of one scale and later scales share it. */
  initialUnit?: CalibrationInputUnit;
  title: string;
  referenceLabel?: string;
  /** Position within a multi-reference scale, such as X then Y. */
  step?: { current: number; total: number };
  distanceLabel?: string;
  includeName?: boolean;
  confirmLabel?: string;
  confirmationError?: string | null;
  onConfirm: (calibration: {
    name: string;
    referenceDistanceMm: number;
    unit: CalibrationInputUnit;
  }) => void;
  onCancel: () => void;
}

const SIXTEENTHS_PER_INCH = 16;
const SIXTEENTHS_PER_FOOT = 12 * SIXTEENTHS_PER_INCH;
const MAX_ARCHITECTURAL_FEET = Math.floor(MAX_SAFE_ARCHITECTURAL_SIXTEENTHS / SIXTEENTHS_PER_FOOT);
const UNIT_OPTIONS: Array<{ value: CalibrationInputUnit; label: string }> = [
  { value: "mm", label: "Millimetres" },
  { value: "cm", label: "Centimetres" },
  { value: "m", label: "Metres" },
  { value: "in", label: "Inches" },
  { value: "ft", label: "Feet" },
  { value: "ft-in", label: "Feet & inches" },
];

const FRACTION_OPTIONS = [
  "0",
  "1/16",
  "1/8",
  "3/16",
  "1/4",
  "5/16",
  "3/8",
  "7/16",
  "1/2",
  "9/16",
  "5/8",
  "11/16",
  "3/4",
  "13/16",
  "7/8",
  "15/16",
] as const;

function parseWholeNumber(value: string): number | null {
  if (!/^\d+$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function structuredArchitecturalDistanceMm(
  feetInput: string,
  inchesInput: string,
  fractionSixteenths: number,
): number | null {
  const feet = parseWholeNumber(feetInput);
  const inches = parseWholeNumber(inchesInput);
  if (
    feet === null ||
    inches === null ||
    inches > 11 ||
    !Number.isInteger(fractionSixteenths) ||
    fractionSixteenths < 0 ||
    fractionSixteenths >= SIXTEENTHS_PER_INCH
  ) {
    return null;
  }

  const subFootSixteenths = inches * SIXTEENTHS_PER_INCH + fractionSixteenths;
  const maxFeet = Math.floor(
    (MAX_SAFE_ARCHITECTURAL_SIXTEENTHS - subFootSixteenths) / SIXTEENTHS_PER_FOOT,
  );
  if (feet > maxFeet) return null;
  const totalSixteenths = feet * SIXTEENTHS_PER_FOOT + subFootSixteenths;
  return architecturalSixteenthsToMillimetres(totalSixteenths);
}

export function CalibrationDialog({
  initialName,
  initialUnit = "m",
  title,
  referenceLabel,
  step,
  distanceLabel = "Reference distance",
  includeName = true,
  confirmLabel = "Save scale",
  confirmationError,
  onConfirm,
  onCancel,
}: CalibrationDialogProps) {
  const [name, setName] = useState(initialName);
  const [distance, setDistance] = useState("");
  const [unit, setUnit] = useState<CalibrationInputUnit>(initialUnit);
  const [feet, setFeet] = useState("0");
  const [inches, setInches] = useState("0");
  const [fractionSixteenths, setFractionSixteenths] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const errorId = useId();
  const formId = useId();
  // The distance is the one value to type, so it takes focus; the name already has a default.
  const firstFieldRef = useRef<HTMLInputElement>(null);
  const displayError = error || confirmationError;

  function changeUnit(nextUnit: CalibrationInputUnit) {
    setUnit(nextUnit);
    setDistance("");
    setFeet("0");
    setInches("0");
    setFractionSixteenths(0);
    setError(null);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const trimmedName = name.trim();
    if (includeName && !trimmedName) {
      setError("Enter a scale name.");
      return;
    }
    const referenceDistanceMm =
      unit === "ft-in"
        ? structuredArchitecturalDistanceMm(feet, inches, fractionSixteenths)
        : (() => {
            const parsed = Number(distance);
            if (!Number.isFinite(parsed) || parsed <= 0) return null;
            return toMillimetres(parsed, unit);
          })();
    if (unit === "ft-in" && referenceDistanceMm === null) {
      setError("Enter whole feet and whole inches from 0 to 11 within the supported range.");
      return;
    }
    if (referenceDistanceMm === null || referenceDistanceMm <= 0) {
      setError("Enter a distance greater than zero.");
      return;
    }
    if (!Number.isFinite(referenceDistanceMm)) {
      setError("Enter a valid distance that is not excessively large.");
      return;
    }
    onConfirm({ name: trimmedName, referenceDistanceMm, unit });
  }

  return (
    <Dialog
      open
      title={title}
      onClose={onCancel}
      modal={false}
      trapFocus
      initialFocus={firstFieldRef}
      actions={
        <>
          <Button variant="ghost" size="compact" onClick={onCancel}>
            Cancel
          </Button>
          <Button size="compact" type="submit" form={formId}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={submit} className={styles.form}>
        {step && (
          <p className={styles.step}>
            Step {step.current} of {step.total}
            {referenceLabel
              ? ` · ${referenceLabel[0]!.toUpperCase()}${referenceLabel.slice(1)} reference`
              : ""}
          </p>
        )}
        <p>
          {referenceLabel
            ? "Enter the real-world distance along the reference's axis."
            : "Enter the real-world distance between the two selected points."}
          {referenceLabel && !step ? ` This is the ${referenceLabel} reference.` : ""}
        </p>
        <div className={`${styles.inputRow} ${unit === "ft-in" ? styles.unitOnlyRow : ""}`}>
          {unit !== "ft-in" && (
            <Input
              ref={firstFieldRef}
              id="calibration-distance"
              label={distanceLabel}
              type="number"
              min="0"
              step="any"
              value={distance}
              aria-describedby={displayError ? errorId : undefined}
              className={displayError ? styles.invalidControl : undefined}
              onChange={(event) => {
                setDistance(event.target.value);
                setError(null);
              }}
            />
          )}
          <div className={styles.unitField}>
            <span>Unit</span>
            <Select<CalibrationInputUnit>
              label="Calibration unit"
              value={unit}
              options={UNIT_OPTIONS}
              onChange={changeUnit}
            />
          </div>
        </div>
        {unit === "ft-in" && (
          <fieldset
            className={styles.architecturalGroup}
            aria-describedby={displayError ? errorId : undefined}
            aria-invalid={displayError ? true : undefined}
          >
            <legend>{distanceLabel}</legend>
            <div className={styles.architecturalInputs}>
              <div className={styles.inputWithSuffix}>
                <Input
                  ref={firstFieldRef}
                  id="calibration-feet"
                  label="Feet"
                  type="number"
                  min="0"
                  max={String(MAX_ARCHITECTURAL_FEET)}
                  step="1"
                  inputMode="numeric"
                  value={feet}
                  aria-describedby={displayError ? errorId : undefined}
                  className={displayError ? styles.invalidControl : undefined}
                  onChange={(event) => {
                    setFeet(event.target.value);
                    setError(null);
                  }}
                />
                <span className={styles.unitSuffix} aria-hidden="true">
                  ft
                </span>
              </div>
              <div className={styles.inputWithSuffix}>
                <Input
                  id="calibration-inches"
                  label="Inches"
                  type="number"
                  min="0"
                  max="11"
                  step="1"
                  inputMode="numeric"
                  value={inches}
                  aria-describedby={displayError ? errorId : undefined}
                  className={displayError ? styles.invalidControl : undefined}
                  onChange={(event) => {
                    setInches(event.target.value);
                    setError(null);
                  }}
                />
                <span className={styles.unitSuffix} aria-hidden="true">
                  in
                </span>
              </div>
              <div className={styles.fractionField}>
                <span>Fractional inches</span>
                <Select
                  id="calibration-fraction"
                  label="Fractional inches"
                  describedBy={displayError ? errorId : undefined}
                  value={String(fractionSixteenths)}
                  options={FRACTION_OPTIONS.map((label, sixteenths) => ({
                    value: String(sixteenths),
                    label,
                  }))}
                  onChange={(value) => {
                    setFractionSixteenths(Number(value));
                    setError(null);
                  }}
                />
              </div>
            </div>
          </fieldset>
        )}
        {includeName && (
          <Input
            id="calibration-name"
            label="Scale name"
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              setError(null);
            }}
          />
        )}
        {displayError && (
          <p id={errorId} className={styles.error} role="alert">
            {displayError}
          </p>
        )}
      </form>
    </Dialog>
  );
}
