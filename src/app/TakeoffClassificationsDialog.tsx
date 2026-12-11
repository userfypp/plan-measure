import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  AnchoredMenu,
  Badge,
  Button,
  ChevronDownIcon,
  CloseIcon,
  Dialog,
  IconButton,
  InlineField,
  Input,
  PlusIcon,
  SaveIcon,
  SearchIcon,
  Select,
  type AnchoredMenuItem,
} from "../components/ui";
import { ClassificationTemplateLibrary } from "../features/classification/ClassificationTemplateLibrary";
import { ClassificationValueRatesDialog } from "../features/classification/ClassificationValueRatesDialog";
import type {
  ClassificationTemplate,
  TemplateConflictPolicy,
} from "../features/classification/classificationTemplates";
import {
  createMeasurementTotals,
  type MeasurementTotalGroup,
  type MeasurementTotalsGrouping,
  type TotalQuantity,
} from "../features/measurements/measurementTotals";
import { ToolIcon } from "../features/viewer/ToolIcon";
import type {
  AreaDisplay,
  ClassificationCatalog,
  ClassificationDimension,
  ClassificationValue,
  ClassificationValueDerivation,
  ClassificationValuePrice,
  ClassificationValueRates,
  LinearUnit,
  MeasurementDecimalPlaces,
  MeasurementDisplayUnit,
  PageState,
} from "../types/domain";
import { useNumberFormatKey } from "../utils/appPreferences";
import { classificationNameKey, classificationSearchKey } from "../utils/classificationNames";
import { formatCost, formatUnitPrice } from "../utils/currencies";
import {
  formatAreaValue,
  formatDisplayNumber,
  formatLinearValue,
  formatVolumeValue,
  localizeNumberString,
} from "../utils/format";
import { fromMillimetres } from "../utils/units";
import styles from "./TakeoffClassificationsDialog.module.css";

export type StudioTab = "takeoff" | "classifications" | "templates";

type Breakdown = Exclude<MeasurementTotalsGrouping, "overall">;
type ChartMetric = "cost" | "area" | "length" | "count";

export interface TakeoffClassificationsDialogProps {
  initialTab: StudioTab;
  initialDimensionId?: string | null;
  pages: Readonly<Record<number, PageState>>;
  catalog: ClassificationCatalog;
  rates: ClassificationValueRates[];
  currency: string | null;
  displayUnit: MeasurementDisplayUnit;
  decimalPlaces: MeasurementDecimalPlaces;
  areaDisplay: AreaDisplay;
  measureClouds: boolean;
  pageLabelOverrides: Readonly<Record<number, string>>;
  sourcePageLabels: readonly string[] | null;
  disabled?: boolean;
  navigationBlocked?: boolean;
  onOpenMeasurement?: (pageNumber: number, measurementId: string) => void;
  onExport?: () => void;
  onCreateDimension: (name: string) => void;
  onRenameDimension: (dimensionId: string, name: string) => void;
  onDeleteDimension: (dimensionId: string) => void;
  onArchiveDimension: (dimensionId: string) => void;
  onRestoreDimension: (dimensionId: string) => void;
  onCreateValue: (dimensionId: string, name: string) => void;
  onRenameValue: (dimensionId: string, valueId: string, name: string) => void;
  onDeleteValue: (dimensionId: string, valueId: string) => void;
  onArchiveValue: (dimensionId: string, valueId: string) => void;
  onRestoreValue: (dimensionId: string, valueId: string) => void;
  onSetValueRates?: (
    valueId: string,
    derivation: ClassificationValueDerivation | null,
    price: ClassificationValuePrice | null,
    currency: string | null,
    wastePercent?: number,
    slopeFactor?: number,
  ) => boolean;
  onApplyTemplate?: (template: ClassificationTemplate, policy: TemplateConflictPolicy) => boolean;
  onClose: () => void;
}

const STUDIO_TABS: readonly { id: StudioTab; label: string }[] = [
  { id: "takeoff", label: "Takeoff" },
  { id: "classifications", label: "Classifications" },
  { id: "templates", label: "Templates" },
];

function MoreActionsIcon() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true" focusable="false">
      <circle cx="5" cy="10" r="1.35" />
      <circle cx="10" cy="10" r="1.35" />
      <circle cx="15" cy="10" r="1.35" />
    </svg>
  );
}

function formatQuantity(
  quantity: TotalQuantity,
  formatter: (value: number) => string,
): { text: string; unavailable: boolean; absent: boolean } {
  if (quantity.kind === "absent") return { text: "—", unavailable: false, absent: true };
  if (quantity.kind === "unavailable")
    return { text: "Not calculable", unavailable: true, absent: false };
  return { text: formatter(quantity.value), unavailable: false, absent: false };
}

function numericValue(quantity: TotalQuantity): number {
  return quantity.kind === "value" ? quantity.value : 0;
}

function formatDerivationCell(
  rates: ClassificationValueRates | undefined,
  unit: LinearUnit,
  decimalPlaces: MeasurementDecimalPlaces,
): string {
  const derivation = rates?.derivation;
  if (!derivation) return "—";
  const kind = derivation.source === "area" ? "Volume" : "Area";
  const factor = formatDisplayNumber(fromMillimetres(derivation.factorMm, unit), decimalPlaces);
  return `${kind} × ${factor} ${unit}`;
}

