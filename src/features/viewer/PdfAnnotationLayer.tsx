import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  LABEL_BACKGROUND_OPACITY,
  LABEL_SIZE_SCALE,
  useAppPreferences,
  useNumberFormatKey,
} from "../../utils/appPreferences";
import { Group, Label, Line, Tag, Text } from "react-konva";
import type {
  AreaDisplay,
  CalibrationReferenceKey,
  ClassificationDimension,
  LogicalPageBounds,
  MeasurementDecimalPlaces,
  MeasurementDisplayUnit,
  MeasurementType,
  PageState,
  Point,
  Tool,
  ViewTransform,
} from "../../types/domain";
import { isCloudMeasured } from "../../utils/calibration";
import { measurementLabelText } from "./labelContent";
import { placeLabelWithinBounds } from "../../utils/labelLayout";
import { shouldRenderMeasurement } from "../measurements/measurementViewModels";
import {
  canDragWholeMeasurement,
  measurementEditingEnabled,
  translateMeasurementPoints,
} from "./measurementDrag";
import {
  CANVAS_VISUAL_METRICS,
  type CanvasVisualRoles,
  labelTextPaint,
  resolveLabelColors,
} from "./canvasVisualRoles";
import { measurementOutlineBounds } from "../../utils/quickShapesOutline";
import { pointsToFlat } from "./geometry";
import { CalibrationReferenceMarkers } from "./CalibrationReferenceMarkers";
import { MeasurementShape } from "./MeasurementShape";
import {
  averagePoint,
  CALIBRATION_LABEL_FONT_SIZE_SCREEN_PX,
  CALIBRATION_LABEL_MAX_WIDTH_SCREEN_PX,
  createForwardingLabelCollisionIndex,
  createLabelLayoutPlanner,
  createMeasurementLabelDataCache,
  LABEL_PADDING_SCREEN_PX,
  measureLabelText,
} from "./annotationLabelLayout";

export interface VertexPointRequest {
  excludeMeasurementId: string | null;
  measurementType: MeasurementType;
  anchor: Point | null;
  rawPoint: Point;
  rawPointerScreen: Point | null;
  transform: ViewTransform;
  bounds: LogicalPageBounds;
}

export type VertexPointResolver = (request: VertexPointRequest) => Point;

export interface CalibrationReferenceEditPreview {
  calibrationId: string;
  reference: CalibrationReferenceKey;
  points: [Point, Point];
  valid: boolean;
}

interface PdfAnnotationLayerProps {
  page: PageState;
  bounds: LogicalPageBounds;
  transform: ViewTransform;
  /** Live view used only to choose mounted measurements; defaults to `transform`. */
  cullTransform?: ViewTransform;
  viewport?: { width: number; height: number };

  activeTool: Tool;
  spacePan: boolean;
  isPanning: boolean;

  selectedMeasurementId: string | null;
  selectedMeasurementIds?: readonly string[];
  activeMeasurementEditId: string | null;

  calibrationReferenceEdit: CalibrationReferenceEditPreview | null;
  measurementEditingBlocked: boolean;
  precisionAuthoringAvailable: boolean;
  visualRoles: CanvasVisualRoles;
  interactionTargetScreenPx: number;

  displayUnit: MeasurementDisplayUnit;
  areaDisplay: AreaDisplay;
  /** Whether revision clouds are measured (a project setting); clouds are markup otherwise. */
  measureClouds?: boolean;
  measurementDecimalPlaces: MeasurementDecimalPlaces;
  showCalibration: boolean;
  showMeasurements: boolean;
  showLabels: boolean;
  /** Classification dimension whose value is added to on-screen labels. */
  labelDimension?: ClassificationDimension | null;

  onSelectMeasurement: (id: string, additive?: boolean) => void;
  onCalibrationReferencePointsChange: (points: [Point, Point]) => void;
  onCalibrationReferenceDragCancellationChange: (
    owner: object,
    cancel: (() => void) | null,
  ) => void;
  onMeasurementEditActiveChange: (measurementId: string, active: boolean) => void;
  onWholeMeasurementDragCancellationChange: (
    measurementId: string,
    cancel: (() => void) | null,
  ) => void;
  onVertexDragCancellationChange: (
    measurementId: string,
    owner: object,
    cancel: (() => void) | null,
  ) => void;
  /** Stable ref-backed resolver for vertex/reference drag Snap and Ortho. */
  resolveVertexPoint?: VertexPointResolver;
}

