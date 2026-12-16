import { useRef, type ReactNode } from "react";
import { useRovingFocusGroup } from "../components/ui/rovingFocus";
import styles from "./ContextToolbar.module.css";

export function ToolbarComposite({
  label,
  contextKind,
  drawingTool,
  children,
}: {
  label: string;
  contextKind: string;
  drawingTool?: string;
  children: ReactNode;
}) {
  const toolbarRef = useRef<HTMLDivElement>(null);
  const toolbarFocus = useRovingFocusGroup(toolbarRef, {
    orientation: "horizontal",
    itemSelector: "button",
    suspendWhen: (root) => Boolean(root.querySelector("[data-toolbar-inline-editor]")),
  });

  return (
    <div
      ref={toolbarRef}
      {...toolbarFocus}
      className={styles.toolbar}
      role="toolbar"
      aria-label={label}
      aria-orientation="horizontal"
      data-context-kind={contextKind}
      data-drawing-tool={drawingTool}
    >
      {children}
    </div>
  );
}
