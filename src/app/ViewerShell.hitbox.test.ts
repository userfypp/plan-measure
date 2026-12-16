import { describe, expect, it } from "vitest";
import { layer, stylesheet } from "../test/cssTestUtils";

const shellCss = stylesheet("ViewerShell.module.css");
const dockCss = stylesheet("ViewerDock.module.css");

describe("Viewer Dock hit-testing contract", () => {
  it("lets the full-width measurement wrapper pass input through while the visible Dock remains interactive", () => {
    expect(shellCss.rule(".dock")["pointer-events"]).toBe("none");
    expect(dockCss.rule(".dock")["pointer-events"]).toBe("auto");
  });

  it("keeps a viewer dialog above the keyboard help and scale check feedback", () => {
    const shield = layer(shellCss, ".viewerInteractionShield");
    expect(shield).toBeGreaterThan(layer(stylesheet("PdfViewer.module.css"), ".keyboardFeedback"));
    expect(shield).toBeGreaterThan(Number(stylesheet("tokens.css").rule(":root")["--z-feedback"]));
  });
});
