/* @vitest-environment jsdom */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { chooseSelectOption, selectOptionLabels } from "../../components/ui/selectTestUtils";
import type { ClassificationCatalog } from "../../types/domain";
import { ClassificationAssignment } from "./ClassificationAssignment";

const catalog: ClassificationCatalog = {
  dimensions: [
    {
      id: "trade",
      name: "Trade",
      archived: true,
      values: [
        { id: "electrical", name: "Electrical", archived: false },
        { id: "plumbing", name: "Plumbing", archived: false },
        { id: "legacy", name: "Legacy", archived: true },
      ],
    },
  ],
};

let root: Root;
let container: HTMLDivElement;

function renderAssignment(
  compact: boolean,
  appliedValueIds: string[],
  { archived = false, disabled = false, values = catalog.dimensions[0]!.values } = {},
) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  const onAssign = vi.fn();
  const dimension = { ...catalog.dimensions[0]!, archived, values };
  act(() =>
    root.render(
      <ClassificationAssignment
        measurementId="line-1"
        catalog={{ dimensions: [dimension] }}
        appliedValueIds={appliedValueIds}
        onAssign={onAssign}
        compact={compact}
        disabled={disabled}
      />,
    ),
  );
  const trigger = container.querySelector<HTMLButtonElement>("button[aria-haspopup='menu']")!;
  return { trigger, onAssign };
}

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe.each([false, true])("Classification assignment (compact=%s)", (compact) => {
  it("limits an archived dimension to its current value and Unclassified", () => {
    const { trigger, onAssign } = renderAssignment(compact, ["electrical"], { archived: true });
    expect(selectOptionLabels(trigger)).toEqual(["Unclassified", "Electrical"]);
    chooseSelectOption(trigger, "Electrical");
    expect(onAssign).not.toHaveBeenCalled();
    chooseSelectOption(trigger, "Unclassified");
    expect(onAssign).toHaveBeenCalledExactlyOnceWith("line-1", "trade", null);
  });

  it("keeps a historical value selectable without reassigning it, and assigns replacements by ID", () => {
    const { trigger, onAssign } = renderAssignment(compact, ["legacy"]);
    expect(selectOptionLabels(trigger)).toEqual([
      "Unclassified",
      "Electrical",
      "Plumbing",
      "Legacy (archived)",
    ]);
    chooseSelectOption(trigger, "Legacy (archived)");
    expect(onAssign).not.toHaveBeenCalled();
    chooseSelectOption(trigger, "Plumbing");
    expect(onAssign).toHaveBeenCalledExactlyOnceWith("line-1", "trade", "plumbing");
  });

  it.each([
    ["electrical", "Electrical"],
    ["", "Unclassified"],
  ] as const)(
    "ignores selecting the current choice %j and omits unassigned archived values",
    (id, label) => {
      const { trigger, onAssign } = renderAssignment(compact, id ? [id] : []);
      expect(selectOptionLabels(trigger)).toEqual(["Unclassified", "Electrical", "Plumbing"]);
      chooseSelectOption(trigger, label);
      expect(onAssign).not.toHaveBeenCalled();
    },
  );

  it.each([{ disabled: true }, { values: [] }])(
    "blocks the menu when disabled or out of choices: %j",
    (options) => {
      const { trigger, onAssign } = renderAssignment(compact, [], options);
      expect(trigger.disabled).toBe(true);
      act(() => trigger.click());
      expect(document.querySelector('[role="menu"]')).toBeNull();
      expect(onAssign).not.toHaveBeenCalled();
    },
  );
});
