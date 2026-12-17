import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { sha256Blob, sha256Bytes } from "./sha256";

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

describe("sha256Bytes", () => {
  it.each([true, false])(
    "hashes the existing buffer without Blob reads (WebCrypto: %s)",
    async (native) => {
      const subtle = crypto.subtle;
      if (!native)
        Object.defineProperty(crypto, "subtle", { configurable: true, value: undefined });
      const read = vi.spyOn(Blob.prototype, "arrayBuffer");
      try {
        const bytes = Uint8Array.from({ length: 2 * 1024 * 1024 + 17 }, (_v, i) => (13 + i) % 256);
        expect(await sha256Bytes(bytes)).toBe(nativeDigest(bytes));
        expect(read).not.toHaveBeenCalled();
      } finally {
        read.mockRestore();
        Object.defineProperty(crypto, "subtle", { configurable: true, value: subtle });
      }
    },
  );

  it("can cancel an incremental fallback without reading the whole buffer", async () => {
    const subtle = crypto.subtle;
    Object.defineProperty(crypto, "subtle", { configurable: true, value: undefined });
    try {
      const controller = new AbortController();
      const bytes = new Uint8Array(4 * 1024 * 1024 + 1);
      const aborted = expect(sha256Bytes(bytes, controller.signal)).rejects.toMatchObject({
        name: "AbortError",
      });
      controller.abort();
      await aborted;
    } finally {
      Object.defineProperty(crypto, "subtle", { configurable: true, value: subtle });
    }
  });
});
