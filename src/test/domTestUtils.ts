import { onTestFinished, vi } from "vitest";

const DIALOG_METHODS = ["show", "showModal", "close"] as const;

/**
 * jsdom has no `show()`, `showModal()` or `close()` on `<dialog>`. These stand-ins toggle `open`
 * and, like a browser, fire `close` only when an open dialog closes. Call it in `beforeEach` and
 * the returned function in `afterEach`, after unmounting, to put back what was there before.
 */
export function stubDialogMethods(): () => void {
  const prototype = HTMLDialogElement.prototype;
  const saved = DIALOG_METHODS.map(
    (name) => [name, Object.getOwnPropertyDescriptor(prototype, name)] as const,
  );
  function open(this: HTMLDialogElement) {
    this.open = true;
  }
  Object.defineProperty(prototype, "show", { configurable: true, value: open });
  Object.defineProperty(prototype, "showModal", { configurable: true, value: open });
  Object.defineProperty(prototype, "close", {
    configurable: true,
    value(this: HTMLDialogElement) {
      if (!this.open) return;
      this.open = false;
      this.dispatchEvent(new Event("close"));
    },
  });
  return () => {
    for (const [name, descriptor] of saved) {
      if (descriptor) Object.defineProperty(prototype, name, descriptor);
      else Reflect.deleteProperty(prototype, name);
    }
  };
}

/**
 * Replaces `matchMedia` for the current test; `unstubGlobals` in the Vitest config puts it back.
 * A query matches when `matches(query)` returns true. Listeners are accepted but never called.
 */
export function stubMatchMedia(matches: (query: string) => boolean = () => false): void {
  vi.stubGlobal(
    "matchMedia",
    vi.fn(
      (query: string) =>
        ({
          media: query,
          matches: matches(query),
          onchange: null,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          addListener: vi.fn(),
          removeListener: vi.fn(),
          dispatchEvent: vi.fn(() => true),
        }) as MediaQueryList,
    ),
  );
}

/** Like vi.stubGlobal for a property on a prototype, including methods missing in jsdom. */
export function stubProperty(target: object, key: string, value: unknown): void {
  const descriptor = Object.getOwnPropertyDescriptor(target, key);
  Object.defineProperty(target, key, { configurable: true, writable: true, value });
  onTestFinished(() => {
    if (descriptor) Object.defineProperty(target, key, descriptor);
    else Reflect.deleteProperty(target, key);
  });
}

/** A live query for tests that exercise subscriptions rather than a fixed match. */
export function stubMediaQuery(query: string, initial: boolean) {
  let matches = initial;
  const listeners = new Set<(event: MediaQueryListEvent) => void>();
  const media = {
    get matches() {
      return matches;
    },
    media: query,
    onchange: null,
    addEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) =>
      listeners.add(listener),
    removeEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) =>
      listeners.delete(listener),
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => true,
  } as MediaQueryList;
  vi.stubGlobal("matchMedia", (requested: string) =>
    requested === query
      ? media
      : {
          ...media,
          media: requested,
          matches: false,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
        },
  );
  return {
    get listenerCount() {
      return listeners.size;
    },
    set(value: boolean) {
      matches = value;
      const event = { matches: value, media: query } as MediaQueryListEvent;
      listeners.forEach((listener) => listener(event));
    },
  };
}

export function rect(width: number, height: number): DOMRect {
  return {
    x: 0,
    y: 0,
    width,
    height,
    top: 0,
    right: width,
    bottom: height,
    left: 0,
    toJSON: () => ({}),
  };
}

export class ControlledResizeObserver implements ResizeObserver {
  static instances: ControlledResizeObserver[] = [];
  readonly targets = new Set<Element>();
  readonly callback: ResizeObserverCallback;

  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
    ControlledResizeObserver.instances.push(this);
  }

  get target() {
    return this.targets.values().next().value;
  }
  observe(target: Element) {
    this.targets.add(target);
  }
  unobserve(target: Element) {
    this.targets.delete(target);
  }
  disconnect = vi.fn(() => this.targets.clear());

  emit(width: number, height: number, target = this.target) {
    if (!target || !this.targets.has(target))
      throw new Error("Cannot resize an unobserved element.");
    this.callback(
      [
        {
          target,
          contentRect: rect(width, height),
          borderBoxSize: [],
          contentBoxSize: [],
          devicePixelContentBoxSize: [],
        },
      ],
      this,
    );
  }
}

/** Install an inert observer; send only explicit deliveries to currently observed elements. */
export function stubResizeObserver() {
  ControlledResizeObserver.instances = [];
  vi.stubGlobal("ResizeObserver", ControlledResizeObserver);
  onTestFinished(() => {
    ControlledResizeObserver.instances = [];
  });
  return ControlledResizeObserver.instances;
}
