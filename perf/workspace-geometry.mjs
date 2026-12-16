import assert from "node:assert/strict";

// jsdom has no layout. Measure the actual production grid, drawer and dock on a loaded plan.
export async function checkWorkspaceGeometry(page) {
  const size = page.viewportSize();
  const width = 768;
  const height = 800;
  const frame = page.locator("[data-authoring-capability]");
  const launcher = page.getByRole("button", { name: "Open workspace" });
  try {
    await page.setViewportSize({ width, height });
    await launcher.waitFor();
    await page
      .locator('[data-authoring-capability="available"][data-usable-width="768"]')
      .waitFor();
    const before = await frame.boundingBox();
    assert.equal(before.width, width);
    assert.ok(before.height > 360);
    await launcher.click();
    await page.locator('[data-authoring-capability="gated"][data-usable-width="464"]').waitFor();
    assert.deepEqual(await frame.boundingBox(), before, "Opening the drawer resized the plan");
    await page.getByRole("button", { name: "Close workspace" }).click();
    await launcher.waitFor();
    assert.ok(await launcher.evaluate((button) => button.matches(":focus")));
    assert.deepEqual(await frame.boundingBox(), before);

    // Precision drawing must reserve the real dock (including its bottom inset).
    const dock = await page.getByRole("navigation", { name: "Viewer controls" }).boundingBox();
    assert.ok(dock.height > 0 && dock.y + dock.height <= before.y + before.height);
    const usable = dock.y - before.y;
    assert.equal(Number(await frame.getAttribute("data-usable-height")), Math.round(usable));
    for (const [pixels, capability] of [
      [359, "gated"],
      [360, "available"],
    ]) {
      await page.setViewportSize({ width, height: height - Math.floor(usable) + pixels });
      await page
        .locator(`[data-usable-height="${pixels}"][data-authoring-capability="${capability}"]`)
        .waitFor();
    }
  } finally {
    await page.setViewportSize(size);
  }
}
