import { afterEach, vi } from "vitest";

// Run after the file's teardown so unmounts still have access to their DOM doubles.
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
