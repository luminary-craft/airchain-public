/**
 * ScheduleReleaseTab - Unified configuration for Schedule and Automation Release.
 *
 * PURPOSE: Lets users configure (a) when a show airs and (b) when the finished
 * file should land in the automation watchfolder.  These two settings are tightly
 * coupled, so they live in a single tab.
 *
 * KEY UX IMPROVEMENT over the previous two-tab design:
 *   - Removed the separate "Delivery Window / deliveryWindowHours" field that
 *     duplicated the meaning of "Hours Before Airtime" without controlling anything
 *     different.  Previously users had to set BOTH fields and the interaction
 *     between them was confusing (e.g. release 12h before airtime vs. expect
 *     delivery 6h before airtime — the alert fired after the file should already
 *     have been released).
 *   - Added a **Live Preview** card that shows the user exactly what date and
 *     time a file will land in automation for the next scheduled airdate.  This
 *     makes the "24th airs but file appears on the 22nd" scenario transparent.
 *   - Per-day airtime scheduling: each day can now have its own airtime and
 *     optional release time, supporting shows that air at different times on
 *     different days.
 *   - Queue release strategy: holds files until midnight after the last
 *     consecutive air date, ideal for weekly runs.
 */

import React, { useState, useEffect, useMemo } from "react";
import { useTheme } from "../../theme";
import type { ScheduleConfig, ReleaseConfig, DayScheduleEntry } from "../../../shared/types";
import { Card, Toggle } from "../../components";
import { getScheduledDays, getDayEntry, calculateQueueReleaseDate, getFileDateShiftDays } from "../../../shared/scheduleUtils";

interface ScheduleReleaseTabProps {
    scheduleValue: ScheduleConfig | undefined;
    onScheduleChange: (schedule: ScheduleConfig | undefined) => void;
    releaseValue: ReleaseConfig | undefined;
    onReleaseChange: (release: ReleaseConfig | undefined) => void;
}

const defaultSchedule: ScheduleConfig = {
    enabled: false,
    frequency: "daily",
    // WHY daySchedule instead of flat daysOfWeek+airtime: each day can now have
    // its own airtime and optional per-day release time override.
    daySchedule: {
        "1": { airtime: "08:00" },
        "2": { airtime: "08:00" },
        "3": { airtime: "08:00" },
        "4": { airtime: "08:00" },
        "5": { airtime: "08:00" },
    },
};

const defaultRelease: ReleaseConfig = {
    enabled: false,
    strategy: "before",
    hoursBefore: 12,
};

const DAYS_OF_WEEK = [
    { value: 0, label: "Sun" },
    { value: 1, label: "Mon" },
    { value: 2, label: "Tue" },
    { value: 3, label: "Wed" },
    { value: 4, label: "Thu" },
    { value: 5, label: "Fri" },
    { value: 6, label: "Sat" },
];

// ─── Preview helpers ─────────────────────────────────────────────────────────

const DAY_NAMES  = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTH_NAMES = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];

/** Format a Date as "Mon Feb 24" */
const fmtDate = (d: Date): string =>
    `${DAY_NAMES[d.getDay()]} ${MONTH_NAMES[d.getMonth()]} ${d.getDate()}`;

/** Format a Date as "Mon Feb 24 at 8:00 PM" */
const fmtDateTime = (d: Date): string => {
    const h  = d.getHours();
    const m  = d.getMinutes();
    const h12 = (h % 12) || 12;
    const ap  = h < 12 ? "AM" : "PM";
    return `${fmtDate(d)} at ${h12}:${String(m).padStart(2, "0")} ${ap}`;
};

/**
 * Calculates the next scheduled airdate + release datetime for the preview block.
 *
 * Mirrors the logic in ProfileEngine.calculateReleaseTime() so the UI preview
 * and the actual engine behaviour stay in sync.
 *
 * WHY in the renderer (not an IPC call): this is pure deterministic math with no
 * I/O; keeping it local avoids async round-trips on every keypress.
 */
