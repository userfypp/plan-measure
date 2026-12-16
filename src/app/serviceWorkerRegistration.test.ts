/* @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerServiceWorker } from "./serviceWorkerRegistration";

let controller: AbortController;
beforeEach(() => {
  controller = new AbortController();
});
afterEach(() => {
  controller.abort();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("registerServiceWorker", () => {
  it("registers sw.js under the app's base path", async () => {
    const register = vi.fn().mockResolvedValue(new EventTarget());
    vi.stubGlobal("navigator", { serviceWorker: { register } });
    await registerServiceWorker(vi.fn(), controller.signal);
    expect(register).toHaveBeenCalledWith(`${import.meta.env.BASE_URL}sw.js`);
  });

  it("swallows a refused registration", async () => {
    const register = vi.fn().mockRejectedValue(new Error("SecurityError"));
    vi.stubGlobal("navigator", { serviceWorker: { register } });
    await expect(registerServiceWorker(vi.fn(), controller.signal)).resolves.toBeUndefined();
  });

  it("does nothing where service workers are unsupported", async () => {
    vi.stubGlobal("navigator", {});
    await expect(registerServiceWorker(vi.fn(), controller.signal)).resolves.toBeUndefined();
  });
});

function fixture() {
  const worker = (state: ServiceWorkerState) => Object.assign(new EventTarget(), { state });
  const registration = Object.assign(new EventTarget(), {
    active: worker("activated") as ReturnType<typeof worker> | null,
    waiting: null as ReturnType<typeof worker> | null,
    installing: null as ReturnType<typeof worker> | null,
    update: vi.fn().mockRejectedValue(new Error("Offline")),
  });
  vi.stubGlobal("navigator", {
    serviceWorker: { register: vi.fn().mockResolvedValue(registration) },
  });
  const offer = vi.fn();
  return {
    registration,
    worker,
    offer,
    start: () => registerServiceWorker(offer, controller.signal),
  };
}

it("does not prompt on a first install or failed install", async () => {
  const { registration, worker, offer, start } = fixture();
  registration.active = null;
  const first = (registration.installing = worker("installing"));
  await start();
  first.state = "installed";
  first.dispatchEvent(new Event("statechange"));
  registration.active = first;
  const failed = (registration.installing = worker("installing"));
  registration.dispatchEvent(new Event("updatefound"));
  failed.state = "redundant";
  failed.dispatchEvent(new Event("statechange"));
  expect(offer).not.toHaveBeenCalled();
});

it("offers an existing waiting update and its eventual replacement exactly once each", async () => {
  const { registration, worker, offer, start } = fixture();
  const waiting = (registration.waiting = worker("installed"));
  const installing = (registration.installing = worker("installing"));
  await start();
  expect(offer).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ worker: waiting, id: 1 }),
  );
  registration.dispatchEvent(new Event("updatefound"));
  installing.state = "installed";
  installing.dispatchEvent(new Event("statechange"));
  expect(offer).toHaveBeenCalledTimes(2);
  expect(offer).toHaveBeenLastCalledWith(expect.objectContaining({ worker: installing, id: 2 }));
});

it("checks long-lived windows, tolerates offline and removes listeners on unmount", async () => {
  vi.useFakeTimers();
  const { registration, worker, offer, start } = fixture();
  await start();
  await vi.advanceTimersByTimeAsync(3600000);
  expect(registration.update).toHaveBeenCalledTimes(1);
  const waiting = (registration.installing = worker("installing"));
  registration.dispatchEvent(new Event("updatefound"));
  controller.abort();
  waiting.state = "installed";
  waiting.dispatchEvent(new Event("statechange"));
  await vi.advanceTimersByTimeAsync(3600000);
  expect(registration.update).toHaveBeenCalledTimes(1);
  expect(offer).not.toHaveBeenCalled();
});
