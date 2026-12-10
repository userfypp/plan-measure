// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  installLaunchQueueConsumer,
  openDirectProjectFile,
  saveDirectProjectFile,
  supportsDirectFileOpen,
  supportsDirectFileSave,
  type PlatformProjectFileHandle,
} from "./platformFile";

type MockWindow = Window & {
  showOpenFilePicker?: ReturnType<typeof vi.fn>;
  showSaveFilePicker?: ReturnType<typeof vi.fn>;
  launchQueue?: { setConsumer: ReturnType<typeof vi.fn> };
};

function makeHandle(
  name: string,
  file = new File(["data"], name),
  permission: PermissionState = "granted",
): PlatformProjectFileHandle & {
  write: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
} {
  const write = vi.fn(async () => undefined);
  const close = vi.fn(async () => undefined);
  return {
    name,
    write,
    close,
    getFile: vi.fn(async () => file),
    createWritable: vi.fn(async () => ({ write, close })),
    queryPermission: vi.fn(async () => permission),
    requestPermission: vi.fn(async () => permission),
  };
}

describe("platformFile adapter", () => {
  const win = window as MockWindow;

  afterEach(() => {
    delete win.showOpenFilePicker;
    delete win.showSaveFilePicker;
    delete win.launchQueue;
  });

  it("detects File System Access API support cleanly", () => {
    expect(supportsDirectFileOpen()).toBe(false);
    expect(supportsDirectFileSave()).toBe(false);

    win.showOpenFilePicker = vi.fn();
    win.showSaveFilePicker = vi.fn();
    expect(supportsDirectFileOpen()).toBe(true);
    expect(supportsDirectFileSave()).toBe(true);
  });

  it("opens a project file with handle and returns null on cancel", async () => {
    const file = new File(["bytes"], "house.planmeasure");
    const handle = makeHandle("house.planmeasure", file);
    win.showOpenFilePicker = vi.fn(async () => [handle]);

    const opened = await openDirectProjectFile();
    expect(opened).toEqual({ file, handle });

    win.showOpenFilePicker = vi.fn(async () => {
      throw new DOMException("Cancelled", "AbortError");
    });
    expect(await openDirectProjectFile()).toBeNull();
  });

  it("writes directly to an existing handle and prompts when unlinked", async () => {
    const existing = makeHandle("existing.planmeasure");
    const blob = new Blob(["content"]);
    const savedExisting = await saveDirectProjectFile(blob, "plan.planmeasure", existing);
    expect(savedExisting).toBe(existing);
    expect(existing.write).toHaveBeenCalledWith(blob);
    expect(existing.close).toHaveBeenCalledOnce();

    const picked = makeHandle("picked.planmeasure");
    win.showSaveFilePicker = vi.fn(async () => picked);
    const savedNew = await saveDirectProjectFile(blob, "plan.planmeasure", null);
    expect(savedNew).toBe(picked);
    expect(win.showSaveFilePicker).toHaveBeenCalledWith(
      expect.objectContaining({ suggestedName: "plan.planmeasure" }),
    );
    expect(picked.write).toHaveBeenCalledWith(blob);

    win.showSaveFilePicker = vi.fn(async () => {
      throw new DOMException("Cancelled", "AbortError");
    });
    expect(await saveDirectProjectFile(blob, "plan.planmeasure", null)).toBeNull();
  });

  it("rejects saving when write permission is denied", async () => {
    const denied = makeHandle("locked.planmeasure", undefined, "denied");
    await expect(
      saveDirectProjectFile(new Blob(["x"]), "locked.planmeasure", denied),
    ).rejects.toThrow("Permission to write");
  });

  it("routes launchQueue files by extension", async () => {
    let consumer: ((params: { files?: readonly PlatformProjectFileHandle[] }) => void) | null =
      null;
    win.launchQueue = {
      setConsumer: vi.fn((fn) => {
        consumer = fn;
      }),
    };
    const onProject = vi.fn();
    const onPdf = vi.fn();
    expect(installLaunchQueueConsumer(onProject, onPdf)).toBe(true);

    const projectFile = new File(["p"], "site.PLANMEASURE");
    const projectHandle = makeHandle("site.PLANMEASURE", projectFile);
    consumer!({ files: [projectHandle] });
    await vi.waitFor(() => expect(onProject).toHaveBeenCalledWith(projectFile, projectHandle));

    const pdfFile = new File(["%PDF"], "floor.pdf", { type: "application/pdf" });
    const pdfHandle = makeHandle("floor.pdf", pdfFile);
    consumer!({ files: [pdfHandle] });
    await vi.waitFor(() => expect(onPdf).toHaveBeenCalledWith(pdfFile));
  });
});
