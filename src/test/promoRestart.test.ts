/**
 * "Start over": finding the one source file and running only that.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { createMockProfile } from "./helpers/testUtils";
import type { IShowProfile } from "../shared/types";

const m = vi.hoisted(() => ({ profile: null as unknown, history: [] as string[], deleted: [] as string[] }));
vi.mock("electron", () => ({ app: { getPath: () => "." } }));
vi.mock("../main/database/repositories/profileRepo", () => ({
  getProfileById: () => m.profile,
  getAllProfiles: () => [],
}));
vi.mock("../main/database/repositories/historyRepo", () => ({
  loadHistoryBatch: vi.fn(),
  recordDownload: vi.fn(),
  getPromoHistoryFilenames: () => m.history,
  deletePromoHistoryByFilename: (_id: number, name: string) => m.deleted.push(name),
}));

import { findPromoFilesForAirdate } from "../main/engine/promoRestart";
import { ProfileEngine } from "../main/engine/profile-engine";

const PATTERN = "^Promo_(?<month>\\d{2})(?<day>\\d{2})(?<year>\\d{2})\\.wav$";
const show = (promo: Record<string, unknown>, source: Record<string, unknown> = {}): IShowProfile => {
  const base = createMockProfile({ name: "Show" }) as unknown as IShowProfile;
  return {
    ...base,
    source: { ...base.source, ...source },
    promo: { ...base.promo, enabled: true, filePattern: PATTERN, ...promo },
  } as IShowProfile;
};

describe("findPromoFilesForAirdate", () => {
  it("picks only the file whose name carries that date", () => {
    const names = ["Promo_122026.wav", "Promo_122126.wav", "Show_122026.wav"];
    expect(findPromoFilesForAirdate(names, show({}), "2026-12-20")).toEqual(["Promo_122026.wav"]);
  });
  it("finds nothing without a promo pattern, or with a broken one", () => {
    expect(findPromoFilesForAirdate(["a.wav"], show({ filePattern: "" }), "2026-12-20")).toEqual([]);
    expect(findPromoFilesForAirdate(["a.wav"], show({ filePattern: "(" }), "2026-12-20")).toEqual([]);
  });
});

describe("ProfileEngine.restartPromo", () => {
  let dir: string;
  // Only restartPromo runs; the collaborators it calls are stood in for.
  const makeEngine = () => {
    const engine = Object.create(ProfileEngine.prototype) as ProfileEngine & Record<string, ReturnType<typeof vi.fn>>;
    engine.handleLocalPromoDetected = vi.fn();
    (engine as unknown as { triggerPoll: unknown }).triggerPoll = vi.fn().mockResolvedValue(undefined);
    return engine;
  };

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "promo-restart-"));
    m.history = [];
    m.deleted = [];
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("runs only that date's file from the promo folder, even when its date has passed", async () => {
    fs.writeFileSync(path.join(dir, "Promo_010226.wav"), "x");
    fs.writeFileSync(path.join(dir, "Promo_010326.wav"), "x");
    m.profile = show({ localPath: dir });
    const engine = makeEngine();

    await expect(engine.restartPromo(1, "2026-01-02")).resolves.toEqual({ from: "folder", filename: "Promo_010226.wav" });
    expect(engine.handleLocalPromoDetected).toHaveBeenCalledTimes(1);
    expect(engine.handleLocalPromoDetected.mock.calls[0][0]).toBe(path.join(dir, "Promo_010226.wav"));
  });

  it("says so when the source file or the folder is gone, and runs nothing", async () => {
    const engine = makeEngine();
    m.profile = show({ localPath: dir });
    await expect(engine.restartPromo(1, "2026-01-02")).rejects.toThrow(/No promo file for 2026-01-02/);
    m.profile = show({ localPath: path.join(dir, "missing") });
    await expect(engine.restartPromo(1, "2026-01-02")).rejects.toThrow(/cannot be reached/);
    expect(engine.handleLocalPromoDetected).not.toHaveBeenCalled();
  });

  it("forgets only that download for a server show, then polls", async () => {
    m.profile = show({ localPath: "", remotePath: "/promos" }, { type: "ftp" });
    m.history = ["Promo_122099.wav", "Promo_122199.wav"];
    const engine = makeEngine();
    await expect(engine.restartPromo(1, "2099-12-20")).resolves.toEqual({ from: "server", filename: "Promo_122099.wav" });
    expect(m.deleted).toEqual(["Promo_122099.wav"]);
    expect(engine.triggerPoll).toHaveBeenCalledWith(1);
  });

  it("leaves the download record alone when the server copy would not be fetched", async () => {
    m.profile = show({ localPath: "", remotePath: "/promos" }, { type: "ftp" });
    m.history = ["Promo_010226.wav"];
    await expect(makeEngine().restartPromo(1, "2026-01-02")).rejects.toThrow(/air date has passed/);
    expect(m.deleted).toEqual([]);
  });
});
