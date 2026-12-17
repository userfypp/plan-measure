import type {
  LogicalPageBounds,
  DrawingDraft,
  Measurement,
  MeasurementType,
  Point,
  Tool,
  ViewTransform,
} from "../../types/domain";
import {
  clampPointToPage,
  isPointInPage,
  pageToScreen,
  screenToPage,
} from "../../utils/coordinates";
import {
  areEffectivelyIdentical,
  constrainOrthogonal,
  isAreaMeasurement,
  isMeasurementType,
  measurementPathSpecs,
} from "../../utils/geometry";
import { ellipseParams } from "../../utils/quickShapesCore";
import { measurementOutlinePoints } from "../../utils/quickShapesOutline";
import { shouldRenderMeasurement } from "../measurements/measurementViewModels";

import { getAppPreferences, SENSITIVITY_PX } from "../../utils/appPreferences";

function snapTolerancePx(): number {
  return SENSITIVITY_PX[getAppPreferences().snapSensitivity];
}

function polygonCloseTolerancePx(): number {
  return SENSITIVITY_PX[getAppPreferences().closeSensitivity];
}

export type OrthogonalAxis = "horizontal" | "vertical";

interface SnapTargetBase {
  measurementId: string;
  measurementIndex: number;
  primitiveIndex: number;
}

export interface VertexSnapTarget extends SnapTargetBase {
  kind: "vertex";
  point: Point;
}

export interface SegmentSnapTarget extends SnapTargetBase {
  kind: "segment";
  start: Point;
  end: Point;
  endVertexIndex: number;
}

export type SnapTarget = VertexSnapTarget | SegmentSnapTarget;

interface TargetBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

interface TargetTreeNode extends TargetBounds {
  indices?: number[];
  left?: TargetTreeNode;
  right?: TargetTreeNode;
}

interface TargetIndex {
  root: TargetTreeNode;
  maxCoordinate: number;
}

// Only extraction-owned arrays are indexed. Public resolvers also accept arbitrary
// mutable target arrays; those continue through the exact linear path.
const extractedTargetIndices = new WeakMap<readonly SnapTarget[], TargetIndex | null | undefined>();
const MIN_INDEXED_TARGETS = 32;
const MAX_INDEXED_COORDINATE = 1e12;

function buildTargetIndex(targets: readonly SnapTarget[]): TargetIndex | null {
  if (targets.length < MIN_INDEXED_TARGETS) return null;
  // Scratch buffer only. Four doubles per target: [minX, minY, maxX, maxY].
  const boxes = new Float64Array(4 * targets.length);
  const indices = new Array<number>(targets.length);
  let maxCoordinate = 0;
  for (let i = 0; i < targets.length; i++) {
    const target = targets[i]!;
    // The indexed tie break assumes a total order; malformed ranks use the linear path.
    if (!Number.isFinite(target.measurementIndex) || !Number.isFinite(target.primitiveIndex))
      return null;
    const start = target.kind === "vertex" ? target.point : target.start;
    const end = target.kind === "vertex" ? target.point : target.end;
    maxCoordinate = Math.max(
      maxCoordinate,
      Math.abs(start.x),
      Math.abs(start.y),
      Math.abs(end.x),
      Math.abs(end.y),
    );
    indices[i] = i;
    boxes[4 * i] = Math.min(start.x, end.x);
    boxes[4 * i + 1] = Math.min(start.y, end.y);
    boxes[4 * i + 2] = Math.max(start.x, end.x);
    boxes[4 * i + 3] = Math.max(start.y, end.y);
  }
  if (!Number.isFinite(maxCoordinate) || maxCoordinate > MAX_INDEXED_COORDINATE) return null;

  // Split the longer axis in one pass instead of fully sorting every subtree. Only
  // the membership of a leaf matters: queries use the source index as their
  // final tie-break. The source targets are never rearranged.
  function build(start: number, end: number): TargetTreeNode {
    const node: TargetTreeNode = {
      minX: Infinity,
      minY: Infinity,
      maxX: -Infinity,
      maxY: -Infinity,
    };
    for (let i = start; i < end; i++) {
      const offset = indices[i]! * 4;
      node.minX = Math.min(node.minX, boxes[offset]!);
      node.minY = Math.min(node.minY, boxes[offset + 1]!);
      node.maxX = Math.max(node.maxX, boxes[offset + 2]!);
      node.maxY = Math.max(node.maxY, boxes[offset + 3]!);
    }
    const size = end - start;
    if (size <= 16) {
      node.indices = indices.slice(start, end);
      return node;
    }
    const byX = node.maxX - node.minX >= node.maxY - node.minY;
    const split = byX ? node.minX + node.maxX : node.minY + node.maxY;
    let middle = start;
    for (let i = start; i < end; i++) {
      const index = indices[i]!;
      const offset = 4 * index + (byX ? 0 : 1);
      if (boxes[offset]! + boxes[offset + 2]! < split) {
        indices[i] = indices[middle]!;
        indices[middle++] = index;
      }
    }
    // Bound recursion even when many targets share a center or a single outlier
    // dominates the span. Children compute exact bounds from their own members.
    if (middle - start < size / 8 || end - middle < size / 8) middle = start + Math.floor(size / 2);
    node.left = build(start, middle);
    node.right = build(middle, end);
    return node;
  }

  return { root: build(0, indices.length), maxCoordinate };
}

function intersects(a: TargetBounds, b: TargetBounds): boolean {
  return a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;
}

