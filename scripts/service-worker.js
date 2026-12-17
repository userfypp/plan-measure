// Planispan service worker. The build (scripts/serviceWorker.ts) fills the three constants
// below and emits the result as `sw.js` at the root of the output.
//
// - Navigations: network first with a short timeout, then the `index.html` precached by THIS
//   version. The network page is never stored, so the cached page always matches its cached assets.
// - Other same-origin GETs: this version's precache, then the run-time caches, then the network.
//   Hashed assets are stored in the version's run-time cache; the versioned pdf.js resources
//   (CMaps, WASM, fonts, ICC) in a cache that outlives builds and keeps only the current version.
// - No automatic takeover. Only a sole app window can explicitly request activation.
const VERSION = "__VERSION__";
const PRECACHE_FILES = /*PRECACHE_FILES*/ {};
const PDFJS_PREFIX = "__PDFJS_PREFIX__";

const PREFIX = "planispan-";
const PRECACHE = `${PREFIX}precache-${VERSION}`;
const RUNTIME = `${PREFIX}runtime-${VERSION}`;
const PDFJS = `${PREFIX}pdfjs`;
const NAVIGATION_TIMEOUT_MS = 3000;

const scope = self.registration.scope;
const shellUrl = new URL("index.html", scope).href;
const pdfjsUrl = new URL(PDFJS_PREFIX, scope).href;
const assetsUrl = new URL("assets/", scope).href;
/** Full guide clips currently downloading, shared by the ranges that request them at once. */
const inFlightVideos = new Map();

// Integrity covers bytes, not headers. Cache.put rejects partial responses and
// Vary: *, and the browser will not load modules or styles with the wrong MIME.
function canPrecache(path, response) {
  if (
    response.status !== 200 ||
    response.headers
      .get("Vary")
      ?.split(",")
      .some((v) => v.trim() === "*")
  )
    return false;
  const type = response.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase();
  if (path.endsWith(".css")) return type === "text/css";
  if (/\.m?js$/.test(path)) return /^(application|text)\/(x-)?(java|ecma)script$/.test(type);
  return true;
}

// A first install races the page's own downloads. Reuse HTTP-cached build assets
// only with a matching digest. A stale entry gets one fresh, equally checked try.
async function precacheResponse(path, integrity) {
  const url = new URL(path, scope);
  if (!integrity || !("integrity" in Request.prototype)) return fetch(url, { cache: "reload" });
  try {
    const response = await fetch(url, { cache: "force-cache", integrity, priority: "low" });
    if (canPrecache(path, response)) return response;
  } catch {
    // An integrity mismatch rejects fetch; a cached HTTP error can resolve instead.
  }
  return fetch(url, { cache: "reload", integrity, priority: "low" });
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(PRECACHE);
      const responses = await Promise.all(
        Object.entries(PRECACHE_FILES).map(async ([path, integrity]) => {
          const response = await precacheResponse(path, integrity);
          if (!canPrecache(path, response))
            throw new Error(`Precache failed for ${path}: ${response.status}`);
          return [path, response];
        }),
      );
      for (const [path, response] of responses) {
        if (path === "index.html") await cache.put(scope, response.clone());
        await cache.put(new URL(path, scope), response);
      }
    })(),
  );
});

// Activation deletes the previous build's lazy chunks. Never strand another open plan,
// including an uncontrolled window, without the assets it may still need.
self.addEventListener("message", (event) => {
  const client = event.source;
  if (
    event.data !== "planispan:update" ||
    client?.type !== "window" ||
    !client.url.startsWith(scope)
  )
    return;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const open = windows.filter((tab) => tab.url.startsWith(scope));
      if (open.length !== 1 || open[0].id !== client.id) {
        client.postMessage("planispan:other-windows");
        return;
      }
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) {
        if (name.startsWith(PREFIX) && ![PRECACHE, RUNTIME, PDFJS].includes(name)) {
          await caches.delete(name);
        }
      }
      const pdfjs = await caches.open(PDFJS);
      for (const request of await pdfjs.keys()) {
        if (!request.url.startsWith(pdfjsUrl)) await pdfjs.delete(request);
      }
    })(),
  );
});

async function navigate(request) {
  const cached = () => caches.match(shellUrl, { cacheName: PRECACHE });
  let timer;
  try {
    const response = await Promise.race([
      fetch(request),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("timeout")), NAVIGATION_TIMEOUT_MS);
      }),
    ]);
    return response.ok ? response : ((await cached()) ?? response);
  } catch (error) {
    const fallback = await cached();
    if (fallback) return fallback;
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function asset(request) {
  const store = request.url.startsWith(pdfjsUrl)
    ? PDFJS
    : request.url.startsWith(assetsUrl)
      ? RUNTIME
      : null;
  // listPrecacheFiles excludes PDF.js resources and clips. Avoid a guaranteed
  // miss for those, and scope every lookup to this worker's own cache.
  if (store !== PDFJS && !request.url.endsWith(".mp4")) {
    const precached = await caches.match(request.url, { cacheName: PRECACHE });
    if (precached) return precached;
  }
  if (store) {
    const stored = await caches.match(request.url, { cacheName: store });
    if (stored) return stored;
  }
  const response = await fetch(request);
  if (store && response.ok && response.status === 200) {
    const copy = response.clone();
    await caches
      .open(store)
      .then((cache) => cache.put(request.url, copy))
      .catch(() => undefined);
  }
  return response;
}

// Cache the complete short guide clip once. A browser may request only a few
// bytes first, then seek within the clip. Cache Storage cannot store 206s.
function videoResponse(url) {
  let pending = inFlightVideos.get(url);
  if (!pending) {
    pending = asset(new Request(url)).finally(() => inFlightVideos.delete(url));
    inFlightVideos.set(url, pending);
  }
  // Each range gets its own body; the shared response must stay unconsumed.
  return pending.then((response) => response.clone());
}

async function videoRange(request, range) {
  const match = /^bytes=(?:(\d+)-(\d*)|-(\d+))$/.exec(range);
  if (!match) return fetch(request);
  const response = await videoResponse(request.url);
  if (response.status !== 200) return response;
  const blob = await response.blob();
  const suffix = match[3] ? Number(match[3]) : null;
  const start = suffix === null ? Number(match[1]) : Math.max(0, blob.size - suffix);
  const end =
    suffix === null && match[2] ? Math.min(Number(match[2]), blob.size - 1) : blob.size - 1;
  if (start > end) {
    return new Response(null, {
      status: 416,
      headers: { "Content-Range": `bytes */${blob.size}` },
    });
  }
  return new Response(blob.slice(start, end + 1, "video/mp4"), {
    status: 206,
    headers: {
      "Accept-Ranges": "bytes",
      "Content-Length": String(end - start + 1),
      "Content-Range": `bytes ${start}-${end}/${blob.size}`,
      "Content-Type": response.headers.get("Content-Type") || "video/mp4",
    },
  });
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || !url.href.startsWith(scope)) return;
  const range = request.headers.get("range");
  if (range) {
    if (request.url.startsWith(assetsUrl) && url.pathname.endsWith(".mp4")) {
      event.respondWith(videoRange(request, range));
    }
    return;
  }
  if (request.mode === "navigate") event.respondWith(navigate(request));
  else event.respondWith(asset(request));
});
