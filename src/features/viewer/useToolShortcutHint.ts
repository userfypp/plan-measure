import { useSyncExternalStore } from "react";
import { subscribeAppPreferences } from "../../utils/appPreferences";
import { ACTION_IDS, type ActionId } from "../../utils/shortcuts/bindings";
import { getShortcutSnapshot, type ShortcutSnapshot } from "../../utils/shortcuts/store";

const keyList = new Intl.ListFormat("en", { type: "disjunction" });
const TOOL_RAIL_ACTIONS: readonly ActionId[] = ACTION_IDS.filter(
  (id) => id.startsWith("tool.") && id !== "tool.calibrate",
);

let cached: { labels: ShortcutSnapshot["labels"]; hint: string } | null = null;

/** "Use V, H, or L to select a tool.", or "" when no tool has a shortcut. */
function toolShortcutHint(): string {
  const { labels } = getShortcutSnapshot();
  if (cached?.labels !== labels) {
    const keys = TOOL_RAIL_ACTIONS.flatMap((actionId) => labels[actionId] || []);
    cached = { labels, hint: keys.length ? `Use ${keyList.format(keys)} to select a tool.` : "" };
  }
  return cached.hint;
}

/** The tool-key hint for the viewer's accessible name; a string, so it re-renders only when it changes. */
export function useToolShortcutHint(): string {
  return useSyncExternalStore(subscribeAppPreferences, toolShortcutHint, toolShortcutHint);
}
