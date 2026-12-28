/**
 * Release Scheduler - Background service for Hold & Release system
 * 
 * Checks every minute for files that need to be released from the holding
 * directory to the automation watchfolder based on their scheduled release time.
 * 
 * How it works:
 * 1. Timer runs every minute
 * 2. Queries release_queue for pending items with release_time <= now
 * 3. Moves files from holding directory to final destination
 * 4. Updates database status to "released"
 * 
 * This enables:
 * - Shows downloaded days ahead
 * - Processed early (less load at airtime)
 * - Released exactly when needed
 */

import fs from "fs";
import path from "path";
import { app } from "electron";
import { getConnection } from "../database/connection";
import { logger } from "../utils/logger";
import { getEmailService } from "../services/emailService";
import { applyTemplate } from "./fileTokenUtils";
import { resolveHoldingSource } from "./holdingPath";
import type { IReleaseQueueItem, IShowProfile } from "../../shared/types";
import { getDayEntry, calculateQueueReleaseDate } from "../../shared/scheduleUtils";

interface AppSettings {
    [key: string]: unknown;
}

/** The parts of a queued row needed to replace it and clean up its files. */
interface ReplaceableRow {
    id: number;
    file_path: string;
    tagged_file_path: string | null;
    original_file_path: string | null;
    tag_review_id: number | null;
}

interface ReleaseQueueRow {
    id: number;
    profile_id: number;
    file_path: string;
    parsed_airdate: string | null;
    release_time: string;
    status: string;
    created_at: string;
    released_at: string | null;
    error_message: string | null;
    is_promo: number;
    original_file_path: string | null;
}

/**
 * Convert DB row (snake_case) into domain model (camelCase).
 *
 * WHY: better-sqlite3 returns column names exactly as stored in SQLite. The scheduler
 * uses camelCase shared types, so we must map to avoid missing fields.
 */
const rowToReleaseQueueItem = (row: ReleaseQueueRow): IReleaseQueueItem => ({
    id: row.id,
    profileId: row.profile_id,
    filePath: row.file_path,
    parsedAirdate: row.parsed_airdate,
    releaseTime: row.release_time,
    status: row.status as IReleaseQueueItem["status"],
    createdAt: row.created_at,
    releasedAt: row.released_at,
    errorMessage: row.error_message,
    isPromo: Boolean(row.is_promo),
    originalFilePath: row.original_file_path,
});

export class ReleaseScheduler {
    private intervalId: NodeJS.Timeout | null = null;
    private isRunning = false;
    private readonly checkIntervalMs = 60000; // 1 minute

    // Counters drive periodic sub-tasks without needing extra setInterval timers.
    // Each tick = 1 minute; tasks run when their counter hits the threshold.
    private missedDeadlineCheckCounter = 0; // fires every 5 min
    private holdingAuditCheckCounter = 0;   // fires every 60 min (1 hour)

    /**
     * Start the release scheduler
     */
    start(): void {
        if (this.isRunning) {
            logger.warn("[ReleaseScheduler] Already running");
            return;
        }

        logger.info("[ReleaseScheduler] Starting release scheduler");
        this.isRunning = true;

        // Run immediately on start
        this.checkAndReleasePending().catch(err => {
            logger.error("[ReleaseScheduler] Error in initial check:", err);
        });

        // Audit holding directory at startup so orphans from the previous session
        // are surfaced in logs immediately rather than waiting up to an hour.
        this.auditHoldingDirectory().catch(err => {
            logger.error("[ReleaseScheduler] Error in initial holding directory audit:", err);
        });

        // Then check every minute
        this.intervalId = setInterval(() => {
            this.checkAndReleasePending().catch(err => {
                logger.error("[ReleaseScheduler] Error in scheduled check:", err);
            });

            // Check for missed deadlines every 5 minutes.
            // WHY counter: avoids spinning up a second setInterval timer; everything
            // runs on the same 1-minute heartbeat which is easier to reason about.
            this.missedDeadlineCheckCounter++;
            if (this.missedDeadlineCheckCounter >= 5) {
                this.missedDeadlineCheckCounter = 0;
                this.checkMissedDeadlines().catch(err => {
                    logger.error("[ReleaseScheduler] Error checking missed deadlines:", err);
                });
            }

            // Audit holding directory every 60 minutes (60 × 1-min ticks).
            // WHY hourly: orphaned files accumulate slowly (only on crashes/cancels);
            // a frequent scan would be noisy without providing value.
            this.holdingAuditCheckCounter++;
            if (this.holdingAuditCheckCounter >= 60) {
                this.holdingAuditCheckCounter = 0;
                this.auditHoldingDirectory().catch(err => {
                    logger.error("[ReleaseScheduler] Error in holding directory audit:", err);
                });
            }
        }, this.checkIntervalMs);

        logger.info("[ReleaseScheduler] Started successfully");
    }

