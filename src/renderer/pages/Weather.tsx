/**
 * Weather Page — record-and-deliver workflow for the weather forecast.
 *
 * Layout top-to-bottom: status banner for the selected daypart, daypart chips
 * (3 on weekdays, 6 on Fridays with the weekend pre-record set), then the
 * three panels: Script → Recorder → Finalize. One weather:getPage round-trip
 * loads everything; panel actions call back into loadPage to refresh state.
 */
import React, { useEffect, useRef, useState } from "react";
import { Card, Button } from "../components";
import { Header } from "../components/layout/Header";
import { useTheme } from "../theme";
import {
  ScriptPanel,
  RecorderPanel,
  FinalizePanel,
  WeatherSettingsModal,
} from "../components/weather";
import type {
  WeatherPageData,
  WeatherDaypartKey,
  WeatherSettings,
} from "../../shared/weatherTypes";
import type { AudioProcessingConfig } from "../../shared/types";

interface WeatherProps {
  onNavigate: (path: string) => void;
}

/** Local HH:MM from an ISO timestamp (delivery times in the banner/chips). */
const fmtTime = (iso: string): string =>
  new Date(iso).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });

/** Basename of a delivered path — works for both / and \ separators. */
const basename = (p: string): string => p.split(/[\\/]/).pop() ?? p;