function queryTargetIndex(
  node: TargetTreeNode,
  area: TargetBounds,
  result: number[],
  candidateLimit: number,
  targets: readonly SnapTarget[],
): boolean {
  if (!intersects(node, area)) return true;
  if (node.indices) {
    // A long diagonal can bring a whole leaf into range. Apply the same
    // conservative box test to each member before computing projections.
    for (const index of node.indices) {
      const target = targets[index]!;
      const start = target.kind === "vertex" ? target.point : target.start;
      const end = target.kind === "vertex" ? target.point : target.end;
      if (
        (start.x < area.minX && end.x < area.minX) ||
        (start.x > area.maxX && end.x > area.maxX) ||
        (start.y < area.minY && end.y < area.minY) ||
        (start.y > area.maxY && end.y > area.maxY)
      )
        continue;
      result.push(index);
    }
    return result.length <= candidateLimit;
  }
  if (node.left && !queryTargetIndex(node.left, area, result, candidateLimit, targets))
    return false;
  if (node.right && !queryTargetIndex(node.right, area, result, candidateLimit, targets))
    return false;
  return true;
}

function candidateTargetIndices(
  targets: readonly SnapTarget[],
  rawPoint: Point,
  zoom: number,
  screenDistanceContext?: ScreenDistanceContext,
): number[] | null {
  if (!extractedTargetIndices.has(targets)) return null;
  let index = extractedTargetIndices.get(targets);
  if (index === undefined) {
    index = buildTargetIndex(targets);
    extractedTargetIndices.set(targets, index);
  }
  if (!index || !Number.isFinite(zoom) || zoom < 0.1 || zoom > 8) return null;

  const coordinates = [rawPoint.x, rawPoint.y];
  if (screenDistanceContext) {
    coordinates.push(
      screenDistanceContext.rawPointerScreen.x,
      screenDistanceContext.rawPointerScreen.y,
      screenDistanceContext.transform.panX,
      screenDistanceContext.transform.panY,
    );
  }
  const queryScale = Math.max(index.maxCoordinate, 1, ...coordinates.map(Math.abs));
  if (!Number.isFinite(queryScale) || queryScale > MAX_INDEXED_COORDINATE) return null;

  // Exact eligibility remains in resolveCandidates. In Ortho, a vertex must
  // already lie on the anchor axis, while a segment's returned intersection
  // (or collinear projection) lies within its endpoint bounds. Thus any Ortho
  // candidate near the pointer also has a bounding box intersecting this area.
  // The extra room covers screen/page rounding and projected segment points;
  // extreme ranges use the linear path instead of risking a false rejection.
  const radius =
    snapTolerancePx() / zoom + (1024 * Number.EPSILON * queryScale) / Math.min(zoom, 1);
  if (!Number.isFinite(radius)) return null;
  const area = {
    minX: rawPoint.x - radius,
    minY: rawPoint.y - radius,
    maxX: rawPoint.x + radius,
    maxY: rawPoint.y + radius,
  };
  const indices: number[] = [];
  // Dense or highly overlapping targets make an index query more expensive
  // than the stable linear pass. Fall back early and preserve tie ordering.
  if (!queryTargetIndex(index.root, area, indices, Math.floor(targets.length / 2), targets))
    return null;
  return indices;
}

export interface SnapMatch {
  point: Point;
  target: SnapTarget;
  distanceScreenPx: number;
}

export interface DrawingPointResolution {
  point: Point;
  snapMatch: SnapMatch | null;
  closesPolygon: boolean;
}

function finitePoint(point: Point): boolean {
  return Number.isFinite(point.x) && Number.isFinite(point.y);
}

const SPLITTER = 134_217_729;
const MAX_SPLIT_OPERAND = Number.MAX_VALUE / SPLITTER;

/** Returns a * b - c * d with the rounding error of each product restored. */
function differenceOfProducts(a: number, b: number, c: number, d: number): number {
  const productError = (left: number, right: number, product: number): number => {
    const leftSplit = SPLITTER * left;
    const leftHigh = leftSplit - (leftSplit - left);
    const leftLow = left - leftHigh;
    const rightSplit = SPLITTER * right;
    const rightHigh = rightSplit - (rightSplit - right);
    const rightLow = right - rightHigh;
    return (
      leftHigh * rightHigh -
      product +
      leftHigh * rightLow +
      leftLow * rightHigh +
      leftLow * rightLow
    );
  };

  const first = a * b;
  const second = c * d;
  const difference = first - second;
  return (
    difference +
    (first - difference - second + productError(a, b, first) - productError(c, d, second))
  );
}