    /**
     * Stop the release scheduler
     */
    stop(): void {
        if (!this.isRunning) {
            return;
        }

        logger.info("[ReleaseScheduler] Stopping release scheduler");

        if (this.intervalId) {
            clearInterval(this.intervalId);
            this.intervalId = null;
        }

        this.isRunning = false;
        logger.info("[ReleaseScheduler] Stopped");
    }

    /**
     * Check for pending releases and process them
     */
    private async checkAndReleasePending(): Promise<void> {
        const db = getConnection();
        const now = new Date().toISOString();

        try {
            // Get all pending releases where release_time <= now
            const pending = db
                .prepare(`
          SELECT * FROM release_queue
          WHERE status = 'pending'
          AND release_time <= ?
          AND (
            is_promo = 0
            OR tagging_state IS NULL
            OR tagging_state = 'approved'
          )
          ORDER BY release_time ASC
        `)
                .all(now) as ReleaseQueueRow[];

            const pendingItems = pending.map(rowToReleaseQueueItem);

            if (pendingItems.length === 0) {
                return;
            }

            logger.info(`[ReleaseScheduler] Found ${pendingItems.length} file(s) ready for release`);

            for (const item of pendingItems) {
                await this.releaseFile(item);
            }
        } catch (error) {
            logger.error("[ReleaseScheduler] Error checking pending releases:", error);
        }
    }

    /**
     * Check for missed delivery deadlines and send email notifications.
     *
     * For each active profile with a schedule:
     * - Derive the alert deadline from the release config (same timing as the actual delivery)
     * - If we're past that deadline, check if we have a file queued for today
     * - If not, send a missed deadline alert
     *
     * OPTIMIZATION (N+1 → 1 query):
     * Previously, each active profile issued its own `SELECT 1 FROM release_queue WHERE profile_id = ?`
     * DB call.  When many scheduled profiles are active, that produced N sequential queries before any
     * email could be sent.
     *
     * Now we issue a single `SELECT DISTINCT profile_id FROM release_queue` up front and load the
     * result into a Set<number>.  Per-profile checks are then O(1) `Set.has()` lookups.
     */
    private async checkMissedDeadlines(): Promise<void> {
        const { getAllProfiles } = await import("../database/repositories/profileRepo");
        const db = getConnection();
        const now = new Date();
        const todayDate = now.toISOString().split("T")[0]; // YYYY-MM-DD

        try {
            const profiles = getAllProfiles().filter(p =>
                p.active && p.schedule?.enabled
            );

            if (profiles.length === 0) return;

            // ── Batch DB query ────────────────────────────────────────────────────────
            // Fetch all profile IDs that already have a show queued for today in one
            // round-trip.  The `OR parsed_airdate LIKE` branch handles timestamps that
            // were stored as full ISO strings (e.g. "2026-02-24T06:00:00.000Z") in
            // addition to date-only strings ("2026-02-24").
            const profilesWithShowToday = new Set<number>(
                (db.prepare(`
                    SELECT DISTINCT profile_id
                    FROM release_queue
                    WHERE (
                        parsed_airdate = ?
                        OR parsed_airdate LIKE ?
                    )
                    AND status IN ('pending', 'scheduled', 'released', 'confirmed', 'processed')
                `)
                .all(todayDate, `${todayDate}%`) as Array<{ profile_id: number }>)
                .map(row => row.profile_id)
            );
            // ─────────────────────────────────────────────────────────────────────────

            for (const profile of profiles) {
                const schedule = profile.schedule;
                if (!schedule?.daySchedule) continue;

                const releaseConfig = profile.source?.release;

                // Queue strategy: no missed deadline alerts — file releases after airing
                if (releaseConfig?.strategy === "queue") {
                    continue;
                }

                // Check if today is a scheduled day using daySchedule map
                const currentDayOfWeek = now.getDay();
                const dayEntry = getDayEntry(schedule.daySchedule, currentDayOfWeek);
                if (!dayEntry) {
                    continue;
                }

                // Derive alert deadline from release config and day-specific times
                const [hours, minutes] = dayEntry.airtime.split(":").map(Number);
                const airtimeToday = new Date(now);
                airtimeToday.setHours(hours, minutes, 0, 0);

                let deadline: Date;

                if (releaseConfig?.strategy === "custom" && dayEntry.releaseTime) {
                    // Custom strategy: alert when past the per-day release time
                    const [ch, cm] = dayEntry.releaseTime.split(":").map(Number);
                    deadline = new Date(now);
                    deadline.setHours(isNaN(ch) ? 6 : ch, isNaN(cm) ? 0 : cm, 0, 0);
                } else {
                    // "before" strategy (or no release config): alert N hours before airtime
                    const hoursBefore = releaseConfig?.hoursBefore ?? 6;
                    deadline = new Date(airtimeToday);
                    deadline.setHours(deadline.getHours() - hoursBefore);
                }

                // If we haven't passed the deadline yet, skip
                if (now < deadline) {
                    continue;
                }

                // O(1) Set lookup
                if (!profilesWithShowToday.has(profile.id)) {
                    const emailService = getEmailService();
                    await emailService.sendMissedDeadlineAlert(profile, todayDate, deadline);
                }
            }
        } catch (error) {
            logger.error("[ReleaseScheduler] Error checking missed deadlines:", error);
        }
    }

