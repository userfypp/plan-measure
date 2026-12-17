function hexDigest(digest: ArrayBuffer): string {
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Avoid loading the JS implementation on secure origins, including the sample project. */
export async function sha256Blob(blob: Blob): Promise<string> {
  if (!globalThis.crypto?.subtle) return (await import("./sha256Fallback")).sha256Fallback(blob);
  return hexDigest(await crypto.subtle.digest("SHA-256", await blob.arrayBuffer()));
}

export async function sha256Bytes(
  bytes: Uint8Array<ArrayBuffer>,
  signal?: AbortSignal,
): Promise<string> {
  if (!globalThis.crypto?.subtle) {
    const { sha256FallbackBytes } = await import("./sha256Fallback");
    return sha256FallbackBytes(bytes, signal);
  }
  return hexDigest(await crypto.subtle.digest("SHA-256", bytes));
}
