/**
 * History Page — "what happened?"
 *
 * To Do is about now: what is in flight and what needs the operator. This
 * page is about the past, in three views:
 *
 *   Jobs        every job still on record (about 30 days), filterable, with
 *               each file's timeline on click.
 *   Tag checks  what the automatic promo check decided, and what the operator
 *               then did. Where the two disagree is how the check gets tuned,
 *               and the evidence for trusting auto-approve on a show.
 *   Engine log  the engine's own running commentary since the app started.
 *
 * It replaced the Activity page, which showed only the last ten jobs and was
 * organised around release-name collisions. Collisions are now a warning at
 * the top of Jobs (and on To Do), found by a corrected rule in shared/history.
 *
 * Everything here is read-only.
 */
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Card, Button, Select, Input, Tabs } from "../components";
import { Header } from "../components/layout/Header";
import { StatusLamp } from "../components/ui/StatusLamp";
import { Readout, ReadoutRow } from "../components/ui/Readout";
import { useTheme } from "../theme";
import { getActivityLevelColor, type Lamp } from "../theme/statusColors";
import {
  filterHistoryJobs,
  findReleaseCollisions,
  tagCheckAgreement,
  type HistoryJob,
  type TagCheckAgreement,
} from "../../shared/history";
import type { ActivityEvent, IShowProfile } from "../../shared/types";
import type { TagReviewListItem } from "../../main/database/repositories/tagReviewRepo";

interface HistoryProps {
  onNavigate: (path: string) => void;
}

/** How many rows to draw before asking. Thousands of rows at once is slow. */
const PAGE_SIZE = 100;

/** "Nov 17, 08:21" in local time; the raw text if it cannot be parsed. */
const formatWhen = (iso: string): string => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
};

/**
 * A job's result as a lamp. A finished job is routine, so it is unlit: green
 * is kept for "went to air", which a job finishing is not. Only a failure, or
 * work in progress, lights up.
 */
const lampForJob = (status: string): Lamp => {
  switch (status) {
    case "completed":
      return { lamp: "off", word: "Processed" };
    case "failed":
      return { lamp: "red", word: "Failed" };
    case "processing":
      return { lamp: "white", word: "Processing" };
    case "pending":
      return { lamp: "off", word: "Queued" };
    default:
      return { lamp: "off", word: status || "Unknown" };
  }
};

const OUTCOME_WORDS: Record<string, string> = {
  approved: "Operator approved",
  rejected: "Operator rejected",
  auto_approved: "Released automatically",
  pending: "Waiting for operator",
  removed: "Operator removed",
  replaced: "Replaced by a newer copy",
};

/** The lamp and word for how the check and the operator compared. */
const lampForAgreement = (a: TagCheckAgreement): Lamp => {
  switch (a) {
    case "missed":
      // The check passed something a person then rejected: a real miss.
      return { lamp: "red", word: "Check missed it" };
    case "overruled":
      return { lamp: "amber", word: "Operator overruled" };
    case "agreed":
      return { lamp: "off", word: "Agreed" };
    case "unattended":
      return { lamp: "off", word: "Not listened to" };
    case "closed":
      return { lamp: "off", word: "Not compared" };
    case "open":
    default:
      return { lamp: "off", word: "Open" };
  }
};

