import {
  useEffect,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
  type KeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import {
  isMeasurementClipboardActionBlocked,
  measurementClipboardFitsPage,
  pasteMeasurementsClipboard,
} from "../../app/measurementClipboard";
import { useSessionState } from "../../app/sessionState";
import { useWorkspaceState } from "../../app/workspaceState";
import type { LogicalPageBounds, Measurement } from "../../types/domain";
import { setSelectedCountItem } from "../measurements/countItemFocus";
import { isAreaMeasurementType } from "../../utils/geometry";
import {
  closeViewerContextMenu,
  getViewerContextMenu,
  subscribeViewerContextMenu,
} from "./viewerContextMenuStore";
import styles from "./ViewerContextMenu.module.css";

export interface ViewerContextMenuItem {
  id: string;
  label: string;
  tone?: "default" | "danger";
  disabled?: boolean;
  dividerBefore?: boolean;
  restoreFocus?: boolean;
  onSelect: () => void;
}

export type ViewerContextMenuRequest =
  | {
      kind: "draft";
      clientX: number;
      clientY: number;
      canFinish: boolean;
      showFinish: boolean;
      canUndoPoint: boolean;
      onFinish: () => void;
      onUndoPoint: () => void;
      onCancel: () => void;
    }
  | {
      kind: "measurement";
      clientX: number;
      clientY: number;
      measurementId: string;
    }
  | {
      kind: "canvas";
      clientX: number;
      clientY: number;
      onFitPage: () => void;
      onActualSize: () => void;
    };

export interface ViewerContextMenuProps {
  x: number;
  y: number;
  items: readonly ViewerContextMenuItem[];
  onClose: (restoreFocus?: boolean) => void;
}

const VIEWPORT_MARGIN_PX = 8;

export function ViewerContextMenu({ x, y, items, onClose }: ViewerContextMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const enabledIndices = items.reduce<number[]>((list, item, index) => {
    if (!item.disabled) list.push(index);
    return list;
  }, []);

  useLayoutEffect(() => {
    const element = menuRef.current;
    if (!element) return;
    const rect = element.getBoundingClientRect();
    const maxLeft = Math.max(
      VIEWPORT_MARGIN_PX,
      window.innerWidth - rect.width - VIEWPORT_MARGIN_PX,
    );
    const maxTop = Math.max(
      VIEWPORT_MARGIN_PX,
      window.innerHeight - rect.height - VIEWPORT_MARGIN_PX,
    );
    element.style.left = `${Math.min(Math.max(VIEWPORT_MARGIN_PX, x), maxLeft)}px`;
    element.style.top = `${Math.min(Math.max(VIEWPORT_MARGIN_PX, y), maxTop)}px`;
  }, [x, y, items.length]);

  useEffect(() => {
    menuRef.current?.focus({ preventScroll: true });
  }, [x, y]);

  useEffect(() => {
    function handlePointerDown(event: PointerEvent) {
      if (event.target instanceof Node && menuRef.current?.contains(event.target)) return;
      onClose(false);
    }
    function handleDismiss() {
      onClose(false);
    }
    function handleKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose(true);
      }
    }
    window.addEventListener("pointerdown", handlePointerDown, true);
    window.addEventListener("wheel", handleDismiss, { capture: true, passive: true });
    window.addEventListener("resize", handleDismiss);
    window.addEventListener("blur", handleDismiss);
    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", handlePointerDown, true);
      window.removeEventListener("wheel", handleDismiss, true);
      window.removeEventListener("resize", handleDismiss);
      window.removeEventListener("blur", handleDismiss);
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [onClose]);

  function focusEnabledOffset(direction: 1 | -1) {
    if (enabledIndices.length === 0) return;
    const activeIndex = itemRefs.current.findIndex((button) => button === document.activeElement);
    const positionInEnabled = enabledIndices.indexOf(activeIndex);
    const nextPosition =
      positionInEnabled < 0
        ? direction > 0
          ? 0
          : enabledIndices.length - 1
        : (positionInEnabled + direction + enabledIndices.length) % enabledIndices.length;
    itemRefs.current[enabledIndices[nextPosition]!]?.focus({ preventScroll: true });
  }

  function handleMenuKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      focusEnabledOffset(1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      focusEnabledOffset(-1);
    } else if (event.key === "Home") {
      event.preventDefault();
      if (enabledIndices[0] !== undefined) {
        itemRefs.current[enabledIndices[0]]?.focus({ preventScroll: true });
      }
    } else if (event.key === "End") {
      event.preventDefault();
      const last = enabledIndices.at(-1);
      if (last !== undefined) itemRefs.current[last]?.focus({ preventScroll: true });
    } else if (event.key === "Tab") {
      onClose(false);
    }
  }

  return createPortal(
    <div
      ref={menuRef}
      className={styles.menu}
      role="menu"
      aria-label="Viewer actions"
      tabIndex={-1}
      data-viewer-context-menu="true"
      style={{ left: x, top: y }}
      onKeyDown={handleMenuKeyDown}
      onContextMenu={(event) => event.preventDefault()}
    >
      <div className={styles.items}>
        {items.map((item, index) => (
          <div key={item.id}>
            {item.dividerBefore && <div role="separator" className={styles.divider} />}
            <button
              ref={(element) => {
                itemRefs.current[index] = element;
              }}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              className={[styles.item, item.tone === "danger" ? styles.danger : ""]
                .filter(Boolean)
                .join(" ")}
              onClick={() => {
                if (item.disabled) return;
                onClose(item.restoreFocus ?? false);
                item.onSelect();
              }}
            >
              <span className={styles.label}>{item.label}</span>
            </button>
          </div>
        ))}
      </div>
    </div>,
    document.body,
  );
}

