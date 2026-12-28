/**
 * DayDetailsModal - Per-day breakdown for the calendar/week views.
 *
 * Shows, for the selected day:
 * - Summary (programs/promos ready vs expected)
 * - Programs Today: one row per expected profile with the file's pipeline
 *   journey (Downloaded → Processed → Held → Released). Profiles that have
 *   no release_queue row yet still get a row labeled "Awaiting download" so
 *   the user can see what's still missing.
 * - Promos: compact summary with status counts; expandable for the full list.
 * - Jobs: raw job log for the day (operational reference).
 */
import React, { useState } from "react";
import { useTheme } from "../../theme";
import { Button } from "../ui/Button";
import { useBackdropClose } from "../../hooks/useBackdropClose";
import { usePromoActions } from "../../hooks/usePromoActions";
import { summarizeDayStatuses, dayProfileIds, pickLatestRow } from "../../../shared/dayStatusSummary";
import type { IShowProfile, IJob } from "../../../shared/types";
import type { CalendarProgram } from "../../../main/services/calendarService";

interface DayDetailsModalProps {
    isOpen: boolean;
    onClose: () => void;
    date: Date;
    profiles: IShowProfile[];
    /**
     * Raw job log for the day. Omit when the caller has not loaded jobs: the
     * section is then hidden, rather than claiming "Jobs (0)" for a day that
     * may well have some (the To-Do page does not load jobs).
     */
    jobs?: IJob[];
    calendarPrograms?: CalendarProgram[];
    /** Called after a promo is removed, so the page can reload the day. */
    onChanged?: () => void;
}

// WHY no local status ranking / no local READY set any more: this file used to
// carry its own two reductions (highest-status-rank for the journey row, and an
// "any row is ready" set that counted `scheduled` as ready). The week strip used
// a third rule — latest-row-wins. Three rules over identical data disagreed,
// which is what produced "4 green dots but only 3 programs released". The single
// source of truth now lives in shared/dayStatusSummary.ts.

type StepState = "done" | "current" | "pending" | "error";
interface JourneyStep {
    label: string;
    state: StepState;
    meta?: string;
}

type DiagnosticData = NonNullable<
    Awaited<ReturnType<typeof window.bridgeApi.diagnoseDayProfile>>["data"]
>;