export function clipSegmentToPage(
  start: Point,
  end: Point,
  bounds: LogicalPageBounds,
): { start: Point; end: Point } | null {
  if (!finitePoint(start) || !finitePoint(end)) return null;

  if (start.y === end.y) {
    if (start.y < 0 || start.y > bounds.height) return null;
    if ((start.x < 0 && end.x < 0) || (start.x > bounds.width && end.x > bounds.width)) {
      return null;
    }
    return {
      start: { x: Math.min(bounds.width, Math.max(0, start.x)), y: start.y },
      end: { x: Math.min(bounds.width, Math.max(0, end.x)), y: end.y },
    };
  }
  if (start.x === end.x) {
    if (start.x < 0 || start.x > bounds.width) return null;
    if ((start.y < 0 && end.y < 0) || (start.y > bounds.height && end.y > bounds.height)) {
      return null;
    }
    return {
      start: { x: start.x, y: Math.min(bounds.height, Math.max(0, start.y)) },
      end: { x: end.x, y: Math.min(bounds.height, Math.max(0, end.y)) },
    };
  }

  // Normalize first so differences and line coefficients stay finite even for
  // very large historical coordinates. Boundary intersections are then solved
  // from the implicit line equation instead of reconstructing start + t * delta,
  // which avoids catastrophic cancellation near t ~= 0.5.
  const scale = Math.max(
    1,
    Math.abs(start.x),
    Math.abs(start.y),
    Math.abs(end.x),
    Math.abs(end.y),
    Math.abs(bounds.width),
    Math.abs(bounds.height),
  );
  const normalizedStart = { x: start.x / scale, y: start.y / scale };
  const normalizedEnd = { x: end.x / scale, y: end.y / scale };
  const normalizedWidth = bounds.width / scale;
  const normalizedHeight = bounds.height / scale;
  const dx = normalizedEnd.x - normalizedStart.x;
  const dy = normalizedEnd.y - normalizedStart.y;

  if (dx === 0 && dy === 0) {
    return isPointInPage(start, bounds) ? { start: { ...start }, end: { ...end } } : null;
  }

  let lineA = dy;
  let lineB = -dx;
  let lineC = lineA * normalizedStart.x + lineB * normalizedStart.y;
  let usesRawLine = false;

  // The normalized determinant above keeps products finite, but can discard a
  // page-sized offset from an otherwise enormous line before its two terms are
  // subtracted. When the original products are safe, recover their rounding
  // errors instead so the implicit line retains that offset. Keep the normalized
  // form as the fallback for ranges whose original arithmetic could overflow.
  const rawDx = end.x - start.x;
  const rawDy = end.y - start.y;
  const canUseCompensatedLine =
    Number.isFinite(rawDx) &&
    Number.isFinite(rawDy) &&
    [rawDx, rawDy, start.x, start.y].every((value) => Math.abs(value) <= MAX_SPLIT_OPERAND) &&
    Number.isFinite(rawDy * start.x) &&
    Number.isFinite(rawDx * start.y);
  if (canUseCompensatedLine) {
    const compensatedLineC = differenceOfProducts(rawDy, start.x, rawDx, start.y);
    if (Number.isFinite(compensatedLineC)) {
      lineA = rawDy;
      lineB = -rawDx;
      lineC = compensatedLineC;
      usesRawLine = true;
    }
  }
  const useXForOrder = Math.abs(dx) >= Math.abs(dy);
  const orderDirection = Math.sign(useXForOrder ? dx : dy);
  const candidates: Array<{ point: Point; order: number }> = [];

  function addCandidate(point: Point, t: number): void {
    if (t < 0 || t > 1 || !finitePoint(point) || !isPointInPage(point, bounds)) return;
    const clippedPoint = clampPointToPage(point, bounds);
    if (
      candidates.some(
        (candidate) => candidate.point.x === clippedPoint.x && candidate.point.y === clippedPoint.y,
      )
    ) {
      return;
    }
    candidates.push({
      point: clippedPoint,
      order: orderDirection * (useXForOrder ? clippedPoint.x : clippedPoint.y),
    });
  }

  if (isPointInPage(start, bounds)) addCandidate(start, 0);
  if (isPointInPage(end, bounds)) addCandidate(end, 1);

  if (dx !== 0) {
    for (const [x, normalizedX] of [
      [0, 0],
      [bounds.width, normalizedWidth],
    ] as const) {
      const t = (normalizedX - normalizedStart.x) / dx;
      const y = usesRawLine
        ? (lineC - lineA * x) / lineB
        : ((lineC - lineA * normalizedX) / lineB) * scale;
      addCandidate({ x, y }, t);
    }
  }

  if (dy !== 0) {
    for (const [y, normalizedY] of [
      [0, 0],
      [bounds.height, normalizedHeight],
    ] as const) {
      const t = (normalizedY - normalizedStart.y) / dy;
      const x = usesRawLine
        ? (lineC - lineB * y) / lineA
        : ((lineC - lineB * normalizedY) / lineA) * scale;
      addCandidate({ x, y }, t);
    }
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => a.order - b.order);
  return {
    start: candidates[0]!.point,
    end: candidates[candidates.length - 1]!.point,
  };
}

/** The ellipse snaps to its centre, its four quadrant points and its true outline (not the bbox corners). */
function pushEllipseTargets(
  targets: SnapTarget[],
  measurementId: string,
  points: readonly Point[],
  measurementIndex: number,
  firstPrimitiveIndex: number,
  bounds?: LogicalPageBounds,
): number {
  if (!points.every(finitePoint)) return firstPrimitiveIndex;
  const { cx, cy, rx, ry } = ellipseParams(points);
  const anchors: Point[] = [
    { x: cx, y: cy },
    { x: cx + rx, y: cy },
    { x: cx, y: cy + ry },
    { x: cx - rx, y: cy },
    { x: cx, y: cy - ry },
  ];
  anchors.forEach((point, index) => {
    if (bounds && !isPointInPage(point, bounds)) return;
    targets.push({
      kind: "vertex",
      measurementId,
      measurementIndex,
      primitiveIndex: firstPrimitiveIndex + index,
      point,
    });
  });
  return pushOutlineTargets(
    targets,
    measurementId,
    "ellipse",
    points,
    measurementIndex,
    firstPrimitiveIndex + anchors.length,
    bounds,
  );
}

