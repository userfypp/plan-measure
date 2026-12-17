export const MAX_RENDER_CACHE_ENTRIES = 2;
export const MAX_RENDER_CACHE_PIXELS = 8 * 1024 * 1024;

interface CacheEntry<T> {
  value: T;
  pixels: number;
}

export class LruRenderCache<T> {
  private readonly entries = new Map<string, CacheEntry<T>>();

  private totalPixels = 0;

  constructor(
    private maxEntries = MAX_RENDER_CACHE_ENTRIES,
    private maxPixels = MAX_RENDER_CACHE_PIXELS,
    private readonly dispose?: (value: T) => void,
  ) {}

  get(key: string): T | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }

  /** Checks an entry without changing its recency. */
  has(key: string): boolean {
    return this.entries.has(key);
  }

  /** Looks up an entry without changing its recency. */
  find(matches: (key: string) => boolean): T | undefined {
    for (const [key, entry] of this.entries) if (matches(key)) return entry.value;
    return undefined;
  }

  /** Visits every entry, oldest first, without changing recency. */
  forEach(visit: (value: T, key: string) => void): void {
    this.entries.forEach((entry, key) => visit(entry.value, key));
  }

  set(key: string, value: T, pixels: number): void {
    if (!Number.isFinite(pixels) || pixels <= 0 || pixels > this.maxPixels) return;
    const previous = this.entries.get(key);
    if (previous) {
      if (previous.value !== value) this.dispose?.(previous.value);
      this.totalPixels -= previous.pixels;
      this.entries.delete(key);
    }
    this.entries.set(key, { value, pixels });
    this.totalPixels += pixels;

    this.evict();
  }

  /** Changes the limits and evicts the oldest entries that no longer fit. */
  setLimits(maxEntries: number, maxPixels: number): void {
    if (maxEntries === this.maxEntries && maxPixels === this.maxPixels) return;
    this.maxEntries = maxEntries;
    this.maxPixels = maxPixels;
    this.evict();
  }

  private evict(): void {
    while (this.entries.size > this.maxEntries || this.totalPixels > this.maxPixels) {
      const oldestKey = this.entries.keys().next().value as string | undefined;
      if (!oldestKey) break;
      const oldest = this.entries.get(oldestKey);
      this.entries.delete(oldestKey);
      if (oldest) {
        this.totalPixels -= oldest.pixels;
        this.dispose?.(oldest.value);
      }
    }
  }

  clear(): void {
    this.entries.forEach((entry) => this.dispose?.(entry.value));
    this.entries.clear();
    this.totalPixels = 0;
  }

  get size(): number {
    return this.entries.size;
  }

  get pixels(): number {
    return this.totalPixels;
  }
}