function buildPreview(
    schedule: ScheduleConfig,
    release:  ReleaseConfig,
): {
    airdateLabel:    string;
    releaseLabel:    string;
    crossesDayBound: boolean; // true when release falls on a different calendar day than airdate
} | null {
    const daySchedule = schedule.daySchedule;
    if (!daySchedule || Object.keys(daySchedule).length === 0) return null;

    // ── Find the next scheduled day ────────────────────────────────────────
    const today = new Date();
    let nextAirdate: Date | null = null;
    let nextDayEntry: DayScheduleEntry | null = null;

    for (let offset = 0; offset < 7; offset++) {
        const candidate = new Date(today);
        candidate.setDate(today.getDate() + offset);
        const entry = getDayEntry(daySchedule, candidate.getDay());
        if (entry) {
            nextAirdate = candidate;
            nextDayEntry = entry;
            break;
        }
    }
    if (!nextAirdate || !nextDayEntry) return null;

    // ── Anchor airtime on that day ─────────────────────────────────────────
    const [hh, mm] = nextDayEntry.airtime.split(":").map(Number);
    if (isNaN(hh) || isNaN(mm)) return null;

    const airtimeDate = new Date(nextAirdate);
    airtimeDate.setHours(hh, mm, 0, 0);

    // ── Apply release strategy (mirrors profile-engine.calculateReleaseTime) ─
    let releaseDate: Date;

    if (release.strategy === "queue") {
        // WHY: Queue strategy releases at midnight after the last consecutive air date.
        // Pass frequency so weekly shows use block-aware scanning.
        releaseDate = calculateQueueReleaseDate(nextAirdate, daySchedule, schedule.frequency);
    } else if (release.strategy === "before") {
        const hoursBefore = release.hoursBefore || 12;
        releaseDate = new Date(nextAirdate);
        releaseDate.setHours(hh, mm, 0, 0);
        releaseDate.setHours(releaseDate.getHours() - hoursBefore);
    } else {
        // "custom" strategy — per-day releaseTime or fall back to airtime
        const releaseTime = nextDayEntry.releaseTime || nextDayEntry.airtime;
        const [ch, cm] = releaseTime.split(":").map(Number);
        if (isNaN(ch) || isNaN(cm)) return null;
        releaseDate = new Date(nextAirdate);
        releaseDate.setHours(ch, cm, 0, 0);
    }

    return {
        airdateLabel:    fmtDateTime(airtimeDate),
        releaseLabel:    release.strategy === "queue"
            ? `${fmtDateTime(releaseDate)} (after last airing)`
            : fmtDateTime(releaseDate),
        // WHY we surface this explicitly: most users don't realise "12 hours before
        // an 8AM show" means the file drops the *previous* evening — highlighting
        // the day boundary prevents surprise.
        crossesDayBound: releaseDate.toDateString() !== airtimeDate.toDateString(),
    };
}

// ─── Component ───────────────────────────────────────────────────────────────