/** Segments of the visible curved outline of an Ellipse or Cloud. */
function pushOutlineTargets(
  targets: SnapTarget[],
  measurementId: string,
  type: "ellipse" | "cloud",
  points: readonly Point[],
  measurementIndex: number,
  firstPrimitiveIndex: number,
  bounds?: LogicalPageBounds,
): number {
  const outline = measurementOutlinePoints(type, points);
  for (let index = 0; index < outline.length; index += 1) {
    const start = outline[index]!;
    const end = outline[(index + 1) % outline.length]!;
    if (start.x === end.x && start.y === end.y) continue;
    const visibleSegment = bounds ? clipSegmentToPage(start, end, bounds) : { start, end };
    if (!visibleSegment) continue;
    targets.push({
      kind: "segment",
      measurementId,
      measurementIndex,
      // Offset past the vertex indices so incident-vertex suppression never matches.
      primitiveIndex: firstPrimitiveIndex + index,
      start: visibleSegment.start,
      end: visibleSegment.end,
      endVertexIndex: -1,
    });
  }
  return firstPrimitiveIndex + outline.length;
}

// Measurements are immutable, so an edit only re-extracts the measurements it replaced.
const measurementTargetCache = new WeakMap<
  Measurement,
  { measurementIndex: number; width: number; height: number; targets: SnapTarget[] }
>();

/** Extracts only geometry that is currently rendered for snapping. */
export function extractSnapTargets(
  measurements: readonly Measurement[],
  showMeasurements: boolean,
  bounds?: LogicalPageBounds,
  buildSpatialIndex = true,
): SnapTarget[] {
  const targets: SnapTarget[] = [];
  const width = bounds?.width ?? Number.NaN;
  const height = bounds?.height ?? Number.NaN;

  measurements.forEach((measurement, measurementIndex) => {
    if (!shouldRenderMeasurement(measurement, showMeasurements)) return;
    let cached = measurementTargetCache.get(measurement);
    if (
      !cached ||
      cached.measurementIndex !== measurementIndex ||
      !Object.is(cached.width, width) ||
      !Object.is(cached.height, height)
    ) {
      cached = {
        measurementIndex,
        width,
        height,
        targets: measurementSnapTargets(measurement, measurementIndex, bounds),
      };
      measurementTargetCache.set(measurement, cached);
    }
    for (const target of cached.targets) targets.push(target);
  });

  // Build outside the pointer-move path so the first preview cannot pay the
  // one-time tree construction cost for a dense page. Callers can skip this
  // while snapping is disabled to keep page rendering free of index work.
  if (buildSpatialIndex) extractedTargetIndices.set(targets, buildTargetIndex(targets));
  return targets;
}

/** Combines primary targets with optional extra targets (e.g. PDF vector geometry) and indexes them. */
export function combineSnapTargets(
  primary: readonly SnapTarget[],
  extra: readonly SnapTarget[],
  buildSpatialIndex = true,
): SnapTarget[] {
  if (extra.length === 0) return primary as SnapTarget[];
  const combined = [...primary, ...extra];
  if (buildSpatialIndex) extractedTargetIndices.set(combined, buildTargetIndex(combined));
  return combined;
}

function measurementSnapTargets(
  measurement: Measurement,
  measurementIndex: number,
  bounds: LogicalPageBounds | undefined,
): SnapTarget[] {
  const targets: SnapTarget[] = [];
  const pushClosedSegments = (ring: readonly Point[], offset: number) => {
    for (let index = 0; index < ring.length; index += 1) {
      const start = ring[index];
      const end = ring[(index + 1) % ring.length];
      if (!start || !end || !finitePoint(start) || !finitePoint(end)) continue;
      if (start.x === end.x && start.y === end.y) continue;
      const visibleSegment = bounds ? clipSegmentToPage(start, end, bounds) : { start, end };
      if (!visibleSegment) continue;
      targets.push({
        kind: "segment",
        measurementId: measurement.id,
        measurementIndex,
        primitiveIndex: offset + index,
        start: visibleSegment.start,
        end: visibleSegment.end,
        endVertexIndex: offset + ((index + 1) % ring.length),
      });
    }
  };

  const pushCutoutTargets = (startOffset: number) => {
    if (!isAreaMeasurement(measurement)) return;
    if (!measurement.cutouts?.length) return;
    let offset = startOffset;
    for (const cutout of measurement.cutouts) {
      if (cutout.type === "ellipse") {
        offset = pushEllipseTargets(
          targets,
          measurement.id,
          cutout.points,
          measurementIndex,
          offset,
          bounds,
        );
        continue;
      }
      cutout.points.forEach((point, index) => {
        if (!finitePoint(point)) return;
        if (bounds && !isPointInPage(point, bounds)) return;
        targets.push({
          kind: "vertex",
          measurementId: measurement.id,
          measurementIndex,
          primitiveIndex: offset + index,
          point,
        });
      });
      pushClosedSegments(cutout.points, offset);
      offset += cutout.points.length;
    }
  };

  if (measurement.type === "ellipse") {
    const nextOffset = pushEllipseTargets(
      targets,
      measurement.id,
      measurement.points,
      measurementIndex,
      0,
      bounds,
    );
    pushCutoutTargets(nextOffset);
    return targets;
  }

  measurement.points.forEach((point, primitiveIndex) => {
    if (!finitePoint(point)) return;
    if (bounds && !isPointInPage(point, bounds)) return;
    targets.push({
      kind: "vertex",
      measurementId: measurement.id,
      measurementIndex,
      primitiveIndex,
      point,
    });
  });

  if (measurement.type === "count") return targets;
  if (measurement.type === "cloud") {
    // Snap to the visible scalloped outline, not the control polygon.
    if (measurement.points.every(finitePoint)) {
      pushOutlineTargets(
        targets,
        measurement.id,
        "cloud",
        measurement.points,
        measurementIndex,
        measurement.points.length,
        bounds,
      );
    }
    return targets;
  }

  if (measurementPathSpecs[measurement.type].closed) {
    pushClosedSegments(measurement.points, 0);
    pushCutoutTargets(measurement.points.length);
    return targets;
  }

  for (
    let primitiveIndex = 0;
    primitiveIndex < measurement.points.length - 1;
    primitiveIndex += 1
  ) {
    const start = measurement.points[primitiveIndex];
    const end = measurement.points[primitiveIndex + 1];
    if (!start || !end || !finitePoint(start) || !finitePoint(end)) continue;
    if (start.x === end.x && start.y === end.y) continue;
    const visibleSegment = bounds ? clipSegmentToPage(start, end, bounds) : { start, end };
    if (!visibleSegment) continue;
    targets.push({
      kind: "segment",
      measurementId: measurement.id,
      measurementIndex,
      primitiveIndex,
      start: visibleSegment.start,
      end: visibleSegment.end,
      endVertexIndex: primitiveIndex + 1,
    });
  }
  return targets;
}

