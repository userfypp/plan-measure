import assert from "node:assert/strict";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import {
  drag,
  gesture,
  holdIdleCallbacks,
  instrument,
  measure,
  ready,
  recordCsvDialogClose,
  runtime,
  seed,
} from "./browser.mjs";

// Execute the actual Playwright callbacks in an isolated page realm. A closure
// over a Node variable must fail here, just as it would in the browser.
function pageWith(globals) {
  const realm = createContext({ structuredClone, ...globals });
  return {
    evaluate: async (callback, args) =>
      structuredClone(await runInContext(`(${callback})`, realm)(args)),
    waitForTimeout: async () => {},
  };
}

test("idle preloads stay outside startup and the next navigation runs normally", async () => {
  const calls = [];
  const original = (...args) => calls.push(args);
  const window = { requestIdleCallback: original };
  const page = pageWith({ window });
  await page.evaluate(holdIdleCallbacks);
  const work = () => {};
  window.requestIdleCallback(work, { timeout: 500 });
  window.requestIdleCallback(work);
  assert.deepEqual(calls, []);
  window.releaseIdleCallbacks();
  assert.deepEqual(calls, [[work, { timeout: 500 }], [work]]);
  assert.equal(window.requestIdleCallback, original);
  await page.evaluate(holdIdleCallbacks);
  assert.equal(window.requestIdleCallback, original);
});

test("readiness requires a visible, sized canvas drawn by the instrumentation", async () => {
  const window = {};
  const canvas = { width: 1, height: 300, visibility: "visible" };
  class Context {
    canvas = canvas;
    drawImage(input) {
      return input;
    }
  }
  let observe;
  const page = pageWith({
    window,
    CanvasRenderingContext2D: Context,
    PerformanceObserver: class {
      constructor(callback) {
        observe = callback;
      }
      observe({ type }) {
        assert.equal(type, "longtask");
      }
    },
    performance: { now: () => 42 },
    document: { querySelector: () => canvas },
    getComputedStyle: (element) => element,
  });
  await page.evaluate(instrument);
  observe({ getEntries: () => [{ duration: 60 }, { duration: 100 }] });
  assert.deepEqual([...window.perfAudit.longtasks], [60, 100]);
  page.waitForFunction = async (predicate) => {
    canvas.width = 500;
    assert.equal(await page.evaluate(predicate), false);
    assert.equal(new Context().drawImage("original"), "original");
    assert.equal(window.perfAudit.draws.get(canvas), 42);
    canvas.width = 1;
    assert.equal(await page.evaluate(predicate), false);
    canvas.width = 500;
    canvas.visibility = "hidden";
    assert.equal(await page.evaluate(predicate), false);
    canvas.visibility = "visible";
    assert.equal(await page.evaluate(predicate), true);
  };
  await ready(page);
});

test("measure resets stale frames, counts distinct owners across both roots and samples heap after GC", async () => {
  const owner = (id) => ({ measurement: { id } });
  const nested = {
    tag: 1,
    memoizedProps: { children: [{ props: owner("a") }, { props: owner("b") }] },
  };
  const current = {
    memoizedProps: owner("a"),
    child: { sibling: { memoizedState: { memoizedState: { current: { current: nested } } } } },
  };
  const canvas = { __reactFiberTest: { return: { stateNode: { current } } } };
  const window = { perfAudit: { frames: [900], longtasks: [999] } };
  let frame;
  const page = pageWith({
    window,
    requestAnimationFrame: (callback) => {
      frame = callback;
    },
    performance: { now: () => 0 },
    document: {
      querySelector: (selector) =>
        selector.startsWith("canvas") ? canvas : { textContent: "100%" },
      querySelectorAll: () => [1, 2, 3],
    },
  });
  const commands = [];
  const cdp = {
    send: async (command) => {
      commands.push(command);
      return {
        metrics: [
          { name: "Other", value: 400 },
          { name: "JSHeapUsedSize", value: 200 },
        ],
      };
    },
  };
  const result = await measure(page, cdp, async () => {
    frame(10);
    frame(40);
    window.perfAudit.longtasks.push(55);
    return { actions: 2 };
  });
  frame(999);
  assert.equal(window.perfAudit.sampling, false);
  assert.deepEqual([...window.perfAudit.frames], [10, 30]);
  assert.deepEqual(commands, ["HeapProfiler.collectGarbage", "Performance.getMetrics"]);
  const { elapsedMs, ...metrics } = result;
  assert.ok(Number.isFinite(elapsedMs) && elapsedMs >= 0);
  assert.deepEqual(metrics, {
    gestureTiming: { actions: 2 },
    fps: 50,
    heapBytes: 200,
    domNodes: 3,
    mountedShapes: 2,
    longTasks: 1,
    maxPauseMs: 55,
  });
});

