import { describe, expect, it } from "vitest";
import type { MeasurementType } from "../types/domain";
import {
  createLabelCollisionIndex,
  LABEL_EDGE_MARGIN_SCREEN_PX,
  placeLabelInsideMeasurementGeometry,
  placeLabelAvoidingOverlaps,
  placeLabelWithinBounds,
  type LabelCollisionIndex,
  type LabelDimensions,
  type LabelPlacement,
  type OccupiedLabelRect,
} from "./labelLayout";

const page = { width: 100, height: 80 };
const label = { width: 20, height: 10 };

function right(placement: { x: number }, width: number): number {
  return placement.x + width;
}

function bottom(placement: { y: number }, height: number): number {
  return placement.y + height;
}

interface PlacementScenarioItem {
  anchor: { x: number; y: number };
  dimensions: LabelDimensions;
}

function runPlacementScenario(
  items: readonly PlacementScenarioItem[],
  scenarioPage: { width: number; height: number },
  zoom = 1,
  indexed = false,
): { placements: LabelPlacement[]; collisionVisits: number } {
  const occupied: OccupiedLabelRect[] = [];
  const countedIndex = indexed ? createCountingCollisionIndex() : null;
  const index = countedIndex?.index ?? null;
  const placements: LabelPlacement[] = [];

  for (const item of items) {
    const placement = placeLabelAvoidingOverlaps(
      item.anchor,
      item.dimensions,
      scenarioPage,
      zoom,
      index ?? occupied,
      LABEL_EDGE_MARGIN_SCREEN_PX,
      4,
    );
    const rect = { ...placement, ...item.dimensions };
    placements.push(placement);
    occupied.push(rect);
    index?.insert(rect);
  }

  return { placements, collisionVisits: countedIndex?.visits ?? 0 };
}

function createCountingCollisionIndex(): { index: LabelCollisionIndex; readonly visits: number } {
  const delegate = createLabelCollisionIndex();
  let visits = 0;
  return {
    index: {
      insert(rect) {
        delegate.insert(rect);
      },
      somePotentialCollision(candidate, gap, visit) {
        return delegate.somePotentialCollision(candidate, gap, (rect) => {
          visits += 1;
          return visit(rect);
        });
      },
    },
    get visits() {
      return visits;
    },
  };
}

function potentialCollisions(
  index: LabelCollisionIndex,
  candidate: OccupiedLabelRect,
  gap: number,
): OccupiedLabelRect[] {
  const result: OccupiedLabelRect[] = [];
  index.somePotentialCollision(candidate, gap, (rect) => {
    result.push(rect);
    return false;
  });
  return result;
}

describe("boolean collision query", () => {
  it("matches the ordered visit even with overflow, ignored references and dense overlaps", () => {
    let seed = 20261010;
    const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
    const index = createLabelCollisionIndex();
    const rects = Array.from({ length: 1000 }, (_, i) => ({
      x: random() * 1000 - 50,
      y: random() * 1000 - 50,
      width: i % 50 === 0 ? 10000 : random() * 100,
      height: 20,
    }));
    rects.forEach((rect) => index.insert(rect));
    for (let i = 0; i < 1000; i++) {
      const candidate = {
        x: random() * 1200,
        y: random() * 1200,
        width: random() * 120,
        height: 20,
      };
      const ignore = rects[i];
      const gap = i % 5;
      const legacy = index.somePotentialCollision(
        candidate,
        gap,
        (rect) =>
          rect !== ignore &&
          !(
            candidate.x + candidate.width + gap <= rect.x ||
            rect.x + rect.width + gap <= candidate.x ||
            candidate.y + candidate.height + gap <= rect.y ||
            rect.y + rect.height + gap <= candidate.y
          ),
      );
      expect(index.hasCollision!(candidate, gap, ignore)).toBe(legacy);
    }
  });

  it("matches an independent O(n^2) brute-force AABB overlap oracle", () => {
    // Independent LCG and standalone AABB overlap predicate sharing no code with labelLayout.ts.
    let state = 1337;
    const next = () => {
      state = (Math.imul(1664525, state) + 1013904223) >>> 0;
      return state / 4294967296;
    };
    const oracleOverlaps = (a: OccupiedLabelRect, b: OccupiedLabelRect, gap: number): boolean => {
      const aRight = a.x + a.width + gap;
      const bRight = b.x + b.width + gap;
      const aBottom = a.y + a.height + gap;
      const bBottom = b.y + b.height + gap;
      return a.x < bRight && aRight > b.x && a.y < bBottom && aBottom > b.y;
    };

    const index = createLabelCollisionIndex();
    const inserted: OccupiedLabelRect[] = [];
    for (let i = 0; i < 140; i += 1) {
      const rect: OccupiedLabelRect =
        i < 20
          ? // Touching-boundary and negative-coordinate cluster.
            { x: -40 + (i % 5) * 20, y: -20 + Math.floor(i / 5) * 10, width: 20, height: 10 }
          : {
              x: next() * 600 - 100,
              y: next() * 600 - 100,
              width: i % 35 === 0 ? 900 : 10 + next() * 80,
              height: 8 + next() * 30,
            };
      inserted.push(rect);
      index.insert(rect);
    }

    for (let q = 0; q < 80; q += 1) {
      const candidate: OccupiedLabelRect =
        q < 10
          ? { x: -40 + q * 4, y: -20 + q * 2, width: 20, height: 10 }
          : {
              x: next() * 700 - 150,
              y: next() * 700 - 150,
              width: 15 + next() * 100,
              height: 10 + next() * 25,
            };
      const gap = q % 4 === 0 ? 0 : q % 5;
      const ignore = q % 3 === 0 ? inserted[q % inserted.length] : undefined;
      const oracleResult = inserted.some(
        (existing) => existing !== ignore && oracleOverlaps(candidate, existing, gap),
      );
      expect(index.hasCollision!(candidate, gap, ignore)).toBe(oracleResult);
    }
  });
});