export function nearestPointOnSegment(rawPoint: Point, start: Point, end: Point): Point {
  const rawDx = end.x - start.x;
  const rawDy = end.y - start.y;
  let dx = rawDx;
  let dy = rawDy;
  let lengthSquared = dx * dx + dy * dy;
  let rx = rawPoint.x - start.x;
  let ry = rawPoint.y - start.y;
  let dot = rx * dx + ry * dy;

  if (!Number.isFinite(lengthSquared) || !Number.isFinite(dot)) {
    const scale = Math.max(
      1,
      Math.abs(rawPoint.x),
      Math.abs(rawPoint.y),
      Math.abs(start.x),
      Math.abs(start.y),
      Math.abs(end.x),
      Math.abs(end.y),
    );
    dx = end.x / scale - start.x / scale;
    dy = end.y / scale - start.y / scale;
    rx = rawPoint.x / scale - start.x / scale;
    ry = rawPoint.y / scale - start.y / scale;
    lengthSquared = dx * dx + dy * dy;
    dot = rx * dx + ry * dy;
  }

  if (lengthSquared === 0) return { ...start };
  const projection = dot / lengthSquared;
  if (projection <= 0 || Number.isNaN(projection)) return { ...start };
  if (projection >= 1) return { ...end };
  if (Number.isFinite(rawDx) && Number.isFinite(rawDy)) {
    return { x: start.x + rawDx * projection, y: start.y + rawDy * projection };
  }
  return {
    x: start.x * (1 - projection) + end.x * projection,
    y: start.y * (1 - projection) + end.y * projection,
  };
}

export function getOrthogonalAxis(anchor: Point, rawPoint: Point): OrthogonalAxis {
  return Math.abs(rawPoint.x - anchor.x) >= Math.abs(rawPoint.y - anchor.y)
    ? "horizontal"
    : "vertical";
}

function pointOnOrthogonalAxis(
  target: VertexSnapTarget,
  anchor: Point,
  axis: OrthogonalAxis,
): Point | null {
  if (axis === "horizontal") {
    return target.point.y === anchor.y ? target.point : null;
  }
  return target.point.x === anchor.x ? target.point : null;
}

function segmentPointOnOrthogonalAxis(
  target: SegmentSnapTarget,
  anchor: Point,
  rawPoint: Point,
  axis: OrthogonalAxis,
): Point | null {
  const { start, end } = target;

  if (axis === "horizontal") {
    if (start.y === end.y) {
      if (start.y !== anchor.y) return null;
      return nearestPointOnSegment({ x: rawPoint.x, y: anchor.y }, start, end);
    }
    const t = (anchor.y - start.y) / (end.y - start.y);
    if (t < 0 || t > 1) return null;
    if (t === 0) return { x: start.x, y: anchor.y };
    if (t === 1) return { x: end.x, y: anchor.y };
    return { x: start.x + (end.x - start.x) * t, y: anchor.y };
  }

  if (start.x === end.x) {
    if (start.x !== anchor.x) return null;
    return nearestPointOnSegment({ x: anchor.x, y: rawPoint.y }, start, end);
  }
  const t = (anchor.x - start.x) / (end.x - start.x);
  if (t < 0 || t > 1) return null;
  if (t === 0) return { x: anchor.x, y: start.y };
  if (t === 1) return { x: anchor.x, y: end.y };
  return { x: anchor.x, y: start.y + (end.y - start.y) * t };
}

function targetPriority(target: SnapTarget): number {
  return target.kind === "vertex" ? 0 : 1;
}

function winsTie(candidate: SnapTarget, current: SnapTarget, sourceOrder: number): boolean {
  const kindDelta = targetPriority(candidate) - targetPriority(current);
  if (kindDelta !== 0) return kindDelta < 0;
  if (candidate.measurementIndex !== current.measurementIndex) {
    return candidate.measurementIndex < current.measurementIndex;
  }
  if (candidate.primitiveIndex !== current.primitiveIndex)
    return candidate.primitiveIndex < current.primitiveIndex;
  // Match a linear scan even if combined targets have identical priority and
  // the spatial query happened to visit the later source first.
  return sourceOrder < 0;
}

