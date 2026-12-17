import type { Group } from "konva/lib/Group";
import type { Layer } from "konva/lib/Layer";
import type { Node } from "konva/lib/Node";

// react-konva can prebundle konvaRuntime while this module is also imported by the app. Keep the
// marker on the shared Layer rather than in a per-module WeakMap.
const ISOLATED_DRAGS = Symbol.for("planispan.konvaRuntime.isolatedDrags");
type PreviewLayer = Layer & { [ISOLATED_DRAGS]?: Map<Node, Group> };

export function trackIsolatedDragScene(node: Node, source: Group): () => void {
  const layer: PreviewLayer | null = node.getLayer();
  if (!layer) return () => undefined;
  const drags = (layer[ISOLATED_DRAGS] ??= new Map());
  drags.set(node, source);
  return () => {
    drags.delete(node);
    if (!drags.size) delete layer[ISOLATED_DRAGS];
  };
}

/**
 * Konva restores the hit graph synchronously after marking a drag stopped but before it dispatches
 * dragend. The original source is still hidden. A clean static scene already shows every other
 * shape; only the hit graph, which Konva suppressed during the drag, needs refreshing here.
 */
export function hasStoppedIsolatedDrag(layer: PreviewLayer): boolean {
  const drags = layer[ISOLATED_DRAGS];
  if (!drags || layer.eventListeners.beforeDraw?.length || layer.eventListeners.draw?.length)
    return false;
  for (const [node, source] of drags) {
    if (!node.isDragging() && !source.visible() && node.getLayer() === layer) return true;
  }
  return false;
}