describe("label placement within page bounds", () => {
  it("keeps a comfortably centered label centered", () => {
    const placement = placeLabelWithinBounds({ x: 50, y: 40 }, label, page, 1);

    expect(placement).toEqual({ x: 40, y: 35 });
  });

  it("clamps a label at the right edge without changing its measured width", () => {
    const placement = placeLabelWithinBounds({ x: 98, y: 40 }, label, page, 1);

    expect(right(placement, label.width)).toBe(page.width - LABEL_EDGE_MARGIN_SCREEN_PX);
    expect(placement.x).toBeGreaterThanOrEqual(LABEL_EDGE_MARGIN_SCREEN_PX);
  });

  it("clamps a label at the left edge", () => {
    const placement = placeLabelWithinBounds({ x: 2, y: 40 }, label, page, 1);

    expect(placement.x).toBe(LABEL_EDGE_MARGIN_SCREEN_PX);
    expect(right(placement, label.width)).toBeLessThanOrEqual(page.width - 4);
  });

  it("clamps a label at the top edge", () => {
    const placement = placeLabelWithinBounds({ x: 50, y: 1 }, label, page, 1);

    expect(placement.y).toBe(LABEL_EDGE_MARGIN_SCREEN_PX);
    expect(bottom(placement, label.height)).toBeLessThanOrEqual(page.height - 4);
  });

  it("clamps a label at the bottom edge", () => {
    const placement = placeLabelWithinBounds({ x: 50, y: 79 }, label, page, 1);

    expect(bottom(placement, label.height)).toBe(page.height - LABEL_EDGE_MARGIN_SCREEN_PX);
    expect(placement.y).toBeGreaterThanOrEqual(LABEL_EDGE_MARGIN_SCREEN_PX);
  });

  it("clamps both axes at a corner", () => {
    const placement = placeLabelWithinBounds({ x: 1, y: 1 }, label, page, 1);

    expect(placement).toEqual({
      x: LABEL_EDGE_MARGIN_SCREEN_PX,
      y: LABEL_EDGE_MARGIN_SCREEN_PX,
    });
  });

  it.each([1, 2, 4])("converts the visual margin consistently at %sx zoom", (zoom) => {
    const pageSize = { width: 200, height: 120 };
    const dimensions = { width: 40 / zoom, height: 20 / zoom };
    const placement = placeLabelWithinBounds(
      { x: pageSize.width, y: pageSize.height },
      dimensions,
      pageSize,
      zoom,
    );

    expect((pageSize.width - right(placement, dimensions.width)) * zoom).toBeCloseTo(
      LABEL_EDGE_MARGIN_SCREEN_PX,
    );
    expect((pageSize.height - bottom(placement, dimensions.height)) * zoom).toBeCloseTo(
      LABEL_EDGE_MARGIN_SCREEN_PX,
    );
  });

  it("returns finite safe coordinates when a label is larger than the page", () => {
    const placement = placeLabelWithinBounds(
      { x: 50, y: 40 },
      { width: 1_000, height: 1_000 },
      page,
      2,
    );

    expect(Number.isFinite(placement.x)).toBe(true);
    expect(Number.isFinite(placement.y)).toBe(true);
    expect(placement.x).toBeGreaterThanOrEqual(0);
    expect(placement.y).toBeGreaterThanOrEqual(0);
  });

  it("handles NaN and Infinity inputs without producing non-finite coordinates", () => {
    for (const anchor of [
      { x: Number.NaN, y: Number.POSITIVE_INFINITY },
      { x: Number.NEGATIVE_INFINITY, y: Number.NaN },
    ]) {
      for (const dimensions of [
        { width: Number.NaN, height: 10 },
        { width: 20, height: Number.POSITIVE_INFINITY },
      ]) {
        for (const zoom of [Number.NaN, 0, -2, Number.POSITIVE_INFINITY]) {
          const clamped = placeLabelWithinBounds(anchor, dimensions, page, zoom);
          expect(Number.isFinite(clamped.x)).toBe(true);
          expect(Number.isFinite(clamped.y)).toBe(true);

          const avoided = placeLabelAvoidingOverlaps(
            anchor,
            dimensions,
            page,
            zoom,
            [],
            LABEL_EDGE_MARGIN_SCREEN_PX,
            Number.NaN,
          );
          expect(Number.isFinite(avoided.x)).toBe(true);
          expect(Number.isFinite(avoided.y)).toBe(true);

          const insideResult = placeLabelInsideMeasurementGeometry(
            "line",
            [anchor, { x: 80, y: 40 }],
            dimensions,
            page,
            zoom,
            [],
            LABEL_EDGE_MARGIN_SCREEN_PX,
            Number.POSITIVE_INFINITY,
          );
          expect(insideResult).toBeNull();
        }
      }
    }
  });
});

