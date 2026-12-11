import { useEffect, useEffectEvent, useLayoutEffect, type RefObject } from "react";
import type { PageState, Point, Tool } from "../../types/domain";
import { KeyboardGeometryHelp } from "./KeyboardGeometryHelp";
import { useKeyboardGeometry, type KeyboardGeometryOptions } from "./useKeyboardGeometry";

export interface KeyboardAuthoringActions {
  cancel: () => void;
  handleKeyDown: (event: KeyboardEvent) => boolean;
  handleKeyUp: (event: KeyboardEvent) => void;
}

export interface KeyboardAuthoringSnapshot {
  editing: boolean;
  cursor: Point | null;
  announcement: string;
  previewPage: PageState | null;
}

export const IDLE_KEYBOARD_AUTHORING_SNAPSHOT: KeyboardAuthoringSnapshot = {
  editing: false,
  cursor: null,
  announcement: "",
  previewPage: null,
};

export interface KeyboardAuthoringHostProps extends KeyboardGeometryOptions {
  onActionsChange: (actions: KeyboardAuthoringActions) => void;
  onSnapshotChange: (snapshot: KeyboardAuthoringSnapshot) => void;
  helpRef: RefObject<HTMLDivElement | null>;
  hidden: boolean;
  activeTool: Tool;
  onReturnToViewer: () => void;
}

export function KeyboardAuthoringHost({
  onActionsChange,
  onSnapshotChange,
  helpRef,
  hidden,
  activeTool,
  onReturnToViewer,
  ...options
}: KeyboardAuthoringHostProps) {
  const keyboardGeometry = useKeyboardGeometry(options);

  useLayoutEffect(() => {
    onActionsChange({
      cancel: keyboardGeometry.cancel,
      handleKeyDown: keyboardGeometry.handleKeyDown,
      handleKeyUp: keyboardGeometry.handleKeyUp,
    });
  });

  useLayoutEffect(() => {
    onSnapshotChange({
      editing: keyboardGeometry.editing,
      cursor: keyboardGeometry.cursor,
      announcement: keyboardGeometry.announcement,
      previewPage: keyboardGeometry.editing ? keyboardGeometry.previewPage : null,
    });
  }, [
    keyboardGeometry.announcement,
    keyboardGeometry.cursor,
    keyboardGeometry.editing,
    keyboardGeometry.previewPage,
    onSnapshotChange,
  ]);

  useEffect(
    () => () => {
      onActionsChange({
        cancel: () => undefined,
        handleKeyDown: () => false,
        handleKeyUp: () => undefined,
      });
      onSnapshotChange(IDLE_KEYBOARD_AUTHORING_SNAPSHOT);
    },
    [onActionsChange, onSnapshotChange],
  );

  const revealKeyboardCursorAfterHelpChange = useEffectEvent(() =>
    keyboardGeometry.ensureCursorVisible(),
  );
  useLayoutEffect(() => {
    // The help changes height when an edit starts; measure the committed card before revealing its cursor.
    revealKeyboardCursorAfterHelpChange();
  }, [
    keyboardGeometry.editing,
    keyboardGeometry.editTarget,
    keyboardGeometry.editableMeasurement?.name,
    options.referenceEdit,
  ]);

  const referenceEditing = Boolean(options.referenceEdit);
  return (
    <KeyboardGeometryHelp
      helpRef={helpRef}
      hidden={hidden}
      referenceEditing={referenceEditing}
      shapeTool={activeTool === "rectangle" || activeTool === "ellipse" ? activeTool : null}
      editing={keyboardGeometry.editing}
      measurement={keyboardGeometry.editableMeasurement}
      target={referenceEditing ? keyboardGeometry.referenceTarget : keyboardGeometry.editTarget}
      onTargetChange={
        referenceEditing
          ? keyboardGeometry.chooseReferenceTarget
          : keyboardGeometry.chooseEditTarget
      }
      onReturnToViewer={onReturnToViewer}
    />
  );
}
