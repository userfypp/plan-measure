import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useNumberFormatKey } from "../../utils/appPreferences";
import {
  AnchoredMenu,
  ArrowLeftIcon,
  Button,
  ChevronLeftIcon,
  ChevronRightIcon,
  IconButton,
  Input,
  MoveToIcon,
  PencilIcon,
  PlusIcon,
  SaveIcon,
  Textarea,
  TrashIcon,
} from "../../components/ui";
import type {
  AreaDisplay,
  AreaMeasurementType,
  ClassificationCatalog,
  Measurement,
  MeasurementDecimalPlaces,
  MeasurementDisplayUnit,
  PageState,
} from "../../types/domain";
import { getMeasurementCalibration, isCloudMeasured } from "../../utils/calibration";
import { countItemLabel, countItemName } from "../../utils/countItems";
import { formatAreaValue } from "../../utils/format";
import { cutoutResultsMm, isAreaMeasurement, measurementPathSpecs } from "../../utils/geometry";
import { ClassificationAssignment } from "../classification/ClassificationAssignment";
import { scaleDisplayMetadata } from "../viewer/scaleDisplay";
import { setFocusedCountItem, setSelectedCountItem, useSelectedCountItem } from "./countItemFocus";
import { createMeasurementViewModel } from "./measurementViewModels";
import type { WorkspaceModule } from "../../app/workspaceState";
import { workspaceModuleLabel } from "../../app/WorkspacePanel";
import { CloudColorPicker } from "./CloudColorPicker";
import styles from "./MeasurementDetails.module.css";

export interface MeasurementDetailsProps {
  page: PageState;
  measurement: Measurement;
  displayUnit: MeasurementDisplayUnit;
  areaDisplay: AreaDisplay;
  /** Whether revision clouds are measured (a project setting). */
  measureClouds?: boolean;
  measurementDecimalPlaces: MeasurementDecimalPlaces;
  catalog: ClassificationCatalog;
  returnModule: WorkspaceModule;
  assignmentDisabled?: boolean;
  onBack: () => void;
  onSaveNote: (note: string) => void;
  /** Present only where cloud colors can be edited. */
  onChangeColor?: (color: string) => void;
  onResetLabelPosition?: () => void;
  onAssignClassification: (
    measurementId: string,
    dimensionId: string,
    valueId: string | null,
  ) => void;
  onRemoveCountItem?: (index: number) => void;
  onRenameCountItem?: (index: number, name: string) => void;
  onMoveCountItem?: (index: number, targetId: string) => void;
  onAddCountItems?: () => void;
  addCountItemsDisabledReason?: string;
  onStartPolygonCutout?: (shape?: AreaMeasurementType) => void;
  polygonCutoutDisabledReason?: string;
  onRemovePolygonCutout?: (cutoutIndex: number) => void;
  onDelete: () => void;
}

const COUNT_ITEMS_PER_PAGE = 50;

function CountItemNameEditor({
  index,
  name,
  onCommit,
  onCancel,
}: {
  index: number;
  name: string;
  onCommit: (name: string) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState(name);
  const inputRef = useRef<HTMLInputElement>(null);
  const finishedRef = useRef(false);

  useLayoutEffect(() => {
    inputRef.current?.focus({ preventScroll: true });
    inputRef.current?.select();
  }, []);

  function finish(commit: boolean) {
    if (finishedRef.current) return;
    finishedRef.current = true;
    if (commit) onCommit(draft);
    else onCancel();
  }

  return (
    <form
      className={styles.itemNameForm}
      aria-label={`Rename item ${index + 1}`}
      onSubmit={(event) => {
        event.preventDefault();
        finish(true);
      }}
    >
      <Input
        ref={inputRef}
        value={draft}
        placeholder={`Item ${index + 1}`}
        aria-label={`Name of item ${index + 1}`}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => finish(true)}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          event.stopPropagation();
          finish(false);
        }}
      />
    </form>
  );
}