describe("label collision avoidance", () => {
  it("keeps the centered position when it is unoccupied", () => {
    expect(placeLabelAvoidingOverlaps({ x: 50, y: 40 }, label, page, 1, [])).toEqual({
      x: 40,
      y: 35,
    });
  });

  it("moves a second label to a deterministic non-overlapping position", () => {
    const first = placeLabelAvoidingOverlaps({ x: 50, y: 40 }, label, page, 1, []);
    const second = placeLabelAvoidingOverlaps({ x: 51, y: 40 }, label, page, 1, [
      { ...first, ...label },
    ]);

    expect(second).not.toEqual(first);
    expect(second.y + label.height + 4 <= first.y || first.y + label.height + 4 <= second.y).toBe(
      true,
    );
  });

  it("keeps displaced labels within page bounds", () => {
    const occupied = [
      { x: 76, y: 64, width: 20, height: 10 },
      { x: 76, y: 50, width: 20, height: 10 },
    ];
    const placement = placeLabelAvoidingOverlaps({ x: 99, y: 79 }, label, page, 1, occupied);

    expect(placement.x).toBeGreaterThanOrEqual(4);
    expect(placement.y).toBeGreaterThanOrEqual(4);
    expect(right(placement, label.width)).toBeLessThanOrEqual(96);
    expect(bottom(placement, label.height)).toBeLessThanOrEqual(76);
  });

  it("preserves the exact touching-boundary gap semantics with the spatial index", () => {
    const occupied = { x: 6, y: 35, width: 10, height: 10 };
    const index = createLabelCollisionIndex();
    index.insert(occupied);

    const baseline = placeLabelAvoidingOverlaps({ x: 30, y: 40 }, label, page, 1, [occupied]);
    const indexed = placeLabelAvoidingOverlaps({ x: 30, y: 40 }, label, page, 1, index);

    expect(baseline).toEqual({ x: 20, y: 35 });
    expect(indexed).toEqual(baseline);
  });

  it("matches the legacy all-occupied scan for ordinary mixed placements", () => {
    const items: PlacementScenarioItem[] = [
      { anchor: { x: 50, y: 40 }, dimensions: label },
      { anchor: { x: 51, y: 40 }, dimensions: label },
      { anchor: { x: 99, y: 79 }, dimensions: { width: 28, height: 12 } },
      { anchor: { x: 4, y: 4 }, dimensions: { width: 12, height: 9 } },
      { anchor: { x: 75, y: 20 }, dimensions: { width: 36, height: 11 } },
    ];

    expect(runPlacementScenario(items, page, 2, true).placements).toEqual(
      runPlacementScenario(items, page, 2, false).placements,
    );
  });

  it("deduplicates broad-phase hits for long labels spanning multiple cells", () => {
    const index = createLabelCollisionIndex();
    const longOccupied = { x: 100, y: 100, width: 240, height: 20 };
    index.insert(longOccupied);

    const placement = placeLabelAvoidingOverlaps(
      { x: 250, y: 110 },
      { width: 240, height: 20 },
      { width: 800, height: 600 },
      1,
      index,
      LABEL_EDGE_MARGIN_SCREEN_PX,
      4,
    );
    const baseline = placeLabelAvoidingOverlaps(
      { x: 250, y: 110 },
      { width: 240, height: 20 },
      { width: 800, height: 600 },
      1,
      [longOccupied],
    );

    expect(placement).toEqual(baseline);
    expect(potentialCollisions(index, { x: 130, y: 100, width: 240, height: 20 }, 4)).toEqual([
      longOccupied,
    ]);
  });

  it("indexes large and negative finite coordinates without missing nearby rectangles", () => {
    const index = createLabelCollisionIndex();
    const negative = { x: -1_000_000_000, y: -1_000_000_000, width: 20, height: 10 };
    const positive = { x: 1_000_000_000, y: 1_000_000_000, width: 20, height: 10 };
    index.insert(negative);
    index.insert(positive);

    expect(
      potentialCollisions(
        index,
        { x: negative.x + 5, y: negative.y + 2, width: 20, height: 10 },
        4,
      ),
    ).toContain(negative);
    expect(
      potentialCollisions(
        index,
        { x: positive.x + 5, y: positive.y + 2, width: 20, height: 10 },
        4,
      ),
    ).toContain(positive);
  });

  it("falls back safely for pathological rectangles spanning many grid cells", () => {
    const index = createLabelCollisionIndex();
    const huge = { x: 0, y: 0, width: 1_000_000, height: 10 };
    index.insert(huge);

    expect(potentialCollisions(index, { x: 900_000, y: 0, width: 20, height: 10 }, 4)).toContain(
      huge,
    );
  });

  it("falls back safely when grid cells exceed the safe integers", () => {
    const index = createLabelCollisionIndex();
    const far = { x: 5e19, y: 5e19, width: 20, height: 10 };
    index.insert(far);

    expect(potentialCollisions(index, { x: far.x, y: far.y, width: 20, height: 10 }, 4)).toContain(
      far,
    );
  });

  it("keeps degenerate early entries queryable before a usable grid size exists", () => {
    const index = createLabelCollisionIndex();
    const flat = { x: 10, y: 10, width: 20, height: 0 };
    index.insert(flat);

    expect(potentialCollisions(index, { x: 15, y: 8, width: 10, height: 4 }, 4)).toContain(flat);
  });
});

