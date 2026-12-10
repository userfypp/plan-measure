import type {
  ClassificationDimension,
  Measurement,
  MeasurementDecimalPlaces,
  MeasurementDisplayUnit,
  PageCalibration,
} from "../../types/domain";
import { measurementLabelText } from "../../features/viewer/labelContent";
import { setAppPreference, type AppPreferences } from "../../utils/appPreferences";
import { DEFAULT_MEASUREMENT_DECIMAL_PLACES } from "../../utils/format";
import type { ProjectViewSettings } from "../SettingsDialog";
import styles from "../SettingsDialog.module.css";
import { SelectRow, SettingsGroup, UNIT_OPTIONS } from "./settingsControls";

const THOUSANDS_OPTIONS = [
  { value: "none", label: "None" },
  { value: "space", label: "Space" },
  { value: "comma", label: "Comma" },
  { value: "point", label: "Point" },
] as const;

const DECIMAL_SEPARATOR_OPTIONS = [
  { value: "point", label: "Point" },
  { value: "comma", label: "Comma" },
] as const;

const LABEL_CONTENT_OPTIONS = [
  { value: "value", label: "Value" },
  { value: "name-value", label: "Name and value" },
] as const;

// One drawing unit is one millimetre, so the samples read as round, grouped values in every unit.
const SAMPLE_CALIBRATION: PageCalibration = {
  id: "label-preview",
  name: "Preview",
  mode: "uniform",
  start: { x: 0, y: 0 },
  end: { x: 1, y: 0 },
  referenceDistanceMm: 1,
};

// One sample per label shape, so every number and label setting shows its effect whatever is selected.
const SAMPLE_MEASUREMENTS = [
  {
    kind: "Length",
    measurement: {
      type: "line",
      name: "Wall",
      points: [
        { x: 0, y: 0 },
        { x: 1_234_567.891, y: 0 },
      ],
    },
  },
  {
    kind: "Perimeter and area",
    measurement: {
      type: "polygon",
      name: "Room",
      points: [
        { x: 0, y: 0 },
        { x: 30_000, y: 0 },
        { x: 30_000, y: 41_152.263 },
        { x: 0, y: 41_152.263 },
      ],
    },
  },
  {
    kind: "Count",
    measurement: {
      type: "count",
      name: "Doors",
      points: Array.from({ length: 12 }, (_, index) => ({ x: index, y: 0 })),
    },
  },
] as const satisfies readonly {
  kind: string;
  measurement: Pick<Measurement, "type" | "points" | "name">;
}[];

/** A sample shows the dimension's first value, as a measurement with that value would on the canvas. */
function sampleClassificationName(dimension: ClassificationDimension | undefined) {
  return dimension?.values.find((value) => !value.archived)?.name;
}

/**
 * The on-screen labels exactly as the canvas composes them from every number and label setting, on
 * fixed samples of each shape: the preview never depends on what is selected.
 */
function LabelPreview({
  displayUnit,
  decimalPlaces,
  areaDisplay,
  labelContent,
  classificationDimension,
}: {
  displayUnit: MeasurementDisplayUnit;
  decimalPlaces: MeasurementDecimalPlaces;
  areaDisplay: ProjectViewSettings["areaDisplay"];
  labelContent: AppPreferences["labelContent"];
  classificationDimension: ClassificationDimension | undefined;
}) {
  return (
    <SettingsGroup label="Preview" caption="Labels on the plan">
      <dl className={styles.labelPreviewList}>
        {SAMPLE_MEASUREMENTS.map(({ kind, measurement }) => (
          <div key={kind} className={styles.labelPreviewRow}>
            <dt>{kind}</dt>
            <dd>
              <output className={styles.labelPreviewValue} aria-live="polite">
                {measurementLabelText(
                  measurement,
                  SAMPLE_CALIBRATION,
                  displayUnit,
                  decimalPlaces,
                  areaDisplay,
                  labelContent,
                  sampleClassificationName(classificationDimension),
                )}
              </output>
            </dd>
          </div>
        ))}
      </dl>
    </SettingsGroup>
  );
}

export function MeasurementsSettingsSection({
  preferences,
  viewSettings,
  measurementDecimalPlaces,
  classificationDimensions,
}: {
  preferences: AppPreferences;
  viewSettings: ProjectViewSettings | null;
  measurementDecimalPlaces: MeasurementDecimalPlaces | null;
  classificationDimensions: readonly ClassificationDimension[];
}) {
  return (
    <div className={styles.settingList}>
      <SelectRow
        label="Thousands separator"
        help="Cannot match the decimal separator."
        value={preferences.thousandsSeparator}
        options={THOUSANDS_OPTIONS.map((option) =>
          option.value === preferences.decimalSeparator
            ? {
                ...option,
                disabled: true,
                tooltip: "Already used as the decimal separator",
              }
            : option,
        )}
        onChange={(value) => setAppPreference("thousandsSeparator", value)}
      />
      <SelectRow
        label="Decimal separator"
        help="Cannot match the thousands separator."
        value={preferences.decimalSeparator}
        options={DECIMAL_SEPARATOR_OPTIONS.map((option) =>
          option.value === preferences.thousandsSeparator
            ? {
                ...option,
                disabled: true,
                tooltip: "Already used as the thousands separator",
              }
            : option,
        )}
        onChange={(value) => setAppPreference("decimalSeparator", value)}
      />
      <SelectRow
        label="Label content"
        value={preferences.labelContent}
        options={LABEL_CONTENT_OPTIONS}
        onChange={(value) => setAppPreference("labelContent", value)}
      />
      <SelectRow
        label="Default unit for new plans"
        value={preferences.defaultDisplayUnit}
        options={UNIT_OPTIONS}
        onChange={(value) => setAppPreference("defaultDisplayUnit", value)}
      />
      <LabelPreview
        displayUnit={viewSettings?.displayUnit ?? preferences.defaultDisplayUnit}
        decimalPlaces={measurementDecimalPlaces ?? DEFAULT_MEASUREMENT_DECIMAL_PLACES}
        areaDisplay={viewSettings?.areaDisplay ?? "auto"}
        labelContent={preferences.labelContent}
        classificationDimension={classificationDimensions.find(
          (dimension) => dimension.id === viewSettings?.labelClassificationDimensionId,
        )}
      />
    </div>
  );
}
