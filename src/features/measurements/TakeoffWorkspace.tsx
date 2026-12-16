import { memo, useEffect, useId, useMemo, useRef, useState } from "react";
import { useNumberFormatKey } from "../../utils/appPreferences";
import {
  Badge,
  Button,
  ChevronLeftIcon,
  ChevronRightIcon,
  ExpandIcon,
  EyeIcon,
  IconButton,
} from "../../components/ui";
import type {
  AreaDisplay,
  ClassificationCatalog,
  ClassificationValueRates,
  MeasurementDecimalPlaces,
  MeasurementDisplayUnit,
  PageState,
} from "../../types/domain";
import { formatCost } from "../../utils/currencies";
import {
  formatAreaValue,
  formatLinearValue,
  formatVolumeValue,
  localizeNumberString,
} from "../../utils/format";
import {
  createMeasurementTotals,
  type MeasurementTotalGroup,
  type TotalQuantity,
  type TakeoffMeasurementSource,
  type TakeoffExclusionReason,
} from "./measurementTotals";
import { measurementPathSpecs } from "../../utils/geometry";
import { ToolIcon } from "../viewer/ToolIcon";
import styles from "./TakeoffWorkspace.module.css";

export interface TakeoffWorkspaceProps {
  pages: Readonly<Record<number, PageState>>;
  catalog: ClassificationCatalog;
  /** Derivation factors and unit prices per classification value; without them neither is shown. */
  classificationRates?: readonly ClassificationValueRates[];
  /** The project's currency, shown with every cost. */
  currency?: string | null;
  displayUnit: MeasurementDisplayUnit;
  decimalPlaces: MeasurementDecimalPlaces;
  areaDisplay: AreaDisplay;
  /** Whether revision clouds count towards the totals (a project setting). */
  measureClouds?: boolean;
  pageLabelOverrides: Readonly<Record<number, string>>;
  sourcePageLabels: readonly string[] | null;
  onOpenMeasurement?: (pageNumber: number, measurementId: string) => void;
  onOpenStudio?: (
    tab?: "takeoff" | "classifications" | "templates",
    dimensionId?: string | null,
  ) => void;
  navigationBlocked?: boolean;
  reviewExcludedRequest?: number;
}

interface QuantityFormats {
  displayUnit: MeasurementDisplayUnit;
  decimalPlaces: MeasurementDecimalPlaces;
  areaDisplay: AreaDisplay;
  currency: string | null;
}

interface QuantityRow {
  label: string;
  quantity: TotalQuantity;
  format: (value: number) => string;
}

function geometryRows(group: MeasurementTotalGroup, formats: QuantityFormats): QuantityRow[] {
  const { displayUnit, decimalPlaces, areaDisplay } = formats;
  const linear = (value: number) => formatLinearValue(value, displayUnit, decimalPlaces);
  return [
    { label: "Length", quantity: group.length, format: linear },
    { label: "Perimeter", quantity: group.perimeter, format: linear },
    {
      label: "Area",
      quantity: group.area,
      format: (value) => formatAreaValue(value, displayUnit, areaDisplay, decimalPlaces),
    },
    {
      label: "Count",
      quantity: group.count,
      format: (value) => localizeNumberString(String(value)),
    },
  ];
}

function computedRows(group: MeasurementTotalGroup, formats: QuantityFormats): QuantityRow[] {
  const { displayUnit, decimalPlaces, areaDisplay, currency } = formats;
  return [
    {
      label: "Derived area",
      quantity: group.derivedArea,
      format: (value) => formatAreaValue(value, displayUnit, areaDisplay, decimalPlaces),
    },
    {
      label: "Derived volume",
      quantity: group.derivedVolume,
      format: (value) => formatVolumeValue(value, displayUnit, decimalPlaces),
    },
    { label: "Cost", quantity: group.cost, format: (value) => formatCost(value, currency) },
  ];
}

const shown = (rows: readonly QuantityRow[]) =>
  rows.filter((row) => row.quantity.kind !== "absent");

function Quantity({ row }: { row: QuantityRow }) {
  const { label, quantity, format } = row;
  if (quantity.kind === "absent") return null;
  const value = quantity.kind === "value" ? format(quantity.value) : "Not calculable";
  return (
    <div className={styles.quantity}>
      <dt>{label}</dt>
      <dd data-unavailable={quantity.kind === "unavailable" || undefined}>{value}</dd>
    </div>
  );
}

function Quantities({ rows }: { rows: readonly QuantityRow[] }) {
  const visible = shown(rows);
  if (visible.length === 0) return null;
  return (
    <dl className={styles.summaryQuantities}>
      {visible.map((row) => (
        <Quantity key={row.label} row={row} />
      ))}
    </dl>
  );
}