export const History: React.FC<HistoryProps> = ({ onNavigate }) => {
  const { colors, tokens } = useTheme();

  const [jobs, setJobs] = useState<HistoryJob[]>([]);
  const [reviews, setReviews] = useState<TagReviewListItem[]>([]);
  const [events, setEvents] = useState<ActivityEvent[]>([]);
  const [profiles, setProfiles] = useState<IShowProfile[]>([]);
  // null = not loaded yet; "" = loaded fine; otherwise what went wrong.
  const [loadError, setLoadError] = useState<string | null>(null);

  // Jobs filters
  const [showFilter, setShowFilter] = useState<string>("");
  const [statusFilter, setStatusFilter] = useState<string>("");
  const [dayFilter, setDayFilter] = useState<string>("");
  const [textFilter, setTextFilter] = useState<string>("");
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  // Expanded rows
  const [openJobId, setOpenJobId] = useState<number | null>(null);
  const [timeline, setTimeline] = useState<Array<{ type: string; at: string; message: string }> | null>(null);
  const [timelineError, setTimelineError] = useState("");
  const [openReviewId, setOpenReviewId] = useState<number | null>(null);

  const loadAll = useCallback(async () => {
    try {
      // Each source is independent: one failing must not blank the others.
      const [jobsRes, reviewsRes, eventsRes, profilesRes] = await Promise.all([
        window.bridgeApi.getHistoryJobs(30),
        window.bridgeApi.getHistoryTagReviews(300),
        window.bridgeApi.getRecentActivity(),
        window.bridgeApi.getProfiles(),
      ]);
      if (jobsRes.success && jobsRes.data) setJobs(jobsRes.data);
      if (reviewsRes.success && reviewsRes.data) setReviews(reviewsRes.data);
      if (eventsRes.success && eventsRes.data) setEvents(eventsRes.data);
      if (profilesRes.success && profilesRes.data) setProfiles(profilesRes.data);
      const failed = [jobsRes, reviewsRes].find((r) => !r.success);
      setLoadError(failed ? failed.error || "Some history could not be loaded." : "");
    } catch (err) {
      console.error("[History] Load failed:", err);
      setLoadError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    // setState only happens after the awaits inside loadAll.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadAll();
    // History changes slowly; 30 s keeps it fresh without pressure on IPC.
    const t = setInterval(loadAll, 30_000);
    return () => clearInterval(t);
  }, [loadAll]);

  const filteredJobs = useMemo(
    () =>
      filterHistoryJobs(jobs, {
        profileId: showFilter ? Number(showFilter) : null,
        status: statusFilter || null,
        day: dayFilter || null,
        text: textFilter,
      }),
    [jobs, showFilter, statusFilter, dayFilter, textFilter]
  );

  const collisions = useMemo(() => findReleaseCollisions(jobs, profiles), [jobs, profiles]);

  const reviewCounts = useMemo(() => {
    const counts = { total: reviews.length, agreed: 0, missed: 0, overruled: 0 };
    for (const r of reviews) {
      const a = tagCheckAgreement(r.verdict, r.outcome);
      if (a === "agreed") counts.agreed++;
      else if (a === "missed") counts.missed++;
      else if (a === "overruled") counts.overruled++;
    }
    return counts;
  }, [reviews]);

  const openTimeline = async (jobId: number) => {
    if (openJobId === jobId) {
      setOpenJobId(null);
      return;
    }
    setOpenJobId(jobId);
    setTimeline(null);
    setTimelineError("");
    try {
      const res = await window.bridgeApi.getJobTimeline(jobId);
      if (res.success && res.data) setTimeline(res.data.events);
      else setTimelineError(res.error || "No timeline is available for this job.");
    } catch (err) {
      setTimelineError(err instanceof Error ? err.message : String(err));
    }
  };

  // ── Styles ────────────────────────────────────────────────────────────────
  const mono: React.CSSProperties = { fontFamily: tokens.fontFamily.mono, fontSize: "12px" };
  const rowStyle: React.CSSProperties = {
    display: "grid",
    alignItems: "center",
    gap: "12px",
    padding: "8px 2px",
    borderBottom: `1px solid ${colors.ink.faint}`,
    cursor: "pointer",
  };
  const wellStyle: React.CSSProperties = {
    backgroundColor: colors.background.tertiary,
    border: `1px solid ${colors.ink.faint}`,
    borderRadius: tokens.borderRadius.sm,
    padding: "10px 12px",
    margin: "6px 0 10px",
    fontSize: "12px",
    color: colors.ink.dark,
    lineHeight: 1.6,
  };
  const emptyStyle: React.CSSProperties = { padding: "24px", textAlign: "center", color: colors.ink.light };
  const clip: React.CSSProperties = { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 };

  const showOptions = [
    { value: "", label: "All shows" },
    ...profiles.map((p) => ({ value: String(p.id), label: p.name })),
  ];
  const statusOptions = [
    { value: "", label: "Any result" },
    { value: "completed", label: "Processed" },
    { value: "failed", label: "Failed" },
    { value: "processing", label: "Processing" },
    { value: "pending", label: "Queued" },
  ];

  // ── Jobs ──────────────────────────────────────────────────────────────────
  const jobsTab = (
    <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
      {collisions.length > 0 && (
        <div style={{ ...wellStyle, margin: 0, borderLeft: `3px solid ${colors.semantic.warning}` }}>
          <div style={{ marginBottom: "4px" }}>
            <StatusLamp
              lamp={{ lamp: "amber", word: "Release name clash" }}
              label={`${collisions.length} release ${collisions.length === 1 ? "name is" : "names are"} used by more than one file`}
            />
          </div>
          Different files that are renamed to the same release name for the same date overwrite each
          other in the automation folder. Give each show its own release name on its Metadata tab.
          {collisions.map((c) => (
            <div key={`${c.releaseName}-${c.fileDate}`} style={{ ...mono, marginTop: "4px" }}>
              {c.releaseName}
              {c.fileDate ? ` (${c.fileDate})` : ""}: {Array.from(new Set(c.jobs.map((j) => j.profileName))).join(", ")}
            </div>
          ))}
        </div>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: "12px", alignItems: "end" }}>
        <Select label="Show" options={showOptions} value={showFilter} onChange={(v) => { setShowFilter(v); setVisibleCount(PAGE_SIZE); }} />
        <Select label="Result" options={statusOptions} value={statusFilter} onChange={(v) => { setStatusFilter(v); setVisibleCount(PAGE_SIZE); }} />
        <Input label="Processed on" type="date" value={dayFilter} onChange={(e) => { setDayFilter(e.target.value); setVisibleCount(PAGE_SIZE); }} />
        <Input label="Search" type="text" placeholder="Filename or show" value={textFilter} onChange={(e) => { setTextFilter(e.target.value); setVisibleCount(PAGE_SIZE); }} />
      </div>

      <div style={{ ...mono, color: colors.ink.medium }} data-testid="history-job-count">
        {filteredJobs.length} of {jobs.length} jobs
      </div>

      {filteredJobs.length === 0 ? (
        <div style={emptyStyle}>
          {jobs.length === 0 ? "No jobs on record yet." : "No jobs match these filters."}
        </div>
      ) : (
        <div>
          {filteredJobs.slice(0, visibleCount).map((job) => (
            <React.Fragment key={job.id}>
              <div
                role="button"
                tabIndex={0}
                aria-expanded={openJobId === job.id}
                style={{ ...rowStyle, gridTemplateColumns: "118px minmax(0, 1fr) minmax(0, 1.4fr) 110px 56px" }}
                onClick={() => openTimeline(job.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    openTimeline(job.id);
                  }
                }}
              >
                <span style={{ ...mono, color: colors.ink.medium }}>{formatWhen(job.timestamp)}</span>
                <span style={{ ...clip, fontWeight: 500, color: colors.ink.darkest }}>{job.profileName}</span>
                <span style={{ ...mono, ...clip, color: colors.ink.medium }} title={job.filename}>
                  {job.filename.split(/[/\\]/).pop()}
                </span>
                <StatusLamp lamp={lampForJob(job.status)} />
                <span style={{ ...mono, color: colors.ink.light, textAlign: "right" }}>
                  {typeof job.durationSeconds === "number" ? `${job.durationSeconds.toFixed(1)}s` : ""}
                </span>
              </div>
              {openJobId === job.id && (
                <div style={wellStyle}>
                  {job.errorMessage && (
                    <div style={{ color: colors.semantic.error, marginBottom: "6px", whiteSpace: "pre-wrap" }}>
                      {job.errorMessage}
                    </div>
                  )}
                  {timelineError ? (
                    <div style={{ color: colors.ink.medium }}>{timelineError}</div>
                  ) : !timeline ? (
                    <div style={{ color: colors.ink.light }}>Loading timeline…</div>
                  ) : timeline.length === 0 ? (
                    <div style={{ color: colors.ink.light }}>No timeline events recorded.</div>
                  ) : (
                    timeline.map((ev, i) => (
                      <div key={i} style={{ display: "flex", gap: "10px" }}>
                        <span style={{ ...mono, color: colors.ink.light, flexShrink: 0 }}>{formatWhen(ev.at)}</span>
                        <span>{ev.message}</span>
                      </div>
                    ))
                  )}
                  <div style={{ marginTop: "8px" }}>
                    <Button variant="ghost" size="sm" onClick={() => onNavigate(`/profiles/${job.profileId}`)}>
                      Open show
                    </Button>
                  </div>
                </div>
              )}
            </React.Fragment>
          ))}
          {filteredJobs.length > visibleCount && (
            <div style={{ padding: "12px 0", textAlign: "center" }}>
              <Button variant="ghost" size="sm" onClick={() => setVisibleCount((n) => n + PAGE_SIZE)}>
                Show {Math.min(PAGE_SIZE, filteredJobs.length - visibleCount)} more
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );

  // ── Tag checks ────────────────────────────────────────────────────────────
  const checksTab = (
    <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
      <ReadoutRow>
        <Readout label="Checked" value={reviewCounts.total} />
        <Readout label="Agreed" value={reviewCounts.agreed} />
        <Readout label="Check missed it" value={reviewCounts.missed} tone="red" />
        <Readout label="Operator overruled" value={reviewCounts.overruled} tone="amber" />
      </ReadoutRow>
      <div style={{ fontSize: "12px", color: colors.ink.medium, maxWidth: "760px" }}>
        Every promo tag mix is checked automatically. "Check missed it" means the check passed a mix
        that an operator then rejected; those are the ones to look at before turning on auto-approve
        for a show. "Not listened to" means it was released on the check's word alone.
      </div>

      {reviews.length === 0 ? (
        <div style={emptyStyle}>No promo tags have been checked yet.</div>
      ) : (
        <div>
          {reviews.map((r) => {
            const agreement = tagCheckAgreement(r.verdict, r.outcome);
            const isOpen = openReviewId === r.id;
            return (
              <React.Fragment key={r.id}>
                <div
                  role="button"
                  tabIndex={0}
                  aria-expanded={isOpen}
                  style={{ ...rowStyle, gridTemplateColumns: "118px minmax(0, 1fr) minmax(0, 1.2fr) 96px 170px 160px" }}
                  onClick={() => setOpenReviewId(isOpen ? null : r.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setOpenReviewId(isOpen ? null : r.id);
                    }
                  }}
                >
                  <span style={{ ...mono, color: colors.ink.medium }}>{formatWhen(r.createdAt)}</span>
                  <span style={{ ...clip, fontWeight: 500, color: colors.ink.darkest }}>{r.profileName}</span>
                  <span style={{ ...mono, ...clip, color: colors.ink.medium }} title={r.filename}>{r.filename}</span>
                  <StatusLamp
                    lamp={r.verdict === "flag" ? { lamp: "amber", word: "Flagged" } : { lamp: "off", word: "Passed" }}
                  />
                  <span style={{ fontSize: "12px", color: colors.ink.medium }}>
                    {OUTCOME_WORDS[r.outcome] ?? r.outcome}
                  </span>
                  <StatusLamp lamp={lampForAgreement(agreement)} />
                </div>
                {isOpen && (
                  <div style={wellStyle}>
                    {r.flags.length > 0 ? (
                      <ul style={{ margin: "0 0 6px", paddingLeft: "18px" }}>
                        {r.flags.map((f, i) => (
                          <li key={i}>{f}</li>
                        ))}
                      </ul>
                    ) : (
                      <div>The check found nothing wrong.</div>
                    )}
                    {r.insertionSec != null && (
                      <div style={mono}>Tag placed at {r.insertionSec.toFixed(1)}s ({r.cueSource ?? "unknown"} cue)</div>
                    )}
                    {r.lastWords && <div>Last words heard: “{r.lastWords}”</div>}
                  </div>
                )}
              </React.Fragment>
            );
          })}
        </div>
      )}
    </div>
  );

  // ── Engine log ────────────────────────────────────────────────────────────
  const logTab = (
    <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
      <div style={{ fontSize: "12px", color: colors.ink.medium }}>
        The engine's last {events.length} events since the app started (it keeps the most recent 50).
        For anything older, use Jobs.
      </div>
      {events.length === 0 ? (
        <div style={emptyStyle}>Nothing has happened since the app started.</div>
      ) : (
        events.map((ev, i) => (
          <div
            key={`${ev.at}-${i}`}
            style={{ display: "flex", gap: "10px", padding: "5px 2px", borderBottom: `1px solid ${colors.ink.faint}`, fontSize: "12px" }}
          >
            <span style={{ ...mono, color: colors.ink.light, flexShrink: 0 }}>{formatWhen(ev.at)}</span>
            {ev.profileName && (
              <span style={{ fontWeight: 500, color: colors.ink.darkest, flexShrink: 0 }}>{ev.profileName}</span>
            )}
            <span style={{ color: getActivityLevelColor(ev.level, colors) }}>{ev.message}</span>
          </div>
        ))
      )}
    </div>
  );

  return (
    <>
      <Header
        title="History"
        subtitle="What was processed, how promo tags were checked, and what the engine has been doing"
        actions={
          <Button variant="ghost" size="sm" onClick={loadAll}>
            Refresh
          </Button>
        }
      />
      <div style={{ paddingTop: "16px", display: "flex", flexDirection: "column", gap: "12px" }}>
        {loadError && (
          <div style={{ ...wellStyle, margin: 0, color: colors.semantic.error }}>
            Some history could not be loaded: {loadError}
          </div>
        )}
        {/* Tabs sit on the page (their sticky bar is page-coloured); each
            view is its own panel underneath. */}
        <Tabs
          tabs={[
            { id: "jobs", label: `Jobs (${jobs.length})`, content: <Card>{jobsTab}</Card> },
            { id: "checks", label: `Tag checks (${reviews.length})`, content: <Card>{checksTab}</Card> },
            { id: "log", label: "Engine log", content: <Card>{logTab}</Card> },
          ]}
        />
      </div>
    </>
  );
};
