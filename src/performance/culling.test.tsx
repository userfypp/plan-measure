// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { PdfAnnotationLayer } from "../features/viewer/PdfAnnotationLayer";
import { resolveCanvasVisualRoles } from "../features/viewer/canvasVisualRoles";
import { performanceSession } from "./fixtures";

vi.mock("react-konva", () => ({
  Group: ({ children, measurementId }: { children?: React.ReactNode; measurementId?: string }) =>
    measurementId ? <span data-id={measurementId}>{children}</span> : (children ?? null),
  Label: ({ children }: { children?: React.ReactNode }) => children ?? null,
  Line: () => <span data-konva-line="" />,
  Circle: () => null,
  Tag: () => null,
  Text: () => null,
}));
vi.mock("konva/lib/shapes/Text", () => ({
  Text: class {
    destroy() {}
    width() {
      return 10;
    }
    height() {
      return 10;
    }
  },
}));
vi.mock("../app/sessionState", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../app/sessionState")>()),
  useMeasurementCommands: () => ({ updateMeasurement: vi.fn(), updateMeasurements: vi.fn() }),
}));

describe("presupuesto de montaje Konva", () => {
  it("only mounts lines in the padded viewport and the off-screen selection and edit owners", () => {
    const page = performanceSession().pages[1]!;
    // Put neighbouring lines exactly on and just outside the 32px overscan.
    for (const [index, x] of [332, 333].entries())
      page.measurements[index]!.points = [
        { x, y: 120 },
        { x: x + 10, y: 125 },
      ];
    const inside = page.measurements
      .filter(({ points }) => points[0]!.x <= 332 && points[0]!.y <= 332)
      .map(({ id }) => id);
    const [selected, editing] = page.measurements.filter(({ points }) => points[0]!.x > 5000);
    const noop = () => undefined;
    const props = {
      page,
      bounds: { width: 10000, height: 10000, rotation: 0 as const },
      transform: { zoom: 1, panX: 0, panY: 0 },
      viewport: { width: 300, height: 300 },
      activeTool: "select" as const,
      spacePan: false,
      isPanning: false,
      calibrationReferenceEdit: null,
      measurementEditingBlocked: false,
      precisionAuthoringAvailable: true,
      visualRoles: resolveCanvasVisualRoles("light"),
      interactionTargetScreenPx: 24,
      displayUnit: "m" as const,
      areaDisplay: "auto" as const,
      measurementDecimalPlaces: 2 as const,
      showCalibration: false,
      showMeasurements: true,
      showLabels: false,
      onSelectMeasurement: noop,
      onCalibrationReferencePointsChange: noop,
      onCalibrationReferenceDragCancellationChange: noop,
      onMeasurementEditActiveChange: noop,
      onWholeMeasurementDragCancellationChange: noop,
      onVertexDragCancellationChange: noop,
    };
    const rendered = (
      selectedMeasurementId: string | null,
      activeMeasurementEditId: string | null,
    ) => {
      const wrapper = document.createElement("div");
      wrapper.innerHTML = renderToStaticMarkup(
        <PdfAnnotationLayer
          {...props}
          selectedMeasurementId={selectedMeasurementId}
          activeMeasurementEditId={activeMeasurementEditId}
        />,
      );
      return Array.from(wrapper.querySelectorAll("[data-konva-line]"), (node) =>
        node.closest("[data-id]")?.getAttribute("data-id"),
      ).sort();
    };
    expect(rendered(null, null)).toEqual([...inside].sort());
    const mounted = rendered(selected!.id, editing!.id);
    expect(mounted).toEqual([...inside, selected!.id, editing!.id].sort());
    expect(mounted.length).toBeLessThanOrEqual(50);
  });
});