    /**
     * Release a single file from holding to automation folder
     */
    private async releaseFile(item: IReleaseQueueItem): Promise<void> {
        const { getProfileById } = await import("../database/repositories/profileRepo");
        const db = getConnection();

        // The operator can remove or restart a promo between this tick's query
        // and its turn in the loop. Releasing from the stale copy would send a
        // removed promo to air, or mark its replacement as failed. Everything
        // below is synchronous, so checking once here is enough.
        const current = db
            .prepare("SELECT status, file_path, tagging_state, is_promo FROM release_queue WHERE id = ?")
            .get(item.id) as
            | { status: string; file_path: string; tagging_state: string | null; is_promo: number }
            | undefined;
        const heldForOperator =
            current?.is_promo === 1 && current.tagging_state !== null && current.tagging_state !== "approved";
        if (!current || current.status !== "pending" || current.file_path !== item.filePath || heldForOperator) {
            logger.info(`[ReleaseScheduler] Skipping item ${item.id}: it was removed or changed before its release`);
            return;
        }

        try {
            // Get profile to know destination
            const profile = getProfileById(item.profileId);

            if (!profile) {
                throw new Error(`Profile ${item.profileId} not found`);
            }

            // WHY isPromo check: promos use promo.exportOverride.path and
            // promo.releaseFilename instead of the main show's export path and
            // releaseTemplate. Without this, the promo overwrites the main show file.
            const isPromo = Boolean(item.isPromo);
            const destPath = isPromo && profile.promo?.exportOverride?.path
                ? profile.promo.exportOverride.path
                : profile.export?.path;

            if (!destPath) {
                throw new Error("No destination path configured in profile");
            }

            // Resolve the source file, tolerating a queue inherited from another
            // machine or Windows account.
            //
            // WHY: file_path is absolute and embeds the account that processed the
            // file. After a machine move every pending row points at the old
            // profile directory, even though the file is present in this
            // machine's holding folder under the same name. See holdingPath.ts.
            const sourcePath = resolveHoldingSource(
                item.filePath,
                ReleaseScheduler.getHoldingDirectory(),
                (candidate) => fs.existsSync(candidate)
            );

            if (!sourcePath) {
                throw new Error(`Source file not found: ${item.filePath}`);
            }

            if (sourcePath !== item.filePath) {
                logger.warn(
                    `[ReleaseScheduler] Stored path missing, using holding fallback: ${sourcePath} (was ${item.filePath})`
                );
            }

            // Ensure destination directory exists
            if (!fs.existsSync(destPath)) {
                fs.mkdirSync(destPath, { recursive: true });
            }

            // Determine final filename
            let filename = path.basename(sourcePath);

            // For promos, use promo.releaseFilename; for main files, use releaseTemplate.
            const releaseTemplate = isPromo
                ? profile.promo?.releaseFilename
                : profile.metadata.renaming?.releaseTemplate;

            if (releaseTemplate) {
                const ext = path.extname(sourcePath);

                // Build a token map from what is available at release time.
                //
                // WHY we don't call buildTokenMap() here: that helper expects a fresh
                // regex match against a source filename, but at release time we're moving
                // a file that was already renamed and placed in the holding directory.
                // The original filename is gone; only the parsed_airdate from the DB row
                // and the static profile fields remain.
                const tokens: Record<string, string> = {
                    // The profile name is always set, so a blank show name never yields a nameless file.
                    showName:   profile.showName   || profile.name || "",
                    showPrefix: profile.showPrefix || "",
                };

                // Inject date tokens from the DB-stored parsed_airdate (YYYY-MM-DD or ISO).
                //
                // WHY dayOfWeek here (mirrors buildTokenMap): release templates like
                // "AIORPr-{dayOfWeek}.wav" were leaving {dayOfWeek} literal because only
                // year/month/day were populated. Computing it here keeps the scheduler's
                // token set consistent with the main token map used during processing.
                if (item.parsedAirdate) {
                    const [y, m, d] = item.parsedAirdate.split("T")[0].split("-");
                    if (y && m && d) {
                        tokens.year  = y;
                        tokens.month = m;
                        tokens.day   = d;

                        const dateObj = new Date(Number(y), Number(m) - 1, Number(d));
                        if (!Number.isNaN(dateObj.getTime())) {
                            tokens.dayOfWeek      = dateObj.toLocaleDateString("en-US", { weekday: "long" });
                            tokens.dayOfWeekShort = dateObj.toLocaleDateString("en-US", { weekday: "short" });
                        }
                    }
                }

                // Delegate all {token} substitution to the shared utility so every
                // template-expansion path in the app stays consistent.
                const newName = applyTemplate(releaseTemplate, tokens);

                // Append extension if the template didn't include it
                filename = newName.endsWith(ext) ? newName : `${newName}${ext}`;
            }

            // Move file to destination
            const finalPath = path.join(destPath, filename);

            logger.info(`[ReleaseScheduler] Releasing file: ${filename}`);
            logger.info(`[ReleaseScheduler]   From: ${sourcePath}`);
            logger.info(`[ReleaseScheduler]   To: ${finalPath}`);

            // Move the file.
            // WHY try/catch EXDEV: renameSync fails across different drives.
            try {
                fs.renameSync(sourcePath, finalPath);
            } catch (moveErr: any) {
                if (moveErr.code === "EXDEV") {
                    fs.copyFileSync(sourcePath, finalPath);
                    fs.unlinkSync(sourcePath);
                } else {
                    throw moveErr;
                }
            }

            // Clean up the pre-tag `.original.wav` sidecar in holding.
            // WHY: when a promo is tagged and released, the stashed pre-mix backup
            // used for the reject-to-manual-tag flow is no longer needed. Without
            // this cleanup the sidecars accumulate in holding and get flagged as
            // orphans on the next audit. Best-effort: don't fail the release if
            // the sidecar is already gone or locked.
            if (
                item.originalFilePath &&
                item.originalFilePath !== item.filePath &&
                fs.existsSync(item.originalFilePath)
            ) {
                try {
                    fs.unlinkSync(item.originalFilePath);
                    logger.info(
                        `[ReleaseScheduler]   Cleaned sidecar: ${path.basename(item.originalFilePath)}`
                    );
                } catch (sidecarErr) {
                    logger.warn(
                        `[ReleaseScheduler]   Could not remove sidecar ${item.originalFilePath}:`,
                        sidecarErr instanceof Error ? sidecarErr.message : String(sidecarErr)
                    );
                }
            }

            // Update database status and clear the sidecar pointer so the row
            // no longer references a path that may have just been deleted.
            db.prepare(`
        UPDATE release_queue
        SET status = 'released',
            released_at = ?,
            original_file_path = NULL
        WHERE id = ?
      `).run(new Date().toISOString(), item.id);

            logger.info(`[ReleaseScheduler] Successfully released file: ${filename}`);
        } catch (error) {
            const errorMsg = error instanceof Error ? error.message : String(error);
            logger.error(`[ReleaseScheduler] Failed to release file ${item.id}:`, errorMsg);

            // Update database with error
            db.prepare(`
        UPDATE release_queue 
        SET status = 'error', 
            error_message = ? 
        WHERE id = ?
      `).run(errorMsg, item.id);
        }
    }