export interface ViewerContextMenuModel {
  request: ViewerContextMenuRequest;
  selectedMeasurements: readonly Measurement[];
  pageMeasurementIds: readonly string[];
  showLabels: boolean;
  canPaste: boolean;
  duplicateDisabled: boolean;
  copyDisabled: boolean;
  canSubtractArea: boolean;
  onOpenDetails: () => void;
  onDuplicate: () => void;
  onCopy: () => void;
  onPaste: () => void;
  onToggleVisibility: (visible: boolean) => void;
  onSubtractArea: () => void;
  onDelete: () => void;
  onToggleLabels: () => void;
  onSelectAll: () => void;
}

export function buildViewerContextMenuItems({
  request,
  selectedMeasurements,
  pageMeasurementIds,
  showLabels,
  canPaste,
  duplicateDisabled,
  copyDisabled,
  canSubtractArea,
  onOpenDetails,
  onDuplicate,
  onCopy,
  onPaste,
  onToggleVisibility,
  onSubtractArea,
  onDelete,
  onToggleLabels,
  onSelectAll,
}: ViewerContextMenuModel): ViewerContextMenuItem[] {
  if (request.kind === "draft") {
    return [
      ...(request.showFinish
        ? [
            {
              id: "finish",
              label: "Finish",
              disabled: !request.canFinish,
              onSelect: request.onFinish,
            },
          ]
        : []),
      {
        id: "undo-point",
        label: "Undo last point",
        disabled: !request.canUndoPoint,
        onSelect: request.onUndoPoint,
      },
      {
        id: "cancel",
        label: "Cancel",
        dividerBefore: true,
        onSelect: request.onCancel,
      },
    ];
  }
  if (request.kind === "measurement") {
    const single = selectedMeasurements.length === 1 ? selectedMeasurements[0]! : null;
    const count = single?.type === "count";
    const allVisible =
      selectedMeasurements.length > 0 && selectedMeasurements.every((item) => item.visible);
    return [
      ...(count
        ? [
            {
              id: "select-count",
              label: "Select entire count",
              restoreFocus: true,
              onSelect: () => setSelectedCountItem(null),
            },
          ]
        : []),
      ...(single
        ? [
            {
              id: "details",
              label: count ? "Count details" : "Details",
              dividerBefore: count,
              onSelect: onOpenDetails,
            },
          ]
        : []),
      {
        id: "duplicate",
        label: count ? "Duplicate count" : "Duplicate",
        disabled: duplicateDisabled,
        onSelect: onDuplicate,
      },
      {
        id: "copy",
        label: count ? "Copy count" : "Copy",
        disabled: copyDisabled,
        onSelect: onCopy,
      },
      {
        id: "visibility",
        label: `${allVisible ? "Hide" : "Show"}${count ? " count" : ""}`,
        onSelect: () => onToggleVisibility(!allVisible),
      },
      ...(single && isAreaMeasurementType(single.type)
        ? [
            {
              id: "subtract-area",
              label: "Subtract area",
              disabled: !canSubtractArea,
              onSelect: onSubtractArea,
            },
          ]
        : []),
      {
        id: "delete",
        label: count ? "Delete count" : "Delete",
        tone: "danger" as const,
        dividerBefore: true,
        onSelect: onDelete,
      },
    ];
  }
  return [
    {
      id: "paste",
      label: "Paste",
      disabled: !canPaste,
      onSelect: onPaste,
    },
    {
      id: "fit-page",
      label: "Fit page",
      dividerBefore: true,
      onSelect: request.onFitPage,
    },
    {
      id: "actual-size",
      label: "Actual size",
      onSelect: request.onActualSize,
    },
    {
      id: "toggle-labels",
      label: showLabels ? "Hide labels" : "Show labels",
      onSelect: onToggleLabels,
    },
    {
      id: "select-all",
      label: "Select all",
      disabled: pageMeasurementIds.length === 0,
      onSelect: onSelectAll,
    },
  ];
}

