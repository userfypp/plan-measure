import { memo, type RefCallback } from "react";
import { IconButton } from "../../components/ui";
import { measurementPathSpecs, measurementTypeRequiresScale } from "../../utils/geometry";
import { HOVER_ROW_ATTRIBUTE } from "../../app/scrollHover";
import { ToolIcon } from "../viewer/ToolIcon";
import type { MeasurementViewModel } from "./measurementViewModels";
import { useSelectedCountItem } from "./countItemFocus";
import { VisibilityIcon } from "./VisibilityIcon";
import styles from "./MeasurementRow.module.css";

export interface MeasurementRowProps {
  viewModel: MeasurementViewModel & { selected: boolean };
  onSelectMeasurement: (measurementId: string, additive?: boolean) => void;
  onToggleVisibility: (measurementId: string, visible: boolean) => void;
  selectionTabIndex?: number;
  visibilityTabIndex?: number;
  positionInSet?: number;
  setSize?: number;
  rowRef?: RefCallback<HTMLElement>;
  virtualKey?: string;
}

// Only the selected count row needs to follow item changes on the canvas.
function SelectedCountStatus({ id }: { id: string }) {
  const item = useSelectedCountItem();
  return item?.measurementId === id ? ` · Item ${item.index + 1} selected` : null;
}

export const MeasurementRow = memo(function MeasurementRow({
  viewModel,
  onSelectMeasurement,
  onToggleVisibility,
  selectionTabIndex = 0,
  visibilityTabIndex = 0,
  positionInSet,
  setSize,
  rowRef,
  virtualKey,
}: MeasurementRowProps) {
  const detailsId = `measurement-details-${viewModel.id}`;
  const quantityLines = measurementPathSpecs[viewModel.type].closed
    ? viewModel.valueLabel.split(" · ")
    : [viewModel.valueLabel];
  // Counts and clouds without a measuring scale have none to show.
  const scaleSummary =
    !measurementTypeRequiresScale(viewModel.type) && !viewModel.hasCalibration
      ? ""
      : ` · ${viewModel.calibrationSummary.split(" · ")[0]}`;
  const metadata = `${viewModel.typeLabel}${scaleSummary}${
    viewModel.pageLabel ? ` · ${viewModel.pageLabel}` : ""
  }`;

  return (
    <article
      ref={rowRef}
      data-virtual-key={virtualKey}
      {...{ [HOVER_ROW_ATTRIBUTE]: "" }}
      aria-posinset={positionInSet}
      aria-setsize={setSize}
      className={[styles.row, viewModel.selected ? styles.selected : ""].filter(Boolean).join(" ")}
      role="listitem"
      onClick={(event) => {
        // The whole row lights up on hover, so the space around the eye selects too.
        if ((event.target as Element).closest("button")) return;
        onSelectMeasurement(viewModel.id, event.shiftKey || event.ctrlKey || event.metaKey);
      }}
    >
      <span className={styles.selectionMarker} aria-hidden="true" />
      <button
        type="button"
        className={styles.selection}
        data-measurement-id={viewModel.id}
        data-measurement-control="selection"
        tabIndex={selectionTabIndex}
        aria-label={`${viewModel.selected ? "Selected" : "Select"} measurement ${viewModel.name}`}
        aria-pressed={viewModel.selected}
        aria-describedby={detailsId}
        title={viewModel.selected && viewModel.type === "count" ? "Select entire count" : metadata}
        onClick={(event) =>
          onSelectMeasurement(viewModel.id, event.shiftKey || event.ctrlKey || event.metaKey)
        }
      >
        <span className={styles.glyph} aria-hidden="true">
          <ToolIcon name={viewModel.type} />
        </span>
        <span className={styles.summary} id={detailsId}>
          <span className={styles.name}>{viewModel.name}</span>
          <span
            className={[styles.value, quantityLines.length > 1 ? styles.valueStack : ""]
              .filter(Boolean)
              .join(" ")}
          >
            {quantityLines.map((line) => (
              <span key={line}>{line}</span>
            ))}
          </span>
          <span
            className={[
              styles.metadata,
              measurementTypeRequiresScale(viewModel.type) && !viewModel.hasCalibration
                ? styles.unavailable
                : "",
            ]
              .filter(Boolean)
              .join(" ")}
          >
            {metadata}
            {viewModel.selected && viewModel.type === "count" && (
              <SelectedCountStatus id={viewModel.id} />
            )}
          </span>
        </span>
      </button>
      <div className={styles.actions}>
        <IconButton
          icon={<VisibilityIcon state={viewModel.visible ? "visible" : "hidden"} />}
          className={styles.visibilityButton}
          data-measurement-id={viewModel.id}
          data-measurement-control="visibility"
          tabIndex={visibilityTabIndex}
          aria-label={`${viewModel.visible ? "Hide" : "Show"} measurement ${viewModel.name}`}
          pressed={viewModel.visible}
          onClick={() => onToggleVisibility(viewModel.id, !viewModel.visible)}
        />
      </div>
    </article>
  );
});