    /**
     * Audit the holding directory for orphaned files.
     *
     * Orphaned files are files that exist in the holding directory but have no
     * corresponding ACTIVE entry in the release_queue (e.g. the entry was cancelled,
     * errored out, or the DB row was deleted while the file remained on disk).
     *
     * WHY this matters: Rewrite-mode profiles accumulate stale files if:
     *   - A replaceExisting file delete fails (cleanup error)
     *   - The app was force-quit between deleting the old holding file and updating the DB
     *   - A queue entry is cancelled from the UI without cleaning up its file
     *
     * This method only LOGS orphans — it does NOT auto-delete them.
     * WHY no auto-delete: Files may be valuable content the user wants to recover.
     * We prefer to surface the issue and let the user decide.
     *
     * TODO: Expose orphan list in Settings/Dashboard so users can review and purge them.
     *
     * Called:
     *   - Once at scheduler startup (catches orphans from previous session)
     *   - Every 60 minutes thereafter (keeps logs current during long uptime)
     */
    private async auditHoldingDirectory(): Promise<void> {
        const holdingDir = ReleaseScheduler.getHoldingDirectory();
        const db = getConnection();

        try {
            // List all regular files in the holding directory.
            // WHY filter isFile: subdirectories should not be flagged as orphans.
            const holdingFiles = fs.readdirSync(holdingDir).filter(filename => {
                try {
                    return fs.statSync(path.join(holdingDir, filename)).isFile();
                } catch {
                    return false; // Skip unreadable entries
                }
            });

            if (holdingFiles.length === 0) {
                logger.debug("[ReleaseScheduler] Holding audit: directory is empty — nothing to check");
                return;
            }

            // Fetch all file paths currently in an active (pre-release) state in one query.
            // WHY these statuses: 'pending' and 'scheduled' are the only states where
            // the file is expected to still be sitting in the holding directory.
            // 'released' entries have been moved; 'error'/'cancelled' entries may be stale.
            const activeRows = db
                .prepare(
                    `SELECT file_path FROM release_queue WHERE status IN ('pending', 'scheduled')`
                )
                .all() as Array<{ file_path: string }>;

            // Build a Set of basenames from tracked rows.
            // WHY basename only: if the holding directory path changes (e.g. user moves it
            // in Settings), absolute paths in the DB won't match but filenames still will.
            const trackedFilenames = new Set(
                activeRows
                    .filter(r => r.file_path)
                    .map(r => path.basename(r.file_path))
            );

            // Files on disk that have no corresponding active DB row
            const orphans = holdingFiles.filter(f => !trackedFilenames.has(f));

            if (orphans.length === 0) {
                logger.debug(
                    `[ReleaseScheduler] Holding audit: all ${holdingFiles.length} file(s) are actively tracked — no orphans`
                );
                return;
            }

            // Log each orphan with its size so the user can gauge impact
            logger.warn(
                `[ReleaseScheduler] Holding audit: found ${orphans.length} orphaned file(s) in ${holdingDir}`
            );
            for (const orphan of orphans) {
                const fullPath = path.join(holdingDir, orphan);
                let sizeKb = "?";
                try {
                    sizeKb = (fs.statSync(fullPath).size / 1024).toFixed(1);
                } catch {
                    // Size lookup failure is non-critical — skip and move on
                }
                logger.warn(`[ReleaseScheduler]   Orphan: ${orphan} (${sizeKb} KB)`);
            }
            logger.warn(
                "[ReleaseScheduler]   These files have no active release_queue entry and can be safely deleted if no longer needed."
            );
        } catch (error) {
            // WHY catch-all: audit failure is non-critical and must never interrupt normal scheduler operation.
            logger.error("[ReleaseScheduler] Error during holding directory audit:", error);
        }
    }

