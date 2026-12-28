/**
 * Tests that a show whose watch folder is missing is picked up once the folder
 * appears, instead of staying unwatched until the app is restarted.
 *
 * WHY this matters: on an always-on machine the app starts at login, often
 * before the network share is reachable. A show whose folder was missing at
 * that moment used to be silently left unwatched.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MISSING_PATH_RETRY_MS, WatcherManager } from "../main/engine/watcher";
import type { IShowProfile } from "../shared/types";

/** The least a folder-watch show needs for the watcher to accept it. */
const folderShow = (watchPath: string): IShowProfile =>
  ({
    id: 7,
    name: "Test Show",
    source: { type: "folder", path: watchPath, filePattern: "^.*\.wav$", processExisting: false },
  }) as unknown as IShowProfile;

describe("watch folder that is not there yet", () => {
  let root: string;
  let manager: WatcherManager;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "airchain-watch-"));
    manager = new WatcherManager();
    vi.useFakeTimers();
    // The missing-folder messages are expected here; keep the test output clean.
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
  });

  afterEach(() => {
    manager.stopAll();
    vi.useRealTimers();
    vi.restoreAllMocks();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("keeps looking and starts watching when the folder appears", () => {
    const missing = path.join(root, "share");
    manager.startWatching(folderShow(missing), () => {});
    expect(manager.isWatching(7)).toBe(false);
    expect(manager.isWaitingForPath(7)).toBe(true);

    // Still missing after one look: it must keep waiting, not give up.
    vi.advanceTimersByTime(MISSING_PATH_RETRY_MS);
    expect(manager.isWatching(7)).toBe(false);
    expect(manager.isWaitingForPath(7)).toBe(true);

    fs.mkdirSync(missing);
    vi.advanceTimersByTime(MISSING_PATH_RETRY_MS);
    expect(manager.isWatching(7)).toBe(true);
    expect(manager.isWaitingForPath(7)).toBe(false);
  });

  it("stops looking when the show is stopped", () => {
    const missing = path.join(root, "share");
    manager.startWatching(folderShow(missing), () => {});
    manager.stopWatching(7);
    expect(manager.isWaitingForPath(7)).toBe(false);

    // The folder turning up later must not bring a stopped show back.
    fs.mkdirSync(missing);
    vi.advanceTimersByTime(MISSING_PATH_RETRY_MS * 2);
    expect(manager.isWatching(7)).toBe(false);
  });
});
