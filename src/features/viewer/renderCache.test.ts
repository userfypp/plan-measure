import { describe, expect, it } from "vitest";
import { LruRenderCache } from "./renderCache";

describe("LruRenderCache", () => {
  it("keeps recently used rasters and evicts the least recently used one", () => {
    const cache = new LruRenderCache<string>(2, 10);
    cache.set("a", "page-a", 4);
    cache.set("b", "page-b", 4);

    expect(cache.get("a")).toBe("page-a");
    cache.set("c", "page-c", 4);

    expect(cache.get("a")).toBe("page-a");
    expect(cache.get("b")).toBeUndefined();
    expect(cache.get("c")).toBe("page-c");
    expect(cache.size).toBe(2);
    expect(cache.pixels).toBe(8);
  });

  it("does not retain a raster that exceeds the pixel budget", () => {
    const cache = new LruRenderCache<string>(2, 10);
    cache.set("large", "too-large", 11);

    expect(cache.get("large")).toBeUndefined();
    expect(cache.size).toBe(0);
    expect(cache.pixels).toBe(0);
  });

  it("finds an entry without changing which raster is evicted next", () => {
    const cache = new LruRenderCache<string>(2, 10);
    cache.set("1:a", "page-1", 4);
    cache.set("2:a", "page-2", 4);

    expect(cache.find((key) => key.startsWith("1:"))).toBe("page-1");
    expect(cache.find((key) => key.startsWith("3:"))).toBeUndefined();
    cache.set("3:a", "page-3", 4);

    expect(cache.get("1:a")).toBeUndefined();
  });

  it("evicts the oldest entries when the limits shrink and keeps more when they grow", () => {
    const disposed: string[] = [];
    const cache = new LruRenderCache<string>(4, 16, (value) => disposed.push(value));
    cache.set("a", "A", 4);
    cache.set("b", "B", 4);
    cache.set("c", "C", 4);
    cache.setLimits(1, 4);
    expect(cache.size).toBe(1);
    expect(cache.pixels).toBe(4);
    expect(disposed).toEqual(["A", "B"]);
    expect(cache.get("c")).toBe("C");
    cache.setLimits(4, 16);
    cache.set("d", "D", 4);
    expect(cache.size).toBe(2);
  });

  it("rejects invalid costs without replacing a valid entry or disabling eviction", () => {
    const disposed: string[] = [];
    const cache = new LruRenderCache<string>(5, 10, (value) => disposed.push(value));
    cache.set("a", "first", 6);
    for (const pixels of [0, -1, Infinity, NaN]) {
      cache.set("a", "invalid", pixels);
      expect(cache.get("a")).toBe("first");
      expect(cache.pixels).toBe(6);
    }
    cache.set("b", "second", 5);
    expect(disposed).toEqual(["first"]);
    expect(cache.pixels).toBe(5);
    expect(cache.size).toBe(1);
  });

  it("disposes replacements once and can evict multiple entries by pixel count", () => {
    const disposed: string[] = [];
    const cache = new LruRenderCache<string>(5, 10, (value) => disposed.push(value));
    cache.set("a", "A", 2);
    cache.set("a", "A", 3);
    cache.set("a", "A2", 4);
    cache.set("b", "B", 3);
    expect(cache.pixels).toBe(7);
    expect(disposed).toEqual(["A"]);
    cache.set("c", "C", 8);
    expect(disposed).toEqual(["A", "A2", "B"]);
    expect(cache.pixels).toBe(8);
    cache.clear();
    cache.clear();
    expect(disposed).toEqual(["A", "A2", "B", "C"]);
    expect(cache.pixels).toBe(0);
  });
});