    /**
     * Get holding directory path (where files wait before release)
     */
    static getHoldingDirectory(): string {
        const defaultDir = path.join(app.getPath("userData"), "holding");
        let holdingDir = defaultDir;

        // WHY: Holding can be overridden for stations who want quick access to files
        // (or who keep holding on a shared / visible folder).
        try {
            const settingsPath = path.join(app.getPath("userData"), "settings.json");
            if (fs.existsSync(settingsPath)) {
                const raw = fs.readFileSync(settingsPath, "utf-8");
                const settings = JSON.parse(raw) as AppSettings;
                const override = settings["holding.dirOverride"];
                if (typeof override === "string" && override.trim().length > 0) {
                    holdingDir = override;
                }
            }
        } catch (error) {
            // WHY: Holding directory resolution must never crash the scheduler.
            logger.warn("[ReleaseScheduler] Failed to read holding.dirOverride from settings:", error);
            holdingDir = defaultDir;
        }

        // Ensure it exists (fallback if override path cannot be created)
        try {
            if (!fs.existsSync(holdingDir)) {
                fs.mkdirSync(holdingDir, { recursive: true });
            }
        } catch (error) {
            logger.warn("[ReleaseScheduler] Failed to create holding directory, falling back to default:", error);
            holdingDir = defaultDir;
            if (!fs.existsSync(holdingDir)) {
                fs.mkdirSync(holdingDir, { recursive: true });
            }
        }

        return holdingDir;
    }

