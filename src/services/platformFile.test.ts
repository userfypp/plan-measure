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
  __TAURI_INTERNALS__?: { invoke: ReturnType<typeof vi.fn> };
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
    delete win.__TAURI_INTERNALS__;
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
    expect(win.showOpenFilePicker).toHaveBeenCalledWith(
      expect.objectContaining({
        types: [
          {
            description: "Planispan project",
            accept: { "application/octet-stream": [".planispan", ".planmeasure"] },
          },
        ],
      }),
    );

    win.showOpenFilePicker = vi.fn(async () => {
      throw new DOMException("Cancelled", "AbortError");
    });
    expect(await openDirectProjectFile()).toBeNull();
  });

  it("writes directly to an existing handle and prompts when unlinked", async () => {
    const existing = makeHandle("existing.planmeasure");
    const blob = new Blob(["content"]);
    const savedExisting = await saveDirectProjectFile(blob, "plan.planispan", existing);
    expect(savedExisting).toBe(existing);
    expect(existing.write).toHaveBeenCalledWith(blob);
    expect(existing.close).toHaveBeenCalledOnce();

    const picked = makeHandle("picked.planispan");
    win.showSaveFilePicker = vi.fn(async () => picked);
    const savedNew = await saveDirectProjectFile(blob, "plan.planispan", null);
    expect(savedNew).toBe(picked);
    expect(win.showSaveFilePicker).toHaveBeenCalledWith(
      expect.objectContaining({
        suggestedName: "plan.planispan",
        types: [
          {
            description: "Planispan project",
            accept: { "application/octet-stream": [".planispan"] },
          },
        ],
      }),
    );
    expect(picked.write).toHaveBeenCalledWith(blob);

    win.showSaveFilePicker = vi.fn(async () => {
      throw new DOMException("Cancelled", "AbortError");
    });
    expect(await saveDirectProjectFile(blob, "plan.planispan", null)).toBeNull();
  });

  it("rejects saving when write permission is denied", async () => {
    const denied = makeHandle("locked.planmeasure", undefined, "denied");
    await expect(
      saveDirectProjectFile(new Blob(["x"]), "locked.planmeasure", denied),
    ).rejects.toThrow("Permission to write");
  });

  it.each(["site.PLANMEASURE", "site.PLANISPAN"])(
    "routes launchQueue project %s and PDF files by extension",
    async (projectName) => {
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

      const projectFile = new File(["p"], projectName);
      const projectHandle = makeHandle(projectName, projectFile);
      consumer!({ files: [projectHandle] });
      await vi.waitFor(() => expect(onProject).toHaveBeenCalledWith(projectFile, projectHandle));

      const pdfFile = new File(["%PDF"], "floor.pdf", { type: "application/pdf" });
      const pdfHandle = makeHandle("floor.pdf", pdfFile);
      consumer!({ files: [pdfHandle] });
      await vi.waitFor(() => expect(onPdf).toHaveBeenCalledWith(pdfFile));
    },
  );

  it("uses Tauri IPC for open, save, save-as, and OS file launches when available", async () => {
    const invoke = vi.fn(async (cmd: string) => {
      if (cmd === "open_project_file") {
        return { path: "/plans/site.planmeasure", name: "site.planmeasure" };
      }
      if (cmd === "pick_save_project_path") {
        return { path: "/plans/saved.planispan", name: "saved.planispan" };
      }
      if (cmd === "read_allowed_file") {
        return new TextEncoder().encode("PLANMEASURE1").buffer;
      }
      if (cmd === "take_launched_file") {
        return { path: "/plans/launched.pdf", name: "launched.pdf" };
      }
      return undefined;
    });
    win.__TAURI_INTERNALS__ = { invoke };

    expect(supportsDirectFileOpen()).toBe(true);
    expect(supportsDirectFileSave()).toBe(true);

    const opened = await openDirectProjectFile();
    expect(opened?.file.name).toBe("site.planmeasure");
    expect(opened?.handle.name).toBe("site.planmeasure");
    expect(await opened?.file.text()).toBe("PLANMEASURE1");

    const saved = await saveDirectProjectFile(new Blob(["updated"]), "site.planispan", null);
    expect(saved?.name).toBe("saved.planispan");
    expect(invoke).toHaveBeenCalledWith("pick_save_project_path", {
      suggestedName: "site.planispan",
    });
    expect(invoke).toHaveBeenCalledWith(
      "write_allowed_file",
      expect.any(Uint8Array),
      expect.objectContaining({
        headers: { "x-file-path": encodeURIComponent("/plans/saved.planispan") },
      }),
    );

    const onProject = vi.fn();
    const onPdf = vi.fn();
    expect(installLaunchQueueConsumer(onProject, onPdf)).toBe(true);
    await vi.waitFor(() => expect(onPdf).toHaveBeenCalledOnce());
    expect(onPdf.mock.calls[0]?.[0]?.name).toBe("launched.pdf");
  });
});
