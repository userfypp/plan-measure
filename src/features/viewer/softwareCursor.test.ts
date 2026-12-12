/* @vitest-environment jsdom */

import { afterEach, describe, expect, it, vi } from "vitest";
import { SOFTWARE_CURSORS, needsSoftwareCursor } from "./softwareCursor";

const originalVendor = Object.getOwnPropertyDescriptor(Navigator.prototype, "vendor");
const originalUserAgent = Object.getOwnPropertyDescriptor(Navigator.prototype, "userAgent");

function stubNavigator(vendor: string, userAgent: string) {
  vi.spyOn(window.navigator, "vendor", "get").mockReturnValue(vendor);
  vi.spyOn(window.navigator, "userAgent", "get").mockReturnValue(userAgent);
}

afterEach(() => {
  vi.restoreAllMocks();
  if (originalVendor) Object.defineProperty(Navigator.prototype, "vendor", originalVendor);
  if (originalUserAgent) Object.defineProperty(Navigator.prototype, "userAgent", originalUserAgent);
});

describe("SOFTWARE_CURSORS", () => {
  it("defines finite positive dimensions and hotspots inside each cursor image", () => {
    for (const cursor of Object.values(SOFTWARE_CURSORS)) {
      expect(typeof cursor.src).toBe("string");
      expect(cursor.src.length).toBeGreaterThan(0);
      expect(cursor.width).toBeGreaterThan(0);
      expect(cursor.height).toBeGreaterThan(0);
      expect(cursor.x).toBeGreaterThanOrEqual(0);
      expect(cursor.x).toBeLessThan(cursor.width);
      expect(cursor.y).toBeGreaterThanOrEqual(0);
      expect(cursor.y).toBeLessThan(cursor.height);
    }
  });
});

describe("needsSoftwareCursor", () => {
  it("returns true for WebKit/Safari on macOS", () => {
    stubNavigator(
      "Apple Computer, Inc.",
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15",
    );
    expect(needsSoftwareCursor()).toBe(true);
  });

  it("returns false for Chromium/Firefox on macOS and Safari/WebKit on non-macOS", () => {
    stubNavigator(
      "Google Inc.",
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
    );
    expect(needsSoftwareCursor()).toBe(false);

    stubNavigator(
      "Apple Computer, Inc.",
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15",
    );
    expect(needsSoftwareCursor()).toBe(false);

    stubNavigator(
      "",
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:132.0) Gecko/20100101 Firefox/132.0",
    );
    expect(needsSoftwareCursor()).toBe(false);
  });
});