export function MeasurementDetails({
  page,
  measurement,
  displayUnit,
  areaDisplay,
  measureClouds = false,
  measurementDecimalPlaces,
  catalog,
  returnModule,
  assignmentDisabled = false,
  onBack,
  onSaveNote,
  onChangeColor,
  onResetLabelPosition,
  onAssignClassification,
  onRemoveCountItem,
  onRenameCountItem,
  onMoveCountItem,
  onAddCountItems,
  addCountItemsDisabledReason,
  onStartPolygonCutout,
  polygonCutoutDisabledReason,
  onRemovePolygonCutout,
  onDelete,
}: MeasurementDetailsProps) {
  useNumberFormatKey(); // re-render when separators change
  const savedNote = measurement.note ?? "";
  const [note, setNote] = useState(savedNote);
  const [noteSource, setNoteSource] = useState({ id: measurement.id, note: savedNote });
  if (noteSource.id !== measurement.id || noteSource.note !== savedNote) {
    setNoteSource({ id: measurement.id, note: savedNote });
    setNote(savedNote);
  }
  const viewModel = createMeasurementViewModel(
    page,
    measurement,
    displayUnit,
    true,
    measurementDecimalPlaces,
    areaDisplay,
    undefined,
    measureClouds,
  );
  const calibration = getMeasurementCalibration(page, measurement);
  // A cloud without a measuring scale is markup: no result card, and having no scale is normal.
  const unmeasuredCloud =
    measurement.type === "cloud" && !isCloudMeasured(measurement, calibration, measureClouds);
  const scaleMetadata = calibration ? scaleDisplayMetadata(calibration) : null;
  const scaleLabel =
    calibration && scaleMetadata
      ? `${calibration.name} · ${scaleMetadata.ratioLabel}`
      : measurement.type === "cloud"
        ? "None"
        : "Scale unavailable";
  const [perimeterResult, areaResult] = viewModel.valueLabel.split(" · ");
  const polygonResults =
    measurementPathSpecs[measurement.type].closed && perimeterResult && areaResult;
  const otherCounts = useMemo(
    () =>
      page.measurements.filter(
        (candidate) => candidate.type === "count" && candidate.id !== measurement.id,
      ),
    [page.measurements, measurement.id],
  );
  const selectedItem = useSelectedCountItem();
  const selectedItemIndex =
    selectedItem?.measurementId === measurement.id ? selectedItem.index : -1;
  const selectedPage = Math.max(0, Math.floor(selectedItemIndex / COUNT_ITEMS_PER_PAGE));
  const [itemPage, setItemPage] = useState(selectedPage);
  const [previousItem, setPreviousItem] = useState(selectedItemIndex);
  if (previousItem !== selectedItemIndex) {
    setPreviousItem(selectedItemIndex);
    if (selectedItemIndex >= 0) setItemPage(selectedPage);
  }
  const lastItemPage = Math.max(0, Math.ceil(measurement.points.length / COUNT_ITEMS_PER_PAGE) - 1);
  const visibleItemPage = Math.min(itemPage, lastItemPage);
  if (itemPage !== visibleItemPage) setItemPage(visibleItemPage);
  const itemsStart = visibleItemPage * COUNT_ITEMS_PER_PAGE;
  const itemsListRef = useRef<HTMLUListElement>(null);
  const [renamingItem, setRenamingItem] = useState<number | null>(null);
  const renameFocusIndexRef = useRef<number | null>(null);
  const [hoveredItem, setHoveredItem] = useState<number | null>(null);
  const [focusedItem, setFocusedItem] = useState<number | null>(null);
  // Switching to another measurement drops the item page, rename draft and focus of the old one,
  // so a pending editor cannot commit its draft onto the new measurement.
  const [itemsMeasurementId, setItemsMeasurementId] = useState(measurement.id);
  if (itemsMeasurementId !== measurement.id) {
    setItemsMeasurementId(measurement.id);
    setItemPage(selectedPage);
    setRenamingItem(null);
    setHoveredItem(null);
    setFocusedItem(null);
  }
  // Runs before the rename-focus effect below, so a pending focus of the old measurement is dropped.
  useLayoutEffect(() => {
    renameFocusIndexRef.current = null;
  }, [measurement.id]);
  // The row being renamed wins, then the hovered one, then the one holding keyboard focus.
  const activeItem = renamingItem ?? hoveredItem ?? focusedItem;
  const activeItemOnPage = measurement.type === "count" ? activeItem : null;
  useLayoutEffect(() => {
    if (selectedItemIndex < 0) return;
    itemsListRef.current
      ?.querySelector<HTMLElement>('[data-selected="true"]')
      ?.scrollIntoView?.({ block: "nearest" });
  }, [measurement.id, selectedItemIndex]);
  useEffect(() => {
    if (activeItemOnPage === null) return;
    setFocusedCountItem({ measurementId: measurement.id, index: activeItemOnPage });
    return () => setFocusedCountItem(null);
  }, [activeItemOnPage, measurement.id]);
  useLayoutEffect(() => {
    const index = renameFocusIndexRef.current;
    if (renamingItem !== null || index === null) return;
    renameFocusIndexRef.current = null;
    itemsListRef.current
      ?.querySelector<HTMLElement>(`[data-count-item-rename="${index}"]`)
      ?.focus({ preventScroll: true });
  }, [renamingItem]);
  function finishRenaming(index: number) {
    renameFocusIndexRef.current = index;
    setRenamingItem(null);
  }
  function changeItemPage(next: number) {
    setItemPage(next);
    if (itemsListRef.current) itemsListRef.current.scrollTop = 0;
  }

  return (
    <section className={styles.details} aria-label={`Details for ${measurement.name}`}>
      <div className={styles.scrollArea}>
        <div className={styles.header}>
          <IconButton
            icon={<ArrowLeftIcon />}
            aria-label={`Back to ${workspaceModuleLabel(returnModule).toLowerCase()}`}
            tooltip={`Back to ${workspaceModuleLabel(returnModule).toLowerCase()}`}
            data-measurement-details-back
            onClick={onBack}
          />
          <h2 className={styles.name} title={measurement.name}>
            {measurement.name}
          </h2>
        </div>

        {!unmeasuredCloud && (
          <div className={styles.summary} data-measurement-summary>
            <span className={styles.result}>
              {polygonResults ? (
                <>
                  <span>{areaResult}</span>
                  <span>{perimeterResult}</span>
                </>
              ) : (
                viewModel.valueLabel
              )}
            </span>
          </div>
        )}

        <dl className={styles.properties} aria-label="Measurement properties">
          <div className={styles.cell}>
            <dt>Type</dt>
            <dd>{viewModel.typeLabel}</dd>
          </div>
          {measurement.type !== "count" && (calibration || measurement.type !== "cloud") && (
            <div className={styles.cell}>
              <dt>Mode</dt>
              <dd>{scaleMetadata?.modeLabel ?? "Unavailable"}</dd>
            </div>
          )}
          <div className={styles.cell}>
            <dt>Page</dt>
            <dd>{page.pageNumber}</dd>
          </div>
          {measurement.type !== "count" && (
            <div className={[styles.cell, styles.wideCell].join(" ")}>
              <dt>Scale</dt>
              <dd title={calibration ? scaleLabel : undefined}>{scaleLabel}</dd>
            </div>
          )}
          {measurement.type === "cloud" && onChangeColor && (
            <div className={[styles.cell, styles.wideCell, styles.colorCell].join(" ")}>
              <dt>Color</dt>
              <dd>
                <CloudColorPicker
                  color={measurement.color}
                  disabled={assignmentDisabled}
                  onChange={onChangeColor}
                />
              </dd>
            </div>
          )}
          {measurement.labelOffset && onResetLabelPosition && (
            <div className={[styles.cell, styles.wideCell].join(" ")}>
              <dt>Label</dt>
              <dd>
                <Button
                  variant="ghost"
                  size="compact"
                  disabled={assignmentDisabled}
                  onClick={onResetLabelPosition}
                >
                  Reset label position
                </Button>
              </dd>
            </div>
          )}
        </dl>

        {isAreaMeasurement(measurement) &&
          (onStartPolygonCutout || measurement.cutouts?.length) && (
            <section className={styles.section} aria-label="Area cutouts">
              <div className={styles.itemsHeader}>
                <h3>Cutouts</h3>
                {onStartPolygonCutout && (
                  <IconButton
                    icon={<PlusIcon />}
                    aria-label="Subtract area"
                    tooltip="Subtract area"
                    disabled={assignmentDisabled || Boolean(polygonCutoutDisabledReason)}
                    disabledReason={polygonCutoutDisabledReason}
                    onClick={() => onStartPolygonCutout()}
                  />
                )}
              </div>
              {measurement.cutouts?.length ? (
                <ul className={styles.itemsList} aria-label={`Cutouts in ${measurement.name}`}>
                  {measurement.cutouts.map((cutout, index) => {
                    const holeArea = calibration
                      ? formatAreaValue(
                          cutoutResultsMm(cutout, calibration).areaMm2,
                          displayUnit,
                          areaDisplay,
                          measurementDecimalPlaces,
                        )
                      : null;
                    const shapeLabel = measurementPathSpecs[cutout.type].label;
                    return (
                      <li className={styles.itemRow} key={index}>
                        <span className={styles.itemName}>
                          Cutout {index + 1} · {shapeLabel}
                          {holeArea ? ` · −${holeArea}` : ""}
                        </span>
                        {onRemovePolygonCutout && (
                          <div className={styles.itemActions}>
                            <IconButton
                              quiet
                              icon={<TrashIcon />}
                              aria-label={`Remove cutout ${index + 1}`}
                              tooltip={`Remove cutout ${index + 1}`}
                              tooltipPosition="left"
                              tone="danger"
                              disabled={assignmentDisabled}
                              onClick={() => onRemovePolygonCutout(index)}
                            />
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className={styles.emptyCutouts}>No cutouts</p>
              )}
            </section>
          )}

        {measurement.type === "count" && onRemoveCountItem && (
          <section className={styles.section} aria-label="Count items">
            <div className={styles.itemsHeader}>
              <h3>Items</h3>
              {onAddCountItems && (
                <IconButton
                  icon={<PlusIcon />}
                  aria-label="Add items"
                  tooltip="Add items"
                  disabled={assignmentDisabled || Boolean(addCountItemsDisabledReason)}
                  disabledReason={addCountItemsDisabledReason}
                  onClick={onAddCountItems}
                />
              )}
            </div>
            <ul
              ref={itemsListRef}
              className={styles.itemsList}
              aria-label={`Items in ${measurement.name}`}
            >
              {measurement.points
                .slice(itemsStart, itemsStart + COUNT_ITEMS_PER_PAGE)
                .map((_, localIndex) => {
                  const index = itemsStart + localIndex;
                  return (
                    <li
                      className={styles.itemRow}
                      key={index}
                      data-active={activeItem === index ? "true" : undefined}
                      data-selected={selectedItemIndex === index ? "true" : undefined}
                      data-renaming={renamingItem === index ? "true" : undefined}
                      onClick={(event) => {
                        // A click on the row (not on one of its buttons) picks the item, as its point does.
                        if ((event.target as HTMLElement).closest("button, input")) return;
                        setSelectedCountItem({ measurementId: measurement.id, index });
                      }}
                      onPointerEnter={() => setHoveredItem(index)}
                      onPointerLeave={() => setHoveredItem(null)}
                      onFocus={() => setFocusedItem(index)}
                      onBlur={(event) => {
                        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                          setFocusedItem(null);
                        }
                      }}
                    >
                      {renamingItem === index && onRenameCountItem ? (
                        <CountItemNameEditor
                          index={index}
                          name={countItemName(measurement, index)}
                          onCommit={(name) => {
                            onRenameCountItem(index, name);
                            finishRenaming(index);
                          }}
                          onCancel={() => finishRenaming(index)}
                        />
                      ) : (
                        <span
                          className={styles.itemName}
                          data-named={countItemName(measurement, index) ? "true" : undefined}
                        >
                          {countItemLabel(measurement, index)}
                        </span>
                      )}
                      <div className={styles.itemActions}>
                        {onRenameCountItem && (
                          <IconButton
                            quiet
                            icon={<PencilIcon />}
                            aria-label={`Rename item ${index + 1}`}
                            tooltip={`Rename item ${index + 1}`}
                            tooltipPosition="left"
                            disabled={assignmentDisabled}
                            data-count-item-rename={index}
                            onClick={() => setRenamingItem(index)}
                          />
                        )}
                        {onMoveCountItem && (
                          <AnchoredMenu
                            trigger={<MoveToIcon />}
                            triggerProps={{
                              className: styles.itemMove,
                              "aria-label": `Move item ${index + 1} to another count`,
                              disabled: assignmentDisabled || otherCounts.length === 0,
                              title:
                                otherCounts.length === 0
                                  ? "Create another count on this page first"
                                  : undefined,
                            }}
                            tooltip={otherCounts.length === 0 ? undefined : "Move to…"}
                            tooltipPosition="left"
                            label={`Move item ${index + 1} to count`}
                            placement="bottom-end"
                            items={() =>
                              otherCounts.map((count) => ({
                                id: count.id,
                                label: `${count.name}${count.visible ? "" : " (hidden)"}`,
                                onSelect: () => onMoveCountItem(index, count.id),
                              }))
                            }
                          />
                        )}
                        <IconButton
                          quiet
                          aria-label={`Delete item ${index + 1}`}
                          tooltip={`Delete item ${index + 1}`}
                          tooltipPosition="left"
                          tone="danger"
                          disabled={assignmentDisabled}
                          data-count-item-index={index}
                          data-count-item-remove
                          onClick={(event) => {
                            if (measurement.points.length === 1) {
                              onDelete();
                              return;
                            }
                            const list = event.currentTarget.closest("ul");
                            onRemoveCountItem(index);
                            window.requestAnimationFrame(() => {
                              const buttons = Array.from(
                                list?.querySelectorAll<HTMLButtonElement>(
                                  "[data-count-item-remove]",
                                ) ?? [],
                              );
                              const nearest = buttons.find(
                                (button) =>
                                  Number(button.dataset.countItemIndex) ===
                                  Math.min(index, measurement.points.length - 2),
                              );
                              (nearest ?? buttons.at(-1))?.focus({ preventScroll: true });
                            });
                          }}
                          icon={<TrashIcon />}
                        />
                      </div>
                    </li>
                  );
                })}
            </ul>
            {measurement.points.length > COUNT_ITEMS_PER_PAGE && (
              <nav className={styles.itemsPagination} aria-label="Count items pagination">
                <IconButton
                  icon={<ChevronLeftIcon />}
                  aria-label="Previous items"
                  tooltip="Previous items"
                  disabled={visibleItemPage === 0}
                  onClick={() => changeItemPage(visibleItemPage - 1)}
                />
                <span role="status">
                  {itemsStart + 1}–
                  {Math.min(itemsStart + COUNT_ITEMS_PER_PAGE, measurement.points.length)} of{" "}
                  {measurement.points.length}
                </span>
                <IconButton
                  icon={<ChevronRightIcon />}
                  aria-label="Next items"
                  tooltip="Next items"
                  disabled={visibleItemPage === lastItemPage}
                  onClick={() => changeItemPage(visibleItemPage + 1)}
                />
              </nav>
            )}
          </section>
        )}

        <section className={styles.section} aria-label="Measurement note">
          <h3>Note</h3>
          <form
            id="measurement-note-form"
            className={styles.noteForm}
            onSubmit={(event) => {
              event.preventDefault();
              onSaveNote(note);
            }}
          >
            <Textarea
              id="measurement-note"
              aria-label="Note"
              value={note}
              rows={4}
              onChange={(event) => setNote(event.target.value)}
            />
          </form>
          <div className={styles.noteActions}>
            <IconButton
              type="submit"
              form="measurement-note-form"
              tone="primary"
              icon={<SaveIcon />}
              aria-label="Save note"
              tooltip="Save note"
              // The saved note is trimmed, so spaces around it are not a change to save.
              disabled={note.trim() === savedNote}
            />
          </div>
        </section>

        <section className={styles.section} aria-label="Measurement organization">
          <h3>Organization</h3>
          <ClassificationAssignment
            measurementId={measurement.id}
            appliedValueIds={measurement.classificationValueIds}
            catalog={catalog}
            onAssign={onAssignClassification}
            disabled={assignmentDisabled}
            compact
          />
        </section>
      </div>
    </section>
  );
}