describe("label collision broad phase performance", () => {
  it("keeps hundreds of distributed placements identical to the legacy scan", () => {
    const items = Array.from({ length: 500 }, (_, index) => ({
      anchor: { x: 50 + index * 80, y: 40 },
      dimensions: label,
    }));
    const largePage = { width: 40_100, height: 80 };
    const baseline = runPlacementScenario(items, largePage, 1, false);
    const indexed = runPlacementScenario(items, largePage, 1, true);

    expect(indexed.placements).toEqual(baseline.placements);
    expect(indexed.collisionVisits).toBeLessThan(items.length);
  });

  it("avoids the all-pairs scan for thousands of widely distributed labels", () => {
    const count = 2_000;
    const items = Array.from({ length: count }, (_, index) => ({
      anchor: { x: 50 + index * 100, y: 40 },
      dimensions: label,
    }));
    const largePage = { width: count * 100 + 100, height: 80 };
    const baseline = runPlacementScenario(items, largePage, 1, false);
    const indexed = runPlacementScenario(items, largePage, 1, true);

    expect(indexed.placements).toEqual(baseline.placements);
    expect((count * (count - 1)) / 2).toBe(1_999_000);
    expect(indexed.collisionVisits).toBeLessThan(count);
  });

  it("remains deterministic and behavior-identical for a dense adversarial cluster", () => {
    const items = Array.from({ length: 300 }, () => ({
      anchor: { x: 100, y: 100 },
      dimensions: label,
    }));
    const clusteredPage = { width: 200, height: 200 };
    const baseline = runPlacementScenario(items, clusteredPage, 1, false);
    const firstIndexed = runPlacementScenario(items, clusteredPage, 1, true);
    const secondIndexed = runPlacementScenario(items, clusteredPage, 1, true);

    expect(firstIndexed.placements).toEqual(baseline.placements);
    expect(secondIndexed.placements).toEqual(firstIndexed.placements);
    expect(firstIndexed.collisionVisits).toBeGreaterThan(0);
    expect(secondIndexed.collisionVisits).toBe(firstIndexed.collisionVisits);
  });
});