function measurementTargetKey(target: SnapTarget): string {
  // A numeric index cannot contain a colon, so IDs (including colons) stay
  // unambiguous. Preserve JSON's "null" key for non-finite legacy indices.
  const index = Number.isFinite(target.measurementIndex) ? target.measurementIndex : null;
  return `${index}:${target.measurementId}`;
}

function hasEligibleIncidentVertex(
  segment: SegmentSnapTarget,
  eligibleVertices: ReadonlyMap<string, ReadonlySet<number>>,
): boolean {
  const vertices = eligibleVertices.get(measurementTargetKey(segment));
  if (!vertices) return false;
  if (segment.endVertexIndex === -2) return vertices.size > 0;
  return vertices.has(segment.primitiveIndex) || vertices.has(segment.endVertexIndex);
}

interface ScreenDistanceContext {
  rawPointerScreen: Point;
  transform: ViewTransform;
}

function screenDeltaFromPagePoint(
  point: Point,
  { rawPointerScreen, transform }: ScreenDistanceContext,
): { dx: number; dy: number; alternateDx: number; alternateDy: number } {
  const scaledX = point.x * transform.zoom;
  const scaledY = point.y * transform.zoom;
  const rawWithoutPanX = rawPointerScreen.x - transform.panX;
  const rawWithoutPanY = rawPointerScreen.y - transform.panY;
  const dx = transform.panX + scaledX - rawPointerScreen.x;
  const dy = transform.panY + scaledY - rawPointerScreen.y;
  const alternateDx = scaledX - rawWithoutPanX;
  const alternateDy = scaledY - rawWithoutPanY;
  return { dx, dy, alternateDx, alternateDy };
}

function withinInclusivePageTolerance(
  dxPage: number,
  dyPage: number,
  zoom: number,
  toleranceScreenPx: number,
): boolean {
  const distancePage = Math.hypot(dxPage, dyPage);
  const limitPage = toleranceScreenPx / zoom;
  if (distancePage <= limitPage) return true;

  // The page-space fallback is only for an otherwise exact boundary that was
  // perturbed by screen/page division and subtraction. Its allowance is the
  // representational scale of the two values being compared, not a shared
  // proximity rule; nearest-candidate ordering and ties never use it.
  const roundingAllowance = Number.EPSILON * (Math.abs(distancePage) + Math.abs(limitPage));
  return distancePage - limitPage <= roundingAllowance;
}

function resolveCandidates(
  rawPoint: Point,
  zoom: number,
  targets: readonly SnapTarget[],
  candidatePoint: (target: SnapTarget) => Point | null,
  bounds?: LogicalPageBounds,
  excludedPoint?: Point,
  screenDistanceContext?: ScreenDistanceContext,
  excludeMeasurementId?: string | null,
): SnapMatch | null {
  const candidates: Array<{
    point: Point;
    target: SnapTarget;
    distanceSquaredScreen: number;
    index: number;
  }> = [];

  const tolerance = snapTolerancePx();
  const targetIndices = candidateTargetIndices(targets, rawPoint, zoom, screenDistanceContext);
  for (const index of targetIndices ?? targets.keys()) {
    const target = targets[index]!;
    if (excludeMeasurementId && target.measurementId === excludeMeasurementId) continue;
    const point = candidatePoint(target);
    if (!point || !finitePoint(point)) continue;
    if (bounds && !isPointInPage(point, bounds)) continue;
    if (excludedPoint && areEffectivelyIdentical(point, excludedPoint)) continue;
    const dxPage = point.x - rawPoint.x;
    const dyPage = point.y - rawPoint.y;
    const screenDelta = screenDistanceContext
      ? screenDeltaFromPagePoint(point, screenDistanceContext)
      : null;
    const dxScreen = screenDelta ? screenDelta.dx : dxPage * zoom;
    const dyScreen = screenDelta ? screenDelta.dy : dyPage * zoom;
    const distanceSquaredScreen = dxScreen * dxScreen + dyScreen * dyScreen;
    const insideTolerance =
      (screenDelta &&
        (Math.hypot(dxScreen, dyScreen) <= tolerance ||
          Math.hypot(screenDelta.alternateDx, screenDelta.alternateDy) <= tolerance)) ||
      withinInclusivePageTolerance(dxPage, dyPage, zoom, tolerance);
    if (!insideTolerance) continue;
    candidates.push({ point, target, distanceSquaredScreen, index });
  }

  const eligibleVertices = new Map<string, Set<number>>();
  for (const candidate of candidates) {
    if (candidate.target.kind !== "vertex") continue;
    const key = measurementTargetKey(candidate.target);
    let vertices = eligibleVertices.get(key);
    if (!vertices) {
      vertices = new Set();
      eligibleVertices.set(key, vertices);
    }
    vertices.add(candidate.target.primitiveIndex);
  }

  let best: (typeof candidates)[number] | null = null;
  for (const candidate of candidates) {
    if (
      candidate.target.kind === "segment" &&
      hasEligibleIncidentVertex(candidate.target, eligibleVertices)
    ) {
      continue;
    }
    const { target, distanceSquaredScreen } = candidate;
    const tiesBest = best ? distanceSquaredScreen === best.distanceSquaredScreen : false;
    if (
      !best ||
      distanceSquaredScreen < best.distanceSquaredScreen ||
      (tiesBest && winsTie(target, best.target, candidate.index - best.index))
    ) {
      best = candidate;
    }
  }

  return best
    ? {
        point: best.point,
        target: best.target,
        distanceScreenPx: Math.sqrt(best.distanceSquaredScreen),
      }
    : null;
}

