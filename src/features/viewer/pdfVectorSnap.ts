import type { PDFPageProxy } from "pdfjs-dist";
import type { LogicalPageBounds, Point } from "../../types/domain";
import { clipSegmentToPage, type SnapTarget } from "./snapping";

// PDF.js operator numbers (stable PDF.js OPS / DrawOPS encodings).
const OP_SAVE = 10;
const OP_RESTORE = 11;
const OP_TRANSFORM = 12;
const OP_MOVE_TO = 13;
const OP_LINE_TO = 14;
const OP_CLOSE_PATH = 18;
const OP_RECTANGLE = 19;
const OP_END_PATH = 28;
const OP_CONSTRUCT_PATH = 91;

const DRAW_MOVE_TO = 0;
const DRAW_LINE_TO = 1;
const DRAW_CURVE_TO = 2;
const DRAW_QUADRATIC_CURVE_TO = 3;
const DRAW_CLOSE_PATH = 4;

export const MAX_PDF_SEGMENTS = 6000;
export const MAX_PDF_VERTICES = 8000;
export const MAX_PDF_INTERSECTIONS = 2000;
const MIN_SEGMENT_LENGTH = 0.5;
const MIN_MIDPOINT_SEGMENT_LENGTH = 8;
const VERTEX_QUANTIZE = 10; // 0.1 page-unit grid for deduplicating shared corners.
const INTERSECTION_GRID_CELL = 40;
const MAX_INTERSECTION_CELL_SEGMENTS = 48;
const PDF_SNAP_MEASUREMENT_ID = "__pdf__";
const PDF_SNAP_MEASUREMENT_INDEX = 1_000_000;

type Matrix6 = [number, number, number, number, number, number];

export interface VectorSnapData {
  /** Flat [x0, y0, x1, y1, ...] vertex coordinates (endpoints, midpoints, intersections). */
  vertices: Float32Array;
  /** Flat [x0, y0, x1, y1, ...] segment coordinates in logical page units. */
  segments: Float32Array;
}

function multiplyMatrix(a: Matrix6, b: Matrix6): Matrix6 {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}

function applyMatrix(m: Matrix6, x: number, y: number): Point {
  return {
    x: m[0] * x + m[2] * y + m[4],
    y: m[1] * x + m[3] * y + m[5],
  };
}

function segmentIntersection(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
): Point | null {
  const abx = bx - ax;
  const aby = by - ay;
  const cdx = dx - cx;
  const cdy = dy - cy;
  const denom = abx * cdy - aby * cdx;
  if (Math.abs(denom) < 1e-6) return null;
  const acx = cx - ax;
  const acy = cy - ay;
  const t = (acx * cdy - acy * cdx) / denom;
  const u = (acx * aby - acy * abx) / denom;
  // Exclude endpoints (already captured as vertices); keep interior crossings only.
  if (t <= 1e-4 || t >= 1 - 1e-4 || u <= 1e-4 || u >= 1 - 1e-4) return null;
  const x = ax + t * abx;
  const y = ay + t * aby;
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
}

/**
 * Extracts vector line segments, endpoints, midpoints, and interior crossings from a PDF page's
 * operator list in logical page coordinates, bounded for dense CAD drawings.
 */
