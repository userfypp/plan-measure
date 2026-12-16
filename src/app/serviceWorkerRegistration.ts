import { UpdateNotice } from "./UpdateNotice";

export interface AppUpdate {
  id: number;
  worker: ServiceWorker;
  Notice: typeof UpdateNotice;
}

/** Loaded on idle only in the web build. A first installation is not an update. */
export async function registerServiceWorker(
  offer: (update: AppUpdate) => void,
  signal: AbortSignal,
): Promise<void> {
  if (signal.aborted || !("serviceWorker" in navigator)) return;
  try {
    const registration = await navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`);
    if (signal.aborted) return;
    let id = 0;
    const seen = new WeakSet<ServiceWorker>();
    function watch(worker: ServiceWorker | null) {
      if (!worker || !registration.active || seen.has(worker)) return;
      seen.add(worker);
      const installed = () => {
        if (worker.state === "installed") offer({ id: ++id, worker, Notice: UpdateNotice });
      };
      if (worker.state === "installing") {
        worker.addEventListener("statechange", installed, { once: true, signal });
      } else installed();
    }
    const observe = () => watch(registration.installing);
    registration.addEventListener("updatefound", observe, { signal });
    watch(registration.waiting);
    observe();

    // A standalone window may stay open for days without another navigation.
    const interval = 60 * 60 * 1000;
    let lastCheck = Date.now();
    const check = () => {
      if (document.hidden || Date.now() - lastCheck < interval) return;
      lastCheck = Date.now();
      void registration.update().catch(() => undefined);
    };
    document.addEventListener("visibilitychange", check, { signal });
    const timer = window.setInterval(check, interval);
    signal.addEventListener("abort", () => window.clearInterval(timer), { once: true });
  } catch {
    // Registration can be refused (private mode, blocked storage); the app stays online-only.
  }
}
