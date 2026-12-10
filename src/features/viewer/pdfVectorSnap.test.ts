import { describe, expect, it } from "vitest";
import type { LogicalPageBounds } from "../../types/domain";
import { buildPdfSnapTargets, extractVectorSnapGeometry, MAX_PDF_SEGMENTS } from "./pdfVectorSnap";
import { combineSnapTargets, resolveSnapCandidate } from "./snapping";

const BOUNDS: LogicalPageBounds = { width: 200, height: 100, rotation: 0 };
// Standard PDF.js viewport transform for 200x100 unrotated page: flips Y axis (y' = 100 - y).
const PDF_VIEWPORT_TRANSFORM = [1, 0, 0, -1, 0, 100] as const;

describe("extractVectorSnapGeometry", () => {
  it("extracts endpoints, midpoints, and segments from PDF.js v5 DrawOPS constructPath", () => {
    // Horizontal line from (10, 20) to (110, 20) in PDF space -> (10, 80) to (110, 80) in page space.
    const drawOps = new Float32Array([0, 10, 20, 1, 110, 20]);
    const data = extractVectorSnapGeometry(
      [91],
      [[20, [drawOps], null]],
      PDF_VIEWPORT_TRANSFORM,
      BOUNDS,
    );

    expect(Array.from(data.segments)).toEqual([10, 80, 110, 80]);
    // Endpoints (10, 80), (110, 80) and midpoint (60, 80).
    expect(Array.from(data.vertices)).toEqual([10, 80, 110, 80, 60, 80]);
  });

  it("tracks save/restore/transform graphics state and finds interior line crossings", () => {
    // Two crossing segments under a +10,+10 PDF translation:
    // Segment 1: (0, 50) -> (100, 50) shifted by (10, 10) => PDF (10, 60)->(110, 60) => page (10, 40)->(110, 40)
    // Segment 2: (50, 0) -> (50, 100) without shift => page (50, 100)->(50, 0)
    // Crossing at page (50, 40).
    const hLine = new Float32Array([0, 0, 50, 1, 100, 50]);
    const vLine = new Float32Array([0, 50, 0, 1, 50, 100]);
    const data = extractVectorSnapGeometry(
      [10, 12, 91, 11, 91],
      [[], [1, 0, 0, 1, 10, 10], [20, [hLine], null], [], [20, [vLine], null]],
      PDF_VIEWPORT_TRANSFORM,
      BOUNDS,
    );

    const targets = buildPdfSnapTargets(data);
    const hit = resolveSnapCandidate({ x: 50.5, y: 40.5 }, 1, targets, BOUNDS);
    expect(hit).not.toBeNull();
    expect(hit!.target.kind).toBe("vertex");
    expect(hit!.point.x).toBeCloseTo(50, 4);
    expect(hit!.point.y).toBeCloseTo(40, 4);
  });

  it("ignores clip-only endPath operators and caps dense CAD pages cleanly", () => {
    const clipped = new Float32Array([0, 0, 0, 1, 100, 0]);
    const empty = extractVectorSnapGeometry(
      [91],
      [[28, [clipped], null]],
      PDF_VIEWPORT_TRANSFORM,
      BOUNDS,
    );
    expect(empty.segments.length).toBe(0);

    const fns: number[] = [];
    const args: unknown[] = [];
    for (let i = 0; i < MAX_PDF_SEGMENTS + 500; i += 1) {
      fns.push(91);
      args.push([20, [new Float32Array([0, 10, 10 + (i % 80), 1, 50, 10 + (i % 80)])], null]);
    }
    const capped = extractVectorSnapGeometry(fns, args, PDF_VIEWPORT_TRANSFORM, BOUNDS);
    expect(capped.segments.length / 4).toBeLessThanOrEqual(MAX_PDF_SEGMENTS);
  });

  it("lets real measurement targets win exact ties over PDF vector targets", () => {
    const drawOps = new Float32Array([0, 20, 20, 1, 100, 20]);
    const pdfTargets = buildPdfSnapTargets(
      extractVectorSnapGeometry([91], [[20, [drawOps], null]], PDF_VIEWPORT_TRANSFORM, BOUNDS),
    );
    const measurementTargets = [
      {
        kind: "vertex" as const,
        measurementId: "m-1",
        measurementIndex: 0,
        primitiveIndex: 0,
        point: { x: 20, y: 80 },
      },
    ];
    const combined = combineSnapTargets(measurementTargets, pdfTargets, true);
    const match = resolveSnapCandidate({ x: 20, y: 80 }, 1, combined, BOUNDS);
    expect(match?.target.measurementId).toBe("m-1");
  });
});
