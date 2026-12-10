import type { ClassificationDimension } from "../../types/domain";
import {
  CURRENT_PAGE_FILTER,
  UNCLASSIFIED_FILTER,
  initialMeasurementFilters,
  type DefaultMeasurementFilters,
} from "../../features/measurements/measurementFilters";
import { pickDefaultMeasurementFilters } from "../../features/measurements/defaultMeasurementFilters";
import { setAppPreference, type AppPreferences } from "../../utils/appPreferences";
import { MEASUREMENT_TYPES, measurementPathSpecs } from "../../utils/geometry";
import type { ProjectViewSettings } from "../SettingsDialog";
import styles from "../SettingsDialog.module.css";
import { ProjectGroup, SelectRow } from "./settingsControls";

const FILTER_PAGE_OPTIONS = [
  { value: "", label: "All pages" },
  { value: CURRENT_PAGE_FILTER, label: "This page" },
];

const FILTER_TYPE_OPTIONS = [
  { value: "", label: "All types" },
  ...MEASUREMENT_TYPES.map((type) => ({
    value: type as string,
    label: measurementPathSpecs[type].label,
  })),
];

const FILTER_SCALE_OPTIONS = [
  { value: "", label: "All scales" },
  { value: "active", label: "Active scale" },
  { value: "other", label: "Other scales" },
];

const FILTER_VISIBILITY_OPTIONS = [
  { value: "", label: "All" },
  { value: "true", label: "Visible" },
  { value: "false", label: "Hidden" },
];

/** All a device-wide default can say about classification: a value only exists inside one project. */
const APP_FILTER_CLASSIFICATION_OPTIONS = [
  { value: "", label: "All classifications" },
  { value: UNCLASSIFIED_FILTER, label: "Unclassified" },
];

const FILTER_SOURCE_OPTIONS = [
  { value: "app", label: "Same as all projects" },
  { value: "project", label: "Custom" },
] as const;

/** The classification choices of one project, labelled as the measurement filters label them. */
function projectClassificationOptions(
  dimensions: readonly ClassificationDimension[],
  chosen: string,
) {
  const options = [
    ...APP_FILTER_CLASSIFICATION_OPTIONS,
    ...dimensions.flatMap((dimension) =>
      dimension.values.map((value) => ({
        value: value.id,
        label: `${dimension.name}: ${value.name}`,
      })),
    ),
  ];
  // A deleted value stays visible, as in the measurement filters, so the row never reads blank.
  return chosen && !options.some((option) => option.value === chosen)
    ? [...options, { value: chosen, label: "Removed value" }]
    : options;
}

/** The five default filters as rows; Classification offers the options of the level being edited. */
function DefaultFilterRows({
  filters,
  classificationOptions,
  labelSuffix = "",
  onChange,
}: {
  filters: DefaultMeasurementFilters;
  classificationOptions: readonly { value: string; label: string }[];
  /** Appended to each label where the rows sit among settings that are not filters. */
  labelSuffix?: string;
  onChange: (filters: DefaultMeasurementFilters) => void;
}) {
  const change = (key: keyof DefaultMeasurementFilters) => (value: string) =>
    onChange({ ...filters, [key]: value });
  return (
    <>
      <SelectRow
        label={`Page${labelSuffix}`}
        value={filters.page}
        options={FILTER_PAGE_OPTIONS}
        onChange={change("page")}
      />
      <SelectRow
        label={`Type${labelSuffix}`}
        value={filters.type}
        options={FILTER_TYPE_OPTIONS}
        onChange={change("type")}
      />
      <SelectRow
        label={`Scale${labelSuffix}`}
        value={filters.scale}
        options={FILTER_SCALE_OPTIONS}
        onChange={change("scale")}
      />
      <SelectRow
        label={`Classification${labelSuffix}`}
        value={filters.classification}
        options={classificationOptions}
        onChange={change("classification")}
      />
      <SelectRow
        label={`Visibility${labelSuffix}`}
        value={filters.visibility}
        options={FILTER_VISIBILITY_OPTIONS}
        onChange={change("visibility")}
      />
    </>
  );
}

export function FiltersSettingsSection({
  preferences,
  viewSettings,
  classificationDimensions,
  onViewSettingsChange,
}: {
  preferences: AppPreferences;
  viewSettings: ProjectViewSettings | null;
  classificationDimensions: readonly ClassificationDimension[];
  onViewSettingsChange?: (settings: Partial<ProjectViewSettings>) => void;
}) {
  return (
    <div className={styles.settingList}>
      <DefaultFilterRows
        filters={preferences.defaultMeasurementFilters}
        classificationOptions={APP_FILTER_CLASSIFICATION_OPTIONS}
        onChange={(value) => setAppPreference("defaultMeasurementFilters", value)}
      />
      {viewSettings && onViewSettingsChange && (
        <ProjectGroup>
          <SelectRow<(typeof FILTER_SOURCE_OPTIONS)[number]["value"]>
            label="Default filters"
            help="Filters applied to the measurement list when this project opens. Clear filters still shows everything."
            value={viewSettings.defaultMeasurementFilters ? "project" : "app"}
            options={FILTER_SOURCE_OPTIONS}
            onChange={(source) =>
              onViewSettingsChange({
                defaultMeasurementFilters:
                  source === "project"
                    ? pickDefaultMeasurementFilters(
                        initialMeasurementFilters(null, preferences.defaultMeasurementFilters),
                      )
                    : null,
              })
            }
          />
          {viewSettings.defaultMeasurementFilters && (
            <DefaultFilterRows
              filters={viewSettings.defaultMeasurementFilters}
              labelSuffix=" filter"
              classificationOptions={projectClassificationOptions(
                classificationDimensions,
                viewSettings.defaultMeasurementFilters.classification,
              )}
              onChange={(defaultMeasurementFilters) =>
                onViewSettingsChange({ defaultMeasurementFilters })
              }
            />
          )}
        </ProjectGroup>
      )}
    </div>
  );
}