export const TakeoffWorkspace = memo(function TakeoffWorkspace(props: TakeoffWorkspaceProps) {
  const currency = props.currency ?? null;
  const formats: QuantityFormats = {
    displayUnit: props.displayUnit,
    decimalPlaces: props.decimalPlaces,
    areaDisplay: props.areaDisplay,
    currency,
  };
  useNumberFormatKey();
  const excludedListId = useId();
  const request = props.reviewExcludedRequest ?? 0;
  const [inspection, setInspection] = useState({ request: 0, open: false });
  const inspectExcluded = inspection.request !== request || inspection.open;
  const excludedSection = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!request) return;
    // Wait for Export to restore focus to its trigger before focusing the first repair.
    const frame = window.requestAnimationFrame(() => {
      const section = excludedSection.current;
      const row = section?.querySelector<HTMLButtonElement>("li button:enabled");
      (row ?? section?.querySelector("button"))?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [request]);

  const overall = useMemo(
    () =>
      createMeasurementTotals({
        pages: props.pages,
        catalog: props.catalog,
        grouping: "overall",
        classificationDimensionId: null,
        pageLabelOverrides: props.pageLabelOverrides,
        sourcePageLabels: props.sourcePageLabels,
        measureClouds: props.measureClouds,
        rates: props.classificationRates,
      }),
    [
      props.catalog,
      props.classificationRates,
      props.measureClouds,
      props.pageLabelOverrides,
      props.pages,
      props.sourcePageLabels,
    ],
  );

  const overallGroup = overall.groups[0];
  const ratesAcrossDimensions = useMemo(() => {
    const ratedValueIds = new Set((props.classificationRates ?? []).map((entry) => entry.valueId));
    return (
      props.catalog.dimensions.filter((dimension) =>
        dimension.values.some((value) => ratedValueIds.has(value.id)),
      ).length > 1
    );
  }, [props.catalog, props.classificationRates]);

  const projectGeometry = overallGroup ? geometryRows(overallGroup, formats) : [];
  const projectComputed = overallGroup ? computedRows(overallGroup, formats) : [];
  const projectComputedShown = shown(projectComputed);

  return (
    <section className={styles.workspace} aria-label="Takeoff workspace">
      {props.onOpenStudio && (
        <div className={styles.studioBar}>
          <button
            type="button"
            className={styles.studioTrigger}
            onClick={() => props.onOpenStudio?.("takeoff")}
          >
            <span>Open full workspace</span>
            <ExpandIcon />
          </button>
        </div>
      )}

      <div className={styles.body}>
        <section className={styles.block} aria-label="Project totals">
          <header className={styles.blockHeader}>
            <h2 className={styles.blockTitle}>Project totals</h2>
            {overall.measurementCount > 0 && (
              <span className={styles.blockMeta}>
                {localizeNumberString(String(overall.measurementCount))}{" "}
                {overall.measurementCount === 1 ? "measurement" : "measurements"}
              </span>
            )}
          </header>

          <Quantities rows={projectGeometry} />

          {overall.measurementCount === 0 && (
            <div className={styles.emptyState}>
              <span className={styles.emptyMark} aria-hidden="true">
                Σ
              </span>
              <p className={styles.emptyTitle}>No measurements in this project.</p>
              <p className={styles.message}>Draw a measurement to start your takeoff.</p>
            </div>
          )}

          {overall.measurementCount > 0 && shown(projectGeometry).length === 0 && (
            <p className={styles.bodyMessage}>No calculable quantities.</p>
          )}
        </section>

        {overall.excludedCount > 0 && (
          <section
            ref={excludedSection}
            className={styles.block}
            aria-label="Excluded measurements"
          >
            <div className={styles.notice}>
              <p role="status">
                {overall.excludedCount} measurement
                {overall.excludedCount === 1 ? " was" : "s were"} excluded because{" "}
                {overall.excludedCount === 1 ? "it cannot" : "they cannot"} be calculated.
              </p>
              <IconButton
                icon={<EyeIcon />}
                aria-label="Inspect excluded measurements"
                tooltip="Inspect"
                aria-expanded={inspectExcluded}
                aria-controls={excludedListId}
                onClick={() => setInspection({ request, open: !inspectExcluded })}
              />
            </div>
            {inspectExcluded && overall.excludedMeasurements.length > 0 && (
              <>
                <SourceMeasurements
                  key={request}
                  id={excludedListId}
                  sources={overall.excludedMeasurements}
                  onOpen={props.onOpenMeasurement}
                  disabled={props.navigationBlocked}
                />
                {props.navigationBlocked && (
                  <p className={styles.bodyMessage}>
                    Finish or cancel the current edit to open a measurement.
                  </p>
                )}
              </>
            )}
          </section>
        )}

        {projectComputedShown.length > 0 && (
          <section className={styles.block} aria-label="Derived and cost">
            <header className={styles.blockHeader}>
              <h2 className={styles.blockTitle}>Derived &amp; cost</h2>
            </header>
            <Quantities rows={projectComputed} />
            {ratesAcrossDimensions && (
              <p className={styles.bodyMessage}>
                Derived quantities and costs from several classification dimensions are added
                together.
              </p>
            )}
          </section>
        )}

        <section className={styles.block} aria-label="Classifications">
          <header className={styles.blockHeader}>
            <h2 className={styles.blockTitle}>Classifications</h2>
            {props.onOpenStudio && (
              <Button
                size="compact"
                variant="ghost"
                className={styles.blockAction}
                onClick={() => props.onOpenStudio?.("classifications")}
              >
                Manage
              </Button>
            )}
          </header>
          {props.catalog.dimensions.length === 0 ? (
            <p className={styles.bodyMessage}>No classifications yet.</p>
          ) : (
            <ul className={styles.classificationList} aria-label="Project classifications">
              {props.catalog.dimensions.map((dimension) => {
                const valueNames = dimension.values.map((value) => value.name).join(", ");
                return (
                  <li key={dimension.id}>
                    <button
                      type="button"
                      className={styles.classificationRow}
                      disabled={!props.onOpenStudio}
                      onClick={() => props.onOpenStudio?.("classifications", dimension.id)}
                    >
                      <span className={styles.classificationTop}>
                        <span className={styles.classificationName}>
                          <span>{dimension.name}</span>
                          {dimension.archived && <Badge>Archived</Badge>}
                        </span>
                        <span className={styles.classificationCount}>
                          {localizeNumberString(String(dimension.values.length))}
                        </span>
                      </span>
                      <span className={styles.classificationValues}>
                        {valueNames || "No values"}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </section>
  );
});

const exclusionMessages: Record<TakeoffExclusionReason, string> = {
  "missing-scale": "Assigned scale is missing.",
  "invalid-geometry": "Measurement points are invalid.",
  "invalid-scale": "Assigned scale is invalid.",
  "nonfinite-result": "Result exceeds the supported numeric range.",
};

function SourceMeasurements({
  id,
  sources,
  onOpen,
  disabled,
}: {
  id: string;
  sources: readonly TakeoffMeasurementSource[];
  onOpen?: (pageNumber: number, measurementId: string) => void;
  disabled?: boolean;
}) {
  const pageSize = 50;
  const [page, setPage] = useState(0);
  const lastPage = Math.max(0, Math.ceil(sources.length / pageSize) - 1);
  const currentPage = Math.min(page, lastPage);
  if (currentPage !== page) setPage(currentPage);
  const start = currentPage * pageSize;
  return (
    <>
      <ul key={currentPage} id={id} className={styles.sourceList} aria-label="Source measurements">
        {sources
          .slice(start, start + pageSize)
          .map(({ measurement, pageNumber, pageLabel, exclusionReason }) => (
            <li key={`${pageNumber}:${measurement.id}`}>
              <button
                type="button"
                className={styles.sourceMeasurement}
                data-measurement-id={measurement.id}
                data-measurement-control="selection"
                disabled={disabled || !onOpen}
                aria-label={`Open ${measurement.name} on page ${pageNumber}`}
                onClick={() => onOpen?.(pageNumber, measurement.id)}
              >
                <span className={styles.sourceGlyph} aria-hidden="true">
                  <ToolIcon name={measurement.type} />
                </span>
                <span className={styles.sourceText}>
                  <span className={styles.sourceName}>{measurement.name}</span>
                  <span className={styles.sourceMeta}>
                    {measurementPathSpecs[measurement.type].label} · Page {pageNumber}
                    {pageLabel !== `Page ${pageNumber}` ? ` · ${pageLabel}` : ""}
                    {!measurement.visible ? " · Hidden" : ""}
                  </span>
                  {exclusionReason && (
                    <span className={styles.sourceReason}>
                      {exclusionMessages[exclusionReason]}
                    </span>
                  )}
                </span>
                <span className={styles.sourceArrow} aria-hidden="true">
                  <ChevronRightIcon />
                </span>
              </button>
            </li>
          ))}
      </ul>
      {sources.length > pageSize && (
        <nav className={styles.sourcePagination} aria-label="Source measurement pages">
          <IconButton
            icon={<ChevronLeftIcon />}
            aria-label="Previous source measurements"
            tooltip="Previous"
            aria-controls={id}
            disabled={currentPage === 0}
            onClick={() => setPage(currentPage - 1)}
          />
          <span role="status">
            {start + 1}–{Math.min(start + pageSize, sources.length)} of {sources.length}
          </span>
          <IconButton
            icon={<ChevronRightIcon />}
            aria-label="Next source measurements"
            tooltip="Next"
            aria-controls={id}
            disabled={currentPage === lastPage}
            onClick={() => setPage(currentPage + 1)}
          />
        </nav>
      )}
    </>
  );
}