export const ScheduleReleaseTab: React.FC<ScheduleReleaseTabProps> = ({
    scheduleValue,
    onScheduleChange,
    releaseValue,
    onReleaseChange,
}) => {
    const { colors, tokens } = useTheme();

    // Local state for edits
    const [schedule, setSchedule] = useState<ScheduleConfig>(scheduleValue || defaultSchedule);
    const [release,  setRelease ] = useState<ReleaseConfig>(releaseValue   || defaultRelease);

    // Sync when parent profile data changes (e.g. after load)
    useEffect(() => { if (scheduleValue) setSchedule(scheduleValue); }, [scheduleValue]);
    useEffect(() => { if (releaseValue)  setRelease(releaseValue);   }, [releaseValue]);

    // WHY: Derive toggle state from data — if all airtimes are identical, show compact mode.
    const hasPerDayTimes = useMemo(() => {
        if (!schedule.daySchedule) return false;
        const entries = Object.values(schedule.daySchedule);
        if (entries.length <= 1) return false;
        return !entries.every((e) => e.airtime === entries[0].airtime);
    }, [schedule.daySchedule]);

    const [showPerDay, setShowPerDay] = useState(hasPerDayTimes);

    // ── Live preview (recalculates on every schedule/release change) ────────
    const preview = useMemo(() => buildPreview(schedule, release), [schedule, release]);

    // ── Handlers ────────────────────────────────────────────────────────────

    /** Master toggle — enabling schedule auto-enables release as well. */
    const handleEnabledChange = (enabled: boolean) => {
        const updatedSchedule = { ...schedule, enabled };
        setSchedule(updatedSchedule);
        onScheduleChange(enabled ? updatedSchedule : undefined);

        if (!enabled) {
            onReleaseChange(undefined);
        } else {
            const updatedRelease = { ...release, enabled: true };
            setRelease(updatedRelease);
            onReleaseChange(updatedRelease);
        }
    };

    const updateSchedule = (updates: Partial<ScheduleConfig>) => {
        const updated = { ...schedule, ...updates };
        setSchedule(updated);
        onScheduleChange(updated.enabled ? updated : undefined);
    };

    const updateRelease = (updates: Partial<ReleaseConfig>) => {
        const updated = { ...release, ...updates };
        setRelease(updated);
        onReleaseChange(schedule.enabled ? updated : undefined);
    };

    /**
     * Toggle a day on/off in the daySchedule map.
     * WHY we default new days to the last existing entry's airtime: users typically
     * add days that share the same time slot, so copying avoids re-entry.
     */
    const toggleDay = (day: number) => {
        const key = String(day);
        const current = schedule.daySchedule || {};
        if (current[key]) {
            // Remove the day
            const { [key]: _, ...rest } = current;
            updateSchedule({ daySchedule: rest });
        } else {
            // Add the day, defaulting airtime to the last existing entry's value
            const existingEntries = Object.values(current);
            const defaultAirtime = existingEntries.length > 0
                ? existingEntries[existingEntries.length - 1].airtime
                : "08:00";
            updateSchedule({
                daySchedule: { ...current, [key]: { airtime: defaultAirtime } },
            });
        }
    };

    // ── Styles ───────────────────────────────────────────────────────────────

    const sectionStyle: React.CSSProperties = {
        display: "flex",
        flexDirection: "column",
        gap: tokens.spacing.lg,
    };

    const inputStyle: React.CSSProperties = {
        padding: "8px",
        borderRadius: tokens.borderRadius.md,
        border: `1px solid ${colors.ink.faint}`,
        backgroundColor: colors.background.tertiary,
        color: colors.ink.darkest,
        fontSize: tokens.fontSize.md,
    };

    const dayBtnStyle = (selected: boolean): React.CSSProperties => ({
        padding: "6px 14px",
        borderRadius: tokens.borderRadius.md,
        border: `2px solid ${selected ? colors.accent.primary : colors.ink.faint}`,
        backgroundColor: selected ? colors.accent.primary : "transparent",
        color: selected ? colors.background.primary : colors.ink.medium,
        cursor: "pointer",
        fontWeight: tokens.fontWeight.semibold,
        fontSize: tokens.fontSize.sm,
        transition: "all 0.2s",
    });

    const radioCardStyle = (active: boolean): React.CSSProperties => ({
        display: "flex",
        alignItems: "center",
        gap: "12px",
        cursor: "pointer",
        padding: "12px",
        borderRadius: tokens.borderRadius.md,
        border: `1px solid ${active ? colors.accent.primary : colors.ink.faint}`,
        backgroundColor: active ? `${colors.accent.primary}10` : "transparent",
    });

    /** Number of days currently selected in the schedule */
    const selectedDayCount = Object.keys(schedule.daySchedule || {}).length;

    // ── Render ───────────────────────────────────────────────────────────────

    return (
        <div style={sectionStyle}>

            {/* ── Master toggle ─────────────────────────────────────────── */}
            <Card
                title="Schedule & Release"
                subtitle="Configure when this show airs and when the finished file lands in your automation folder."
            >
                <Toggle
                    label="Enable Schedule & Release System"
                    checked={schedule.enabled}
                    onChange={handleEnabledChange}
                />
                <div style={{ marginTop: tokens.spacing.sm, fontSize: tokens.fontSize.sm, color: colors.ink.light }}>
                    Activates calendar tracking, the holding directory, and timed automation delivery.
                </div>
            </Card>

            {schedule.enabled && (
                <>
                    {/* ── Airtime ───────────────────────────────────────── */}
                    <Card title="Airtime Schedule" subtitle="When does this show air?">
                        <div style={{ display: "flex", flexDirection: "column", gap: tokens.spacing.md }}>

                            {/* Days of week */}
                            <div>
                                <label style={{
                                    display: "block",
                                    marginBottom: tokens.spacing.xs,
                                    fontWeight: tokens.fontWeight.medium,
                                    color: colors.ink.darkest,
                                }}>
                                    Days of Week
                                </label>
                                <div style={{ display: "flex", flexWrap: "wrap", gap: tokens.spacing.xs }}>
                                    {DAYS_OF_WEEK.map((day) => (
                                        <button
                                            key={day.value}
                                            type="button"
                                            onClick={() => toggleDay(day.value)}
                                            style={dayBtnStyle(!!schedule.daySchedule?.[String(day.value)])}
                                        >
                                            {day.label}
                                        </button>
                                    ))}
                                </div>
                            </div>

                            {/* Per-day toggle — only shown when 2+ days selected */}
                            {selectedDayCount > 1 && (
                                <div style={{ display: "flex", alignItems: "center", gap: tokens.spacing.sm }}>
                                    <label style={{ fontSize: tokens.fontSize.sm, color: colors.ink.medium }}>
                                        Per-day air times
                                    </label>
                                    <input
                                        type="checkbox"
                                        checked={showPerDay}
                                        onChange={(e) => setShowPerDay(e.target.checked)}
                                    />
                                </div>
                            )}

                            {/* Airtime picker: compact (all same) or per-day table */}
                            {!showPerDay ? (
                                /* Compact mode: single time input updates ALL days */
                                <div>
                                    <label style={{
                                        display: "block",
                                        marginBottom: tokens.spacing.xs,
                                        fontWeight: tokens.fontWeight.medium,
                                        color: colors.ink.darkest,
                                    }}>
                                        Airtime
                                    </label>
                                    <input
                                        type="time"
                                        value={Object.values(schedule.daySchedule || {})[0]?.airtime || "08:00"}
                                        onChange={(e) => {
                                            const updated = { ...schedule.daySchedule };
                                            for (const key of Object.keys(updated)) {
                                                updated[key] = { ...updated[key], airtime: e.target.value };
                                            }
                                            updateSchedule({ daySchedule: updated });
                                        }}
                                        style={inputStyle}
                                    />
                                </div>
                            ) : (
                                /* Expanded mode: per-day rows with air time + optional release time */
                                <div>
                                    <table style={{ width: "100%", borderCollapse: "collapse" }}>
                                        <thead>
                                            <tr>
                                                <th style={{
                                                    textAlign: "left",
                                                    padding: `${tokens.spacing.xs} ${tokens.spacing.sm}`,
                                                    fontSize: tokens.fontSize.sm,
                                                    color: colors.ink.medium,
                                                    borderBottom: `1px solid ${colors.ink.faint}`,
                                                }}>
                                                    Day
                                                </th>
                                                <th style={{
                                                    textAlign: "left",
                                                    padding: `${tokens.spacing.xs} ${tokens.spacing.sm}`,
                                                    fontSize: tokens.fontSize.sm,
                                                    color: colors.ink.medium,
                                                    borderBottom: `1px solid ${colors.ink.faint}`,
                                                }}>
                                                    Air Time
                                                </th>
                                                {release.strategy === "custom" && (
                                                    <th style={{
                                                        textAlign: "left",
                                                        padding: `${tokens.spacing.xs} ${tokens.spacing.sm}`,
                                                        fontSize: tokens.fontSize.sm,
                                                        color: colors.ink.medium,
                                                        borderBottom: `1px solid ${colors.ink.faint}`,
                                                    }}>
                                                        Release Time
                                                    </th>
                                                )}
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {DAYS_OF_WEEK
                                                .filter((day) => schedule.daySchedule?.[String(day.value)])
                                                .map((day) => {
                                                    const key = String(day.value);
                                                    const entry = schedule.daySchedule[key];
                                                    return (
                                                        <tr key={key}>
                                                            <td style={{
                                                                padding: `${tokens.spacing.xs} ${tokens.spacing.sm}`,
                                                                fontWeight: tokens.fontWeight.semibold,
                                                                color: colors.ink.darkest,
                                                                fontSize: tokens.fontSize.sm,
                                                            }}>
                                                                {day.label}
                                                            </td>
                                                            <td style={{ padding: `${tokens.spacing.xs} ${tokens.spacing.sm}` }}>
                                                                <input
                                                                    type="time"
                                                                    value={entry.airtime}
                                                                    onChange={(e) => {
                                                                        const updated = { ...schedule.daySchedule };
                                                                        updated[key] = { ...updated[key], airtime: e.target.value };
                                                                        updateSchedule({ daySchedule: updated });
                                                                    }}
                                                                    style={{ ...inputStyle, padding: "4px 8px" }}
                                                                />
                                                            </td>
                                                            {release.strategy === "custom" && (
                                                                <td style={{ padding: `${tokens.spacing.xs} ${tokens.spacing.sm}` }}>
                                                                    <input
                                                                        type="time"
                                                                        value={entry.releaseTime || entry.airtime}
                                                                        onChange={(e) => {
                                                                            const updated = { ...schedule.daySchedule };
                                                                            updated[key] = { ...updated[key], releaseTime: e.target.value };
                                                                            updateSchedule({ daySchedule: updated });
                                                                        }}
                                                                        style={{ ...inputStyle, padding: "4px 8px" }}
                                                                    />
                                                                </td>
                                                            )}
                                                        </tr>
                                                    );
                                                })}
                                        </tbody>
                                    </table>
                                </div>
                            )}
                        </div>
                    </Card>

                    {/* ── Release strategy ──────────────────────────────── */}
                    <Card
                        title="Automation Delivery"
                        subtitle="When should the finished file be moved from the holding folder into automation?"
                    >
                        <div style={{ display: "flex", flexDirection: "column", gap: tokens.spacing.md }}>

                            {/* Option A: N hours before airtime */}
                            <label style={radioCardStyle(release.strategy === "before")}>
                                <input
                                    type="radio"
                                    checked={release.strategy === "before"}
                                    onChange={() => updateRelease({ strategy: "before" })}
                                />
                                <div style={{ flex: 1 }}>
                                    <div style={{ fontWeight: tokens.fontWeight.semibold, color: colors.ink.darkest }}>
                                        Hours Before Airtime
                                        <span style={{ marginLeft: "6px", fontSize: tokens.fontSize.xs, color: colors.accent.primary, fontWeight: tokens.fontWeight.normal }}>
                                            Recommended
                                        </span>
                                    </div>
                                    <div style={{ fontSize: tokens.fontSize.sm, color: colors.ink.light }}>
                                        Deliver a set number of hours before the show airs
                                    </div>
                                </div>
                                {release.strategy === "before" && (
                                    <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                                        <input
                                            type="number"
                                            min="1"
                                            max="72"
                                            value={release.hoursBefore || 12}
                                            onChange={(e) =>
                                                updateRelease({ hoursBefore: parseInt(e.target.value) || 12 })
                                            }
                                            onClick={(e) => e.stopPropagation()}
                                            style={{ ...inputStyle, width: "60px", padding: "4px 8px" }}
                                        />
                                        <span style={{ fontSize: tokens.fontSize.sm, color: colors.ink.medium }}>
                                            hours
                                        </span>
                                    </div>
                                )}
                            </label>

                            {/* Option B: Fixed clock time (per-day in expanded mode) */}
                            <label style={radioCardStyle(release.strategy === "custom")}>
                                <input
                                    type="radio"
                                    checked={release.strategy === "custom"}
                                    onChange={() => updateRelease({ strategy: "custom" })}
                                />
                                <div style={{ flex: 1 }}>
                                    <div style={{ fontWeight: tokens.fontWeight.semibold, color: colors.ink.darkest }}>
                                        Fixed Daily Time
                                    </div>
                                    <div style={{ fontSize: tokens.fontSize.sm, color: colors.ink.light }}>
                                        Deliver at a specific time each day (set per-day in the schedule table above)
                                    </div>
                                </div>
                            </label>

                            {/* Option C: Queue — release after last airing */}
                            <label style={radioCardStyle(release.strategy === "queue")}>
                                <input
                                    type="radio"
                                    name="releaseStrategy"
                                    value="queue"
                                    checked={release.strategy === "queue"}
                                    onChange={() => updateRelease({ strategy: "queue" })}
                                />
                                <div style={{ flex: 1 }}>
                                    <div style={{ fontWeight: tokens.fontWeight.semibold, color: colors.ink.darkest }}>
                                        Queue (After Airing)
                                    </div>
                                    <div style={{ fontSize: tokens.fontSize.sm, color: colors.ink.light }}>
                                        Hold files until all scheduled airings have passed
                                    </div>
                                </div>
                            </label>
                            {release.strategy === "queue" && (
                                <div style={{ marginLeft: tokens.spacing.lg, display: "flex", flexDirection: "column", gap: tokens.spacing.sm }}>
                                    <p style={{ fontSize: tokens.fontSize.sm, color: colors.ink.medium, margin: 0 }}>
                                        Releases at midnight the day after the last scheduled air date passes.
                                    </p>
                                    {/* WHY this exists: the queue calculation scans BACKWARD from a
                                        file's airdate to find the previous episode's last airing. When
                                        one file covers a whole week, that scan must first collapse the
                                        airing span to its start — otherwise it finds a day belonging to
                                        the SAME episode and releases mid-block.

                                        WHY it is no longer gated on selectedDayCount > 1: a single-air-day
                                        show hits this too whenever the supplier dates the file for a
                                        different day than the station airs it. Nightwatch airs Saturday
                                        22:30 from a file dated Sunday; the scan started at Sunday, found
                                        Saturday one day back, mistook that for the previous week, and
                                        released at Sunday midnight — 90 minutes AFTER the broadcast it
                                        was meant to feed, every week for months. The fix was already
                                        built; the checkbox was just unreachable for a 1-day schedule. */}
                                    <label style={{
                                        display: "flex",
                                        alignItems: "flex-start",
                                        gap: tokens.spacing.sm,
                                        cursor: "pointer",
                                    }}>
                                        <input
                                            type="checkbox"
                                            style={{ marginTop: "3px" }}
                                            checked={schedule.frequency === "weekly"}
                                            onChange={(e) => updateSchedule({
                                                frequency: e.target.checked ? "weekly" : "daily",
                                            })}
                                        />
                                        <span style={{ fontSize: tokens.fontSize.sm, color: colors.ink.medium }}>
                                            One file covers the whole week (not a separate file per air day)
                                            <span style={{ display: "block", color: colors.ink.light, fontSize: tokens.fontSize.xs, marginTop: "2px" }}>
                                                {selectedDayCount > 1
                                                    ? "Tick for a weekend show that airs the same episode on every selected day."
                                                    : "Tick for a weekly show — especially if the file's date differs from the day you air it."}
                                            </span>
                                        </span>
                                    </label>
                                </div>
                            )}
                        </div>
                    </Card>

                    {/* ── File date vs air day ──────────────────────────── */}
                    {/* WHY: some suppliers date a file for a different day than
                        the station airs it (Nightwatch is dated Sunday and airs
                        Saturday; Tunes for Life Weekend is dated Saturday and
                        airs Sunday). The calendar places a file by the date in
                        its name, so those shows sat on the wrong day and read
                        as "missed" on the day they aired. This tells the
                        calendar which day the file is really for. It is
                        display-only: release timing is set above and unchanged. */}
                    <Card
                        title="File Date"
                        subtitle="Which day the date in the filename refers to"
                    >
                        <label style={{ display: "flex", flexDirection: "column", gap: tokens.spacing.xs }}>
                            <span style={{ fontSize: tokens.fontSize.sm, color: colors.ink.medium }}>
                                Files for this show are dated
                            </span>
                            <select
                                data-testid="file-date-shift"
                                value={String(getFileDateShiftDays(schedule))}
                                onChange={(e) => {
                                    const days = parseInt(e.target.value, 10);
                                    // 0 is stored as "not set" so untouched profiles stay unchanged.
                                    updateSchedule({
                                        fileDateShiftDays: Number.isFinite(days) && days !== 0 ? days : undefined,
                                    });
                                }}
                                style={{
                                    padding: tokens.spacing.sm,
                                    borderRadius: tokens.borderRadius.sm,
                                    border: `1px solid ${colors.ink.faint}`,
                                    backgroundColor: colors.background.secondary,
                                    color: colors.ink.darkest,
                                    fontSize: tokens.fontSize.sm,
                                    maxWidth: "360px",
                                }}
                            >
                                <option value="0">the day they air (normal)</option>
                                <option value="1">the day BEFORE they air</option>
                                <option value="-1">the day AFTER they air</option>
                            </select>
                            <span style={{ fontSize: tokens.fontSize.xs, color: colors.ink.light }}>
                                Only changes which day the show appears on in the calendar and To Do.
                                It does not change when the file is released.
                            </span>
                        </label>
                    </Card>

                    {/* ── Live Preview ──────────────────────────────────── */}
                    {preview ? (
                        <Card
                            title="Delivery Preview"
                            subtitle="What this configuration means for the next scheduled show"
                        >
                            <div style={{
                                display: "flex",
                                flexDirection: "column",
                                gap: tokens.spacing.sm,
                                padding: tokens.spacing.md,
                                backgroundColor: colors.background.secondary,
                                borderRadius: tokens.borderRadius.md,
                                border: `1px solid ${colors.ink.faint}`,
                            }}>
                                {/* Row 1: Air time */}
                                <div style={{ display: "flex", alignItems: "baseline", gap: tokens.spacing.sm }}>
                                    <span style={{
                                        fontSize: tokens.fontSize.sm,
                                        color: colors.ink.light,
                                        minWidth: "130px",
                                    }}>
                                        Show airs:
                                    </span>
                                    <span style={{
                                        fontWeight: tokens.fontWeight.semibold,
                                        color: colors.ink.darkest,
                                        fontSize: tokens.fontSize.md,
                                    }}>
                                        {preview.airdateLabel}
                                    </span>
                                </div>

                                {/* Divider */}
                                <div style={{ borderTop: `1px solid ${colors.ink.faint}`, margin: `${tokens.spacing.xs} 0` }} />

                                {/* Row 2: Delivery time */}
                                <div style={{ display: "flex", alignItems: "baseline", gap: tokens.spacing.sm }}>
                                    <span style={{
                                        fontSize: tokens.fontSize.sm,
                                        color: colors.ink.light,
                                        minWidth: "130px",
                                    }}>
                                        Delivered to automation:
                                    </span>
                                    <span style={{
                                        fontWeight: tokens.fontWeight.semibold,
                                        // Highlight orange if the file is released on a DIFFERENT day
                                        color: preview.crossesDayBound ? colors.accent.warning ?? colors.accent.primary : colors.accent.success ?? colors.ink.darkest,
                                        fontSize: tokens.fontSize.md,
                                    }}>
                                        {preview.releaseLabel}
                                    </span>
                                </div>

                                {/* Row 3: Alert note */}
                                <div style={{ display: "flex", alignItems: "baseline", gap: tokens.spacing.sm }}>
                                    <span style={{
                                        fontSize: tokens.fontSize.sm,
                                        color: colors.ink.light,
                                        minWidth: "130px",
                                    }}>
                                        Alert if missed:
                                    </span>
                                    <span style={{
                                        fontSize: tokens.fontSize.sm,
                                        color: colors.ink.medium,
                                    }}>
                                        Same as delivery time — an email alert fires if no file is queued by then
                                    </span>
                                </div>

                                {/* Cross-day call-out */}
                                {preview.crossesDayBound && (
                                    <div style={{
                                        marginTop: tokens.spacing.xs,
                                        padding: `${tokens.spacing.xs} ${tokens.spacing.sm}`,
                                        backgroundColor: `${colors.accent.primary}15`,
                                        borderRadius: tokens.borderRadius.sm,
                                        border: `1px solid ${colors.accent.primary}40`,
                                        fontSize: tokens.fontSize.xs,
                                        color: colors.ink.medium,
                                    }}>
                                        This show's file will be delivered the <strong>day before it airs</strong>.
                                        That's intentional — automation gets the file early so it's ready when the show starts.
                                    </div>
                                )}
                            </div>
                        </Card>
                    ) : selectedDayCount === 0 ? (
                        <Card title="Delivery Preview">
                            <div style={{ fontSize: tokens.fontSize.sm, color: colors.ink.light, fontStyle: "italic" }}>
                                Select at least one scheduled day to see the delivery preview.
                            </div>
                        </Card>
                    ) : null}
                </>
            )}
        </div>
    );
};