export function ViewerContextMenuLayer({
  onFocusViewer,
  ...props
}: Omit<ViewerContextMenuHostProps, "request" | "onClose"> & { onFocusViewer: () => void }) {
  const request = useSyncExternalStore(
    subscribeViewerContextMenu,
    getViewerContextMenu,
    getViewerContextMenu,
  );
  const currentPage = useSessionState().session?.currentPage;
  useEffect(() => closeViewerContextMenu, [currentPage]);
  if (!request) return null;
  return (
    <ViewerContextMenuHost
      {...props}
      request={request}
      onClose={(restoreFocus) => {
        closeViewerContextMenu();
        if (restoreFocus) onFocusViewer();
      }}
    />
  );
}

export interface ViewerContextMenuHostProps {
  request: ViewerContextMenuRequest;
  selectedMeasurements: readonly Measurement[];
  viewerPageBounds: { pageNumber: number; bounds: LogicalPageBounds } | null;
  getViewerZoom: (pageNumber: number) => number | null;
  markApplicationCopy: () => void;
  measurementEditActive: boolean;
  duplicateDisabled: boolean;
  canSubtractArea: boolean;
  onClose: (restoreFocus?: boolean) => void;
  onOpenDetails: () => void;
  onDuplicate: () => void;
  onSubtractArea: () => void;
  onDelete: () => void;
}

export function ViewerContextMenuHost({
  request,
  selectedMeasurements,
  viewerPageBounds,
  getViewerZoom,
  markApplicationCopy,
  measurementEditActive,
  duplicateDisabled,
  canSubtractArea,
  onClose,
  onOpenDetails,
  onDuplicate,
  onSubtractArea,
  onDelete,
}: ViewerContextMenuHostProps) {
  const { session, editMeasurements, pasteMeasurements, updateSettings } = useSessionState();
  const {
    activeTool,
    draft,
    calibrationFlow,
    calibrationCandidate,
    calibrationReferenceEdit,
    measurementClipboard,
    chooseTool,
    copyMeasurements,
    selectMeasurements,
  } = useWorkspaceState();
  const currentPage = session?.pages[session.currentPage];
  if (!session || !currentPage) return null;

  const pageMeasurementIds = currentPage.measurements
    .filter((item) => item.visible)
    .map((item) => item.id);
  const currentPageSelected = currentPage.measurements.filter((item) =>
    selectedMeasurements.some((selected) => selected.id === item.id),
  );
  const destinationBounds =
    viewerPageBounds?.pageNumber === currentPage.pageNumber ? viewerPageBounds.bounds : null;
  const canPaste = Boolean(
    measurementClipboard &&
    !isMeasurementClipboardActionBlocked("paste-measurement", {
      measurementEditActive,
      draftActive: Boolean(draft),
      calibrationFlowActive: Boolean(calibrationFlow),
      calibrationCandidateActive: Boolean(calibrationCandidate),
      calibrationReferenceEditActive: Boolean(calibrationReferenceEdit),
    }) &&
    measurementClipboardFitsPage(measurementClipboard, currentPage.pageNumber, destinationBounds),
  );

  const items = buildViewerContextMenuItems({
    request,
    selectedMeasurements,
    pageMeasurementIds,
    showLabels: session.settings.showLabels,
    canPaste,
    duplicateDisabled,
    copyDisabled: measurementEditActive || currentPageSelected.length === 0,
    canSubtractArea,
    onOpenDetails,
    onDuplicate,
    onCopy: () => {
      if (currentPageSelected.length === 0) return;
      markApplicationCopy();
      copyMeasurements(currentPage.pageNumber, currentPageSelected);
    },
    onPaste: () => {
      if (!measurementClipboard || !canPaste) return;
      pasteMeasurementsClipboard({
        clipboard: measurementClipboard,
        pageNumber: currentPage.pageNumber,
        destinationBounds,
        destinationZoom: getViewerZoom(currentPage.pageNumber),
        pasteMeasurements,
        selectMeasurements,
      });
    },
    onToggleVisibility: (visible) =>
      editMeasurements({
        measurementIds: selectedMeasurements.map((item) => item.id),
        operation: { type: "visibility", visible },
      }),
    onSubtractArea,
    onDelete,
    onToggleLabels: () => updateSettings({ showLabels: !session.settings.showLabels }),
    onSelectAll: () => {
      if (activeTool !== "select") chooseTool("select", { keepSelection: true });
      selectMeasurements(pageMeasurementIds);
    },
  });

  return (
    <ViewerContextMenu x={request.clientX} y={request.clientY} items={items} onClose={onClose} />
  );
}