export function extractVectorSnapGeometry(
  fnArray: readonly number[],
  argsArray: readonly unknown[],
  viewportTransform: readonly number[],
  bounds: LogicalPageBounds,
): VectorSnapData {
  const baseMatrix: Matrix6 = [
    viewportTransform[0] ?? 1,
    viewportTransform[1] ?? 0,
    viewportTransform[2] ?? 0,
    viewportTransform[3] ?? 1,
    viewportTransform[4] ?? 0,
    viewportTransform[5] ?? 0,
  ];
  let ctm: Matrix6 = [...baseMatrix];
  const stack: Matrix6[] = [];

  const segmentCoords: number[] = [];
  const vertexCoords: number[] = [];
  const seenVertices = new Set<string>();

  function addVertex(x: number, y: number): void {
    if (vertexCoords.length / 2 >= MAX_PDF_VERTICES) return;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x < 0 || y < 0 || x > bounds.width || y > bounds.height) return;
    const key = `${Math.round(x * VERTEX_QUANTIZE)},${Math.round(y * VERTEX_QUANTIZE)}`;
    if (seenVertices.has(key)) return;
    seenVertices.add(key);
    vertexCoords.push(x, y);
  }

  function addSegment(p0: Point, p1: Point): void {
    if (segmentCoords.length / 4 >= MAX_PDF_SEGMENTS) return;
    const clipped = clipSegmentToPage(p0, p1, bounds);
    if (!clipped) return;
    const { start, end } = clipped;
    const length = Math.hypot(end.x - start.x, end.y - start.y);
    if (!(length >= MIN_SEGMENT_LENGTH)) return;
    segmentCoords.push(start.x, start.y, end.x, end.y);
    addVertex(start.x, start.y);
    addVertex(end.x, end.y);
    if (length >= MIN_MIDPOINT_SEGMENT_LENGTH) {
      addVertex((start.x + end.x) / 2, (start.y + end.y) / 2);
    }
  }

  function consumeDrawOps(data: ArrayLike<number>): void {
    let start: Point | null = null;
    let current: Point | null = null;
    let index = 0;
    while (index < data.length && segmentCoords.length / 4 < MAX_PDF_SEGMENTS) {
      const cmd = data[index++]!;
      if (cmd === DRAW_MOVE_TO) {
        const pt = applyMatrix(ctm, data[index++] ?? 0, data[index++] ?? 0);
        start = pt;
        current = pt;
      } else if (cmd === DRAW_LINE_TO) {
        const pt = applyMatrix(ctm, data[index++] ?? 0, data[index++] ?? 0);
        if (current) addSegment(current, pt);
        current = pt;
      } else if (cmd === DRAW_CURVE_TO) {
        const end = applyMatrix(ctm, data[index + 4] ?? 0, data[index + 5] ?? 0);
        index += 6;
        if (current) addVertex(current.x, current.y);
        addVertex(end.x, end.y);
        current = end;
      } else if (cmd === DRAW_QUADRATIC_CURVE_TO) {
        const end = applyMatrix(ctm, data[index + 2] ?? 0, data[index + 3] ?? 0);
        index += 4;
        if (current) addVertex(current.x, current.y);
        addVertex(end.x, end.y);
        current = end;
      } else if (cmd === DRAW_CLOSE_PATH) {
        if (current && start) addSegment(current, start);
        current = start;
      } else {
        break;
      }
    }
  }

  function consumeLegacyOps(ops: readonly number[], coords: readonly number[]): void {
    let start: Point | null = null;
    let current: Point | null = null;
    let ci = 0;
    for (let i = 0; i < ops.length && segmentCoords.length / 4 < MAX_PDF_SEGMENTS; i += 1) {
      const op = ops[i];
      if (op === OP_MOVE_TO) {
        const pt = applyMatrix(ctm, coords[ci++] ?? 0, coords[ci++] ?? 0);
        start = pt;
        current = pt;
      } else if (op === OP_LINE_TO) {
        const pt = applyMatrix(ctm, coords[ci++] ?? 0, coords[ci++] ?? 0);
        if (current) addSegment(current, pt);
        current = pt;
      } else if (op === OP_RECTANGLE) {
        const x = coords[ci++] ?? 0;
        const y = coords[ci++] ?? 0;
        const w = coords[ci++] ?? 0;
        const h = coords[ci++] ?? 0;
        const p0 = applyMatrix(ctm, x, y);
        const p1 = applyMatrix(ctm, x + w, y);
        const p2 = applyMatrix(ctm, x + w, y + h);
        const p3 = applyMatrix(ctm, x, y + h);
        addSegment(p0, p1);
        addSegment(p1, p2);
        addSegment(p2, p3);
        addSegment(p3, p0);
        start = p0;
        current = p0;
      } else if (op === OP_CLOSE_PATH) {
        if (current && start) addSegment(current, start);
        current = start;
      } else if (op === 15) {
        // curveTo: 6 coords
        const end = applyMatrix(ctm, coords[ci + 4] ?? 0, coords[ci + 5] ?? 0);
        ci += 6;
        current = end;
      } else if (op === 16 || op === 17) {
        // curveTo2 / curveTo3: 4 coords
        const end = applyMatrix(ctm, coords[ci + 2] ?? 0, coords[ci + 3] ?? 0);
        ci += 4;
        current = end;
      }
    }
  }

  let standaloneStart: Point | null = null;
  let standaloneCurrent: Point | null = null;
  for (let i = 0; i < fnArray.length; i += 1) {
    const fn = fnArray[i];
    const args = argsArray[i] as unknown[] | undefined;
    if (fn === OP_SAVE) {
      stack.push([...ctm]);
    } else if (fn === OP_RESTORE) {
      const prev = stack.pop();
      if (prev) ctm = prev;
    } else if (fn === OP_TRANSFORM && Array.isArray(args) && args.length >= 6) {
      ctm = multiplyMatrix(ctm, [
        Number(args[0]),
        Number(args[1]),
        Number(args[2]),
        Number(args[3]),
        Number(args[4]),
        Number(args[5]),
      ]);
    } else if (fn === OP_CONSTRUCT_PATH && Array.isArray(args)) {
      if (typeof args[0] === "number") {
        // PDF.js v5 format: [paintOp, [Float32Array], minMax]. Skip clip-only/endPath.
        if (args[0] === OP_END_PATH) continue;
        const pathData = Array.isArray(args[1]) ? args[1][0] : args[1];
        if (pathData && typeof (pathData as ArrayLike<number>).length === "number") {
          consumeDrawOps(pathData as ArrayLike<number>);
        }
      } else if (Array.isArray(args[0]) && Array.isArray(args[1])) {
        consumeLegacyOps(args[0] as number[], args[1] as number[]);
      }
    } else if (fn === OP_MOVE_TO && Array.isArray(args)) {
      const pt = applyMatrix(ctm, Number(args[0]), Number(args[1]));
      standaloneStart = pt;
      standaloneCurrent = pt;
    } else if (fn === OP_LINE_TO && Array.isArray(args)) {
      const pt = applyMatrix(ctm, Number(args[0]), Number(args[1]));
      if (standaloneCurrent) addSegment(standaloneCurrent, pt);
      standaloneCurrent = pt;
    } else if (fn === OP_CLOSE_PATH) {
      if (standaloneCurrent && standaloneStart) addSegment(standaloneCurrent, standaloneStart);
      standaloneCurrent = standaloneStart;
    } else if (fn === OP_RECTANGLE && Array.isArray(args)) {
      const x = Number(args[0]);
      const y = Number(args[1]);
      const w = Number(args[2]);
      const h = Number(args[3]);
      const p0 = applyMatrix(ctm, x, y);
      const p1 = applyMatrix(ctm, x + w, y);
      const p2 = applyMatrix(ctm, x + w, y + h);
      const p3 = applyMatrix(ctm, x, y + h);
      addSegment(p0, p1);
      addSegment(p1, p2);
      addSegment(p2, p3);
      addSegment(p3, p0);
    }
  }

  // Extract interior segment-segment intersections using a bounded spatial hash grid.
  const segmentCount = segmentCoords.length / 4;
  if (segmentCount >= 2) {
    const grid = new Map<string, number[]>();
    for (let s = 0; s < segmentCount; s += 1) {
      const base = s * 4;
      const x0 = segmentCoords[base]!;
      const y0 = segmentCoords[base + 1]!;
      const x1 = segmentCoords[base + 2]!;
      const y1 = segmentCoords[base + 3]!;
      const minCx = Math.floor(Math.min(x0, x1) / INTERSECTION_GRID_CELL);
      const maxCx = Math.floor(Math.max(x0, x1) / INTERSECTION_GRID_CELL);
      const minCy = Math.floor(Math.min(y0, y1) / INTERSECTION_GRID_CELL);
      const maxCy = Math.floor(Math.max(y0, y1) / INTERSECTION_GRID_CELL);
      // Skip oversized grid spans (e.g. diagonal border lines across huge pages) from hashing into hundreds of cells.
      if ((maxCx - minCx + 1) * (maxCy - minCy + 1) > 64) continue;
      for (let cx = minCx; cx <= maxCx; cx += 1) {
        for (let cy = minCy; cy <= maxCy; cy += 1) {
          const key = `${cx},${cy}`;
          let cell = grid.get(key);
          if (!cell) {
            cell = [];
            grid.set(key, cell);
          }
          if (cell.length < MAX_INTERSECTION_CELL_SEGMENTS) cell.push(s);
        }
      }
    }
    let intersectionsAdded = 0;
    for (const cell of grid.values()) {
      if (intersectionsAdded >= MAX_PDF_INTERSECTIONS) break;
      for (let i = 0; i < cell.length && intersectionsAdded < MAX_PDF_INTERSECTIONS; i += 1) {
        const a = cell[i]! * 4;
        for (let j = i + 1; j < cell.length && intersectionsAdded < MAX_PDF_INTERSECTIONS; j += 1) {
          const b = cell[j]! * 4;
          const hit = segmentIntersection(
            segmentCoords[a]!,
            segmentCoords[a + 1]!,
            segmentCoords[a + 2]!,
            segmentCoords[a + 3]!,
            segmentCoords[b]!,
            segmentCoords[b + 1]!,
            segmentCoords[b + 2]!,
            segmentCoords[b + 3]!,
          );
          if (hit) {
            const before = vertexCoords.length;
            addVertex(hit.x, hit.y);
            if (vertexCoords.length > before) intersectionsAdded += 1;
          }
        }
      }
    }
  }

  return {
    vertices: new Float32Array(vertexCoords),
    segments: new Float32Array(segmentCoords),
  };
}

