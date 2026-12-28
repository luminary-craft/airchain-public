/**
 * A watch folder means that folder, not the folders inside it.
 *
 * WHY this matters: the station keeps hand-tagged promos in a subfolder of the
 * folder Airchain watches, under the show's usual filenames. Airchain picked
 * those up as new promos, tagged them a second time and queued them, and at
 * every restart one of the two copies looked new again.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WatcherManager, isDirectlyInFolder } from "../main/engine/watcher";
import type { IShowProfile } from "../shared/types";

describe("isDirectlyInFolder", () => {
  it("accepts a file in the folder itself", () => {
    expect(isDirectlyInFolder("C:\\Audio\\INBOX", "C:\\Audio\\INBOX\\Promo_121826.wav")).toBe(true);
    expect(isDirectlyInFolder("C:\\Audio\\INBOX\\", "C:\\Audio\\INBOX\\Promo_121826.wav")).toBe(true);
  });

  it("rejects a file in a subfolder, however deep", () => {
    expect(isDirectlyInFolder("C:\\Audio\\INBOX", "C:\\Audio\\INBOX\\Tagged Promos\\Promo_121826.wav")).toBe(false);
    expect(isDirectlyInFolder("C:\\Audio\\INBOX", "C:\\Audio\\INBOX\\a\\b\\Promo.wav")).toBe(false);
  });

  it("rejects the folder itself, a sibling folder and another drive", () => {
    expect(isDirectlyInFolder("C:\\Audio\\INBOX", "C:\\Audio\\INBOX")).toBe(false);
    expect(isDirectlyInFolder("C:\\Audio\\INBOX", "C:\\Audio\\INBOX2\\Promo.wav")).toBe(false);
    expect(isDirectlyInFolder("C:\\Audio\\INBOX", "D:\\Audio\\INBOX\\Promo.wav")).toBe(false);
  });

  it.runIf(process.platform === "win32")("works for network paths, whatever the letter case", () => {
    const share = "\\\\SERVER\\Audio\\INBOX";
    expect(isDirectlyInFolder(share, "\\\\server\\audio\\inbox\\Promo.wav")).toBe(true);
    expect(isDirectlyInFolder(share, "\\\\SERVER\\Audio\\INBOX\\Tagged Promos\\Promo.wav")).toBe(false);
  });

  it("rejects missing input", () => {
    expect(isDirectlyInFolder("", "C:\\Audio\\INBOX\\Promo.wav")).toBe(false);
    expect(isDirectlyInFolder("C:\\Audio\\INBOX", "")).toBe(false);
  });
});

describe("watching a folder that has subfolders", () => {
  let root: string;
  let manager: WatcherManager;

  /** A show whose programs and promos both arrive in the same folder. */
  const show = (watchPath: string): IShowProfile =>
    ({
      id: 9,
      name: "Test Show",
      source: {
        type: "folder",
        path: watchPath,
        filePattern: "^Show_\\d{6}\\.wav$",
        dateFilter: "all",
      },
      promo: { enabled: true, localPath: watchPath, filePattern: "^ShowPromo_\\d{6}\\.wav$" },
    }) as unknown as IShowProfile;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "airchain-subfolders-"));
    manager = new WatcherManager();
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    manager.stopAll();
    vi.restoreAllMocks();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("picks up files in the folder and leaves the subfolder's copies alone", async () => {
    const aside = path.join(root, "Tagged Promos");
    fs.mkdirSync(aside);
    for (const dir of [root, aside]) {
      fs.writeFileSync(path.join(dir, "Show_121826.wav"), "program");
      fs.writeFileSync(path.join(dir, "ShowPromo_121826.wav"), "promo");
    }

    const programs: string[] = [];
    const promos: string[] = [];
    manager.startWatching(
      show(root),
      (file) => programs.push(file),
      { processExisting: true, stabilityThreshold: 100, pollInterval: 25 },
      undefined,
      undefined,
      (file) => promos.push(file)
    );

    // Both copies exist before watching starts, so anything the watcher is
    // going to report arrives in its first pass. Wait for the two real files,
    // then a little longer so a wrongly reported subfolder copy would show up.
    await vi.waitFor(() => expect(programs.length + promos.length).toBeGreaterThanOrEqual(2), {
      timeout: 8000,
      interval: 50,
    });
    await new Promise((resolve) => setTimeout(resolve, 600));

    expect(programs).toEqual([path.join(root, "Show_121826.wav")]);
    expect(promos).toEqual([path.join(root, "ShowPromo_121826.wav")]);
  }, 15_000);
});