/** Resolves ordinary Snap candidates from the raw page-space pointer. */
export function resolveSnapCandidate(
  rawPoint: Point,
  zoom: number,
  targets: readonly SnapTarget[],
  bounds?: LogicalPageBounds,
  excludedPoint?: Point,
): SnapMatch | null {
  return resolveSnapCandidateWithScreenDistance(rawPoint, zoom, targets, bounds, excludedPoint);
}

function resolveSnapCandidateWithScreenDistance(
  rawPoint: Point,
  zoom: number,
  targets: readonly SnapTarget[],
  bounds?: LogicalPageBounds,
  excludedPoint?: Point,
  screenDistanceContext?: ScreenDistanceContext,
  excludeMeasurementId?: string | null,
): SnapMatch | null {
  return resolveCandidates(
    rawPoint,
    zoom,
    targets,
    (target) =>
      target.kind === "vertex"
        ? target.point
        : nearestPointOnSegment(rawPoint, target.start, target.end),
    bounds,
    excludedPoint,
    screenDistanceContext,
    excludeMeasurementId,
  );
}

/** Resolves Snap only on the axis selected by the existing Ortho rule. */
export function resolveSnapWithOrtho(
  anchor: Point,
  rawPoint: Point,
  zoom: number,
  targets: readonly SnapTarget[],
  bounds?: LogicalPageBounds,
  excludedPoint?: Point,
): SnapMatch | null {
  return resolveSnapWithOrthoScreenDistance(anchor, rawPoint, zoom, targets, bounds, excludedPoint);
}

function resolveSnapWithOrthoScreenDistance(
  anchor: Point,
  rawPoint: Point,
  zoom: number,
  targets: readonly SnapTarget[],
  bounds?: LogicalPageBounds,
  excludedPoint?: Point,
  screenDistanceContext?: ScreenDistanceContext,
  excludeMeasurementId?: string | null,
): SnapMatch | null {
  const axis = getOrthogonalAxis(anchor, rawPoint);
  return resolveCandidates(
    rawPoint,
    zoom,
    targets,
    (target) =>
      target.kind === "vertex"
        ? pointOnOrthogonalAxis(target, anchor, axis)
        : segmentPointOnOrthogonalAxis(target, anchor, rawPoint, axis),
    bounds,
    excludedPoint,
    screenDistanceContext,
    excludeMeasurementId,
  );
}

export function isScreenPointInPage(
  point: Point,
  transform: ViewTransform,
  bounds: LogicalPageBounds,
): boolean {
  const pageStart = pageToScreen({ x: 0, y: 0 }, transform);
  const pageEnd = pageToScreen({ x: bounds.width, y: bounds.height }, transform);
  return (
    point.x >= Math.min(pageStart.x, pageEnd.x) &&
    point.x <= Math.max(pageStart.x, pageEnd.x) &&
    point.y >= Math.min(pageStart.y, pageEnd.y) &&
    point.y <= Math.max(pageStart.y, pageEnd.y)
  );
}

export function isSnapPointPlacementActive(
  tool: Tool,
  spacePan: boolean,
  isPanning: boolean,
  calibrationReferenceEditActive: boolean,
  measurementEditActive: boolean,
): tool is MeasurementType {
  return (
    isMeasurementType(tool) &&
    tool !== "count" &&
    !spacePan &&
    !isPanning &&
    !calibrationReferenceEditActive &&
    !measurementEditActive
  );
}

function polygonCloseWillOccur(
  measurementType: MeasurementType,
  confirmedPoints: readonly Point[],
  rawPoint: Point,
  rawPointerScreen: Point,
  transform: ViewTransform,
): boolean {
  const spec = measurementPathSpecs[measurementType];
  const first = confirmedPoints[0];
  if (
    !spec.closed ||
    spec.authoring === "box" ||
    confirmedPoints.length < spec.minVertices ||
    !first
  )
    return false;
  const screenDelta = screenDeltaFromPagePoint(first, { rawPointerScreen, transform });
  const distanceScreen = Math.hypot(screenDelta.dx, screenDelta.dy);
  const alternateDistanceScreen = Math.hypot(screenDelta.alternateDx, screenDelta.alternateDy);
  return (
    distanceScreen <= polygonCloseTolerancePx() ||
    alternateDistanceScreen <= polygonCloseTolerancePx() ||
    withinInclusivePageTolerance(
      first.x - rawPoint.x,
      first.y - rawPoint.y,
      transform.zoom,
      polygonCloseTolerancePx(),
    )
  );
}

/**
 * Single pure placement resolver used by both hover preview and committed clicks.
 * `rawPointerScreen` is never clamped, so an outside-page pointer cannot be pulled inward.
 */