describe("inside measurement label placement", () => {
  const insidePage = { width: 140, height: 120 };

  function inside(
    type: MeasurementType,
    points: Array<{ x: number; y: number }>,
    dimensions: LabelDimensions = label,
    zoom = 1,
    occupied: OccupiedLabelRect[] | LabelCollisionIndex = [],
  ) {
    return placeLabelInsideMeasurementGeometry(
      type,
      points,
      dimensions,
      insidePage,
      zoom,
      occupied,
      LABEL_EDGE_MARGIN_SCREEN_PX,
      4,
    );
  }

  it.each([1, 2, 0.5])("keeps Count labels beside the marker at zoom %s", (zoom) => {
    const point = { x: 60, y: 60 };
    const placement = inside("count", [point], label, zoom)!;
    expect((placement.x - point.x) * zoom).toBeCloseTo(8);
    expect(placement.y + label.height / 2).toBe(point.y);
    const blocked = { ...placement, ...label };
    const alternative = inside("count", [point], label, zoom, [blocked])!;
    expect(alternative.x + label.width).toBeLessThan(point.x);
    const edge = inside("count", [{ x: insidePage.width - 1, y: 60 }], label, zoom)!;
    expect(edge.x + label.width).toBeLessThan(insidePage.width - 1);
  });

  it("falls back to the first in-bounds Count side when all four sides are occupied, and returns null when none fits", () => {
    const point = { x: 70, y: 60 };
    const blockers: OccupiedLabelRect[] = [
      { x: point.x + 8, y: point.y - 5, width: 20, height: 10 },
      { x: point.x - 8 - 20, y: point.y - 5, width: 20, height: 10 },
      { x: point.x - 10, y: point.y - 8 - 10, width: 20, height: 10 },
      { x: point.x - 10, y: point.y + 8, width: 20, height: 10 },
    ];
    expect(inside("count", [point], label, 1, blockers)).toEqual({
      x: point.x + 8,
      y: point.y - 5,
    });

    // Near top-left corner where right/left/above/below all clamp against the 4 px margin.
    expect(inside("count", [{ x: 10, y: 6 }], { width: 40, height: 20 }, 1, [])).toBeNull();
  });

  describe("Line", () => {
    it.each([
      [
        "horizontal",
        [
          { x: 20, y: 40 },
          { x: 100, y: 40 },
        ],
        { x: 50, y: 35 },
      ],
      [
        "vertical",
        [
          { x: 60, y: 15 },
          { x: 60, y: 105 },
        ],
        { x: 50, y: 55 },
      ],
      [
        "diagonal",
        [
          { x: 10, y: 10 },
          { x: 110, y: 90 },
        ],
        { x: 50, y: 45 },
      ],
    ] as const)(
      "centers an unrotated label inside a long %s segment",
      (_name, points, expected) => {
        expect(
          inside(
            "line",
            points.map((point) => ({ ...point })),
          ),
        ).toEqual(expected);
        expect(
          inside(
            "line",
            [...points].reverse().map((point) => ({ ...point })),
          ),
        ).toEqual(expected);
      },
    );

    it("requires projected label footprint plus endpoint clearance", () => {
      const short = [
        { x: 40, y: 40 },
        { x: 65, y: 40 },
      ];

      expect(inside("line", short, { width: 20, height: 10 }, 1)).toBeNull();
      expect(inside("line", short, { width: 10, height: 5 }, 2)).toEqual({
        x: 47.5,
        y: 37.5,
      });
    });

    it("rejects an otherwise fitting inside center when page bounds would clamp it", () => {
      expect(
        inside("line", [
          { x: 0, y: 15 },
          { x: 0, y: 105 },
        ]),
      ).toBeNull();
    });
  });

  describe("Polyline", () => {
    it("uses the longest eligible segment instead of the whole-path center", () => {
      expect(
        inside("polyline", [
          { x: 10, y: 20 },
          { x: 100, y: 20 },
          { x: 100, y: 70 },
        ]),
      ).toEqual({ x: 45, y: 15 });
    });

    it("selects equal-length eligible segments deterministically under reversal", () => {
      const points = [
        { x: 10, y: 10 },
        { x: 50, y: 10 },
        { x: 50, y: 50 },
      ];

      expect(inside("polyline", points)).toEqual({ x: 20, y: 5 });
      expect(inside("polyline", [...points].reverse())).toEqual({ x: 20, y: 5 });
    });

    it("supports a diagonal dominant segment and rejects a path with no eligible segment", () => {
      expect(
        inside("polyline", [
          { x: 10, y: 10 },
          { x: 110, y: 90 },
          { x: 115, y: 95 },
        ]),
      ).toEqual({ x: 50, y: 45 });
      expect(
        inside("polyline", [
          { x: 40, y: 40 },
          { x: 55, y: 40 },
          { x: 55, y: 50 },
        ]),
      ).toBeNull();
    });

    it("tries the next eligible segment when the longest segment would clip the page", () => {
      expect(
        inside("polyline", [
          { x: 0, y: 10 },
          { x: 0, y: 110 },
          { x: 80, y: 110 },
        ]),
      ).toEqual({ x: 30, y: 105 });
    });
  });

  describe("Polygon", () => {
    it("centers the label inside a large convex polygon with stroke clearance", () => {
      expect(
        inside("polygon", [
          { x: 10, y: 10 },
          { x: 120, y: 10 },
          { x: 120, y: 100 },
          { x: 10, y: 100 },
        ]),
      ).toEqual({ x: 55, y: 50 });
    });

    it("finds bounded-grid interior space when centroid, bounds center, and vertex average are invalid", () => {
      const cShape = [
        { x: 0, y: 0 },
        { x: 120, y: 0 },
        { x: 120, y: 30 },
        { x: 40, y: 30 },
        { x: 40, y: 90 },
        { x: 120, y: 90 },
        { x: 120, y: 120 },
        { x: 0, y: 120 },
      ];

      const placement = inside("polygon", cShape);
      expect(placement).not.toBeNull();
      expect(placement!.x + label.width).toBeLessThan(40);
      expect(inside("polygon", [...cShape].reverse())).toEqual(placement);
    });

    it("uses a long polygon edge to find a roomy concave arm missed by central anchors", () => {
      const cShape = [
        { x: 20, y: 20 },
        { x: 255, y: 20 },
        { x: 255, y: 60 },
        { x: 95, y: 60 },
        { x: 95, y: 120 },
        { x: 255, y: 120 },
        { x: 255, y: 160 },
        { x: 20, y: 160 },
      ];
      const dimensions = { width: 140, height: 20 };
      const scenarioPage = { width: 300, height: 200 };

      const placement = placeLabelInsideMeasurementGeometry(
        "polygon",
        cShape,
        dimensions,
        scenarioPage,
        1,
        [],
      );

      expect(placement).toEqual({ x: 67.5, y: 24.5 });
      expect(
        placeLabelInsideMeasurementGeometry(
          "polygon",
          [...cShape].reverse(),
          dimensions,
          scenarioPage,
          1,
          [],
        ),
      ).toEqual(placement);
    });

    it("falls back safely for narrow and tiny polygons", () => {
      expect(
        inside("polygon", [
          { x: 10, y: 10 },
          { x: 35, y: 10 },
          { x: 35, y: 100 },
          { x: 10, y: 100 },
        ]),
      ).toBeNull();
      expect(
        inside("polygon", [
          { x: 10, y: 10 },
          { x: 25, y: 10 },
          { x: 25, y: 20 },
          { x: 10, y: 20 },
        ]),
      ).toBeNull();
    });

    it("rejects a polygon candidate whose label rectangle cannot stay within the page margin", () => {
      expect(
        inside("polygon", [
          { x: 0, y: 10 },
          { x: 24, y: 10 },
          { x: 24, y: 110 },
          { x: 0, y: 110 },
        ]),
      ).toBeNull();
    });
  });

  describe("Rectangle, Ellipse, and Cloud", () => {
    const roomyBox = [
      { x: 20, y: 20 },
      { x: 120, y: 20 },
      { x: 120, y: 100 },
      { x: 20, y: 100 },
    ];
    const tinyBox = [
      { x: 50, y: 50 },
      { x: 64, y: 50 },
      { x: 64, y: 58 },
      { x: 50, y: 58 },
    ];

    it.each(["rectangle", "ellipse", "cloud"] as const)(
      "centers inside a roomy %s and returns null when too small or occupied",
      (type) => {
        const placed = inside(type, roomyBox);
        expect(placed).not.toBeNull();
        expect(placed!.x).toBeCloseTo(60, 10);
        expect(placed!.y).toBeCloseTo(55, 10);
        expect(inside(type, roomyBox, label, 1, [{ ...placed!, ...label }])).toBeNull();
        expect(inside(type, tinyBox)).toBeNull();
      },
    );
  });

  it("rejects an occupied inside candidate so the existing fallback sequence can take over", () => {
    const points = [
      { x: 20, y: 40 },
      { x: 100, y: 40 },
    ];
    const occupied = { x: 50, y: 35, width: 20, height: 10 };
    const index = createLabelCollisionIndex();
    index.insert(occupied);
    const fallbackAnchor = { x: 60, y: 40 };

    expect(inside("line", points, label, 1, index)).toBeNull();
    expect(placeLabelAvoidingOverlaps(fallbackAnchor, label, insidePage, 1, index)).toEqual({
      x: 50,
      y: 21,
    });
  });

  it("preserves exact legacy fallback placements when inside geometry does not fit", () => {
    const cases = [
      {
        type: "line" as const,
        points: [
          { x: 50, y: 50 },
          { x: 70, y: 50 },
        ],
        expected: { x: 35, y: 45 },
      },
      {
        type: "polyline" as const,
        points: [
          { x: 50, y: 50 },
          { x: 70, y: 50 },
          { x: 70, y: 60 },
        ],
        expected: { x: 38.333333333333336, y: 48.333333333333336 },
      },
      {
        type: "polygon" as const,
        points: [
          { x: 50, y: 50 },
          { x: 80, y: 50 },
          { x: 80, y: 65 },
          { x: 50, y: 65 },
        ],
        expected: { x: 40, y: 52.5 },
      },
      {
        type: "polygon" as const,
        points: [
          { x: 50, y: 50 },
          { x: 120, y: 50 },
          { x: 120, y: 60 },
          { x: 60, y: 60 },
          { x: 60, y: 120 },
          { x: 50, y: 120 },
        ],
        expected: null,
      },
      {
        type: "line" as const,
        points: [
          { x: 0, y: 20 },
          { x: 0, y: 80 },
        ],
        expected: { x: 2, y: 45 },
      },
    ];
    const dimensions = { width: 50, height: 10 };
    const scenarioPage = { width: 600, height: 800 };

    for (const scenario of cases) {
      const anchor = {
        x: scenario.points.reduce((sum, point) => sum + point.x, 0) / scenario.points.length,
        y: scenario.points.reduce((sum, point) => sum + point.y, 0) / scenario.points.length,
      };
      const baseline = placeLabelAvoidingOverlaps(anchor, dimensions, scenarioPage, 2, []);
      const insidePlacement = placeLabelInsideMeasurementGeometry(
        scenario.type,
        scenario.points,
        dimensions,
        scenarioPage,
        2,
        [],
      );
      const withInsideFallback = insidePlacement ?? baseline;

      expect(insidePlacement).toBeNull();
      expect(withInsideFallback).toEqual(baseline);
      if (scenario.expected) expect(withInsideFallback).toEqual(scenario.expected);
    }
  });

  it("keeps the #58 spatial index authoritative for thousands of distributed inside labels", () => {
    const count = 2_000;
    const countedIndex = createCountingCollisionIndex();

    for (let item = 0; item < count; item += 1) {
      const centerX = 50 + item * 100;
      const placement = placeLabelInsideMeasurementGeometry(
        "line",
        [
          { x: centerX - 30, y: 40 },
          { x: centerX + 30, y: 40 },
        ],
        label,
        { width: count * 100 + 100, height: 80 },
        1,
        countedIndex.index,
        LABEL_EDGE_MARGIN_SCREEN_PX,
        4,
      );
      expect(placement).not.toBeNull();
      countedIndex.index.insert({ ...placement!, ...label });
    }

    expect(countedIndex.visits).toBeLessThan(count);
  });
});
