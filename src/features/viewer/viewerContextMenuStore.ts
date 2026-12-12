import type { ViewerContextMenuRequest } from "./ViewerContextMenu";

let current: ViewerContextMenuRequest | null = null;
const listeners = new Set<() => void>();

function set(request: ViewerContextMenuRequest | null) {
  if (current === request) return;
  current = request;
  listeners.forEach((listener) => listener());
}

export const openViewerContextMenu = set;
export const closeViewerContextMenu = () => set(null);
export const getViewerContextMenu = () => current;
export function subscribeViewerContextMenu(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
