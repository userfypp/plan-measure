import { resolve } from "node:path";
import { preview } from "vite";

// Wait for our Vite to bind before probing the URL. Polling immediately after
// spawning the CLI can mistake another checkout on that port for this build.
export async function startPreview(port, host = "127.0.0.1") {
  const server = await preview({
    root: resolve(import.meta.dirname, ".."),
    preview: { host, port, strictPort: true, open: false },
  });
  try {
    const url = `http://${host}:${server.httpServer.address().port}/planispan/`;
    const response = await fetch(url, { method: "HEAD", signal: AbortSignal.timeout(10_000) });
    if (!response.ok)
      throw new Error(`Preview returned HTTP ${response.status}. Run npm run build first.`);
    return { url, close: () => server.close() };
  } catch (error) {
    await server.close();
    throw error;
  }
}
