/**
 * Removing a waiting promo, replacing one that is run again, and what the
 * release timer does when either happens just before a release.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import type Database from "better-sqlite3";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { setupTestDb, teardownTestDb, canUseBetterSqlite3 } from "./helpers/dbSetup";

const h = vi.hoisted(() => ({ db: null as unknown, userData: "", exportDir: "" }));
vi.mock("electron", () => ({ app: { getPath: () => h.userData } }));
vi.mock("../main/database/connection", () => ({ getConnection: () => h.db }));
vi.mock("../main/utils/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock("../main/services/emailService", () => ({ getEmailService: () => ({}) }));
vi.mock("../main/database/repositories/profileRepo", () => ({
  getProfileById: () => ({ id: 1, name: "Show", export: { path: h.exportDir }, metadata: {}, promo: {} }),
}));

import { removeUnreleasedPromo } from "../main/database/repositories/releaseQueueRepo";
import { deleteHeldFiles } from "../main/services/heldFileCleanup";
import { ReleaseScheduler } from "../main/engine/release-scheduler";

const describeDb = canUseBetterSqlite3 ? describe : describe.skip;

let root: string;
let holding: string;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "promo-removal-"));
  h.userData = root;
  h.exportDir = path.join(root, "export");
  holding = path.join(root, "holding");
  fs.mkdirSync(holding);
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

const held = (name: string): string => {
  const file = path.join(holding, name);
  fs.writeFileSync(file, name);
  return file;
};

describe("deleteHeldFiles", () => {
  it("deletes files in the holding folder and ignores ones already gone", () => {
    const mix = held("p.wav");
    expect(deleteHeldFiles([mix, path.join(holding, "gone.wav")], holding)).toEqual([]);
    expect(fs.existsSync(mix)).toBe(false);
  });

  it("never deletes a file outside the holding folder", () => {
    // A sibling whose name starts the same must not count as inside.
    const sibling = path.join(root, "holding2");
    fs.mkdirSync(sibling);
    const outside = path.join(sibling, "source.wav");
    fs.writeFileSync(outside, "x");
    deleteHeldFiles([outside], holding);
    expect(fs.existsSync(outside)).toBe(true);
  });

  it("finds a file whose stored path names another computer's account", () => {
    const mix = held("moved.wav");
    deleteHeldFiles(["C:\\Users\\OldAccount\\AppData\\Roaming\\the-bridge\\holding\\moved.wav"], holding);
    expect(fs.existsSync(mix)).toBe(false);
  });
});

describeDb("waiting promos in the queue", () => {
  let db: Database.Database;
  const past = "2026-01-01T00:00:00.000Z";

  const insert = (o: { file: string; original?: string; state?: string | null; status?: string; isPromo?: number; review?: number }) =>
    Number(
      db
        .prepare(
          `INSERT INTO release_queue (profile_id, file_path, tagged_file_path, original_file_path, parsed_airdate,
             release_time, status, is_promo, tagging_state, tag_review_id, created_at)
           VALUES (1, ?, ?, ?, '2026-12-20', ?, ?, ?, ?, ?, ?)`
        )
        .run(o.file, o.file, o.original ?? null, past, o.status ?? "pending", o.isPromo ?? 1,
          o.state === undefined ? "awaiting_verification" : o.state, o.review ?? null, past).lastInsertRowid
    );
  const review = (outcome = "pending") =>
    Number(
      db
        .prepare(
          `INSERT INTO promo_tag_reviews (profile_id, filename, verdict, outcome, cue_source, review_json)
           VALUES (1, 'p.wav', 'flag', ?, 'auto', '{}')`
        )
        .run(outcome).lastInsertRowid
    );
  const outcomeOf = (id: number) =>
    (db.prepare("SELECT outcome FROM promo_tag_reviews WHERE id = ?").get(id) as { outcome: string }).outcome;
  const row = (id: number) =>
    db.prepare("SELECT * FROM release_queue WHERE id = ?").get(id) as Record<string, unknown> | undefined;

  beforeEach(async () => {
    db = await setupTestDb();
    h.db = db;
    db.prepare("INSERT INTO profiles (id, name, active, config_json) VALUES (1, 'Show', 1, '{}')").run();
  });
  afterEach(async () => {
    await teardownTestDb(db);
  });

  it.each(["awaiting_verification", "manual_pending", "approved"])("removes an unreleased promo (%s)", (state) => {
    const reviewId = review();
    const id = insert({ file: "C:/h/p.wav", original: "C:/h/p.original.wav", state, review: reviewId });

    const removed = removeUnreleasedPromo(db, id);

    expect(removed).toEqual({ id, profileId: 1, filename: "p.wav", files: ["C:/h/p.wav", "C:/h/p.original.wav"] });
    expect(row(id)).toBeUndefined();
    expect(outcomeOf(reviewId)).toBe("removed");
  });

  it("refuses a released promo and a main show, and changes nothing", () => {
    const released = insert({ file: "a.wav", status: "released", state: "approved" });
    const main = insert({ file: "b.wav", isPromo: 0, state: null });
    expect(removeUnreleasedPromo(db, released)).toBeNull();
    expect(removeUnreleasedPromo(db, main)).toBeNull();
    expect(row(released)).toBeDefined();
    expect(row(main)).toBeDefined();
  });

  it("a newer copy replaces the waiting one and leaves no untagged copy behind", async () => {
    const mix = held("p.wav");
    const original = held("p.original.wav");
    const reviewId = review();
    const id = insert({ file: mix, original, review: reviewId });

    // The new run passed by itself: same held name, no untagged copy kept.
    const newId = await ReleaseScheduler.addToQueue(1, mix, "2026-12-20", past, {
      replaceExisting: true, isPromo: true, taggingState: "approved", taggedFilePath: mix, originalFilePath: mix,
    });

    expect(newId).toBe(id);
    expect(fs.existsSync(mix)).toBe(true);
    expect(fs.existsSync(original)).toBe(false);
    expect(outcomeOf(reviewId)).toBe("replaced");
  });

  it("keeps the untagged copy when the new run overwrote it with its own", async () => {
    const mix = held("p.wav");
    const original = held("p.original.wav");
    insert({ file: mix, original });
    await ReleaseScheduler.addToQueue(1, mix, "2026-12-20", past, {
      replaceExisting: true, isPromo: true, taggingState: "awaiting_verification", taggedFilePath: mix, originalFilePath: original,
    });
    expect(fs.existsSync(original)).toBe(true);
  });

  describe("release timer", () => {
    /** Runs one tick; `during` happens after the due list is read, before any release. */
    const tick = async (during: () => void) => {
      const s = new ReleaseScheduler() as unknown as { checkAndReleasePending(): Promise<void> };
      const running = s.checkAndReleasePending();
      during();
      await running;
    };

    it("releases an approved promo that is left alone", async () => {
      const mix = held("ok.wav");
      const id = insert({ file: mix, state: "approved" });
      await tick(() => {});
      expect(row(id)?.status).toBe("released");
      expect(fs.existsSync(path.join(h.exportDir, "ok.wav"))).toBe(true);
    });

    it("does not release a promo removed in that moment", async () => {
      const mix = held("gone.wav");
      const id = insert({ file: mix, state: "approved" });
      await tick(() => { removeUnreleasedPromo(db, id); });
      expect(fs.existsSync(path.join(h.exportDir, "gone.wav"))).toBe(false);
    });

    it("does not release a newer copy that is waiting for the operator", async () => {
      const mix = held("again.wav");
      const id = insert({ file: mix, state: "approved" });
      await tick(() => {
        db.prepare("UPDATE release_queue SET tagging_state = 'awaiting_verification' WHERE id = ?").run(id);
      });
      expect(row(id)?.status).toBe("pending");
      expect(fs.existsSync(mix)).toBe(true);
    });
  });
});
