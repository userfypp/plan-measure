import { useMemo } from "react";
import { SearchSelect } from "../../components/ui/SearchSelect";
import type { ClassificationDimension, MeasurementDecimalPlaces } from "../../types/domain";
import { currencyOptions, isKnownCurrency } from "../../utils/currencies";
import type { ProjectViewSettings } from "../SettingsDialog";
import styles from "../SettingsDialog.module.css";
import { ProjectGroup, Row, SelectRow, SwitchRow, UNIT_OPTIONS } from "./settingsControls";

const AREA_DISPLAY_OPTIONS: Array<{ value: ProjectViewSettings["areaDisplay"]; label: string }> = [
  { value: "auto", label: "Auto" },
  { value: "ac", label: "Acres" },
];

const MEASUREMENT_DECIMAL_OPTIONS = [0, 1, 2, 3, 4, 5, 6, 7, 8].map((value) => ({
  value: String(value),
  label: String(value),
}));

/** The project's currency; None is only offered while no price depends on it. */
function CurrencyRow({
  currency,
  hasPrices,
  onChange,
}: {
  currency: string | null;
  hasPrices: boolean;
  onChange: (currency: string | null) => void;
}) {
  const known = useMemo(
    () =>
      currencyOptions().map(({ code, name }) => ({
        value: code,
        label: `${name} (${code})`,
        shortLabel: code,
      })),
    [],
  );
  const unlisted = currency !== null && !isKnownCurrency(currency);
  const options = [
    ...(hasPrices && currency !== null ? [] : [{ value: "", label: "None" }]),
    ...(unlisted ? [{ value: currency, label: `${currency} (not in list)` }] : []),
    ...known,
  ];
  return (
    <Row
      label="Currency"
      help={`${unlisted ? `${currency} is not in the currency list. ` : ""}Prices are not converted when the currency changes.`}
    >
      {({ controlId, labelId, helpId }) => (
        <SearchSelect<string>
          id={controlId}
          className={styles.select}
          label="Currency"
          labelledBy={labelId}
          describedBy={helpId}
          value={currency ?? ""}
          options={options}
          placeholder="None"
          searchLabel="Search currencies"
          emptyLabel="No currency matches"
          onChange={(code) => onChange(code || null)}
        />
      )}
    </Row>
  );
}

export function ViewSettingsSection({
  viewSettings,
  measurementDecimalPlaces,
  classificationDimensions,
  projectHasPrices,
  onViewSettingsChange,
  onMeasurementDecimalPlacesChange,
}: {
  viewSettings: ProjectViewSettings | null;
  measurementDecimalPlaces: MeasurementDecimalPlaces | null;
  classificationDimensions: readonly ClassificationDimension[];
  projectHasPrices: boolean;
  onViewSettingsChange?: (settings: Partial<ProjectViewSettings>) => void;
  onMeasurementDecimalPlacesChange?: (decimalPlaces: MeasurementDecimalPlaces) => void;
}) {
  return (
    <div className={styles.settingList}>
      {viewSettings && onViewSettingsChange && (
        <ProjectGroup>
          <SelectRow
            label="Display unit"
            value={viewSettings.displayUnit}
            options={UNIT_OPTIONS}
            onChange={(displayUnit) => onViewSettingsChange({ displayUnit })}
          />
          {measurementDecimalPlaces !== null && onMeasurementDecimalPlacesChange && (
            <SelectRow
              label="Decimal places"
              className={styles.quantitySelect}
              value={String(measurementDecimalPlaces)}
              options={MEASUREMENT_DECIMAL_OPTIONS}
              onChange={(value) =>
                onMeasurementDecimalPlacesChange(Number(value) as MeasurementDecimalPlaces)
              }
            />
          )}
          <SelectRow
            label="Polygon area"
            help="Auto picks square units from the display unit; Acres always shows acres."
            value={viewSettings.areaDisplay}
            options={AREA_DISPLAY_OPTIONS}
            onChange={(areaDisplay) => onViewSettingsChange({ areaDisplay })}
          />
          <CurrencyRow
            currency={viewSettings.currency}
            hasPrices={projectHasPrices}
            onChange={(currency) => onViewSettingsChange({ currency })}
          />
          <SwitchRow
            label="Measure clouds"
            help="Shows each cloud's area and perimeter with straight sides between its corners, as for a rectangle, so they may not be exact."
            checked={viewSettings.measureClouds}
            onChange={(measureClouds) => onViewSettingsChange({ measureClouds })}
          />
          <SelectRow
            label="Label classification"
            help="Shows the measurement's value from this classification in on-screen labels."
            value={viewSettings.labelClassificationDimensionId ?? ""}
            options={[
              { value: "", label: "None" },
              ...classificationDimensions
                .filter(
                  (dimension) =>
                    !dimension.archived ||
                    dimension.id === viewSettings.labelClassificationDimensionId,
                )
                .map((dimension) => ({ value: dimension.id, label: dimension.name })),
            ]}
            disabled={classificationDimensions.length === 0}
            onChange={(id) => onViewSettingsChange({ labelClassificationDimensionId: id || null })}
          />
          <SwitchRow
            label="Labels"
            help="Shows each measurement's value on the plan. Label size and background are in Canvas."
            checked={viewSettings.showLabels}
            onChange={(showLabels) => onViewSettingsChange({ showLabels })}
          />
          <SwitchRow
            label="Measurements"
            help="Shows measurements on the plan. Line thickness and fills are in Canvas."
            checked={viewSettings.showMeasurements}
            onChange={(showMeasurements) => onViewSettingsChange({ showMeasurements })}
          />
          <SwitchRow
            label="Calibration"
            help="Shows the reference line each scale was calibrated with."
            checked={viewSettings.showCalibration}
            onChange={(showCalibration) => onViewSettingsChange({ showCalibration })}
          />
        </ProjectGroup>
      )}
    </div>
  );
}