    /**
     * Lists holding-directory files that no active (pre-release) queue row
     * references — the same definition the hourly audit uses, but returned as
     * structured data so the To-Do page can SHOW stranded files instead of
     * burying them in the log.
     *
     * WHY sidecar columns too: a pending promo row references its mixed file
     * via file_path but keeps the raw original via original_file_path (and
     * sometimes tagged_file_path). Those companions are tracked, not orphans.
     */
    static getHoldingOrphans(): Array<{
        filename: string;
        filePath: string;
        sizeBytes: number;
        mtimeMs: number;
    }> {
        try {
            const holdingDir = ReleaseScheduler.getHoldingDirectory();
            const db = getConnection();

            const activeRows = db
                .prepare(
                    `SELECT file_path, tagged_file_path, original_file_path
                     FROM release_queue WHERE status IN ('pending', 'scheduled')`
                )
                .all() as Array<{
                    file_path: string | null;
                    tagged_file_path: string | null;
                    original_file_path: string | null;
                }>;

            const tracked = new Set<string>();
            for (const row of activeRows) {
                for (const p of [row.file_path, row.tagged_file_path, row.original_file_path]) {
                    if (p) tracked.add(path.basename(p));
                }
            }

            const orphans: Array<{ filename: string; filePath: string; sizeBytes: number; mtimeMs: number }> = [];
            for (const filename of fs.readdirSync(holdingDir)) {
                if (tracked.has(filename)) continue;
                const filePath = path.join(holdingDir, filename);
                try {
                    const stat = fs.statSync(filePath);
                    if (!stat.isFile()) continue;
                    orphans.push({ filename, filePath, sizeBytes: stat.size, mtimeMs: stat.mtimeMs });
                } catch {
                    // Unreadable entry — skip.
                }
            }
            return orphans;
        } catch (error) {
            logger.warn("[ReleaseScheduler] getHoldingOrphans failed:", error);
            return [];
        }
    }

