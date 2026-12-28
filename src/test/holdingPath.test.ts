/**
 * Tests for holding-source resolution.
 *
 * WHY this exists: release_queue.file_path stores an ABSOLUTE path, e.g.
 * "C:\Users\Jane Doe\AppData\Roaming\the-bridge\holding\TTA_20260730.wav".
 * There are 1,178 such rows in the production database. Move the app to a
 * machine with a different Windows account and every one of those paths points
 * somewhere that does not exist, so each pending release fails with "Source
 * file not found" even though the file is sitting in the new holding folder
 * under the same name.
 *
 * Falling back to <currentHoldingDir>/<basename> makes the queue survive a
 * machine move without rewriting a single database row.
 */
import { describe, it, expect } from "vitest";
import { resolveHoldingSource } from "../main/engine/holdingPath";

const HOLDING = "C:\\Users\\airchain\\AppData\\Roaming\\the-bridge\\holding";
const STORED =
  "C:\\Users\\Jane Doe\\AppData\\Roaming\\the-bridge\\holding\\TTA_20260730.wav";

/** Existence check backed by an explicit allow-list. */
const existsIn = (present: string[]) => (p: string) => present.includes(p);

describe("resolveHoldingSource", () => {
  it("prefers the stored path when it still exists", () => {
    // Same machine, nothing moved — must not second-guess the stored value.
    expect(resolveHoldingSource(STORED, HOLDING, existsIn([STORED]))).toBe(STORED);
  });

  it("falls back to the current holding dir when the stored path is gone", () => {
    const migrated = `${HOLDING}\\TTA_20260730.wav`;
    expect(resolveHoldingSource(STORED, HOLDING, existsIn([migrated]))).toBe(migrated);
  });

  it("returns null when the file is in neither place", () => {
    // A genuinely missing file must still surface as an error, not be silently
    // released from a path that does not exist.
    expect(resolveHoldingSource(STORED, HOLDING, existsIn([]))).toBeNull();
  });

  it("does not fall back when the stored path is already in the holding dir", () => {
    // Same directory, file simply absent — the fallback would resolve to the
    // identical path, so the answer must be null rather than a false positive.
    const inHolding = `${HOLDING}\\TTA_20260730.wav`;
    expect(resolveHoldingSource(inHolding, HOLDING, existsIn([]))).toBeNull();
  });

  it("handles forward-slash stored paths", () => {
    const stored = "C:/Users/Old User/AppData/Roaming/the-bridge/holding/SHOW.wav";
    const migrated = `${HOLDING}\\SHOW.wav`;
    expect(resolveHoldingSource(stored, HOLDING, existsIn([migrated]))).toBe(migrated);
  });

  it("returns null for an empty stored path rather than resolving the directory", () => {
    // Guards against a corrupt row turning into a release of the folder itself.
    expect(resolveHoldingSource("", HOLDING, () => true)).toBeNull();
  });

  it("tolerates a trailing separator on the holding directory", () => {
    const migrated = `${HOLDING}\\SHOW.wav`;
    expect(resolveHoldingSource("D:\\gone\\SHOW.wav", `${HOLDING}\\`, existsIn([migrated]))).toBe(
      migrated
    );
  });
});