export const DayDetailsModal: React.FC<DayDetailsModalProps> = ({
    isOpen,
    onClose,
    date,
    profiles,
    jobs,
    calendarPrograms = [],
    onChanged,
}) => {
    const { colors, tokens } = useTheme();
    const { removePromo } = usePromoActions();
    // Selecting diagnostic text and releasing outside must not dismiss the day.
    const backdrop = useBackdropClose(onClose);
    const [retryingIds, setRetryingIds] = useState<Set<number>>(new Set());
    // Stuck-file retries are keyed "profileId:filename" — these files have no
    // queue row (downloaded but never processed), so there's no row id to use.
    const [retryingStuck, setRetryingStuck] = useState<Set<string>>(new Set());
    const [promosExpanded, setPromosExpanded] = useState(false);
    const [diagnosing, setDiagnosing] = useState<Set<number>>(new Set());
    const [diagnostics, setDiagnostics] = useState<Map<number, DiagnosticData | { error: string }>>(
        new Map()
    );

    const dateKey = (() => {
        const y = date.getFullYear();
        const m = String(date.getMonth() + 1).padStart(2, "0");
        const d = String(date.getDate()).padStart(2, "0");
        return `${y}-${m}-${d}`;
    })();

    /** Fetches the per-profile diagnostic snapshot and stashes it for inline display. */
    const handleDiagnose = async (profileId: number) => {
        setDiagnosing((prev) => new Set(prev).add(profileId));
        try {
            const result = await window.bridgeApi.diagnoseDayProfile(profileId, dateKey);
            setDiagnostics((prev) => {
                const next = new Map(prev);
                if (result.success && result.data) {
                    next.set(profileId, result.data);
                } else {
                    next.set(profileId, { error: result.error || "Unknown error" });
                }
                return next;
            });
        } catch (err) {
            setDiagnostics((prev) => {
                const next = new Map(prev);
                next.set(profileId, { error: err instanceof Error ? err.message : String(err) });
                return next;
            });
        } finally {
            setDiagnosing((prev) => {
                const next = new Set(prev);
                next.delete(profileId);
                return next;
            });
        }
    };

    const handleCloseDiagnostic = (profileId: number) => {
        setDiagnostics((prev) => {
            const next = new Map(prev);
            next.delete(profileId);
            return next;
        });
    };

    /**
     * Retry a STUCK file: downloaded (in history) but never processed — no job,
     * no queue row. Clearing its history entry lets the next poll pick it up
     * again. This is the recovery path for downloads interrupted by an app
     * restart mid-poll, which are otherwise skipped forever by history dedupe.
     */
    const handleRetryStuck = async (profileId: number, filename: string) => {
        const key = `${profileId}:${filename}`;
        setRetryingStuck((prev) => new Set(prev).add(key));
        try {
            const result = await window.bridgeApi.retryDownload(profileId, filename);
            if (!result.success) {
                console.error("[DayDetails] Stuck-file retry failed:", result.error);
            }
        } catch (err) {
            console.error("[DayDetails] Stuck-file retry error:", err);
        } finally {
            setRetryingStuck((prev) => {
                const next = new Set(prev);
                next.delete(key);
                return next;
            });
            // Refresh the diagnostic so the row reflects the cleared history.
            handleDiagnose(profileId);
        }
    };

    /** Retry a download: clears history + release queue entry, triggers re-poll */
    const handleRetry = async (program: CalendarProgram) => {
        setRetryingIds((prev) => new Set(prev).add(program.id));
        try {
            const basename = program.filename.split(/[/\\]/).pop() || program.filename;
            const result = await window.bridgeApi.retryDownload(
                program.profileId,
                basename,
                program.id
            );
            if (!result.success) {
                console.error("[DayDetails] Retry failed:", result.error);
            }
        } catch (err) {
            console.error("[DayDetails] Retry error:", err);
        } finally {
            setRetryingIds((prev) => {
                const next = new Set(prev);
                next.delete(program.id);
                return next;
            });
        }
    };

    if (!isOpen) return null;

    // ─── Data prep ────────────────────────────────────────────────────────────

    const isShowExpectedOnDate = (profile: IShowProfile, targetDate: Date): boolean => {
        // A switched-off show is not expected to deliver. The Calendar page
        // passes every profile, so without this its day window listed inactive
        // shows as "Awaiting download" / "Missed". (`=== false` so a row-only
        // stand-in profile with no `active` field is not excluded by accident.)
        if (profile.active === false) return false;
        if (!profile.schedule?.enabled || !profile.schedule.daySchedule) return false;
        const dayOfWeek = targetDate.getDay();
        return !!profile.schedule.daySchedule[String(dayOfWeek)];
    };

    const expectedProfiles = profiles.filter((p) => isShowExpectedOnDate(p, date));
    const expectedPromoProfiles = expectedProfiles.filter((p) => p.promo?.enabled);
    // Used to badge rows that are present only because a file's airdate says so.
    const scheduledProfileIds = new Set(expectedProfiles.map((p) => p.id));

    // Profiles in "Continuously Updated" mode skip the Hold step — files land
    // in the export folder directly. Pre-computed once for O(1) lookup.
    const rewriteProfileIds = new Set(
        profiles
            .filter((p) => p.source?.forceRedownload || p.source?.watchForChanges)
            .map((p) => p.id)
    );

    // Bucket release_queue rows by profile, separating program rows from promo
    // rows. Program checkmarks/counts must NOT be inflated by promo rows —
    // that was the bug behind "4 of 6 ready" while all 6 showed ✓.
    const programRowsByProfile = new Map<number, CalendarProgram[]>();
    const promoRowsByProfile = new Map<number, CalendarProgram[]>();
    for (const row of calendarPrograms) {
        const target = row.isPromo ? promoRowsByProfile : programRowsByProfile;
        const list = target.get(row.profileId) || [];
        list.push(row);
        target.set(row.profileId, list);
    }

    /**
     * Pick the single program row that represents this profile's day —
     * latest-row-wins, the same rule the week strip's dot uses.
     */
    const pickBestProgramRow = (profileId: number): CalendarProgram | null =>
        pickLatestRow(programRowsByProfile.get(profileId) || []);

    // The profiles this day is about: scheduled ∪ those with actual rows. Taking
    // the union (rather than scheduled-only) is what makes the row list match
    // the dot count — a file delivered for a day its profile isn't scheduled on
    // now gets a row here instead of being an unexplained extra dot.
    const programProfileIds = dayProfileIds(
        expectedProfiles.map((p) => p.id),
        programRowsByProfile
    );
    const promoProfileIds = dayProfileIds(
        expectedPromoProfiles.map((p) => p.id),
        promoRowsByProfile
    );

    // Counts come from the SAME reduction as the dots, so "N of M ready" and the
    // green dots can no longer drift apart. Note `scheduled` (held, not yet
    // released) is deliberately NOT ready — it is amber on the strip too.
    const progCounts = summarizeDayStatuses(programProfileIds, programRowsByProfile);
    const promoStatusCounts = summarizeDayStatuses(promoProfileIds, promoRowsByProfile);

    const programsExpected = programProfileIds.length;
    const promosExpected = promoProfileIds.length;
    const programsReady = progCounts.released;
    const promosReady = promoStatusCounts.released;

    /**
     * Resolve a profile id to a profile object for rendering.
     *
     * Row-only ids usually resolve fine (they come from active profiles), but a
     * row can outlive its profile being deactivated or renamed. Falling back to
     * the row's own profileName keeps the entry visible rather than silently
     * dropping it — silently dropping entries is the bug being fixed here.
     */
    const profileForRow = (profileId: number): IShowProfile | null => {
        const found = profiles.find((p) => p.id === profileId);
        if (found) return found;
        const row = (programRowsByProfile.get(profileId) || [])[0];
        if (!row) return null;
        return { id: profileId, name: row.profileName } as IShowProfile;
    };

    // Promo rollup for the compact summary line.
    const allPromoRows = calendarPrograms.filter((r) => r.isPromo);
    const promoCounts = {
        released: allPromoRows.filter((r) => r.status === "released" || r.status === "confirmed").length,
        scheduled: allPromoRows.filter((r) => r.status === "scheduled").length,
        processed: allPromoRows.filter((r) => r.status === "processed").length,
        error: allPromoRows.filter((r) => r.status === "error").length,
    };

    // ─── Date/time formatting ────────────────────────────────────────────────

    const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    const dayName = dayNames[date.getDay()];
    const formattedDate = date.toLocaleDateString("en-US", {
        month: "long",
        day: "numeric",
        year: "numeric",
    });

    const formatTime = (timestamp: string): string =>
        new Date(timestamp).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" });

    const formatReleaseTime = (timestamp: string): string =>
        new Date(timestamp).toLocaleString("en-US", {
            month: "numeric",
            day: "numeric",
            hour: "2-digit",
            minute: "2-digit",
        });

    const getBaseName = (filepath: string): string => {
        try {
            return filepath.split(/[/\\]/).pop() || filepath;
        } catch {
            return filepath;
        }
    };

    // ─── Journey builder ─────────────────────────────────────────────────────

    /**
     * The first pipeline step uses different language depending on how the
     * profile gets its files: FTP/SFTP profiles "download" them, folder-watch
     * profiles "detect" them when they appear in the watched directory. The
     * empty-state phrasing follows the same split so users don't see
     * "Awaiting download" for a profile that never downloads anything.
     */
    const intakeLabel = (sourceType: string | undefined): string =>
        sourceType === "folder" ? "Detected" : "Downloaded";

    const awaitingLabel = (sourceType: string | undefined): string =>
        sourceType === "folder" ? "Watching for file" : "Awaiting download";

    /**
     * Translate a row's DB status into a series of pipeline steps.
     *
     * For Continuously Updated profiles the Held step is omitted — those
     * files write straight to the export folder, so "processed" semantically
     * equals "released" and an extra Held pill would imply a wait that never
     * happens.
     */
    const buildJourney = (
        row: CalendarProgram | null,
        isRewrite: boolean,
        sourceType: string | undefined,
        missedDeadline = false
    ): JourneyStep[] => {
        const intake = intakeLabel(sourceType);

        if (!row) {
            // WHY "Missed": once the airtime has passed with nothing ingested,
            // "Awaiting download" is a lie — it implies the file may still
            // come and serve this airing. Surface the miss explicitly so the
            // operator knows to source the episode another way.
            if (missedDeadline) {
                return [
                    { label: "Missed", state: "error", meta: "airtime passed — file never arrived" },
                    { label: "Processed", state: "pending" },
                    { label: "Released", state: "pending" },
                ];
            }
            const steps: JourneyStep[] = [
                { label: intake, state: "pending" },
                { label: "Processed", state: "pending" },
            ];
            if (!isRewrite) steps.push({ label: "Held", state: "pending" });
            steps.push({ label: "Released", state: "pending" });
            return steps;
        }

        if (row.status === "error") {
            return [
                { label: intake, state: "error", meta: row.errorMessage || undefined },
                { label: "Processed", state: "pending" },
                { label: "Released", state: "pending" },
            ];
        }

        // Rewrite-mode profiles: collapse Processed/Held/Released into a single
        // Released state since the file goes directly to its final location.
        if (isRewrite) {
            const released = row.status === "released" || row.status === "confirmed" || row.status === "processed";
            return [
                { label: intake, state: "done" },
                {
                    label: "Released",
                    state: released ? "done" : "current",
                    meta: released && row.releasedAt ? formatReleaseTime(row.releasedAt) : undefined,
                },
            ];
        }

        // Regular profile: full pipeline.
        switch (row.status) {
            case "processed":
                return [
                    { label: intake, state: "done" },
                    { label: "Processed", state: "current" },
                    { label: "Held", state: "pending" },
                    { label: "Released", state: "pending" },
                ];
            case "scheduled":
                return [
                    { label: intake, state: "done" },
                    { label: "Processed", state: "done" },
                    {
                        label: "Held",
                        state: "current",
                        meta: row.releaseTime ? `releases ${formatReleaseTime(row.releaseTime)}` : undefined,
                    },
                    { label: "Released", state: "pending" },
                ];
            case "released":
                return [
                    { label: intake, state: "done" },
                    { label: "Processed", state: "done" },
                    { label: "Held", state: "done" },
                    {
                        label: "Released",
                        state: "done",
                        meta: row.releasedAt ? formatReleaseTime(row.releasedAt) : undefined,
                    },
                ];
            case "confirmed":
                return [
                    { label: intake, state: "done" },
                    { label: "Processed", state: "done" },
                    { label: "Released", state: "done" },
                    { label: "Confirmed", state: "done" },
                ];
            default:
                return [
                    { label: intake, state: "done" },
                    { label: row.status, state: "current" },
                ];
        }
    };

    // ─── Styles ──────────────────────────────────────────────────────────────

    const overlayStyle: React.CSSProperties = {
        position: "fixed",
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        backgroundColor: "rgba(0, 0, 0, 0.7)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        zIndex: 1000,
    };

    const modalStyle: React.CSSProperties = {
        backgroundColor: colors.background.primary,
        borderRadius: tokens.borderRadius.lg,
        border: `${tokens.brushStroke.medium} solid ${colors.ink.faint}`,
        boxShadow: colors.shadow.strong,
        width: "90%",
        maxWidth: "820px",
        maxHeight: "85vh",
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
    };

    const headerStyle: React.CSSProperties = {
        padding: tokens.spacing.lg,
        borderBottom: `${tokens.brushStroke.thin} solid ${colors.ink.faint}`,
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
    };

    const titleStyle: React.CSSProperties = {
        fontFamily: tokens.fontFamily.label,
        fontSize: tokens.fontSize.xl,
        fontWeight: tokens.fontWeight.bold,
        letterSpacing: "0.1em",
        textTransform: "uppercase",
        color: colors.ink.darkest,
        margin: 0,
    };

    const dateSubtitleStyle: React.CSSProperties = {
        fontSize: tokens.fontSize.sm,
        color: colors.ink.medium,
        marginTop: tokens.spacing.xs,
    };

    const contentStyle: React.CSSProperties = {
        padding: tokens.spacing.lg,
        overflowY: "auto",
        flex: 1,
    };

    const sectionStyle: React.CSSProperties = { marginBottom: tokens.spacing.lg };

    const sectionTitleStyle: React.CSSProperties = {
        fontFamily: tokens.fontFamily.label,
        fontSize: "12px",
        fontWeight: tokens.fontWeight.semibold,
        letterSpacing: tokens.letterSpacing.wide,
        textTransform: "uppercase",
        color: colors.ink.medium,
        marginBottom: tokens.spacing.sm,
    };

    const summaryBoxStyle: React.CSSProperties = {
        backgroundColor: colors.background.secondary,
        padding: tokens.spacing.md,
        borderRadius: tokens.borderRadius.md,
        border: `${tokens.brushStroke.thin} solid ${colors.ink.faint}`,
        marginBottom: tokens.spacing.md,
    };

    const summaryTextStyle: React.CSSProperties = {
        fontSize: tokens.fontSize.lg,
        fontWeight: tokens.fontWeight.medium,
        color: colors.ink.darkest,
    };

    const journeyRowStyle: React.CSSProperties = {
        display: "flex",
        alignItems: "center",
        gap: tokens.spacing.md,
        padding: `${tokens.spacing.sm} ${tokens.spacing.md}`,
        backgroundColor: colors.background.secondary,
        borderRadius: tokens.borderRadius.sm,
        border: `${tokens.brushStroke.thin} solid ${colors.ink.faint}`,
        marginBottom: tokens.spacing.xs,
        flexWrap: "wrap",
    };

    const journeyIdentStyle: React.CSSProperties = {
        display: "flex",
        flexDirection: "column",
        minWidth: "200px",
        flex: "1 1 220px",
    };

    const fileNameStyle: React.CSSProperties = {
        fontSize: tokens.fontSize.sm,
        fontWeight: tokens.fontWeight.medium,
        color: colors.ink.darkest,
        whiteSpace: "nowrap",
        overflow: "hidden",
        textOverflow: "ellipsis",
    };

    const profileSubStyle: React.CSSProperties = {
        fontSize: tokens.fontSize.xs,
        color: colors.ink.medium,
        marginTop: "2px",
        display: "flex",
        alignItems: "center",
        gap: "6px",
        flexWrap: "wrap",
    };

    const updatedBadgeStyle: React.CSSProperties = {
        fontSize: tokens.fontSize.xs,
        color: colors.ink.medium,
        border: `1px solid ${colors.ink.faint}`,
        borderRadius: tokens.borderRadius.sm,
        padding: "0 6px",
        whiteSpace: "nowrap",
    };

    const journeyPipelineStyle: React.CSSProperties = {
        display: "flex",
        alignItems: "center",
        gap: "4px",
        flex: "2 1 360px",
        flexWrap: "wrap",
    };

    /**
     * Colour for one step of a file's journey.
     *
     * Console rule: colour means state. So a finished intermediate step
     * (Downloaded, Processed) is a plain tick, not green; green is kept for
     * the step that means "it went to air". Held-and-waiting is blue, a
     * failure is red, and everything still to come is quiet.
     */
    const stepPillStyle = (state: StepState, label = ""): React.CSSProperties => {
        const delivered = label === "Released" || label === "Confirmed";
        const fg =
            state === "error" ? colors.semantic.error
            : state === "done" && delivered ? colors.semantic.success
            : state === "current" && label === "Held" ? colors.semantic.info
            : state === "done" ? colors.ink.medium
            : state === "current" ? colors.ink.darkest
            : colors.ink.light;
        return {
            display: "inline-flex",
            alignItems: "center",
            gap: "4px",
            fontFamily: tokens.fontFamily.mono,
            fontSize: tokens.fontSize.xs,
            fontWeight: tokens.fontWeight.medium,
            textTransform: "uppercase",
            letterSpacing: "0.04em",
            color: fg,
            backgroundColor: "transparent",
            border: `1px solid ${state === "pending" ? colors.ink.faint : fg}`,
            borderRadius: tokens.borderRadius.sm,
            padding: "1px 7px",
            whiteSpace: "nowrap",
        };
    };

    const stepGlyph = (state: StepState): string =>
        state === "done" ? "✓" : state === "current" ? "●" : state === "error" ? "✕" : "○";

    const arrowStyle: React.CSSProperties = {
        color: colors.ink.faint,
        fontSize: tokens.fontSize.xs,
    };

    const stepMetaStyle: React.CSSProperties = {
        fontSize: tokens.fontSize.xs,
        color: colors.ink.medium,
        marginLeft: "4px",
        opacity: 0.85,
    };

    const errorTextStyle: React.CSSProperties = {
        fontSize: tokens.fontSize.xs,
        color: colors.semantic.error,
        marginTop: "4px",
        flexBasis: "100%",
    };

    const promoSummaryStyle: React.CSSProperties = {
        display: "flex",
        alignItems: "center",
        gap: tokens.spacing.md,
        padding: `${tokens.spacing.sm} ${tokens.spacing.md}`,
        backgroundColor: colors.background.secondary,
        borderRadius: tokens.borderRadius.sm,
        border: `${tokens.brushStroke.thin} solid ${colors.ink.faint}`,
        fontSize: tokens.fontSize.sm,
        color: colors.ink.medium,
        flexWrap: "wrap",
    };

    const promoCountStyle = (color: string): React.CSSProperties => ({
        display: "inline-flex",
        alignItems: "center",
        gap: "4px",
        color,
        fontWeight: tokens.fontWeight.medium,
    });

    const jobTableStyle: React.CSSProperties = {
        width: "100%",
        borderCollapse: "collapse",
        fontSize: tokens.fontSize.sm,
    };

    const tableHeaderStyle: React.CSSProperties = {
        backgroundColor: colors.background.secondary,
        color: colors.ink.darkest,
        textAlign: "left",
        padding: tokens.spacing.sm,
        fontWeight: tokens.fontWeight.semibold,
        borderBottom: `${tokens.brushStroke.medium} solid ${colors.ink.faint}`,
    };

    const tableCellStyle: React.CSSProperties = {
        padding: tokens.spacing.sm,
        borderBottom: `${tokens.brushStroke.thin} solid ${colors.ink.faint}`,
        color: colors.ink.medium,
    };

    const statusBadgeStyle = (status: string): React.CSSProperties => {
        const isSuccess = status === "completed" || status === "released" || status === "confirmed";
        const isInfo = status === "processed";
        const isWarning = status === "scheduled";
        const isError = status === "failed" || status === "error";
        const color = isSuccess
            ? colors.semantic.success
            : isInfo
              ? colors.accent.primary
              : isWarning
                ? colors.semantic.info
                : isError
                  ? colors.semantic.error
                  : colors.ink.medium;
        return {
            padding: "4px 8px",
            borderRadius: tokens.borderRadius.sm,
            fontSize: tokens.fontSize.xs,
            fontWeight: tokens.fontWeight.medium,
            backgroundColor: color + "22",
            color,
            display: "inline-block",
        };
    };

    const emptyStateStyle: React.CSSProperties = {
        textAlign: "center",
        padding: tokens.spacing.xl,
        color: colors.ink.light,
        fontSize: tokens.fontSize.sm,
    };

    // ─── Render helpers ──────────────────────────────────────────────────────

    const renderJourneyRow = (profile: IShowProfile, offSchedule = false) => {
        const row = pickBestProgramRow(profile.id);
        const isRewrite = rewriteProfileIds.has(profile.id);
        const sourceType = profile.source?.type;

        // Airtime deadline for the selected date: passed + nothing ingested = missed.
        const airtime = profile.schedule?.daySchedule?.[String(date.getDay())]?.airtime;
        const deadline = new Date(date);
        if (airtime) {
            const [hh, mm] = airtime.split(":").map(Number);
            deadline.setHours(hh || 0, mm || 0, 0, 0);
        } else {
            deadline.setHours(23, 59, 59, 999);
        }
        const missedDeadline = !row && deadline.getTime() < Date.now();

        const journey = buildJourney(row, isRewrite, sourceType, missedDeadline);
        const diag = diagnostics.get(profile.id);

        return (
            <div key={profile.id} style={{ marginBottom: tokens.spacing.xs }}>
                <div style={journeyRowStyle}>
                    <div style={journeyIdentStyle}>
                        <div style={fileNameStyle} title={row?.filename || ""}>
                            {row ? getBaseName(row.filename) : awaitingLabel(sourceType)}
                        </div>
                        <div style={profileSubStyle}>
                            <span>{profile.name}</span>
                            {isRewrite && (
                                <span title="Continuously Updated — always uses the latest file" style={updatedBadgeStyle}>
                                    ♻ Updated
                                </span>
                            )}
                            {/* Explains why a show appears on a day it isn't
                                scheduled: its file's airdate landed here. Without
                                this the row looks like a bug rather than a
                                date-shifted delivery. */}
                            {offSchedule && (
                                <span
                                    title="Not scheduled to air this weekday — shown because a file's airdate falls on this day"
                                    style={updatedBadgeStyle}
                                >
                                    ↷ Off-schedule
                                </span>
                            )}
                        </div>
                    </div>

                    <div style={journeyPipelineStyle}>
                        {journey.map((step, i) => (
                            <React.Fragment key={i}>
                                <span style={stepPillStyle(step.state, step.label)} title={step.meta || step.label}>
                                    <span>{stepGlyph(step.state)}</span>
                                    <span>{step.label}</span>
                                    {step.meta && <span style={stepMetaStyle}>{step.meta}</span>}
                                </span>
                                {i < journey.length - 1 && <span style={arrowStyle}>→</span>}
                            </React.Fragment>
                        ))}
                    </div>

                    {row && (
                        <Button
                            variant="ghost"
                            size="sm"
                            loading={retryingIds.has(row.id)}
                            onClick={() => handleRetry(row)}
                            title="Clear download history and re-download this file"
                        >
                            Retry
                        </Button>
                    )}

                    <Button
                        variant="ghost"
                        size="sm"
                        loading={diagnosing.has(profile.id)}
                        onClick={() => (diag ? handleCloseDiagnostic(profile.id) : handleDiagnose(profile.id))}
                        title="Inspect folder contents, download history, and release_queue rows"
                    >
                        {diag ? "Hide diagnostic" : "Diagnose"}
                    </Button>

                    {row?.errorMessage && <div style={errorTextStyle}>{row.errorMessage}</div>}
                </div>

                {diag && renderDiagnosticPanel(diag, profile.id)}
            </div>
        );
    };

    const renderDiagnosticPanel = (diag: DiagnosticData | { error: string }, profileId: number) => {
        const panelStyle: React.CSSProperties = {
            marginTop: tokens.spacing.xs,
            padding: tokens.spacing.md,
            backgroundColor: colors.background.secondary,
            border: `${tokens.brushStroke.thin} solid ${colors.ink.faint}`,
            borderRadius: tokens.borderRadius.sm,
            fontSize: tokens.fontSize.xs,
            color: colors.ink.darkest,
            fontFamily: tokens.fontFamily.mono,
        };

        if ("error" in diag) {
            return (
                <div style={{ ...panelStyle, color: colors.semantic.error }}>
                    Error: {diag.error}
                </div>
            );
        }

        const headingStyle: React.CSSProperties = {
            fontFamily: tokens.fontFamily.body,
            fontSize: tokens.fontSize.sm,
            fontWeight: tokens.fontWeight.semibold,
            color: colors.ink.darkest,
            marginTop: tokens.spacing.sm,
            marginBottom: "4px",
        };

        const rowStyle: React.CSSProperties = {
            padding: "2px 0",
            borderBottom: `1px dashed ${colors.ink.faint}`,
            wordBreak: "break-all",
        };

        return (
            <div style={panelStyle}>
                <div style={{ fontFamily: tokens.fontFamily.body, marginBottom: tokens.spacing.sm }}>
                    <strong>{diag.profileName}</strong> · source: <code>{diag.sourceType}</code> ·
                    selected day: <code>{diag.selectedDate}</code>
                </div>

                {diag.folder.path !== null && (
                    <>
                        <div style={headingStyle}>
                            {diag.sourceType === "folder"
                                ? `Folder (${diag.folder.exists ? "exists" : "MISSING"}): ${diag.folder.path}`
                                : `Remote source (files seen by the poller, from download history): ${diag.folder.path}`}
                        </div>
                        <div style={{ marginBottom: "4px" }}>
                            Pattern: <code>{diag.folder.pattern}</code>
                        </div>
                        {diag.folder.matchingFiles.length === 0 ? (
                            <div style={{ color: colors.ink.medium }}>
                                {diag.sourceType === "folder"
                                    ? "No files match the pattern in this folder."
                                    : "No downloads recorded yet for this source."}
                            </div>
                        ) : (
                            <div>
                                {diag.correlation.map((c) => {
                                    const showOnDay = c.matchesSelectedDate;
                                    const flag = showOnDay ? "★" : "·";
                                    // Silent-failure smoking gun: file entered
                                    // download_history but never reached release_queue.
                                    const stuck = c.inDownloadHistory && c.releaseQueueRowCount === 0;
                                    return (
                                        <div
                                            key={c.filename}
                                            style={{
                                                ...rowStyle,
                                                backgroundColor: stuck
                                                    ? colors.interactive.hover
                                                    : undefined,
                                            }}
                                        >
                                            {flag} <strong>{c.filename}</strong>
                                            {" — airdate: "}
                                            <code>{c.parsedAirdate || "(none)"}</code>
                                            {" · in download_history: "}
                                            <code>{c.inDownloadHistory ? "yes" : "no"}</code>
                                            {" · release_queue rows: "}
                                            <code>
                                                {c.releaseQueueRowCount}
                                                {c.releaseQueueStatuses.length > 0 &&
                                                    ` (${c.releaseQueueStatuses.join(", ")})`}
                                                {c.releaseQueueMatchedByAirdate &&
                                                    " — matched by airdate; file was renamed by holding/release template"}
                                            </code>
                                            {stuck && (
                                                <Button
                                                    variant="ghost"
                                                    size="sm"
                                                    loading={retryingStuck.has(`${profileId}:${c.filename}`)}
                                                    onClick={() => handleRetryStuck(profileId, c.filename)}
                                                    title="Downloaded but never processed (likely interrupted by a restart). Clears its download-history entry so the next poll re-downloads and processes it. Past-dated files may be skipped by the profile's date filter."
                                                >
                                                    Retry stuck file
                                                </Button>
                                            )}
                                            {" · jobs: "}
                                            <code>
                                                {c.jobRowCount}
                                                {c.jobStatuses.length > 0 &&
                                                    ` (${c.jobStatuses.join(", ")})`}
                                            </code>
                                            {c.lastJobError && (
                                                <div
                                                    style={{
                                                        color: colors.semantic.error,
                                                        marginTop: "2px",
                                                        whiteSpace: "pre-wrap",
                                                    }}
                                                >
                                                    last error: {c.lastJobError}
                                                </div>
                                            )}
                                            {stuck && (
                                                <div
                                                    style={{
                                                        color: colors.semantic.error,
                                                        marginTop: "2px",
                                                        fontFamily: tokens.fontFamily.body,
                                                    }}
                                                >
                                                    stuck: recorded in download_history but never
                                                    reached release_queue
                                                </div>
                                            )}
                                        </div>
                                    );
                                })}
                                <div
                                    style={{
                                        marginTop: "4px",
                                        color: colors.ink.medium,
                                        fontFamily: tokens.fontFamily.body,
                                    }}
                                >
                                    ★ = airdate matches the selected day
                                </div>
                            </div>
                        )}
                    </>
                )}

                {/* Day-scoped downloads come FIRST because this is the question
                    the panel was opened to answer: "is there a file for this
                    day?". The profile-wide list below used to sit here alone,
                    which read as a yes for any day the profile had ever
                    downloaded anything. Scoped by filename airdate, not
                    downloaded_at — shows are delivered days ahead of air. */}
                <div style={headingStyle}>
                    downloads for {diag.selectedDate} ({(diag.downloadHistoryForDay ?? []).length})
                </div>
                {!diag.downloadHistoryForDay ? (
                    <div style={{ color: colors.semantic.warning }}>
                        (this section requires a main-process restart — the IPC handler is still
                        returning the older payload shape)
                    </div>
                ) : diag.downloadHistoryForDay.length === 0 ? (
                    <div style={{ color: colors.ink.medium }}>
                        (nothing has ever been downloaded for this airdate — if the day has
                        passed, the file never arrived from the source)
                    </div>
                ) : (
                    diag.downloadHistoryForDay.map((h, i) => (
                        <div key={i} style={{ ...rowStyle, backgroundColor: colors.interactive.hover }}>
                            <code>{h.source_type}</code> · {h.remote_filename} · mtime=
                            <code>{h.remote_mtime}</code> · downloaded={" "}
                            <code>{h.downloaded_at}</code>
                        </div>
                    ))
                )}

                <div style={headingStyle}>
                    download_history — all dates, not just {diag.selectedDate} (
                    {diag.downloadHistoryCount} total
                    {diag.downloadHistoryCount > diag.downloadHistorySample.length &&
                        `, showing ${diag.downloadHistorySample.length}`}
                    )
                </div>
                {diag.downloadHistorySample.length === 0 ? (
                    <div style={{ color: colors.ink.medium }}>(no rows)</div>
                ) : (
                    diag.downloadHistorySample.map((h, i) => (
                        <div key={i} style={rowStyle}>
                            <code>{h.source_type}</code> · {h.remote_filename} · mtime=
                            <code>{h.remote_mtime}</code> · downloaded={" "}
                            <code>{h.downloaded_at}</code>
                        </div>
                    ))
                )}

                <div style={headingStyle}>
                    release_queue rows for {diag.selectedDate} ({(diag.releaseQueueForDay ?? []).length})
                </div>
                {!diag.releaseQueueForDay ? (
                    <div style={{ color: colors.semantic.warning }}>
                        (this section requires a main-process restart — the IPC handler is still
                        returning the older payload shape)
                    </div>
                ) : diag.releaseQueueForDay.length === 0 ? (
                    <div style={{ color: colors.ink.medium }}>
                        (no rows for this day — calendar has nothing to display; "Awaiting download"
                        is the correct state if the file hasn't been picked up yet)
                    </div>
                ) : (
                    diag.releaseQueueForDay.map((r) => (
                        <div
                            key={r.id}
                            style={{
                                ...rowStyle,
                                backgroundColor: r.is_promo ? undefined : colors.interactive.hover,
                            }}
                        >
                            {r.is_promo ? "promo" : "MAIN"} · #{r.id} · status=
                            <code>{r.status}</code> · release_time=<code>{r.release_time}</code>
                            {" · file="} {r.file_path.split(/[\\/]/).pop() || "(empty)"}
                        </div>
                    ))
                )}

                <div style={headingStyle}>
                    release_queue ({diag.releaseQueueCount} total
                    {diag.releaseQueueCount > diag.releaseQueueSample.length &&
                        `, showing ${diag.releaseQueueSample.length}`}
                    )
                </div>
                {diag.releaseQueueSample.length === 0 ? (
                    <div style={{ color: colors.ink.medium }}>
                        (no rows — this is the disconnect: nothing in release_queue means the
                        calendar can't show a journey)
                    </div>
                ) : (
                    diag.releaseQueueSample.map((r) => (
                        <div key={r.id} style={rowStyle}>
                            #{r.id} · status=<code>{r.status}</code>
                            {r.is_promo ? " · promo" : ""} · airdate=
                            <code>{r.parsed_airdate || "(null)"}</code> · release_time=
                            <code>{r.release_time}</code> · file={" "}
                            {r.file_path.split(/[\\/]/).pop() || "(empty)"}
                        </div>
                    ))
                )}

                <div style={headingStyle}>
                    jobs ({diag.jobsCount} total
                    {diag.jobsCount > diag.jobsSample.length &&
                        `, showing ${diag.jobsSample.length}`}
                    )
                </div>
                {diag.jobsSample.length === 0 ? (
                    <div style={{ color: colors.ink.medium }}>(no rows)</div>
                ) : (
                    diag.jobsSample.map((j) => {
                        const isFailed = j.status === "failed";
                        return (
                            <div
                                key={j.id}
                                style={{
                                    ...rowStyle,
                                    color: isFailed ? colors.semantic.error : undefined,
                                }}
                            >
                                #{j.id} · <code>{j.timestamp}</code> · status=
                                <code>{j.status}</code> · {j.filename}
                                {j.error_message && (
                                    <div
                                        style={{
                                            marginTop: "2px",
                                            whiteSpace: "pre-wrap",
                                            color: colors.semantic.error,
                                        }}
                                    >
                                        error: {j.error_message}
                                    </div>
                                )}
                            </div>
                        );
                    })
                )}
            </div>
        );
    };

    const renderPromoRow = (program: CalendarProgram) => (
        <div key={program.id} style={journeyRowStyle}>
            <div style={journeyIdentStyle}>
                <div style={fileNameStyle} title={program.filename}>
                    {getBaseName(program.filename)}
                </div>
                <div style={profileSubStyle}>
                    <span>{program.profileName}</span>
                </div>
            </div>
            <div style={{ flex: "2 1 360px" }}>
                <span style={statusBadgeStyle(program.status)}>{program.status}</span>
                {program.releaseTime && (
                    <span style={{ ...stepMetaStyle, marginLeft: tokens.spacing.sm }}>
                        {formatReleaseTime(program.releaseTime)}
                    </span>
                )}
            </div>
            {/* WHY Remove instead of Retry while a promo is held: Retry looks
                the file up by its name in holding, which is not its source
                name. It only dropped the entry and stranded the file. */}
            {program.status === "scheduled" ? (
                <Button
                    variant="ghost"
                    size="sm"
                    title="Take this promo out without releasing it"
                    onClick={async () => {
                        const removed = await removePromo({
                            releaseQueueId: program.id,
                            filename: getBaseName(program.filename),
                            profileName: program.profileName,
                        });
                        if (removed) onChanged?.();
                    }}
                >
                    Remove
                </Button>
            ) : (
                <Button
                    variant="ghost"
                    size="sm"
                    loading={retryingIds.has(program.id)}
                    onClick={() => handleRetry(program)}
                >
                    Retry
                </Button>
            )}
            {program.errorMessage && <div style={errorTextStyle}>{program.errorMessage}</div>}
        </div>
    );

    return (
        <div style={overlayStyle} {...backdrop}>
            <div style={modalStyle}>
                {/* Header */}
                <div style={headerStyle}>
                    <div>
                        <h2 style={titleStyle}>{dayName}</h2>
                        <p style={dateSubtitleStyle}>{formattedDate}</p>
                    </div>
                    <Button variant="ghost" size="sm" onClick={onClose}>
                        ✕
                    </Button>
                </div>

                <div style={contentStyle}>
                    {/* Summary — matches the "This Week" tile counts. */}
                    {(programsExpected > 0 || promosExpected > 0) && (
                        <div style={sectionStyle}>
                            <div style={summaryBoxStyle}>
                                <p style={summaryTextStyle}>
                                    {programsReady} of {programsExpected}{" "}
                                    {programsExpected === 1 ? "program" : "programs"}
                                    {promosExpected > 0 && (
                                        <>
                                            {" · "}
                                            {promosReady} of {promosExpected}{" "}
                                            {promosExpected === 1 ? "promo" : "promos"}
                                        </>
                                    )}
                                    {" ready"}
                                </p>
                            </div>
                        </div>
                    )}

                    {/* Programs Today — one row per expected profile (incl. those
                        with no queue row, shown as "Awaiting download"). */}
                    {programProfileIds.length > 0 && (
                        <div style={sectionStyle}>
                            <h3 style={sectionTitleStyle}>Programs Today</h3>
                            {programProfileIds.map((id) => {
                                const p = profileForRow(id);
                                if (!p) return null;
                                return renderJourneyRow(p, !scheduledProfileIds.has(id));
                            })}
                        </div>
                    )}

                    {/* Promos — compact summary line; expand for the full list. */}
                    {allPromoRows.length > 0 && (
                        <div style={sectionStyle}>
                            <h3 style={sectionTitleStyle}>Promos ({allPromoRows.length})</h3>
                            <div style={promoSummaryStyle}>
                                {promoCounts.released > 0 && (
                                    <span style={promoCountStyle(colors.semantic.success)}>
                                        ✓ {promoCounts.released} released
                                    </span>
                                )}
                                {promoCounts.scheduled > 0 && (
                                    <span style={promoCountStyle(colors.semantic.info)}>
                                        ● {promoCounts.scheduled} scheduled
                                    </span>
                                )}
                                {promoCounts.processed > 0 && (
                                    <span style={promoCountStyle(colors.accent.primary)}>
                                        ● {promoCounts.processed} processed
                                    </span>
                                )}
                                {promoCounts.error > 0 && (
                                    <span style={promoCountStyle(colors.semantic.error)}>
                                        ✕ {promoCounts.error} error
                                    </span>
                                )}
                                <span style={{ marginLeft: "auto" }}>
                                    <Button
                                        variant="ghost"
                                        size="sm"
                                        onClick={() => setPromosExpanded((v) => !v)}
                                    >
                                        {promosExpanded ? "Hide" : "Show details"}
                                    </Button>
                                </span>
                            </div>
                            {promosExpanded && (
                                <div style={{ marginTop: tokens.spacing.sm }}>
                                    {allPromoRows.map(renderPromoRow)}
                                </div>
                            )}
                        </div>
                    )}

                    {/* Jobs — raw operational log for the day (only when the
                        caller loaded it; see the `jobs` prop). */}
                    {jobs && (
                    <div style={sectionStyle}>
                        <h3 style={sectionTitleStyle}>Jobs ({jobs.length})</h3>
                        {jobs.length > 0 ? (
                            <table style={jobTableStyle}>
                                <thead>
                                    <tr>
                                        <th style={tableHeaderStyle}>Time</th>
                                        <th style={tableHeaderStyle}>Filename</th>
                                        <th style={tableHeaderStyle}>Status</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {jobs.map((job) => (
                                        <tr key={job.id}>
                                            <td style={tableCellStyle}>{formatTime(job.timestamp)}</td>
                                            <td style={tableCellStyle}>
                                                <div>{job.filename}</div>
                                                {job.errorMessage && (
                                                    <div style={errorTextStyle}>{job.errorMessage}</div>
                                                )}
                                            </td>
                                            <td style={tableCellStyle}>
                                                <span style={statusBadgeStyle(job.status)}>{job.status}</span>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        ) : (
                            <div style={emptyStateStyle}>
                                {programProfileIds.length > 0
                                    ? "No jobs processed yet"
                                    : "No jobs scheduled for this day"}
                            </div>
                        )}
                    </div>
                    )}
                </div>
            </div>
        </div>
    );
};