export function resolveDrawingPoint({
  measurementType,
  confirmedPoints,
  rawPointerScreen,
  transform,
  bounds,
  snapEnabled,
  orthogonal,
  targets,
  excludeMeasurementId = null,
}: {
  measurementType: MeasurementType;
  confirmedPoints: readonly Point[];
  rawPointerScreen: Point;
  transform: ViewTransform;
  bounds: LogicalPageBounds;
  snapEnabled: boolean;
  orthogonal: boolean;
  targets: readonly SnapTarget[];
  excludeMeasurementId?: string | null;
}): DrawingPointResolution | null {
  if (!isScreenPointInPage(rawPointerScreen, transform, bounds)) return null;
  const rawPoint = clampPointToPage(screenToPage(rawPointerScreen, transform), bounds);

  const anchor = confirmedPoints.at(-1);
  const closesPolygon = polygonCloseWillOccur(
    measurementType,
    confirmedPoints,
    rawPoint,
    rawPointerScreen,
    transform,
  );
  const isBox = measurementPathSpecs[measurementType].authoring === "box";
  const normalPoint =
    anchor && orthogonal && !isBox ? constrainOrthogonal(anchor, rawPoint) : rawPoint;
  if (closesPolygon) {
    return { point: confirmedPoints[0]!, snapMatch: null, closesPolygon: true };
  }

  if (!snapEnabled) {
    return { point: normalPoint, snapMatch: null, closesPolygon: false };
  }

  const snapMatch =
    anchor && orthogonal && !isBox
      ? resolveSnapWithOrthoScreenDistance(
          anchor,
          rawPoint,
          transform.zoom,
          targets,
          bounds,
          anchor,
          { rawPointerScreen, transform },
          excludeMeasurementId,
        )
      : resolveSnapCandidateWithScreenDistance(
          rawPoint,
          transform.zoom,
          targets,
          bounds,
          anchor,
          { rawPointerScreen, transform },
          excludeMeasurementId,
        );
  return {
    point: snapMatch?.point ?? normalPoint,
    snapMatch,
    closesPolygon: false,
  };
}

/** Neighbouring vertex used as the Ortho anchor while dragging a vertex, or null when inapplicable. */
export function vertexDragAnchor(
  measurementType: MeasurementType,
  points: readonly Point[],
  index: number,
): Point | null {
  if (
    measurementType === "count" ||
    measurementPathSpecs[measurementType].authoring === "box" ||
    points.length < 2 ||
    index < 0 ||
    index >= points.length
  ) {
    return null;
  }
  if (measurementType === "line") return points[index === 0 ? 1 : 0] ?? null;
  if (measurementType === "polyline") return (index > 0 ? points[index - 1] : points[1]) ?? null;
  return points[(index - 1 + points.length) % points.length] ?? null;
}

export interface VertexDragPointOptions {
  measurementType: MeasurementType;
  anchor: Point | null;
  rawPoint: Point;
  rawPointerScreen: Point | null;
  transform: ViewTransform;
  bounds: LogicalPageBounds;
  snapEnabled: boolean;
  orthogonal: boolean;
  targets: readonly SnapTarget[];
  excludeMeasurementId?: string | null;
}

/**
 * Resolves a dragged vertex or calibration endpoint with the same Snap and Ortho
 * rules as drawing, keeping out-of-bounds pointer drags clamped to the page.
 */
export function resolveVertexDragPoint({
  measurementType,
  anchor,
  rawPoint,
  rawPointerScreen,
  transform,
  bounds,
  snapEnabled,
  orthogonal,
  targets,
  excludeMeasurementId = null,
}: VertexDragPointOptions): Point {
  const clamped = clampPointToPage(rawPoint, bounds);
  if (!snapEnabled && !orthogonal) return clamped;
  const pointerScreen =
    rawPointerScreen && isScreenPointInPage(rawPointerScreen, transform, bounds)
      ? rawPointerScreen
      : pageToScreen(clamped, transform);
  return (
    resolveDrawingPoint({
      measurementType,
      confirmedPoints: anchor ? [anchor] : [],
      rawPointerScreen: pointerScreen,
      transform,
      bounds,
      snapEnabled,
      orthogonal,
      targets,
      excludeMeasurementId,
    })?.point ?? clamped
  );
}

/**
 * Production preview policy for new measurement points. Keeping this pure makes
 * first-point feedback and interaction blocking testable without a DOM/Konva harness.
 */
export function resolveDrawingPreview({
  tool,
  draft,
  rawPointerScreen,
  transform,
  bounds,
  snapEnabled,
  orthogonal,
  targets,
  spacePan,
  isPanning,
  calibrationReferenceEditActive,
  measurementEditActive,
}: {
  tool: Tool;
  draft: DrawingDraft | null;
  rawPointerScreen: Point | null;
  transform: ViewTransform;
  bounds: LogicalPageBounds | null;
  snapEnabled: boolean;
  orthogonal: boolean;
  targets: readonly SnapTarget[];
  spacePan: boolean;
  isPanning: boolean;
  calibrationReferenceEditActive: boolean;
  measurementEditActive: boolean;
}): DrawingPointResolution | null {
  if (
    !bounds ||
    !rawPointerScreen ||
    !isSnapPointPlacementActive(
      tool,
      spacePan,
      isPanning,
      calibrationReferenceEditActive,
      measurementEditActive,
    )
  ) {
    return null;
  }

  const pathDraft = draft?.type === "path" && draft.measurementType === tool ? draft : null;
  return resolveDrawingPoint({
    measurementType: tool,
    confirmedPoints: pathDraft?.points ?? [],
    rawPointerScreen,
    transform,
    bounds,
    snapEnabled,
    orthogonal,
    targets,
  });
}