function classificationLabelFor(
  measurement: { classificationValueIds: readonly string[] },
  names: ReadonlyMap<string, string> | null,
): string | undefined {
  if (!names) return undefined;
  for (const id of measurement.classificationValueIds) {
    const name = names.get(id);
    if (name) return name;
  }
  return undefined;
}

export const PdfAnnotationLayer = memo(function PdfAnnotationLayer({
  page,
  bounds,
  transform,
  cullTransform = transform,
  viewport,
  activeTool,
  spacePan,
  isPanning,
  selectedMeasurementId,
  selectedMeasurementIds,
  activeMeasurementEditId,
  calibrationReferenceEdit,
  measurementEditingBlocked,
  precisionAuthoringAvailable,
  visualRoles,
  interactionTargetScreenPx,
  displayUnit,
  areaDisplay,
  measureClouds = false,
  measurementDecimalPlaces,
  showCalibration,
  showMeasurements,
  showLabels,
  labelDimension = null,
  onSelectMeasurement,
  onCalibrationReferencePointsChange,
  onCalibrationReferenceDragCancellationChange,
  onMeasurementEditActiveChange,
  onWholeMeasurementDragCancellationChange,
  onVertexDragCancellationChange,
  resolveVertexPoint,
}: PdfAnnotationLayerProps) {
  const numberFormatKey = useNumberFormatKey();
  const appPreferences = useAppPreferences();
  const labelContent = appPreferences.labelContent;
  const classificationNames = useMemo(
    () =>
      labelDimension ? new Map(labelDimension.values.map((value) => [value.id, value.name])) : null,
    [labelDimension],
  );
  const labelFontScale = LABEL_SIZE_SCALE[appPreferences.labelSize];
  const labelBackgroundOpacity = LABEL_BACKGROUND_OPACITY[appPreferences.labelBackground];
  const labelTextColor = appPreferences.labelTextColor;
  const labelColors = useMemo(
    () => resolveLabelColors(visualRoles, labelTextColor, labelBackgroundOpacity),
    [visualRoles, labelTextColor, labelBackgroundOpacity],
  );
  const [groupDragPreview, setGroupDragPreview] = useState<{
    ownerId: string;
    delta: Point;
  } | null>(null);
  const previewGroupDrag = useCallback((ownerId: string, delta: Point | null) => {
    setGroupDragPreview((current) =>
      delta ? { ownerId, delta } : current?.ownerId === ownerId ? null : current,
    );
  }, []);
  const selectedIdsSet = useMemo(() => {
    const set = new Set<string>();
    if (selectedMeasurementId) set.add(selectedMeasurementId);
    if (selectedMeasurementIds) {
      for (const id of selectedMeasurementIds) set.add(id);
    }
    return set;
  }, [selectedMeasurementId, selectedMeasurementIds]);
  const calibrationsById = useMemo(
    () => new Map(page.calibrations.map((calibration) => [calibration.id, calibration])),
    [page.calibrations],
  );
  const calibrationFor = useCallback(
    (measurement: { type: MeasurementType; calibrationId: string | null }) => {
      const calibration = measurement.calibrationId
        ? (calibrationsById.get(measurement.calibrationId) ?? null)
        : null;
      if (measurement.type !== "cloud") return calibration;
      return isCloudMeasured(measurement, calibration, measureClouds) ? calibration : null;
    },
    [calibrationsById, measureClouds],
  );
  const selectedPageMeasurements = useMemo(
    () =>
      selectedMeasurementIds?.length
        ? page.measurements.filter((measurement) => selectedIdsSet.has(measurement.id))
        : [],
    [page.measurements, selectedIdsSet, selectedMeasurementIds],
  );
  const groupMoveAvailable =
    (selectedMeasurementIds?.length ?? 0) > 1 &&
    selectedPageMeasurements.length === selectedMeasurementIds?.length &&
    selectedPageMeasurements.every((measurement) =>
      canDragWholeMeasurement(measurement, true, true),
    );
  const showMeasurementLabels = showMeasurements && showLabels;

  // Geometry and formatted values depend on domain data, not pan or zoom.
  const labelDataCache = useMemo(
    () => createMeasurementLabelDataCache(),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a new cache whenever label text options change
    [
      displayUnit,
      measurementDecimalPlaces,
      areaDisplay,
      measureClouds,
      showMeasurementLabels,
      numberFormatKey,
      labelContent,
      classificationNames,
    ],
  );
  const labelData = useMemo(
    () =>
      new Map(
        page.measurements.map((measurement) => {
          const calibration = calibrationFor(measurement);
          const points = measurement.points;
          return [
            measurement.id,
            labelDataCache(measurement, calibration, () => ({
              ...measurementOutlineBounds(measurement.type, points),
              anchor: averagePoint(points),
              text: shouldRenderMeasurement(measurement, showMeasurementLabels)
                ? measurementLabelText(
                    measurement,
                    calibration,
                    displayUnit,
                    measurementDecimalPlaces,
                    areaDisplay,
                    labelContent,
                    classificationLabelFor(measurement, classificationNames),
                  )
                : null,
            })),
          ];
        }),
      ),
    // The builder only runs on cache misses; the options also key the cache itself.
    [
      page.measurements,
      calibrationFor,
      labelDataCache,
      displayUnit,
      measurementDecimalPlaces,
      areaDisplay,
      showMeasurementLabels,
      labelContent,
      classificationNames,
    ],
  );

  // react-konva compares props by identity, and a new array redraws the whole layer.
  const calibrationDash = useMemo(
    () => CANVAS_VISUAL_METRICS.calibrationDashScreenPx.map((value) => value / transform.zoom),
    [transform.zoom],
  );
  const calibrationLinePoints = useMemo(() => {
    const cache = new Map<string, { start: Point; end: Point; points: number[] }>();
    return (key: string, start: Point, end: Point) => {
      const cached = cache.get(key);
      if (cached && cached.start === start && cached.end === end) return cached.points;
      const points = pointsToFlat([start, end]);
      cache.set(key, { start, end, points });
      return points;
    };
  }, []);

  // Keeps the previous plan, so a page edit only places the labels from the first changed one on.
  const [planLabelLayout] = useState(createLabelLayoutPlanner);
  const plannedLabelLayout = useMemo(() => {
    return planLabelLayout({
      bounds,
      calibrationReferenceEdit,
      page,
      labelData,
      showCalibration,
      showMeasurementLabels,
      zoom: transform.zoom,
      labelFontScale,
    });
  }, [
    bounds,
    calibrationReferenceEdit,
    page,
    labelData,
    showCalibration,
    showMeasurementLabels,
    transform.zoom,
    labelFontScale,
    planLabelLayout,
  ]);

  const [labelCollisionIndex] = useState(createForwardingLabelCollisionIndex);
  useLayoutEffect(
    () => labelCollisionIndex.forwardTo(plannedLabelLayout.occupied),
    [labelCollisionIndex, plannedLabelLayout],
  );

  // Read at click time, so switching tools does not re-render every shape.
  const selectable =
    activeTool === "select" &&
    !spacePan &&
    !isPanning &&
    !calibrationReferenceEdit &&
    !measurementEditingBlocked;
  const selectableRef = useRef(selectable);
  useLayoutEffect(() => {
    selectableRef.current = selectable;
  }, [selectable]);
  const isSelectable = useCallback(() => selectableRef.current, []);

  // Flat typed-array [minX, minY, maxX, maxY] union of shape + label bounds for allocation-free culling.
  const cullingBounds = useMemo(() => {
    const measurements = page.measurements;
    const rects = new Float64Array(measurements.length * 4);
    for (let index = 0; index < measurements.length; index += 1) {
      const measurement = measurements[index]!;
      const data = labelData.get(measurement.id)!;
      let minX = data.minX;
      let minY = data.minY;
      let maxX = data.maxX;
      let maxY = data.maxY;
      const label = showMeasurementLabels
        ? plannedLabelLayout.occupiedRects.get(`measurement:${measurement.id}`)
        : undefined;
      if (label) {
        if (label.x < minX) minX = label.x;
        if (label.y < minY) minY = label.y;
        if (label.x + label.width > maxX) maxX = label.x + label.width;
        if (label.y + label.height > maxY) maxY = label.y + label.height;
      }
      const offset = index * 4;
      rects[offset] = minX;
      rects[offset + 1] = minY;
      rects[offset + 2] = maxX;
      rects[offset + 3] = maxY;
    }
    return rects;
  }, [labelData, page.measurements, plannedLabelLayout, showMeasurementLabels]);

  const visibleMeasurements = useMemo(() => {
    if (!viewport || isPanning) return page.measurements;
    const padding = Math.max(32, interactionTargetScreenPx) / cullTransform.zoom;
    const left = -cullTransform.panX / cullTransform.zoom - padding;
    const top = -cullTransform.panY / cullTransform.zoom - padding;
    const right = (viewport.width - cullTransform.panX) / cullTransform.zoom + padding;
    const bottom = (viewport.height - cullTransform.panY) / cullTransform.zoom + padding;
    const result: PageState["measurements"] = [];
    const measurements = page.measurements;
    for (let index = 0; index < measurements.length; index += 1) {
      const measurement = measurements[index]!;
      const offset = index * 4;
      if (
        (cullingBounds[offset + 2]! >= left &&
          cullingBounds[offset]! <= right &&
          cullingBounds[offset + 3]! >= top &&
          cullingBounds[offset + 1]! <= bottom) ||
        selectedIdsSet.has(measurement.id) ||
        measurement.id === activeMeasurementEditId
      ) {
        result.push(measurement);
      }
    }
    return result;
  }, [
    viewport,
    isPanning,
    page.measurements,
    cullTransform,
    cullingBounds,
    interactionTargetScreenPx,
    selectedIdsSet,
    activeMeasurementEditId,
  ]);

  return (
    <>
      {(showCalibration || calibrationReferenceEdit) &&
        page.calibrations.flatMap((calibration) => {
          const active = calibration.id === page.activeCalibrationId;
          const editing = calibrationReferenceEdit?.calibrationId === calibration.id;
          const references =
            calibration.mode === "uniform"
              ? [{ key: "uniform", label: calibration.name, ...calibration }]
              : [
                  {
                    key: "x",
                    label: "X",
                    ...calibration.xReference,
                  },
                  {
                    key: "y",
                    label: "Y",
                    ...calibration.yReference,
                  },
                ];
          return references.map((reference) => {
            const referenceIsEditing =
              editing && calibrationReferenceEdit?.reference === reference.key;
            if (!showCalibration && !referenceIsEditing) return null;
            const baseStroke =
              reference.key === "y" ? visualRoles.referenceStroke : visualRoles.calibrationStroke;
            const stroke = referenceIsEditing ? visualRoles.measurementSelectedStroke : baseStroke;
            const visibleReference = referenceIsEditing
              ? {
                  ...reference,
                  start: calibrationReferenceEdit.points[0],
                  end: calibrationReferenceEdit.points[1],
                }
              : reference;
            const labelPoint = {
              x: (visibleReference.start.x + visibleReference.end.x) / 2,
              y: (visibleReference.start.y + visibleReference.end.y) / 2,
            };
            const labelText = `${reference.label}${referenceIsEditing ? " · editing" : ""}`;
            const labelDimensions = measureLabelText(
              labelText,
              CALIBRATION_LABEL_FONT_SIZE_SCREEN_PX,
              transform.zoom,
              CALIBRATION_LABEL_MAX_WIDTH_SCREEN_PX,
            );
            const layoutKey = `calibration:${calibration.id}:${reference.key}`;
            const plannedPlacement = plannedLabelLayout.placements.get(layoutKey);
            const labelPlacement =
              plannedPlacement ??
              placeLabelWithinBounds(labelPoint, labelDimensions, bounds, transform.zoom);
            return (
              <Group
                key={`${calibration.id}-${reference.key}`}
                listening={referenceIsEditing}
                opacity={active ? 1 : 0.72}
              >
                <Line
                  points={calibrationLinePoints(
                    layoutKey,
                    visibleReference.start,
                    visibleReference.end,
                  )}
                  stroke={stroke}
                  strokeWidth={
                    (referenceIsEditing || active
                      ? CANVAS_VISUAL_METRICS.calibrationEmphasizedStrokeScreenPx
                      : CANVAS_VISUAL_METRICS.calibrationStrokeScreenPx) / transform.zoom
                  }
                  dash={calibrationDash}
                  lineCap="round"
                  lineJoin="round"
                />
                <CalibrationReferenceMarkers
                  calibrationId={calibration.id}
                  points={[visibleReference.start, visibleReference.end]}
                  editable={referenceIsEditing}
                  precisionAuthoringAvailable={precisionAuthoringAvailable}
                  stroke={stroke}
                  handleFill={visualRoles.handleFill}
                  interactionTargetScreenPx={interactionTargetScreenPx}
                  zoom={transform.zoom}
                  transform={transform}
                  bounds={bounds}
                  onPointsChange={onCalibrationReferencePointsChange}
                  onDragCancellationChange={onCalibrationReferenceDragCancellationChange}
                  resolveVertexPoint={resolveVertexPoint}
                />
                <Label x={labelPlacement.x} y={labelPlacement.y}>
                  <Tag
                    fill={labelColors.background}
                    opacity={(referenceIsEditing || active ? 1 : 0.88) * labelBackgroundOpacity}
                    stroke={referenceIsEditing ? visualRoles.measurementSelectedStroke : undefined}
                    strokeWidth={referenceIsEditing ? 1 / transform.zoom : 0}
                    cornerRadius={CANVAS_VISUAL_METRICS.labelCornerRadiusScreenPx / transform.zoom}
                  />
                  <Text
                    text={labelText}
                    {...labelTextPaint(labelColors, labelBackgroundOpacity, transform.zoom)}
                    fontFamily={CANVAS_VISUAL_METRICS.fontFamily}
                    fontSize={CALIBRATION_LABEL_FONT_SIZE_SCREEN_PX / transform.zoom}
                    width={labelDimensions.width}
                    wrap="none"
                    ellipsis
                    padding={LABEL_PADDING_SCREEN_PX / transform.zoom}
                  />
                </Label>
              </Group>
            );
          });
        })}
      {visibleMeasurements
        .filter((measurement) => shouldRenderMeasurement(measurement, showMeasurements))
        .map((measurement) => {
          const selected = selectedMeasurementIds
            ? selectedIdsSet.has(measurement.id)
            : selectedMeasurementId === measurement.id;
          return (
            <MeasurementShape
              key={measurement.id}
              measurement={measurement}
              bounds={bounds}
              zoom={transform.zoom}
              transform={transform}
              selected={selected}
              isSelectable={isSelectable}
              editable={
                (selectedMeasurementIds?.length ?? 0) <= 1 &&
                measurementEditingEnabled(
                  activeTool,
                  spacePan,
                  isPanning,
                  Boolean(calibrationReferenceEdit),
                  measurementEditingBlocked ||
                    !precisionAuthoringAvailable ||
                    (selectedMeasurementIds?.length ?? 0) > 1,
                  activeMeasurementEditId,
                  measurement.id,
                )
              }
              wholeDragEditable={measurementEditingEnabled(
                activeTool,
                spacePan,
                isPanning,
                Boolean(calibrationReferenceEdit),
                measurementEditingBlocked ||
                  !precisionAuthoringAvailable ||
                  ((selectedMeasurementIds?.length ?? 0) > 1 && !groupMoveAvailable),
                activeMeasurementEditId,
                measurement.id,
              )}
              // Only selected shapes start a group drag; the others keep their props when it changes.
              groupMeasurements={
                groupMoveAvailable && selected ? selectedPageMeasurements : undefined
              }
              groupPreviewPoints={
                groupDragPreview &&
                groupDragPreview.ownerId !== measurement.id &&
                selectedIdsSet.has(measurement.id)
                  ? translateMeasurementPoints(measurement.points, groupDragPreview.delta)
                  : null
              }
              onGroupDragPreview={previewGroupDrag}
              showLabel={showLabels}
              classificationLabel={classificationLabelFor(measurement, classificationNames)}
              calibration={calibrationFor(measurement)}
              displayUnit={displayUnit}
              areaDisplay={areaDisplay}
              measurementDecimalPlaces={measurementDecimalPlaces}
              visualRoles={visualRoles}
              interactionTargetScreenPx={interactionTargetScreenPx}
              pageNumber={page.pageNumber}
              onSelectMeasurement={onSelectMeasurement}
              onMeasurementEditActiveChange={onMeasurementEditActiveChange}
              onWholeMeasurementDragCancellationChange={onWholeMeasurementDragCancellationChange}
              onVertexDragCancellationChange={onVertexDragCancellationChange}
              resolveVertexPoint={resolveVertexPoint}
              plannedLabelPlacement={
                plannedLabelLayout.placements.get(`measurement:${measurement.id}`) ?? null
              }
              plannedOccupiedLabelRect={
                plannedLabelLayout.occupiedRects.get(`measurement:${measurement.id}`) ?? null
              }
              labelCollisionIndex={labelCollisionIndex.index}
            />
          );
        })}
    </>
  );
});