    /**
     * Add a file to the release queue
     */
    static async addToQueue(
        profileId: number,
        filePath: string,
        parsedAirdate: string | null,
        releaseTime: string,
        options?: {
            /**
             * When true, replaces an existing non-released queue entry instead of inserting a new row.
             *
             * WHY: Some stations intentionally re-upload the same logical program multiple times
             * (hourly rewrites). For those profiles, we want the calendar/release queue to reflect
             * "latest wins" rather than stacking duplicates.
             */
            replaceExisting?: boolean;
            /**
             * When true, the file is a promo. At release time the scheduler uses
             * promo.releaseFilename and promo.exportOverride.path instead of the
             * main show's templates — preventing the promo from overwriting the main file.
             */
            isPromo?: boolean;
            /**
             * Promo workflow state. Non-promo rows should omit this (NULL in DB).
             * The release scheduler will only release promo rows whose
             * taggingState is 'approved'; other states hold the row until the
             * user acts via the To-Do page.
             */
            taggingState?: "auto_pending" | "awaiting_verification" | "manual_pending" | "approved" | "rejected";
            /** Path to the mixed output file (auto mode); NULL otherwise. */
            taggedFilePath?: string | null;
            /** Path to the raw, unmodified promo — kept so reject can revert. */
            originalFilePath?: string | null;
            /**
             * promo_tag_reviews row for this promo's automated tag review, so
             * the To-Do page can show why it was flagged. NULL when no review ran.
             */
            tagReviewId?: number | null;
        }
    ): Promise<number> {
        const db = getConnection();

        const shouldReplaceExisting = Boolean(options?.replaceExisting);

        if (shouldReplaceExisting) {
            try {
                // ── Atomic SELECT + UPDATE ────────────────────────────────────────────
                // WHY: The old code did SELECT → file delete → UPDATE as three separate
                // steps.  If the process crashed between the file delete and the UPDATE,
                // the DB row would still reference a file that no longer exists (zombie
                // row), causing the next release attempt to fail with "source file not
                // found" — silently leaving the show unaired.
                //
                // better-sqlite3 transactions are synchronous, so we can wrap SELECT +
                // UPDATE in a single atomic closure:
                //   • UPDATE succeeds  → transaction commits → DB is consistent
                //   • Anything throws  → transaction rolls back → old row + old file intact
                //
                // File deletion happens AFTER the transaction so the DB always reflects
                // reality: "old file ↔ old row"  OR  "new file ↔ updated row".
                // WHY filter by is_promo: a profile's main show and its promos
                // can share an airdate (the promo airs the same day as the show
                // it promotes). Without this filter, a promo re-processing would
                // find the main's still-pending row and REPLACE it — converting
                // the row into a promo, leaving no main entry, and (worse) the
                // post-commit cleanup at the bottom of the replace branch would
                // unlink the main's holding file. Promos replace promos; mains
                // replace mains.
                const isPromoFlag = options?.isPromo ? 1 : 0;
                const atomicReplace = db.transaction(() => {
                    // Find an existing non-finalized row we can replace.
                    // WHY: We never replace released/confirmed items — those have already
                    // been handed off to automation; re-triggering them would cause
                    // duplicates in the playout system.
                    const existing = parsedAirdate
                        ? (db
                            .prepare(
                                `SELECT id, file_path, tagged_file_path, original_file_path, tag_review_id FROM release_queue
                                 WHERE profile_id = ?
                                 AND parsed_airdate = ?
                                 AND is_promo = ?
                                 AND status NOT IN ('released', 'confirmed', 'cancelled', 'error')
                                 ORDER BY created_at DESC
                                 LIMIT 1`
                            )
                            .get(profileId, parsedAirdate, isPromoFlag) as ReplaceableRow | undefined)
                        : (db
                            .prepare(
                                `SELECT id, file_path, tagged_file_path, original_file_path, tag_review_id FROM release_queue
                                 WHERE profile_id = ?
                                 AND (parsed_airdate IS NULL OR parsed_airdate = '')
                                 AND is_promo = ?
                                 AND status NOT IN ('released', 'confirmed', 'cancelled', 'error')
                                 ORDER BY created_at DESC
                                 LIMIT 1`
                            )
                            .get(profileId, isPromoFlag) as ReplaceableRow | undefined);

                    // No replaceable row found — fall through to INSERT below
                    if (!existing?.id) return null;

                    // UPDATE within the same transaction as the SELECT.
                    // If this throws, the transaction rolls back and the row is untouched.
                    db.prepare(
                        `UPDATE release_queue
                         SET file_path = ?,
                             parsed_airdate = ?,
                             release_time = ?,
                             status = 'pending',
                             created_at = ?,
                             released_at = NULL,
                             error_message = NULL,
                             is_promo = ?,
                             tagging_state = ?,
                             tagged_file_path = ?,
                             original_file_path = ?,
                             tag_review_id = ?
                         WHERE id = ?`
                    ).run(
                        filePath,
                        parsedAirdate,
                        releaseTime,
                        new Date().toISOString(),
                        options?.isPromo ? 1 : 0,
                        options?.taggingState ?? null,
                        options?.taggedFilePath ?? null,
                        options?.originalFilePath ?? null,
                        options?.tagReviewId ?? null,
                        existing.id
                    );

                    // The old copy's tag check will never be judged now. Without
                    // this, History shows it as waiting for the operator forever.
                    if (existing.tag_review_id != null && existing.tag_review_id !== options?.tagReviewId) {
                        db.prepare(
                            "UPDATE promo_tag_reviews SET outcome = 'replaced' WHERE id = ? AND outcome = 'pending'"
                        ).run(existing.tag_review_id);
                    }

                    // Return the old row so we can clean up its file after the commit
                    return existing;
                });

                const replaced = atomicReplace();

                if (replaced) {
                    // File cleanup AFTER the transaction commits.
                    // WHY: Deleting the file before the transaction would mean a crash
                    // between delete and commit leaves a zombie DB row pointing to a
                    // missing file.  Deleting after ensures DB + filesystem are always
                    // in sync.  A failed cleanup is non-critical — the periodic
                    // auditHoldingDirectory() will surface any orphaned files.
                    //
                    // WHY the untagged copy too: a promo that needed the operator
                    // keeps one beside its mix. When the new run passed on its own
                    // there is no new untagged copy to overwrite it, so it was left
                    // stranded in holding.
                    const key = (p: string) => path.resolve(p).toLowerCase();
                    const stillUsed = new Set(
                        [filePath, options?.taggedFilePath, options?.originalFilePath]
                            .filter((p): p is string => Boolean(p))
                            .map(key)
                    );
                    for (const old of [replaced.file_path, replaced.tagged_file_path, replaced.original_file_path]) {
                        if (!old || stillUsed.has(key(old))) continue;
                        try {
                            if (fs.existsSync(old)) fs.unlinkSync(old);
                        } catch (cleanupError) {
                            logger.warn(
                                "[ReleaseScheduler] Failed to cleanup previous queued file (orphan will be caught by audit):",
                                cleanupError
                            );
                        }
                    }

                    logger.info(
                        `[ReleaseScheduler] Replaced queued item ${replaced.id}: ${path.basename(filePath)}, releases at ${releaseTime}`
                    );

                    return replaced.id;
                }
            } catch (error) {
                // WHY: Replacing is a UX improvement; failure must not block queue insertion.
                // If the transaction fails (e.g. DB locked momentarily), fall through to INSERT.
                logger.warn("[ReleaseScheduler] Failed to replace existing queue item, falling back to insert:", error);
            }
        }

        const result = db
            .prepare(`
        INSERT INTO release_queue (
          profile_id,
          file_path,
          parsed_airdate,
          release_time,
          status,
          created_at,
          is_promo,
          tagging_state,
          tagged_file_path,
          original_file_path,
          tag_review_id
        ) VALUES (?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?)
      `)
            .run(
                profileId,
                filePath,
                parsedAirdate,
                releaseTime,
                new Date().toISOString(),
                options?.isPromo ? 1 : 0,
                options?.taggingState ?? null,
                options?.taggedFilePath ?? null,
                options?.originalFilePath ?? null,
                options?.tagReviewId ?? null
            );

        logger.info(`[ReleaseScheduler] Added to queue: ${path.basename(filePath)}, releases at ${releaseTime}`);

        return result.lastInsertRowid as number;
    }
}