/** Converts compact extracted PDF geometry arrays into SnapTarget objects for snapping.ts. */
export function buildPdfSnapTargets(data: VectorSnapData): SnapTarget[] {
  const targets: SnapTarget[] = [];
  const { vertices, segments } = data;
  for (let i = 0, primitiveIndex = 0; i < vertices.length; i += 2, primitiveIndex += 1) {
    targets.push({
      kind: "vertex",
      measurementId: PDF_SNAP_MEASUREMENT_ID,
      measurementIndex: PDF_SNAP_MEASUREMENT_INDEX,
      primitiveIndex,
      point: { x: vertices[i]!, y: vertices[i + 1]! },
    });
  }
  const segBaseIndex = vertices.length / 2;
  for (let i = 0, index = 0; i < segments.length; i += 4, index += 1) {
    targets.push({
      kind: "segment",
      measurementId: PDF_SNAP_MEASUREMENT_ID,
      measurementIndex: PDF_SNAP_MEASUREMENT_INDEX,
      primitiveIndex: segBaseIndex + index,
      start: { x: segments[i]!, y: segments[i + 1]! },
      end: { x: segments[i + 2]!, y: segments[i + 3]! },
      // Prefer any eligible PDF endpoint, midpoint, or crossing over an edge within snap tolerance.
      endVertexIndex: -2,
    });
  }
  return targets;
}

