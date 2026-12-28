/**
 * Calendar Page - View delivery schedule, job history, and program release status.
 *
 * Shows:
 * - Expected shows based on profile schedules
 * - Job history (completed/failed jobs)  
 * - Release queue status (processed, scheduled, released programs)
 * - Manual confirmation of processed programs
 */
import React, { useEffect, useState, useMemo } from "react";
import { Card, Button, Select } from "../components";
import { StatusLamp } from "../components/ui/StatusLamp";
import { Readout, ReadoutRow } from "../components/ui/Readout";
import { useTheme } from "../theme";
import { lampForDelivery, type Lamp } from "../theme/statusColors";
import { Header } from "../components/layout/Header";
import { DayDetailsModal } from "../components/calendar";
import type { IShowProfile, IJob } from "../../shared/types";
import type { CalendarDay, CalendarProgram } from "../../main/services/calendarService";
import { summarizeDayStatuses, dayProfileIds } from "../../shared/dayStatusSummary";

interface CalendarProps {
  onNavigate: (path: string) => void;
}

export const Calendar: React.FC<CalendarProps> = ({ onNavigate }) => {
  // Every colour on this page comes from the theme. It used to carry about
  // fifty hard-coded dark hex values, so it ignored the theme entirely and
  // was near-unreadable in light mode.
  const { colors, tokens } = useTheme();
  const [profiles, setProfiles] = useState<IShowProfile[]>([]);
  // WHY: Default to an "All Profiles" view so the calendar reflects system-wide readiness.
  const [selectedProfile, setSelectedProfile] = useState<number | null>(null);
  const [jobs, setJobs] = useState<IJob[]>([]);
  const [currentMonth, setCurrentMonth] = useState(new Date());
  const [loading, setLoading] = useState(true);
  const [calendarData, setCalendarData] = useState<CalendarDay[]>([]);

  // Modal state
  const [showModal, setShowModal] = useState(false);
  const [selectedDate, setSelectedDate] = useState<Date>(new Date());

  useEffect(() => {
    loadProfiles();
  }, []);

  useEffect(() => {
    // WHY: Calendar data supports optional profile filtering; jobs do not, so we fan-out
    // when in All Profiles mode.
    loadJobs();
    loadCalendarData();

    // WHY periodic refresh: the engine processes files in the background (FTP polls,
    // folder watchers) without pushing notifications to the renderer.  Without this
    // interval the calendar only updates when the user manually changes profile/month.
    // 30 s is a good balance — near-real-time feedback without hammering SQLite IPC.
    const refreshInterval = setInterval(() => {
      loadCalendarData();
      loadJobs();
    }, 30_000);

    return () => clearInterval(refreshInterval);
  }, [selectedProfile, currentMonth, profiles]);

  const loadProfiles = async () => {
    try {
      const result = await window.bridgeApi.getProfiles();
      if (result.success && result.data) {
        setProfiles(result.data);
        // WHY: Default to "All Profiles"; user can filter down if needed.
        setSelectedProfile(null);
      }
    } catch (err) {
      console.error("Failed to load profiles:", err);
    } finally {
      setLoading(false);
    }
  };

  const toLocalDateKey = (date: Date): string => {
    // WHY: Calendar UI is based on local dates. Using toISOString() can shift dates
    // across timezones (midnight local becomes previous/next UTC day).
    const yyyy = date.getFullYear();
    const mm = String(date.getMonth() + 1).padStart(2, "0");
    const dd = String(date.getDate()).padStart(2, "0");
    return `${yyyy}-${mm}-${dd}`;
  };

  const loadJobs = async () => {
    // WHY: We want the full month, inclusive of the last day.
    // Using `new Date(year, month+1, 0)` creates a date at 00:00:00 local time, which can
    // exclude the entire last day when used as an inclusive `<= endDate` filter.
    const startDate = new Date(currentMonth.getFullYear(), currentMonth.getMonth(), 1, 0, 0, 0, 0);
    const endDate = new Date(
      currentMonth.getFullYear(),
      currentMonth.getMonth() + 1,
      0,
      23,
      59,
      59,
      999
    );

    try {
      if (selectedProfile) {
        const result = await window.bridgeApi.getJobsByDateRange(
          selectedProfile,
          startDate.toISOString(),
          endDate.toISOString()
        );
        if (result.success && result.data) {
          setJobs(result.data);
        }
        return;
      }

      if (profiles.length === 0) {
        // WHY: Avoid firing off an empty Promise.all before profiles are loaded.
        setJobs([]);
        return;
      }

      // All Profiles mode: pull completed jobs for each profile and merge.
      const profileIds = profiles.map((p) => p.id);
      const results = await Promise.all(
        profileIds.map((id) =>
          window.bridgeApi.getJobsByDateRange(id, startDate.toISOString(), endDate.toISOString())
        )
      );

      const merged: IJob[] = [];
      for (const r of results) {
        if (r.success && r.data) merged.push(...r.data);
      }

      // WHY: Jobs are shown as additional context; keep sort stable.
      merged.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
      setJobs(merged);
    } catch (err) {
      console.error("Failed to load jobs:", err);
    }
  };

  const loadCalendarData = async () => {
    // WHY toLocalDateKey and not toISOString(): the month is a LOCAL month.
    // toISOString() converts to UTC first, which shifts the date by a day in
    // any timezone ahead of UTC.
    const startDate = toLocalDateKey(new Date(currentMonth.getFullYear(), currentMonth.getMonth(), 1));
    const endDate = toLocalDateKey(new Date(currentMonth.getFullYear(), currentMonth.getMonth() + 1, 0));

    try {
      const result = await window.bridgeApi.getCalendarData?.(selectedProfile ?? undefined, startDate, endDate);
      if (result?.success && result.data) {
        setCalendarData(result.data);
      }
    } catch (err) {
      // Keep whatever is already on screen; a failed refresh is not worth
      // blanking the month for. The next 30 s refresh tries again.
      console.error("[Calendar] Failed to load calendar data:", err);
    }
  };

  const containerStyle: React.CSSProperties = {
    display: "flex",
    flexDirection: "column",
    gap: "12px",
    paddingTop: "16px",
  };

  const calendarHeaderStyle: React.CSSProperties = {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: "12px",
  };

  const monthNavStyle: React.CSSProperties = {
    display: "flex",
    gap: "12px",
    alignItems: "center",
  };

  const labelFace: React.CSSProperties = {
    fontFamily: tokens.fontFamily.label,
    fontWeight: tokens.fontWeight.semibold,
    letterSpacing: tokens.letterSpacing.wide,
    textTransform: "uppercase",
  };

  const monthLabelStyle: React.CSSProperties = {
    ...labelFace,
    fontSize: "18px",
    color: colors.ink.darkest,
    minWidth: "200px",
    textAlign: "center",
  };

  const calendarGridStyle: React.CSSProperties = {
    display: "grid",
    gridTemplateColumns: "repeat(7, minmax(0, 1fr))",
    gap: "4px",
  };

  const dayHeaderStyle: React.CSSProperties = {
    ...labelFace,
    padding: "6px 8px",
    textAlign: "left",
    color: colors.ink.medium,
    fontSize: "11px",
  };

  /**
   * The lamp for a whole day, from the same mapping as every other screen.
   * A day is one of: all delivered, all in but some held, something failed,
   * or something not in. "Not in" is red once the day has passed (a miss),
   * amber when it is today or imminent, and unlit while still ahead.
   */
  const lampForDay = (
    status: ReturnType<typeof getDayStatus>["status"],
    isPastDay: boolean,
    isToday: boolean
  ): Lamp | null => {
    switch (status) {
      case "none":
        return null;
      case "green":
        return lampForDelivery("released");
      case "blue":
        return lampForDelivery("held");
      case "purple":
        return lampForDelivery("error");
      case "red":
        // Nothing in and an airtime within 24 hours.
        return lampForDelivery("missing", { pastDay: isPastDay });
      case "yellow":
      case "gray":
      default:
        return lampForDelivery("missing", { pastDay: isPastDay, futureDay: !isPastDay && !isToday });
    }
  };

  const navigateMonth = (delta: number) => {
    setCurrentMonth(new Date(currentMonth.getFullYear(), currentMonth.getMonth() + delta, 1));
  };

  /**
   * Calculate if a show is expected on a given date based on its schedule
   */
  const isShowExpectedOnDate = (profile: IShowProfile, date: Date): boolean => {
    // WHY the active check: this page loads every profile so the filter can
    // offer them all, but a switched-off show is not expected to deliver. They
    // used to be counted, so weekday tiles read "6/14 shows" and never went
    // green. The To-Do week strip has always counted active shows only.
    if (!profile.active) return false;
    if (!profile.schedule?.enabled || !profile.schedule.daySchedule) return false;

    const dayOfWeek = date.getDay(); // 0 = Sunday, 6 = Saturday
    return !!profile.schedule.daySchedule[String(dayOfWeek)];
  };

  const getFilteredProfiles = (): IShowProfile[] => {
    if (!selectedProfile) return profiles;
    return profiles.filter((p) => p.id === selectedProfile);
  };

  /**
   * Set of profile IDs that are in "Continuously Updated" (rewrite) mode.
   *
   * WHY useMemo: profiles only changes when the user saves a profile or the page
   * loads — not on every calendar re-render.  Building a Set here means the badge
   * check inside the per-day pill loop is O(1) instead of O(profiles) per pill.
   */
  const rewriteProfileIds = useMemo(() => {
    const s = new Set<number>();
    for (const p of profiles) {
      // Match the same OR-logic used by profile-engine.ts:
      // either flag puts the profile into rewrite mode.
      if (p.source?.forceRedownload || p.source?.watchForChanges) {
        s.add(p.id);
      }
    }
    return s;
  }, [profiles]);

  const getExpectedProfilesForDate = (date: Date): IShowProfile[] => {
    // WHY: Expected shows should be based on schedule + filter selection.
    return getFilteredProfiles().filter((p) => isShowExpectedOnDate(p, date));
  };

  const parseAirtimeDateTime = (date: Date, airtime: string): Date | null => {
    try {
      const [hh, mm] = airtime.split(":").map((v) => parseInt(v, 10));
      if (Number.isNaN(hh) || Number.isNaN(mm)) return null;
      return new Date(date.getFullYear(), date.getMonth(), date.getDate(), hh, mm, 0, 0);
    } catch {
      return null;
    }
  };

  const isUrgentMissingForDate = (date: Date, expectedProfiles: IShowProfile[], missingProfileIds: number[]): boolean => {
    const now = new Date();
    for (const profile of expectedProfiles) {
      if (!missingProfileIds.includes(profile.id)) continue;
      // Look up day-specific airtime from daySchedule
      const dayEntry = profile.schedule?.daySchedule?.[String(date.getDay())];
      if (!dayEntry?.airtime) continue;
      const airtimeDt = parseAirtimeDateTime(date, dayEntry.airtime);
      if (!airtimeDt) continue;

      const hoursUntil = (airtimeDt.getTime() - now.getTime()) / (1000 * 60 * 60);
      // WHY: User expectation: red only when we're within ~24h of airtime and still missing.
      if (hoursUntil <= 24) return true;
    }
    return false;
  };

  /**
   * Calculate the tile colour for a day.
   * - Green: every show delivered (released, or processed straight to export)
   * - Purple: at least one show's latest attempt failed
   * - Blue: every show's file is in, some still held for release
   * - Yellow: some files in, some not
   * - Red / Gray: nothing in yet (red when an airtime is within 24 hours)
   * - None: nothing scheduled and nothing delivered this day
   */
  const getDayStatus = (
    date: Date,
    dayJobs: IJob[],
    dayPrograms: CalendarProgram[]
  ): {
    // NOTE: "green" is fully complete, "blue" is processed/ready, yellow partial,
    // red only for urgent missing, gray for non-urgent missing, purple for error.
    status: 'green' | 'blue' | 'yellow' | 'red' | 'gray' | 'purple' | 'none';
    expected: number;
    processed: number;
  } => {
    const expectedProfiles = getExpectedProfilesForDate(date);

    if (expectedProfiles.length === 0 && !dayPrograms.some((p) => !p.isPromo)) {
      return { status: 'none', expected: 0, processed: 0 };
    }

    // Program rows only: a promo on its own must not make a show look ready.
    const programsByProfile = new Map<number, CalendarProgram[]>();
    for (const p of dayPrograms) {
      if (p.isPromo) continue;
      if (!programsByProfile.has(p.profileId)) programsByProfile.set(p.profileId, []);
      programsByProfile.get(p.profileId)!.push(p);
    }

    // WHY the shared helpers: this tile used to have its own rule (a held
    // file counted as ready, any row for the show would do, scheduled shows
    // only). The week strip and day details use latest-row-wins over
    // scheduled-plus-delivered shows, so the same day could be complete here
    // and amber there. Both now come from dayStatusSummary.
    const profileIds = dayProfileIds(expectedProfiles.map((p) => p.id), programsByProfile);
    const counts = summarizeDayStatuses(profileIds, programsByProfile);
    const total = profileIds.length;

    // "N/M shows" counts delivered shows, matching "N of M programs ready" in
    // the day details window.
    const processed = counts.released;

    const missingProfileIds = profileIds.filter(
      (id) => (programsByProfile.get(id) ?? []).every((r) => r.status === "cancelled")
    );
    const urgentMissing = isUrgentMissingForDate(date, expectedProfiles, missingProfileIds);

    if (counts.released === total) return { status: 'green', expected: total, processed };
    if (counts.error > 0) return { status: 'purple', expected: total, processed };
    // Everything is in; some of it is held for its release time.
    if (counts.missing === 0) return { status: 'blue', expected: total, processed };
    if (counts.released + counts.scheduled > 0) return { status: 'yellow', expected: total, processed };
    // Nothing in yet: red only when an airtime is within a day.
    return { status: urgentMissing ? 'red' : 'gray', expected: total, processed };
  };

  const getReleaseQueuePrograms = (date: Date): CalendarProgram[] => {
    const dateStr = toLocalDateKey(date);
    const dayData = calendarData.find(d => d.date === dateStr);
    return dayData?.programs || [];
  };

  const getDayJobs = (date: Date): IJob[] => {
    const year = date.getFullYear();
    const month = date.getMonth();
    const day = date.getDate();
    return jobs.filter((job) => {
      const jobDate = new Date(job.timestamp);
      return jobDate.getFullYear() === year && jobDate.getMonth() === month && jobDate.getDate() === day;
    });
  };

  const getDaysInMonth = () => {
    const year = currentMonth.getFullYear();
    const month = currentMonth.getMonth();
    const firstDay = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const today = new Date();

    const days: {
      date: Date | null;
      jobs: IJob[];
      programs: CalendarProgram[];
      status: ReturnType<typeof getDayStatus>;
    }[] = [];

    // Empty cells before first day
    for (let i = 0; i < firstDay; i++) {
      days.push({
        date: null,
        jobs: [],
        programs: [],
        status: { status: 'none', expected: 0, processed: 0 },
      });
    }

    // Days of the month
    for (let day = 1; day <= daysInMonth; day++) {
      const date = new Date(year, month, day);
      const dayJobs = getDayJobs(date);
      const dayPrograms = getReleaseQueuePrograms(date);

      const status = getDayStatus(date, dayJobs, dayPrograms);
      days.push({ date, jobs: dayJobs, programs: dayPrograms, status });
    }

    return days;
  };

  const profileOptions = [
    { value: "", label: "All Profiles" },
    ...profiles.map((p) => ({ value: String(p.id), label: p.name })),
  ];

  const monthNames = [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
  ];

  const dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

  const today = new Date();

  return (
    <div style={containerStyle}>
      <Header title="Calendar" subtitle="View delivery schedule and job history" />

      {/* Profile Selector */}
      <Card>
        <Select
          label="Select Profile"
          options={profileOptions}
          value={selectedProfile ? String(selectedProfile) : ""}
          onChange={(v) => {
            if (!v) {
              setSelectedProfile(null);
              return;
            }
            setSelectedProfile(parseInt(v, 10));
          }}
        />
      </Card>

      {/* Calendar */}
      <Card>
        <div style={calendarHeaderStyle}>
          <div style={monthNavStyle}>
            <Button variant="ghost" size="sm" onClick={() => navigateMonth(-1)}>
              ← Previous
            </Button>
            <span style={monthLabelStyle}>
              {monthNames[currentMonth.getMonth()]} {currentMonth.getFullYear()}
            </span>
            <Button variant="ghost" size="sm" onClick={() => navigateMonth(1)}>
              Next →
            </Button>
          </div>
        </div>

        <div style={calendarGridStyle}>
          {/* Day headers */}
          {dayNames.map((day) => (
            <div key={day} style={dayHeaderStyle}>
              {day}
            </div>
          ))}

          {/* Calendar days */}
          {getDaysInMonth().map((day, i) => {
            if (!day.date) {
              return <div key={i} style={{ minHeight: "88px" }} />;
            }

            const isToday = day.date.toDateString() === today.toDateString();
            const isPastDay =
              !isToday &&
              day.date.getTime() < new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
            const { status, expected, processed } = day.status;
            const dayLamp = lampForDay(status, isPastDay, isToday);

            const hasClickableContent = expected > 0 || day.programs.length > 0 || day.jobs.length > 0;

            return (
              <div
                key={i}
                style={{
                  padding: "8px",
                  minHeight: "88px",
                  minWidth: 0,
                  // Today is marked by an ink frame and the inset well; the
                  // day's state is the lamp, not the tile's colour.
                  backgroundColor: isToday ? colors.background.tertiary : "transparent",
                  borderRadius: tokens.borderRadius.sm,
                  border: `1px solid ${isToday ? colors.ink.darkest : colors.ink.faint}`,
                  cursor: hasClickableContent ? "pointer" : "default",
                  // Past days recede: nothing there can be acted on any more.
                  opacity: isPastDay ? 0.7 : 1,
                }}
                onClick={() => {
                  if (!day.date) return;
                  if (!hasClickableContent) return;
                  setSelectedDate(day.date);
                  setShowModal(true);
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: "6px" }}>
                  <span style={{ fontFamily: tokens.fontFamily.mono, fontSize: "15px", fontWeight: 600, color: colors.ink.darkest }}>
                    {day.date.getDate()}
                  </span>
                  {expected > 0 && (
                    <span style={{ fontFamily: tokens.fontFamily.mono, fontSize: "11px", color: colors.ink.medium }}>
                      {processed}/{expected} shows
                    </span>
                  )}
                </div>

                {dayLamp && (
                  <div style={{ marginTop: "4px" }}>
                    <StatusLamp lamp={dayLamp} />
                  </div>
                )}

                {/* Release queue programs (max 2) */}
                {day.programs.slice(0, 2).map((program) => {
                  // A continuously-updated show's "processed" file is already
                  // in the export folder: for display it has been delivered.
                  const isRewriteProgram = rewriteProfileIds.has(program.profileId);
                  const effectiveStatus =
                    isRewriteProgram && program.status === "processed" ? "delivered" : program.status;
                  return (
                    <div
                      key={program.id}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "5px",
                        fontSize: "11px",
                        marginTop: "3px",
                        color: colors.ink.medium,
                        minWidth: 0,
                      }}
                      title={
                        `${program.filename}${program.isPromo ? " — Promo" : ""}${
                          isRewriteProgram ? " — Continuously Updated (always uses latest file)" : ""
                        }`
                      }
                    >
                      <StatusLamp dotOnly lamp={lampForDelivery(effectiveStatus)} />
                      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {program.profileName}
                        {program.isPromo && (
                          <span style={{ marginLeft: "4px", fontFamily: tokens.fontFamily.mono, fontSize: "10px", color: colors.ink.light }}>
                            PROMO
                          </span>
                        )}
                      </span>
                    </div>
                  );
                })}

                {/* Job list (max 1, to make room for release queue) */}
                {day.jobs.slice(0, 1).map((job) => (
                  <div
                    key={job.id}
                    style={{
                      fontFamily: tokens.fontFamily.mono,
                      fontSize: "10px",
                      marginTop: "3px",
                      color: job.status === "completed" ? colors.ink.light : colors.semantic.error,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {job.filename?.trim() ? job.filename : "Job"}
                  </div>
                ))}

                {/* Show more indicator if needed */}
                {(() => {
                  const totalItems = day.programs.length + day.jobs.length;
                  const visibleItems = Math.min(day.programs.length, 2) + Math.min(day.jobs.length, 1);
                  if (totalItems > visibleItems) {
                    return (
                      <div style={{ fontFamily: tokens.fontFamily.mono, fontSize: "10px", color: colors.ink.light, marginTop: "3px" }}>
                        +{totalItems - visibleItems} more
                      </div>
                    );
                  }
                  return null;
                })()}
              </div>
            );
          })}
        </div>
      </Card>

      {/* Stats Summary */}
      <Card title="Month Summary" padding="none">
        <ReadoutRow>
          <Readout label="Completed" value={jobs.filter((j) => j.status === "completed").length} />
          <Readout label="Failed" value={jobs.filter((j) => j.status === "failed").length} tone="red" />
          <Readout label="Total Jobs" value={jobs.length} />
        </ReadoutRow>
      </Card>

      {/* Day Details Modal */}
      <DayDetailsModal
        isOpen={showModal}
        onClose={() => setShowModal(false)}
        date={selectedDate}
        profiles={getFilteredProfiles()}
        jobs={getDayJobs(selectedDate)}
        calendarPrograms={getReleaseQueuePrograms(selectedDate)}
        onChanged={loadCalendarData}
      />
    </div>
  );
};