export const Weather: React.FC<WeatherProps> = ({ onNavigate: _onNavigate }) => {
  const { colors, tokens } = useTheme();

  const [pageData, setPageData] = useState<WeatherPageData | null>(null);
  const [selectedDaypartKey, setSelectedDaypartKey] = useState<WeatherDaypartKey | null>(null);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  // The editable copy of the script — panels edit this, not pageData.script.
  const [scriptText, setScriptText] = useState("");
  const [takePath, setTakePath] = useState<string | null>(null);
  // Per-take processing chain captured when the take was saved — delivered
  // as presetOverride so the aired sound matches the editor preview.
  const [takePreset, setTakePreset] = useState<AudioProcessingConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  // The composed text the current scriptText was seeded from. Comparing
  // against this (not pageData.script.text, which changes on every load)
  // tells us whether the announcer has hand-edited the script.
  const seededTextRef = useRef<string>("");

  /**
   * Fetches page data for a daypart. `forceScript` overwrites the editable
   * text even when the user has edits — used by the Refresh flow, which asks
   * for confirmation in ScriptPanel before getting here.
   */
  const loadPage = async (daypartKey?: WeatherDaypartKey, date?: string, forceScript = false) => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await window.bridgeApi.weatherGetPage(daypartKey, date);
      if (!res.success || !res.data) {
        setLoadError(res.error || "Failed to load weather page.");
        return;
      }
      const data = res.data;
      setPageData(data);

      // A block is (key + covered date) in v2 — switching DAYS with the same
      // block key still means a different script, so compare both.
      const daypartChanged =
        data.daypart.key !== selectedDaypartKey || data.selectedDate !== selectedDate;
      setSelectedDaypartKey(data.daypart.key);
      setSelectedDate(data.selectedDate);

      // Seed the editable script only when it's safe: a daypart switch, an
      // explicit force (post-confirm refresh), or the user hasn't diverged
      // from what we last seeded. Otherwise a background reload (e.g. after
      // delivery) would silently eat the announcer's edits.
      const composed = data.script?.text ?? "";
      const userEdited = scriptText !== seededTextRef.current;
      if (forceScript || daypartChanged || !userEdited) {
        setScriptText(composed);
        seededTextRef.current = composed;
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadPage();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleRefresh = async () => {
    // ScriptPanel has already confirmed discarding edits at this point.
    const res = await window.bridgeApi.weatherRefreshForecast();
    await loadPage(selectedDaypartKey ?? undefined, selectedDate ?? undefined, true);
    // loadPage owns most fetch-failure UI, but there is one invisible combo:
    // when the cache is still fresh (<30 min) getPage skips its own fetch, so
    // a failed explicit Refresh would otherwise show no error at all and the
    // button would appear to do nothing. Surface it through the same banner.
    if (!res.success) {
      setPageData((prev) =>
        prev ? { ...prev, fetchError: res.error ?? "Forecast refresh failed" } : prev
      );
    }
  };

  const handleDaypartSelect = (key: WeatherDaypartKey) => {
    if (key === selectedDaypartKey) return;
    // Switching blocks drops the current take: the take was read for a
    // different window's script and must not be delivered under another
    // block's CART dates.
    setTakePath(null);
    loadPage(key, selectedDate ?? undefined);
  };

  const handleDaySelect = (date: string) => {
    if (date === selectedDate) return;
    // Same reasoning as block switches — a take never crosses days.
    setTakePath(null);
    loadPage(undefined, date);
  };

  const handleDelivered = () => {
    setTakePath(null);
    loadPage(selectedDaypartKey ?? undefined, selectedDate ?? undefined);
  };

  const handleSettingsSaved = (s: WeatherSettings) => {
    // Reflect new templates/destination immediately without a full reload.
    setPageData((prev) => (prev ? { ...prev, settings: s } : prev));
    // Greeting/intro/sign-off pool changes alter the composed script — reload
    // to recompose (loadPage preserves user edits unless the text is untouched).
    loadPage(selectedDaypartKey ?? undefined, selectedDate ?? undefined);
  };

  // ── Derived state ────────────────────────────────────────────────────────
  const selectedStatus = pageData?.statuses.find((s) => s.daypart.key === selectedDaypartKey);
  const selectedDelivery = selectedStatus?.delivery ?? null;

  // ── Styles ───────────────────────────────────────────────────────────────
  const containerStyle: React.CSSProperties = {
    padding: "20px",
    display: "flex",
    flexDirection: "column",
    gap: "16px",
  };

  const chipRowStyle: React.CSSProperties = {
    display: "flex",
    alignItems: "center",
    gap: tokens.spacing.sm,
    flexWrap: "wrap",
  };

  const chipStyle = (active: boolean): React.CSSProperties => ({
    padding: "6px 14px",
    borderRadius: "999px",
    fontSize: tokens.fontSize.xs,
    fontWeight: 600,
    cursor: "pointer",
    border: `1px solid ${active ? colors.accent.primary : colors.ink.faint}`,
    backgroundColor: active ? `${colors.accent.primary}20` : "transparent",
    color: active ? colors.accent.primary : colors.ink.medium,
    transition: `all ${tokens.transition.fast}`,
    fontFamily: "inherit",
  });

  const calloutStyle: React.CSSProperties = {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    gap: tokens.spacing.sm,
    padding: "10px 14px",
    borderRadius: tokens.borderRadius.md,
    border: `1px solid ${colors.semantic.warning}`,
    backgroundColor: `${colors.semantic.warning}15`,
    color: colors.ink.darkest,
    fontSize: tokens.fontSize.sm,
  };

  const bannerStyle = (recorded: boolean): React.CSSProperties => ({
    display: "flex",
    alignItems: "center",
    gap: tokens.spacing.sm,
    fontSize: tokens.fontSize.md,
    fontWeight: tokens.fontWeight.semibold,
    color: recorded ? colors.semantic.success : colors.semantic.warning,
  });

  return (
    <>
      <Header
        title="Weather"
        subtitle={
          pageData
            ? `${pageData.days.find((d) => d.date === pageData.selectedDate)?.label ?? pageData.selectedDate} — ${pageData.daypart.label}`
            : undefined
        }
        actions={
          <Button variant="ghost" size="sm" onClick={() => setSettingsOpen(true)}>
            Settings
          </Button>
        }
      />

      <div style={containerStyle}>
        {/* Setup callout — a missing destination means finalize can't deliver. */}
        {pageData && !pageData.settings.destinationPath && (
          <div style={calloutStyle}>
            <span>Set a delivery folder to finish setup.</span>
            <Button variant="primary" size="sm" onClick={() => setSettingsOpen(true)}>
              Open Settings
            </Button>
          </div>
        )}

        {loadError && (
          <div style={{ ...calloutStyle, border: `1px solid ${colors.semantic.error}`, backgroundColor: `${colors.semantic.error}15` }}>
            <span>{loadError}</span>
            <Button variant="secondary" size="sm" onClick={() => loadPage(selectedDaypartKey ?? undefined, selectedDate ?? undefined)}>
              Retry
            </Button>
          </div>
        )}

        {loading && !pageData && (
          <div style={{ color: colors.ink.light, fontStyle: "italic", padding: "16px" }}>
            Loading weather page…
          </div>
        )}

        {pageData && (
          <>
            {/* ── Status banner for the selected block ───────────────────── */}
            <Card>
              {selectedDelivery ? (
                <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                  <div style={bannerStyle(true)}>
                    <span>✓</span>
                    <span>
                      Recorded &amp; delivered {fmtTime(selectedDelivery.deliveredAt)} —{" "}
                      {basename(selectedDelivery.deliveredPath)}
                    </span>
                  </div>
                  {/* Re-record is always allowed (v2): a fresh delivery
                      overwrites the file and becomes the new status. */}
                  <span style={{ fontSize: tokens.fontSize.xs, color: colors.ink.light }}>
                    You can re-record this block with the latest weather any time — the new
                    recording replaces the delivered file.
                  </span>
                </div>
              ) : (
                <div style={bannerStyle(false)}>
                  <span>●</span>
                  <span>Not yet recorded</span>
                </div>
              )}
            </Card>

            {/* ── Day strip (v2 any-day pre-recording) ───────────────────── */}
            <div style={chipRowStyle}>
              <span style={{ fontSize: tokens.fontSize.xs, color: colors.ink.light }}>Day:</span>
              {pageData.days.map((day) => (
                <button
                  key={day.date}
                  style={chipStyle(day.date === selectedDate)}
                  onClick={() => handleDaySelect(day.date)}
                >
                  {day.label}
                </button>
              ))}
            </div>

            {/* ── Block chips for the selected day ───────────────────────── */}
            <div style={chipRowStyle}>
              <span style={{ fontSize: tokens.fontSize.xs, color: colors.ink.light }}>Block:</span>
              {pageData.dayparts.map((d) => {
                const status = pageData.statuses.find((s) => s.daypart.key === d.key);
                return (
                  <button
                    key={d.key}
                    style={chipStyle(d.key === selectedDaypartKey)}
                    onClick={() => handleDaypartSelect(d.key)}
                  >
                    {status?.delivery ? "✓ " : ""}
                    {d.label}
                  </button>
                );
              })}
            </div>

            {/* ── Panels ─────────────────────────────────────────────────── */}
            <ScriptPanel
              script={pageData.script}
              text={scriptText}
              onTextChange={setScriptText}
              fetchedAt={pageData.fetchedAt}
              fetchError={pageData.fetchError}
              alerts={pageData.alerts}
              alertsError={pageData.alertsError}
              onRefresh={handleRefresh}
            />

            <RecorderPanel
              savedPreset={pageData.settings.preset}
              onTakeReady={(p, preset) => {
                setTakePath(p);
                setTakePreset(preset);
              }}
            />

            <FinalizePanel
              daypart={pageData.daypart}
              takePath={takePath}
              takePreset={takePreset}
              scriptText={scriptText}
              settings={pageData.settings}
              onDelivered={handleDelivered}
            />

            <WeatherSettingsModal
              open={settingsOpen}
              settings={pageData.settings}
              onClose={() => setSettingsOpen(false)}
              onSaved={handleSettingsSaved}
            />
          </>
        )}
      </div>
    </>
  );
};