const pageTargetsCache = new WeakMap<PDFPageProxy, Map<number, Promise<readonly SnapTarget[]>>>();

let sharedWorker: Worker | null = null;
let nextRequestId = 1;
const pendingRequests = new Map<
  number,
  { resolve: (data: VectorSnapData) => void; reject: (error: unknown) => void }
>();

function runExtractionInWorker(
  fnArray: readonly number[],
  argsArray: readonly unknown[],
  viewportTransform: readonly number[],
  bounds: LogicalPageBounds,
): Promise<VectorSnapData> {
  if (typeof Worker === "undefined") {
    return Promise.resolve(
      extractVectorSnapGeometry(fnArray, argsArray, viewportTransform, bounds),
    );
  }
  if (!sharedWorker) {
    sharedWorker = new Worker(new URL("./pdfVectorSnap.worker.ts", import.meta.url), {
      type: "module",
    });
    sharedWorker.addEventListener(
      "message",
      (event: MessageEvent<{ id: number; data: VectorSnapData }>) => {
        const pending = pendingRequests.get(event.data.id);
        if (!pending) return;
        pendingRequests.delete(event.data.id);
        pending.resolve(event.data.data);
      },
    );
    sharedWorker.addEventListener("error", (error) => {
      for (const pending of pendingRequests.values()) pending.reject(error);
      pendingRequests.clear();
      sharedWorker?.terminate();
      sharedWorker = null;
    });
  }
  const id = nextRequestId++;
  return new Promise<VectorSnapData>((resolve, reject) => {
    pendingRequests.set(id, { resolve, reject });
    // Keep only geometry-relevant operator entries so structured-clone to the worker stays tiny.
    const compactFns: number[] = [];
    const compactArgs: unknown[] = [];
    for (let i = 0; i < fnArray.length; i += 1) {
      const fn = fnArray[i]!;
      if (
        fn === OP_SAVE ||
        fn === OP_RESTORE ||
        fn === OP_TRANSFORM ||
        fn === OP_CONSTRUCT_PATH ||
        fn === OP_MOVE_TO ||
        fn === OP_LINE_TO ||
        fn === OP_CLOSE_PATH ||
        fn === OP_RECTANGLE
      ) {
        compactFns.push(fn);
        compactArgs.push(argsArray[i]);
      }
    }
    sharedWorker!.postMessage({
      id,
      fnArray: compactFns,
      argsArray: compactArgs,
      viewportTransform,
      bounds,
    });
  });
}

/** Lazily extracts and caches vector snap targets for a PDF page off the main thread. */
export function loadPageVectorSnapTargets(
  pdfPage: PDFPageProxy,
  bounds: LogicalPageBounds,
): Promise<readonly SnapTarget[]> {
  if (typeof pdfPage.getOperatorList !== "function") return Promise.resolve([]);
  let byRotation = pageTargetsCache.get(pdfPage);
  if (!byRotation) {
    byRotation = new Map();
    pageTargetsCache.set(pdfPage, byRotation);
  }
  const existing = byRotation.get(bounds.rotation);
  if (existing) return existing;

  const task = Promise.resolve()
    .then(async () => {
      const operatorList = await pdfPage.getOperatorList();
      const viewport = pdfPage.getViewport({ scale: 1, rotation: bounds.rotation });
      const data = await runExtractionInWorker(
        operatorList.fnArray,
        operatorList.argsArray,
        viewport.transform,
        bounds,
      );
      return buildPdfSnapTargets(data);
    })
    .catch(() => [] as readonly SnapTarget[]);

  byRotation.set(bounds.rotation, task);
  return task;
}