test("a stationary pan or zoom fails, but a zoom that changes and returns is observed", async () => {
  const window = { perfAudit: { zoomSamples: ["100%", "100%"] } };
  const page = pageWith({ window });
  let x = 0;
  page.locator = () => ({
    boundingBox: () => ({ x, y: 0, width: 500, height: 300 }),
    textContent: () => "100%",
  });
  page.mouse = { move() {}, wheel() {}, down() {}, up() {} };
  await assert.rejects(gesture(page, "pan"), /Pan did not acquire the gesture/);
  await assert.rejects(gesture(page, "zoom"), /Zoom did not change/);
  window.perfAudit.zoomSamples = ["100%", "110%", "100%"];
  assert.equal((await gesture(page, "zoom")).actions, 90);
  page.mouse.up = ({ button }) => {
    assert.equal(button, "middle");
    x += 10;
  };
  assert.equal((await gesture(page, "pan")).actions, 90);
});

test("runtime seeding clones the session and a drag must change the recorded first vertex", async () => {
  const original = { pages: { 1: { measurements: [] } } };
  const provider = {
    session: original,
    loadSession: (session) => {
      provider.session = session;
    },
  };
  const current = { child: { memoizedProps: { value: provider } } };
  const canvas = { __reactFiberTest: { stateNode: { current } } };
  const page = pageWith({ document: { querySelector: () => canvas } });
  page.locator = () => ({
    innerText: () => "Autosave unavailable",
    boundingBox: () => ({ x: 0, y: 0, width: 595.2756 }),
  });
  page.getByRole = () => ({ click() {} });
  page.mouse = { click() {}, move() {}, down() {}, up() {} };
  assert.equal(await seed(page, 3), "runtime (Blob IndexedDB no disponible)");
  assert.deepEqual(original.pages[1].measurements, []);
  assert.deepEqual(
    (await runtime(page, "read")).pages[1].measurements.map((item) => item.type),
    ["line", "polyline", "polygon"],
  );
  await assert.rejects(drag(page), /Drag did not change the vertex/);
  page.mouse.up = () => {
    provider.session.pages[1].measurements[0].points[0].x += 5;
  };
  await drag(page);
  delete current.child;
  await assert.rejects(runtime(page, "read"), /SessionProvider not found/);
});

test("paired closeCSV times an open dialog, consumes Escape and keeps the selected measurement", async () => {
  async function simulate(failure) {
    let open = false,
      focus,
      selected = true,
      timed = false;
    const opener = {};
    const page = pageWith({ requestAnimationFrame: (fn) => fn() });
    page.getByRole = (role, { name, exact }) => {
      assert.equal(exact, true);
      if (role === "button" && name === "Export")
        return {
          click() {
            assert.equal(timed, false);
            open = true;
            focus = "dialog";
          },
          evaluate(callback) {
            return pageWith({ document: { activeElement: focus === opener ? 1 : 0 } }).evaluate(
              callback,
              1,
            );
          },
        };
      if (role === "button" && name === "Rename selected measurement Audit 0")
        return {
          waitFor({ state }) {
            assert.equal(state, "visible");
            assert(selected);
          },
          isVisible() {
            return selected;
          },
        };
      assert.equal(role, "dialog");
      assert.equal(name, "Export");
      return {
        waitFor({ state }) {
          assert.equal(state, "hidden");
          assert.equal(open, false);
        },
        getByRole(inner, { name, exact }) {
          assert.equal(inner, "button");
          assert.equal(name, "Export CSV");
          assert(exact);
          return {
            waitFor() {
              assert(open);
              assert.equal(timed, false);
            },
          };
        },
        isVisible() {
          return open;
        },
      };
    };
    page.keyboard = {
      press(key) {
        assert.equal(key, "Escape");
        assert(timed);
        assert(open);
        open = false;
        focus = failure === "lost-focus" ? null : opener;
        if (failure === "lost-selection") selected = false;
      },
    };
    await recordCsvDialogClose(page, async (action) => {
      assert(open);
      timed = true;
      if (failure === "not-open") open = false;
      await action();
      timed = false;
      assert.equal(open, false);
    });
  }
  await simulate();
  await assert.rejects(simulate("not-open"), /requires an open Export dialog/);
  await assert.rejects(simulate("lost-focus"), /did not return focus/);
  await assert.rejects(simulate("lost-selection"), /lost the selection/);
});
