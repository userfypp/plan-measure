import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { sha256Blob } from "./sha256";

const nativeDigest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

describe("sha256Blob", () => {
  it.each([0, 1, 55, 56, 63, 64, 65, 119, 120, 128])(
    "matches Node for %i bytes across padding boundaries",
    async (length) => {
      const bytes = Uint8Array.from({ length }, (_, index) => (index * 37 + 11) & 0xff);

      expect(await sha256Blob(new Blob([bytes]))).toBe(nativeDigest(bytes));
    },
  );

  it("hashes content that spans several read chunks", async () => {
    const bytes = new Uint8Array(2 * 1024 * 1024 + 123_456);
    for (let index = 0; index < bytes.length; index += 1) bytes[index] = (index * 31) & 0xff;

    expect(await sha256Blob(new Blob([bytes]))).toBe(nativeDigest(bytes));
  });

  it("reads large blobs in bounded chunks without WebCrypto", async () => {
    const subtle = crypto.subtle;
    Object.defineProperty(crypto, "subtle", { configurable: true, value: undefined });
    const original = Blob.prototype.arrayBuffer;
    const sizes: number[] = [];
    vi.spyOn(Blob.prototype, "arrayBuffer").mockImplementation(function (this: Blob) {
      sizes.push(this.size);
      return original.call(this);
    });
    try {
      const bytes = new Uint8Array(2 * 1024 * 1024 + 512);
      await sha256Blob(new Blob([bytes]));

      expect(sizes).toEqual([2 * 1024 * 1024, 512]);
    } finally {
      vi.restoreAllMocks();
      Object.defineProperty(crypto, "subtle", { configurable: true, value: subtle });
    }
  });

  it("does not depend on WebCrypto being available", async () => {
    const subtle = crypto.subtle;
    Object.defineProperty(crypto, "subtle", { configurable: true, value: undefined });
    try {
      expect(await sha256Blob(new Blob(["abc"]))).toBe(
        "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
      );
    } finally {
      Object.defineProperty(crypto, "subtle", { configurable: true, value: subtle });
    }
  });
});