/**
 * Recalculates release_time for all pending queue entries of a given profile.
 *
 * WHY: When the user changes a profile's schedule settings (e.g. switches
 * frequency from "daily" to "weekly", or changes the release strategy),
 * existing pending entries still carry the OLD release_time. Without
 * recalculation, those files release at the wrong time — the user's config
 * change only takes effect for FUTURE downloads.
 *
 * @param profile - The updated profile (with new schedule/release settings)
 * @returns Number of queue entries updated
 */
export function recalculatePendingReleaseTimes(profile: IShowProfile): number {
    const db = getConnection();
    const releaseConfig = profile.source?.release;
    const scheduleConfig = profile.schedule;

    if (!releaseConfig?.enabled || !scheduleConfig?.enabled) return 0;

    const pendingRows = db
        .prepare(
            `SELECT id, parsed_airdate FROM release_queue
             WHERE profile_id = ? AND status = 'pending'`
        )
        .all(profile.id) as Array<{ id: number; parsed_airdate: string | null }>;

    if (pendingRows.length === 0) return 0;

    const updateStmt = db.prepare(
        `UPDATE release_queue SET release_time = ? WHERE id = ?`
    );

    let updated = 0;
    for (const row of pendingRows) {
        let releaseDate: Date;

        if (row.parsed_airdate) {
            const [y, mo, d] = row.parsed_airdate.split("T")[0].split("-").map(Number);
            releaseDate = new Date(y, mo - 1, d);
        } else {
            // No airdate — cannot recalculate meaningfully; skip.
            continue;
        }

        let newReleaseTime: string;

        if (releaseConfig.strategy === "queue") {
            newReleaseTime = calculateQueueReleaseDate(
                releaseDate,
                scheduleConfig.daySchedule,
                scheduleConfig.frequency
            ).toISOString();
        } else if (releaseConfig.strategy === "before") {
            const dayEntry = getDayEntry(scheduleConfig.daySchedule, releaseDate.getDay());
            const airtime = dayEntry?.airtime || "08:00";
            const [hours, minutes] = airtime.split(":").map(Number);
            const hoursBefore = releaseConfig.hoursBefore || 12;
            releaseDate.setHours(hours, minutes, 0, 0);
            releaseDate.setHours(releaseDate.getHours() - hoursBefore);
            newReleaseTime = releaseDate.toISOString();
        } else {
            // "custom" strategy
            const dayEntry = getDayEntry(scheduleConfig.daySchedule, releaseDate.getDay());
            const releaseTime = dayEntry?.releaseTime || dayEntry?.airtime || "08:00";
            const [rh, rm] = releaseTime.split(":").map(Number);
            releaseDate.setHours(rh, rm, 0, 0);
            newReleaseTime = releaseDate.toISOString();
        }

        updateStmt.run(newReleaseTime, row.id);
        updated++;
    }

    if (updated > 0) {
        logger.info(
            `[ReleaseScheduler] Recalculated release times for ${updated} pending entry/entries of profile ${profile.id} ("${profile.name}")`
        );
    }

    return updated;
}

// Singleton instance
let schedulerInstance: ReleaseScheduler | null = null;

export function getReleaseScheduler(): ReleaseScheduler {
    if (!schedulerInstance) {
        schedulerInstance = new ReleaseScheduler();
    }
    return schedulerInstance;
}