function formatAdjustmentsCell(rates: ClassificationValueRates | undefined): string {
  const parts: string[] = [];
  if (rates?.wastePercent !== undefined) {
    parts.push(`+${localizeNumberString(String(rates.wastePercent))}% waste`);
  }
  if (rates?.slopeFactor !== undefined) {
    parts.push(`×${localizeNumberString(String(rates.slopeFactor))} slope`);
  }
  return parts.length > 0 ? parts.join(" · ") : "—";
}

function formatPriceCell(
  rates: ClassificationValueRates | undefined,
  currency: string | null,
): string {
  const price = rates?.price;
  if (!price) return "—";
  const amount = formatUnitPrice(price.amount, currency);
  return price.unit === "each" ? `${amount} each` : `${amount}/${price.unit}`;
}

export default function TakeoffClassificationsDialog({
  initialTab,
  initialDimensionId = null,
  pages,
  catalog,
  rates,
  currency,
  displayUnit,
  decimalPlaces,
  areaDisplay,
  measureClouds,
  pageLabelOverrides,
  sourcePageLabels,
  disabled = false,
  navigationBlocked = false,
  onOpenMeasurement,
  onExport,
  onCreateDimension,
  onRenameDimension,
  onDeleteDimension,
  onArchiveDimension,
  onRestoreDimension,
  onCreateValue,
  onRenameValue,
  onDeleteValue,
  onArchiveValue,
  onRestoreValue,
  onSetValueRates,
  onApplyTemplate,
  onClose,
}: TakeoffClassificationsDialogProps) {
  useNumberFormatKey();
  const [activeTab, setActiveTab] = useState<StudioTab>(initialTab);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const linearUnit: LinearUnit = displayUnit === "ft-in" ? "ft" : displayUnit;

  // ---- Takeoff state ----
  const [breakdown, setBreakdown] = useState<Breakdown>(() =>
    catalog.dimensions.length > 0 ? "classification" : "page",
  );
  const [dimensionId, setDimensionId] = useState<string | null>(catalog.dimensions[0]?.id ?? null);
  const [preferredMetric, setPreferredMetric] = useState<ChartMetric | null>(null);
  const [expandedGroupKey, setExpandedGroupKey] = useState<string | null>(null);

  const effectiveBreakdown: Breakdown =
    breakdown === "classification" && catalog.dimensions.length === 0 ? "page" : breakdown;
  const activeBreakdownDimId = catalog.dimensions.some((dimension) => dimension.id === dimensionId)
    ? dimensionId
    : (catalog.dimensions[0]?.id ?? null);

  const overall = useMemo(
    () =>
      createMeasurementTotals({
        pages,
        catalog,
        grouping: "overall",
        classificationDimensionId: null,
        pageLabelOverrides,
        sourcePageLabels,
        measureClouds,
        rates,
      }),
    [catalog, measureClouds, pageLabelOverrides, pages, rates, sourcePageLabels],
  );

  const grouped = useMemo(
    () =>
      createMeasurementTotals({
        pages,
        catalog,
        grouping: effectiveBreakdown,
        classificationDimensionId:
          effectiveBreakdown === "classification" ? activeBreakdownDimId : null,
        pageLabelOverrides,
        sourcePageLabels,
        measureClouds,
        rates,
      }),
    [
      activeBreakdownDimId,
      catalog,
      effectiveBreakdown,
      measureClouds,
      pageLabelOverrides,
      pages,
      rates,
      sourcePageLabels,
    ],
  );

  const overallGroup = overall.groups[0];
  const formatLinear = (value: number) => formatLinearValue(value, displayUnit, decimalPlaces);
  const formatArea = (value: number) =>
    formatAreaValue(value, displayUnit, areaDisplay, decimalPlaces);
  const formatVolume = (value: number) => formatVolumeValue(value, displayUnit, decimalPlaces);
  const formatCount = (value: number) => localizeNumberString(String(value));
  const formatMoney = (value: number) => formatCost(value, currency);

  const hasDerived = useMemo(
    () =>
      grouped.groups.some(
        (group) => group.derivedArea.kind !== "absent" || group.derivedVolume.kind !== "absent",
      ),
    [grouped.groups],
  );
  const hasCost = useMemo(
    () => grouped.groups.some((group) => group.cost.kind !== "absent"),
    [grouped.groups],
  );

  const availableMetrics = useMemo(() => {
    const metrics: Array<{
      id: ChartMetric;
      label: string;
      get: (group: MeasurementTotalGroup) => number;
      format: (value: number) => string;
    }> = [];
    if (grouped.groups.some((group) => numericValue(group.cost) > 0)) {
      metrics.push({
        id: "cost",
        label: "Cost",
        get: (group) => numericValue(group.cost),
        format: formatMoney,
      });
    }
    if (grouped.groups.some((group) => numericValue(group.area) > 0)) {
      metrics.push({
        id: "area",
        label: "Area",
        get: (group) => numericValue(group.area),
        format: formatArea,
      });
    }
    if (grouped.groups.some((group) => numericValue(group.length) > 0)) {
      metrics.push({
        id: "length",
        label: "Length",
        get: (group) => numericValue(group.length),
        format: formatLinear,
      });
    }
    if (grouped.groups.some((group) => numericValue(group.count) > 0)) {
      metrics.push({
        id: "count",
        label: "Count",
        get: (group) => numericValue(group.count),
        format: formatCount,
      });
    }
    return metrics;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [grouped.groups, displayUnit, decimalPlaces, areaDisplay, currency]);

  const activeMetric =
    availableMetrics.find((metric) => metric.id === preferredMetric) ?? availableMetrics[0] ?? null;

  const chartBars = useMemo(() => {
    if (!activeMetric) return [];
    const rows = grouped.groups
      .map((group) => ({ key: group.key, label: group.label, value: activeMetric.get(group) }))
      .filter((row) => row.value > 0)
      .sort((a, b) => b.value - a.value);
    const total = rows.reduce((sum, row) => sum + row.value, 0);
    if (total <= 0) return [];
    return rows.map((row) => ({
      ...row,
      percent: Math.round((row.value / total) * 100),
      widthPercent: Math.max(2, (row.value / total) * 100),
    }));
  }, [activeMetric, grouped.groups]);

  // ---- Classifications studio state ----
  const [dimSearch, setDimSearch] = useState("");
  const [selectedDimId, setSelectedDimId] = useState<string | null>(
    initialDimensionId ?? catalog.dimensions[0]?.id ?? null,
  );
  const [newDimensionName, setNewDimensionName] = useState("");
  const [newDimensionError, setNewDimensionError] = useState<string | null>(null);
  const [newValueName, setNewValueName] = useState("");
  const [newValueError, setNewValueError] = useState<string | null>(null);
  const [renamingDimensionId, setRenamingDimensionId] = useState<string | null>(null);
  const [renamingValueId, setRenamingValueId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [renameError, setRenameError] = useState<string | null>(null);
  const [ratesTarget, setRatesTarget] = useState<{
    dimension: ClassificationDimension;
    value: ClassificationValue;
  } | null>(null);

  // ---- Templates state ----
  const [templateSearch, setTemplateSearch] = useState("");

  const ratesByValueId = useMemo(
    () => new Map(rates.map((entry) => [entry.valueId, entry])),
    [rates],
  );

  const normalizedDimSearch = classificationSearchKey(dimSearch.trim());
  const visibleDimensions = useMemo(() => {
    if (!normalizedDimSearch) return catalog.dimensions;
    return catalog.dimensions.filter(
      (dimension) =>
        classificationSearchKey(dimension.name).includes(normalizedDimSearch) ||
        dimension.values.some((value) =>
          classificationSearchKey(value.name).includes(normalizedDimSearch),
        ),
    );
  }, [catalog.dimensions, normalizedDimSearch]);

  const selectedDimension =
    catalog.dimensions.find((dimension) => dimension.id === selectedDimId) ??
    visibleDimensions[0] ??
    catalog.dimensions[0] ??
    null;

  function handleTabKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const index = STUDIO_TABS.findIndex((tab) => tab.id === activeTab);
    let nextIndex = -1;
    if (event.key === "ArrowRight") nextIndex = (index + 1) % STUDIO_TABS.length;
    else if (event.key === "ArrowLeft")
      nextIndex = (index - 1 + STUDIO_TABS.length) % STUDIO_TABS.length;
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = STUDIO_TABS.length - 1;
    if (nextIndex < 0) return;
    event.preventDefault();
    const nextTab = STUDIO_TABS[nextIndex]!;
    setActiveTab(nextTab.id);
    tabRefs.current[nextIndex]?.focus();
  }

  function submitNewDimension() {
    const trimmed = newDimensionName.trim();
    if (!trimmed) {
      setNewDimensionError("Enter a dimension name.");
      return;
    }
    const duplicate = catalog.dimensions.some(
      (dimension) => classificationNameKey(dimension.name) === classificationNameKey(trimmed),
    );
    if (duplicate) {
      setNewDimensionError("A dimension with this name already exists.");
      return;
    }
    onCreateDimension(trimmed);
    setNewDimensionName("");
    setNewDimensionError(null);
  }

  function submitNewValue(dimension: ClassificationDimension) {
    const trimmed = newValueName.trim();
    if (!trimmed) {
      setNewValueError("Enter a value name.");
      return;
    }
    const duplicate = dimension.values.some(
      (value) => classificationNameKey(value.name) === classificationNameKey(trimmed),
    );
    if (duplicate) {
      setNewValueError("A value with this name already exists.");
      return;
    }
    onCreateValue(dimension.id, trimmed);
    setNewValueName("");
    setNewValueError(null);
  }

  function submitRenameDimension(dimension: ClassificationDimension) {
    const trimmed = renameDraft.trim();
    if (!trimmed) {
      setRenameError("Enter a name.");
      return;
    }
    const duplicate = catalog.dimensions.some(
      (candidate) =>
        candidate.id !== dimension.id &&
        classificationNameKey(candidate.name) === classificationNameKey(trimmed),
    );
    if (duplicate) {
      setRenameError("A dimension with this name already exists.");
      return;
    }
    if (trimmed !== dimension.name) onRenameDimension(dimension.id, trimmed);
    setRenamingDimensionId(null);
    setRenameError(null);
  }

  function submitRenameValue(dimension: ClassificationDimension, value: ClassificationValue) {
    const trimmed = renameDraft.trim();
    if (!trimmed) {
      setRenameError("Enter a name.");
      return;
    }
    const duplicate = dimension.values.some(
      (candidate) =>
        candidate.id !== value.id &&
        classificationNameKey(candidate.name) === classificationNameKey(trimmed),
    );
    if (duplicate) {
      setRenameError("A value with this name already exists.");
      return;
    }
    if (trimmed !== value.name) onRenameValue(dimension.id, value.id, trimmed);
    setRenamingValueId(null);
    setRenameError(null);
  }

  function formatDerivedSummary(group: MeasurementTotalGroup): {
    text: string;
    unavailable: boolean;
  } {
    const parts: string[] = [];
    let unavailable = false;
    if (group.derivedArea.kind === "value") parts.push(formatArea(group.derivedArea.value));
    else if (group.derivedArea.kind === "unavailable") unavailable = true;
    if (group.derivedVolume.kind === "value") parts.push(formatVolume(group.derivedVolume.value));
    else if (group.derivedVolume.kind === "unavailable") unavailable = true;
    if (parts.length > 0) return { text: parts.join(" · "), unavailable: false };
    if (unavailable) return { text: "Not calculable", unavailable: true };
    return { text: "—", unavailable: false };
  }

  const kpiCards = useMemo(() => {
    const cards: Array<{ label: string; value: string; meta?: string }> = [];
    if (overallGroup) {
      if (overallGroup.area.kind === "value") {
        cards.push({ label: "Total area", value: formatArea(overallGroup.area.value) });
      }
      if (overallGroup.length.kind === "value") {
        cards.push({ label: "Total length", value: formatLinear(overallGroup.length.value) });
      } else if (overallGroup.perimeter.kind === "value") {
        cards.push({
          label: "Total perimeter",
          value: formatLinear(overallGroup.perimeter.value),
        });
      }
      if (overallGroup.count.kind === "value") {
        cards.push({ label: "Count items", value: formatCount(overallGroup.count.value) });
      }
      if (overallGroup.derivedVolume.kind === "value") {
        cards.push({
          label: "Derived volume",
          value: formatVolume(overallGroup.derivedVolume.value),
        });
      } else if (overallGroup.derivedArea.kind === "value") {
        cards.push({
          label: "Derived area",
          value: formatArea(overallGroup.derivedArea.value),
        });
      }
      if (overallGroup.cost.kind === "value") {
        cards.push({ label: "Estimated cost", value: formatMoney(overallGroup.cost.value) });
      }
    }
    cards.push({
      label: "Measurements",
      value: formatCount(overall.measurementCount),
      meta: overall.excludedCount > 0 ? `${overall.excludedCount} excluded` : "All pages",
    });
    return cards;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overall, overallGroup, displayUnit, decimalPlaces, areaDisplay, currency]);

  const colSpan = 5 + (hasDerived ? 1 : 0) + (hasCost ? 1 : 0);

  return (
    <>
      <Dialog
        open
        title="Takeoff & Classifications"
        className={styles.dialog}
        headerClassName={styles.dialogHeader}
        bodyClassName={styles.dialogBody}
        onClose={onClose}
        headerContent={
          <div
            role="tablist"
            aria-label="Workspace sections"
            className={styles.tabTrack}
            onKeyDown={handleTabKeyDown}
          >
            {STUDIO_TABS.map((tab, index) => (
              <button
                key={tab.id}
                ref={(node) => {
                  tabRefs.current[index] = node;
                }}
                id={`studio-tab-${tab.id}`}
                type="button"
                role="tab"
                className={styles.tab}
                aria-selected={activeTab === tab.id}
                aria-controls={`studio-panel-${tab.id}`}
                tabIndex={activeTab === tab.id ? 0 : -1}
                onClick={() => setActiveTab(tab.id)}
              >
                <span>{tab.label}</span>
                {tab.id === "classifications" && catalog.dimensions.length > 0 && (
                  <span className={styles.tabCount}>{catalog.dimensions.length}</span>
                )}
              </button>
            ))}
          </div>
        }
        actions={
          <>
            {onExport && (
              <Button
                size="compact"
                variant="ghost"
                className={styles.footerExport}
                onClick={() => {
                  onClose();
                  onExport();
                }}
              >
                Export…
              </Button>
            )}
            <Button size="compact" variant="primary" onClick={onClose}>
              Done
            </Button>
          </>
        }
      >
        {activeTab === "takeoff" && (
          <div
            id="studio-panel-takeoff"
            role="tabpanel"
            aria-labelledby="studio-tab-takeoff"
            className={styles.tabPanelTakeoff}
          >
            {overall.measurementCount === 0 ? (
              <div className={styles.emptyPane}>
                <p>No measurements in this project yet. Draw on a plan to see your takeoff here.</p>
              </div>
            ) : (
              <>
                <div className={styles.kpiGrid}>
                  {kpiCards.map((card) => (
                    <div key={card.label} className={styles.kpiCard}>
                      <div className={styles.kpiHeader}>
                        <span className={styles.kpiLabel}>{card.label}</span>
                        {card.meta && <span className={styles.kpiMeta}>{card.meta}</span>}
                      </div>
                      <span className={styles.kpiValue} title={card.value}>
                        {card.value}
                      </span>
                    </div>
                  ))}
                </div>

                {overall.excludedCount > 0 && (
                  <div className={styles.notice} role="status">
                    {overall.excludedCount} measurement
                    {overall.excludedCount === 1 ? " was" : "s were"} excluded because{" "}
                    {overall.excludedCount === 1 ? "it cannot" : "they cannot"} be calculated.
                  </div>
                )}

                <section className={styles.chartSection} aria-label="Takeoff distribution">
                  <div className={styles.chartHeader}>
                    <div className={styles.chartControls}>
                      <div className={styles.controlGroup}>
                        <span className={styles.controlLabel}>Group by</span>
                        <Select<Breakdown>
                          label="Group takeoff by"
                          className={styles.controlSelect}
                          value={effectiveBreakdown}
                          options={[
                            ...(catalog.dimensions.length > 0
                              ? [{ value: "classification" as const, label: "Classification" }]
                              : []),
                            { value: "page", label: "Page" },
                            { value: "type", label: "Type" },
                          ]}
                          onChange={(next) => {
                            setBreakdown(next);
                            setExpandedGroupKey(null);
                          }}
                        />
                      </div>
                      {effectiveBreakdown === "classification" && catalog.dimensions.length > 0 && (
                        <div className={styles.controlGroup}>
                          <span className={styles.controlLabel}>Dimension</span>
                          <Select
                            label="Classification dimension"
                            className={styles.controlSelect}
                            value={activeBreakdownDimId ?? ""}
                            options={catalog.dimensions.map((dimension) => ({
                              value: dimension.id,
                              label: `${dimension.name}${dimension.archived ? " (archived)" : ""}`,
                            }))}
                            onChange={(next) => {
                              setDimensionId(next || null);
                              setExpandedGroupKey(null);
                            }}
                          />
                        </div>
                      )}
                    </div>
                    {availableMetrics.length > 1 && (
                      <div className={styles.metricTabs} role="group" aria-label="Chart metric">
                        {availableMetrics.map((metric) => (
                          <button
                            key={metric.id}
                            type="button"
                            className={styles.metricButton}
                            aria-pressed={activeMetric?.id === metric.id}
                            onClick={() => setPreferredMetric(metric.id)}
                          >
                            {metric.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {activeMetric && chartBars.length > 0 && (
                    <div className={styles.barArea}>
                      <div className={styles.barColumnsHeader}>
                        <h3 className={styles.sectionTitle}>
                          Distribution by {activeMetric.label}
                        </h3>
                        <span aria-hidden="true" />
                        <span className={styles.barColumnLabel}>{activeMetric.label}</span>
                        <span className={styles.barColumnLabel}>Share</span>
                      </div>
                      <ul className={styles.barList}>
                        {chartBars.map((bar) => (
                          <li key={bar.key} className={styles.barRow}>
                            <span className={styles.barLabel} title={bar.label}>
                              {bar.label}
                            </span>
                            <div className={styles.barTrack} aria-hidden="true">
                              <div
                                className={styles.barFill}
                                style={{ width: `${bar.widthPercent}%` }}
                              />
                            </div>
                            <span className={styles.barAmount}>
                              {activeMetric.format(bar.value)}
                            </span>
                            <span className={styles.barPercent}>{bar.percent}%</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </section>

                <div className={styles.takeoffTableWrap}>
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th scope="col">Group</th>
                        <th scope="col" className={styles.num}>
                          Count
                        </th>
                        <th scope="col" className={styles.num}>
                          Length
                        </th>
                        <th scope="col" className={styles.num}>
                          Perimeter
                        </th>
                        <th scope="col" className={styles.num}>
                          Area
                        </th>
                        {hasDerived && (
                          <th scope="col" className={styles.num}>
                            Derived
                          </th>
                        )}
                        {hasCost && (
                          <th scope="col" className={styles.num}>
                            Cost
                          </th>
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {grouped.groups.map((group) => {
                        const sources = grouped.sourcesByGroup.get(group.key) ?? [];
                        const expanded = expandedGroupKey === group.key;
                        const countCell = formatQuantity(group.count, formatCount);
                        const lengthCell = formatQuantity(group.length, formatLinear);
                        const perimeterCell = formatQuantity(group.perimeter, formatLinear);
                        const areaCell = formatQuantity(group.area, formatArea);
                        const derivedCell = formatDerivedSummary(group);
                        const costCell = formatQuantity(group.cost, formatMoney);
                        return [
                          <tr key={group.key}>
                            <td>
                              <button
                                type="button"
                                className={styles.groupButton}
                                aria-expanded={expanded}
                                onClick={() => setExpandedGroupKey(expanded ? null : group.key)}
                              >
                                <ChevronDownIcon className={styles.groupChevron} />
                                <span>{group.label}</span>
                                {group.archived && <Badge>Archived</Badge>}
                              </button>
                            </td>
                            <td
                              className={`${styles.num} ${countCell.absent ? styles.muted : countCell.unavailable ? styles.unavailable : ""}`}
                            >
                              {countCell.text}
                            </td>
                            <td
                              className={`${styles.num} ${lengthCell.absent ? styles.muted : lengthCell.unavailable ? styles.unavailable : ""}`}
                            >
                              {lengthCell.text}
                            </td>
                            <td
                              className={`${styles.num} ${perimeterCell.absent ? styles.muted : perimeterCell.unavailable ? styles.unavailable : ""}`}
                            >
                              {perimeterCell.text}
                            </td>
                            <td
                              className={`${styles.num} ${areaCell.absent ? styles.muted : areaCell.unavailable ? styles.unavailable : ""}`}
                            >
                              {areaCell.text}
                            </td>
                            {hasDerived && (
                              <td
                                className={`${styles.num} ${derivedCell.text === "—" ? styles.muted : derivedCell.unavailable ? styles.unavailable : ""}`}
                              >
                                {derivedCell.text}
                              </td>
                            )}
                            {hasCost && (
                              <td
                                className={`${styles.num} ${costCell.absent ? styles.muted : costCell.unavailable ? styles.unavailable : ""}`}
                              >
                                {costCell.text}
                              </td>
                            )}
                          </tr>,
                          expanded && sources.length > 0 ? (
                            <tr key={`${group.key}-sources`} className={styles.sourcesRow}>
                              <td colSpan={colSpan}>
                                <ul className={styles.sourcesList}>
                                  {sources.map((source) => (
                                    <li key={source.measurement.id}>
                                      <button
                                        type="button"
                                        className={styles.sourceItem}
                                        disabled={navigationBlocked || !onOpenMeasurement}
                                        onClick={() => {
                                          onClose();
                                          onOpenMeasurement?.(
                                            source.pageNumber,
                                            source.measurement.id,
                                          );
                                        }}
                                      >
                                        <span className={styles.sourceLeft}>
                                          <span className={styles.sourceGlyph} aria-hidden="true">
                                            <ToolIcon name={source.measurement.type} />
                                          </span>
                                          <span className={styles.sourceName}>
                                            {source.measurement.name}
                                          </span>
                                        </span>
                                        <span className={styles.sourceMeta}>
                                          {source.pageLabel}
                                        </span>
                                      </button>
                                    </li>
                                  ))}
                                </ul>
                              </td>
                            </tr>
                          ) : null,
                        ];
                      })}
                    </tbody>
                    {overallGroup && (
                      <tfoot>
                        <tr>
                          <td>Total</td>
                          <td className={styles.num}>
                            {formatQuantity(overallGroup.count, formatCount).text}
                          </td>
                          <td className={styles.num}>
                            {formatQuantity(overallGroup.length, formatLinear).text}
                          </td>
                          <td className={styles.num}>
                            {formatQuantity(overallGroup.perimeter, formatLinear).text}
                          </td>
                          <td className={styles.num}>
                            {formatQuantity(overallGroup.area, formatArea).text}
                          </td>
                          {hasDerived && (
                            <td className={styles.num}>
                              {formatDerivedSummary(overallGroup).text}
                            </td>
                          )}
                          {hasCost && (
                            <td className={styles.num}>
                              {formatQuantity(overallGroup.cost, formatMoney).text}
                            </td>
                          )}
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>
              </>
            )}
          </div>
        )}

        {activeTab === "classifications" && (
          <div
            id="studio-panel-classifications"
            role="tabpanel"
            aria-labelledby="studio-tab-classifications"
            className={styles.tabPanelFlush}
          >
            <div className={styles.dimSidebar}>
              <div className={styles.dimSearch}>
                <Input
                  type="search"
                  aria-label="Filter dimensions"
                  placeholder="Search"
                  leading={<SearchIcon />}
                  value={dimSearch}
                  onChange={(event) => setDimSearch(event.target.value)}
                  onClear={() => setDimSearch("")}
                />
              </div>
              <ul className={styles.dimList} aria-label="Classification dimensions">
                {visibleDimensions.map((dimension) => (
                  <li key={dimension.id}>
                    <button
                      type="button"
                      className={styles.dimButton}
                      aria-current={selectedDimension?.id === dimension.id ? "true" : undefined}
                      onClick={() => {
                        setSelectedDimId(dimension.id);
                        setNewValueName("");
                        setNewValueError(null);
                        setRenamingDimensionId(null);
                        setRenamingValueId(null);
                      }}
                    >
                      <span className={styles.dimName}>{dimension.name}</span>
                      <span className={styles.dimMeta}>
                        {dimension.archived && <Badge>Archived</Badge>}
                        <span>{dimension.values.length}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              <div className={styles.dimCreate}>
                <InlineField
                  aria-label="New dimension name"
                  placeholder="New dimension"
                  value={newDimensionName}
                  error={newDimensionError}
                  disabled={disabled}
                  onChange={(event) => {
                    setNewDimensionName(event.target.value);
                    setNewDimensionError(null);
                  }}
                  onSubmit={(event) => {
                    event.preventDefault();
                    submitNewDimension();
                  }}
                  actions={
                    <IconButton
                      type="submit"
                      icon={<PlusIcon />}
                      aria-label="Add dimension"
                      tooltip="Add dimension"
                      disabled={disabled}
                    />
                  }
                />
              </div>
            </div>

            <div className={styles.dimMain}>
              {!selectedDimension ? (
                <div className={styles.emptyPane}>
                  <p>
                    Create a dimension on the left or apply a saved template to organize
                    measurements and unit prices.
                  </p>
                  {onApplyTemplate && (
                    <Button
                      size="compact"
                      variant="secondary"
                      onClick={() => setActiveTab("templates")}
                    >
                      Browse templates
                    </Button>
                  )}
                </div>
              ) : (
                <>
                  <header className={styles.dimHeader}>
                    {renamingDimensionId === selectedDimension.id ? (
                      <InlineField
                        aria-label="Rename dimension"
                        value={renameDraft}
                        error={renameError}
                        autoFocus
                        disabled={disabled}
                        onChange={(event) => {
                          setRenameDraft(event.target.value);
                          setRenameError(null);
                        }}
                        onKeyDown={(event) => {
                          if (event.key === "Escape") {
                            event.stopPropagation();
                            setRenamingDimensionId(null);
                            setRenameError(null);
                          }
                        }}
                        onSubmit={(event) => {
                          event.preventDefault();
                          submitRenameDimension(selectedDimension);
                        }}
                        actions={
                          <>
                            <IconButton
                              icon={<CloseIcon />}
                              aria-label="Cancel"
                              tooltip="Cancel"
                              onClick={() => {
                                setRenamingDimensionId(null);
                                setRenameError(null);
                              }}
                            />
                            <IconButton
                              type="submit"
                              tone="primary"
                              icon={<SaveIcon />}
                              aria-label="Save"
                              tooltip="Save"
                              disabled={disabled}
                            />
                          </>
                        }
                      />
                    ) : (
                      <div className={styles.dimHeaderTitle}>
                        <h3>{selectedDimension.name}</h3>
                        {selectedDimension.archived && <Badge>Archived</Badge>}
                      </div>
                    )}
                    <div className={styles.dimHeaderActions}>
                      {!selectedDimension.archived && (
                        <Button
                          size="compact"
                          variant="ghost"
                          disabled={disabled}
                          onClick={() => {
                            setRenamingDimensionId(selectedDimension.id);
                            setRenamingValueId(null);
                            setRenameDraft(selectedDimension.name);
                            setRenameError(null);
                          }}
                        >
                          Rename
                        </Button>
                      )}
                      {selectedDimension.archived ? (
                        <Button
                          size="compact"
                          variant="ghost"
                          disabled={disabled}
                          onClick={() => onRestoreDimension(selectedDimension.id)}
                        >
                          Restore
                        </Button>
                      ) : (
                        <Button
                          size="compact"
                          variant="ghost"
                          disabled={disabled}
                          onClick={() => onArchiveDimension(selectedDimension.id)}
                        >
                          Archive
                        </Button>
                      )}
                      <Button
                        size="compact"
                        variant="dangerSecondary"
                        disabled={disabled}
                        onClick={() => onDeleteDimension(selectedDimension.id)}
                      >
                        Delete
                      </Button>
                    </div>
                  </header>

                  <div className={styles.dimContent}>
                    <div className={styles.valuesCard}>
                      {selectedDimension.values.length > 0 ? (
                        <div className={styles.valuesTableScroll}>
                          <table className={styles.table}>
                            <thead>
                              <tr>
                                <th scope="col">Value</th>
                                <th scope="col">Derivation</th>
                                <th scope="col">Adjustments</th>
                                <th scope="col" className={styles.num}>
                                  Unit price
                                </th>
                                <th scope="col" className={styles.num}>
                                  <span className={styles.visuallyHidden}>Actions</span>
                                </th>
                              </tr>
                            </thead>
                            <tbody>
                              {selectedDimension.values.map((value) => {
                                const valueRates = ratesByValueId.get(value.id);
                                const derivationText = formatDerivationCell(
                                  valueRates,
                                  linearUnit,
                                  decimalPlaces,
                                );
                                const adjustmentsText = formatAdjustmentsCell(valueRates);
                                const priceText = formatPriceCell(valueRates, currency);
                                const canEditRates =
                                  Boolean(onSetValueRates) &&
                                  !selectedDimension.archived &&
                                  !value.archived &&
                                  !disabled;
                                const rowMenuItems: AnchoredMenuItem[] = value.archived
                                  ? [
                                      {
                                        id: "restore",
                                        label: "Restore",
                                        disabled,
                                        onSelect: () =>
                                          onRestoreValue(selectedDimension.id, value.id),
                                      },
                                      {
                                        id: "delete",
                                        label: "Delete",
                                        disabled,
                                        onSelect: () =>
                                          onDeleteValue(selectedDimension.id, value.id),
                                      },
                                    ]
                                  : [
                                      {
                                        id: "rename",
                                        label: "Rename",
                                        disabled,
                                        onSelect: () => {
                                          setRenamingValueId(value.id);
                                          setRenamingDimensionId(null);
                                          setRenameDraft(value.name);
                                          setRenameError(null);
                                        },
                                      },
                                      {
                                        id: "archive",
                                        label: "Archive",
                                        disabled,
                                        onSelect: () =>
                                          onArchiveValue(selectedDimension.id, value.id),
                                      },
                                      {
                                        id: "delete",
                                        label: "Delete",
                                        disabled,
                                        onSelect: () =>
                                          onDeleteValue(selectedDimension.id, value.id),
                                      },
                                    ];

                                return (
                                  <tr key={value.id}>
                                    <td>
                                      {renamingValueId === value.id ? (
                                        <InlineField
                                          aria-label="Rename value"
                                          value={renameDraft}
                                          error={renameError}
                                          autoFocus
                                          disabled={disabled}
                                          onChange={(event) => {
                                            setRenameDraft(event.target.value);
                                            setRenameError(null);
                                          }}
                                          onKeyDown={(event) => {
                                            if (event.key === "Escape") {
                                              event.stopPropagation();
                                              setRenamingValueId(null);
                                              setRenameError(null);
                                            }
                                          }}
                                          onSubmit={(event) => {
                                            event.preventDefault();
                                            submitRenameValue(selectedDimension, value);
                                          }}
                                          actions={
                                            <>
                                              <IconButton
                                                icon={<CloseIcon />}
                                                aria-label="Cancel"
                                                tooltip="Cancel"
                                                onClick={() => {
                                                  setRenamingValueId(null);
                                                  setRenameError(null);
                                                }}
                                              />
                                              <IconButton
                                                type="submit"
                                                tone="primary"
                                                icon={<SaveIcon />}
                                                aria-label="Save"
                                                tooltip="Save"
                                                disabled={disabled}
                                              />
                                            </>
                                          }
                                        />
                                      ) : (
                                        <span className={styles.dimHeaderTitle}>
                                          <span>{value.name}</span>
                                          {value.archived && <Badge>Archived</Badge>}
                                        </span>
                                      )}
                                    </td>
                                    <td className={derivationText === "—" ? styles.muted : undefined}>
                                      {derivationText}
                                    </td>
                                    <td
                                      className={adjustmentsText === "—" ? styles.muted : undefined}
                                    >
                                      {adjustmentsText}
                                    </td>
                                    <td
                                      className={`${styles.num} ${priceText === "—" ? styles.muted : ""}`}
                                    >
                                      {priceText}
                                    </td>
                                    <td>
                                      <div className={styles.valueActionsCell}>
                                        {canEditRates && (
                                          <Button
                                            size="compact"
                                            variant="ghost"
                                            onClick={() =>
                                              setRatesTarget({ dimension: selectedDimension, value })
                                            }
                                          >
                                            {valueRates ? "Edit rates" : "Set rates"}
                                          </Button>
                                        )}
                                        <AnchoredMenu
                                          trigger={<MoreActionsIcon />}
                                          triggerProps={{
                                            className: styles.valueMenuTrigger,
                                            "aria-label": `Actions for ${value.name}`,
                                            disabled,
                                          }}
                                          label={`Actions for ${value.name}`}
                                          items={rowMenuItems}
                                          placement="bottom-end"
                                        />
                                      </div>
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      ) : (
                        <div className={styles.emptyValues}>
                          <p>No values in {selectedDimension.name} yet.</p>
                        </div>
                      )}

                      {!selectedDimension.archived && (
                        <div className={styles.addValueFooter}>
                          <div className={styles.addValueRow}>
                            <InlineField
                              aria-label={`Add value to ${selectedDimension.name}`}
                              placeholder="Add value"
                              value={newValueName}
                              error={newValueError}
                              disabled={disabled}
                              onChange={(event) => {
                                setNewValueName(event.target.value);
                                setNewValueError(null);
                              }}
                              onSubmit={(event) => {
                                event.preventDefault();
                                submitNewValue(selectedDimension);
                              }}
                              actions={
                                <IconButton
                                  type="submit"
                                  icon={<PlusIcon />}
                                  aria-label="Add value"
                                  tooltip="Add value"
                                  disabled={disabled}
                                />
                              }
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        {activeTab === "templates" && (
          <div
            id="studio-panel-templates"
            role="tabpanel"
            aria-labelledby="studio-tab-templates"
            className={styles.tabPanelTemplates}
          >
            {onApplyTemplate ? (
              <>
                <div className={styles.templatesSearch}>
                  <Input
                    type="search"
                    aria-label="Search templates"
                    placeholder="Search templates"
                    leading={<SearchIcon />}
                    value={templateSearch}
                    onChange={(event) => setTemplateSearch(event.target.value)}
                    onClear={() => setTemplateSearch("")}
                  />
                </div>
                <ClassificationTemplateLibrary
                  variant="studio"
                  catalog={catalog}
                  rates={rates}
                  currency={currency}
                  disabled={disabled}
                  search={templateSearch}
                  onApply={onApplyTemplate}
                />
              </>
            ) : (
              <div className={styles.emptyPane}>
                <p>Templates are unavailable for this project.</p>
              </div>
            )}
          </div>
        )}
      </Dialog>

      {ratesTarget && onSetValueRates && (
        <ClassificationValueRatesDialog
          valueId={ratesTarget.value.id}
          dimensionName={ratesTarget.dimension.name}
          valueName={ratesTarget.value.name}
          rates={ratesByValueId.get(ratesTarget.value.id)}
          currency={currency}
          displayUnit={displayUnit}
          onSave={(derivation, price, newCurrency, wastePercent, slopeFactor) =>
            onSetValueRates(
              ratesTarget.value.id,
              derivation,
              price,
              newCurrency,
              wastePercent,
              slopeFactor,
            )
          }
          onClose={() => setRatesTarget(null)}
        />
      )}
    </>
  );
}
