/**
 * PromoWaveformVisualizer — dual-track waveform display for promo + tag mixing.
 *
 * Interaction model:
 *   Hover           → ghost tag overlay floats with cursor (preview)
 *   Quick click     → seek the waveform to that position and start playback
 *   Hold 500 ms     → commits the position as the insertion point AND triggers
 *                     a server-side FFmpeg mix at that point. When the mix is
 *                     ready, WaveSurfer's audio source is swapped to the mixed
 *                     result so Play auditions the actual ducked output.
 *   Drag marker     → fine-tune the insertion point (commits + remixes on release)
 *
 * Why hold + auto-mix (instead of separate "Preview Mix" button):
 *   The user holds where the tag should go and immediately hears the result.
 *   No extra clicks, no hunting for a button — the hover preview leads naturally
 *   into the hold gesture.
 *
 * Auto vs Manual detection mode:
 *   The visualizer maintains its own `previewSec` state, so hold/drag work the
 *   same in either mode. In Manual mode `onInsertionChange` is wired up and the
 *   committed position is persisted to the profile config. In Auto mode it isn't,
 *   so the held position is preview-only — the actual processing pipeline still
 *   uses the auto-detection algorithm.
 *
 * File loading:
 *   Electron's renderer sandbox blocks file:// URL access. Files are loaded via
 *   bridgeApi.readAudioFile() → base64 → Blob URL → WaveSurfer. Blob URLs are
 *   revoked on unmount / file change.
 */
import React, { useEffect, useRef, useState, useCallback } from "react";
import WaveSurfer from "wavesurfer.js";
import { useTheme } from "../../theme";
import { Button } from "../ui/Button";

// ── Constants ──────────────────────────────────────────────────────────────────

/**
 * How long the user must press-and-hold before the mix is triggered.
 * Long enough to distinguish from a quick click-to-seek; short enough to feel
 * responsive. The hold progress is shown visually so the duration is discoverable.
 */
const HOLD_DURATION_MS = 500;

// ── Types ──────────────────────────────────────────────────────────────────────

export interface PromoWaveformVisualizerProps {
  promoFile:     string | null;
  tagFile:       string | null;
  insertionSec:  number;
  duckAttackMs:  number;
  duckReleaseMs: number;
  /** Used by the FFmpeg preview mix (passes exact duck level) */
  duckLevelDb?:  number;
  /** Used by the FFmpeg preview mix (passes tag gain) */
  tagGainDb?:    number;
  /** Wired in Manual mode only — committed positions persist to profile config */
  onInsertionChange?: (newSec: number) => void;
}

type MixState = "none" | "mixing" | "ready" | "error";

// ── Helpers ────────────────────────────────────────────────────────────────────

function formatTime(sec: number): string {
  if (!sec || !isFinite(sec)) return "0:00.0";
  const m = Math.floor(sec / 60);
  const s = (sec % 60).toFixed(1).padStart(4, "0");
  return `${m}:${s}`;
}

/** Convert a base64 audio payload (from IPC) to a revocable Blob URL. */
function base64ToBlobUrl(data: string, mimeType: string): string {
  const bytes = atob(data);
  const arr   = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) arr[i] = bytes.charCodeAt(i);
  return URL.createObjectURL(new Blob([arr], { type: mimeType }));
}

async function loadAsBlobUrl(
  filePath: string,
  onError: (msg: string) => void
): Promise<string | null> {
  try {
    const result = await window.bridgeApi.readAudioFile(filePath);
    if (!result.success || !result.data) {
      onError(result.error ?? "Failed to read file");
      return null;
    }
    return base64ToBlobUrl(result.data.data, result.data.mimeType);
  } catch (err) {
    onError(err instanceof Error ? err.message : String(err));
    return null;
  }
}

// ── Component ──────────────────────────────────────────────────────────────────

export const PromoWaveformVisualizer: React.FC<PromoWaveformVisualizerProps> = ({
  promoFile,
  tagFile,
  insertionSec,
  duckAttackMs,
  duckReleaseMs,
  duckLevelDb  = -14,
  tagGainDb    = 0,
  onInsertionChange,
}) => {
  const { colors, tokens } = useTheme();

  // ── DOM refs ───────────────────────────────────────────────────────────────
  const promoContainerRef = useRef<HTMLDivElement>(null);
  const tagContainerRef   = useRef<HTMLDivElement>(null);
  const timelineRef       = useRef<HTMLDivElement>(null);

  // ── WaveSurfer instances ───────────────────────────────────────────────────
  const promoWsRef = useRef<WaveSurfer | null>(null);
  const tagWsRef   = useRef<WaveSurfer | null>(null);

  // ── Blob URLs ──────────────────────────────────────────────────────────────
  // promoBlob = original promo file (kept around so we can revert from a mix)
  // tagBlob   = tag file used by the small overlay waveform
  // mixBlob   = most recent FFmpeg mix output, swapped into WaveSurfer when ready
  const promoBlobRef = useRef<string | null>(null);
  const tagBlobRef   = useRef<string | null>(null);
  const mixBlobRef   = useRef<string | null>(null);

  // ── Hold-to-mix tracking ───────────────────────────────────────────────────
  // We use rAF rather than setTimeout so the progress indicator stays smooth.
  const holdRafRef   = useRef<number | null>(null);
  const holdStartRef = useRef<number | null>(null); // performance.now() at mousedown
  const holdSecRef   = useRef<number | null>(null); // committed position when hold completes

  // Drag tracking — true while the user is dragging the marker handle
  const markerDragRef = useRef<boolean>(false);

  // ── Playback / loading state ───────────────────────────────────────────────
  const [promoDuration, setPromoDuration] = useState(0);
  const [tagDuration,   setTagDuration]   = useState(0);
  const [currentTime,   setCurrentTime]   = useState(0);
  const [isPlaying,     setIsPlaying]     = useState(false);
  const [promoLoading,  setPromoLoading]  = useState(false);
  const [tagLoading,    setTagLoading]    = useState(false);
  const [promoError,    setPromoError]    = useState<string | null>(null);
  const [tagError,      setTagError]      = useState<string | null>(null);

  // ── Preview position ───────────────────────────────────────────────────────
  // Independent of the insertionSec prop so hold/drag work in Auto mode too.
  // Synced from the prop on prop changes; updated locally on hold/drag.
  const [previewSec, setPreviewSec] = useState(insertionSec);

  // ── Mix state ──────────────────────────────────────────────────────────────
  const [mixState, setMixState] = useState<MixState>("none");
  const [mixError, setMixError] = useState<string | null>(null);

  // ── Hover & hold visuals ───────────────────────────────────────────────────
  const [hoverFrac,    setHoverFrac]    = useState<number | null>(null);
  const [holdFrac,     setHoldFrac]     = useState<number | null>(null);
  const [holdProgress, setHoldProgress] = useState(0);  // 0..1

  // ── Theme ──────────────────────────────────────────────────────────────────
  const promoColor         = colors.accent.primary;
  const promoProgressColor = colors.accent.secondary ?? colors.accent.primary;
  const tagColor           = colors.semantic.warning;

  // ── Sync preview position from prop ────────────────────────────────────────
  // When the parent changes insertionSec (e.g., user types a Cue Point value),
  // mirror it into local state so the marker reflects the manual edit.
  useEffect(() => { setPreviewSec(insertionSec); }, [insertionSec]);

  // ── Load promo → WaveSurfer ────────────────────────────────────────────────

  useEffect(() => {
    if (!promoContainerRef.current || !promoFile) return;
    let cancelled = false;

    promoWsRef.current?.destroy();
    promoWsRef.current = null;
    if (promoBlobRef.current) { URL.revokeObjectURL(promoBlobRef.current); promoBlobRef.current = null; }
    if (mixBlobRef.current)   { URL.revokeObjectURL(mixBlobRef.current);   mixBlobRef.current   = null; }

    setPromoError(null); setPromoLoading(true); setCurrentTime(0); setPromoDuration(0);
    setMixState("none"); setMixError(null);

    loadAsBlobUrl(promoFile, (msg) => { if (!cancelled) { setPromoError(msg); setPromoLoading(false); } })
      .then((blobUrl) => {
        if (cancelled || !blobUrl || !promoContainerRef.current) return;
        promoBlobRef.current = blobUrl;

        const ws = WaveSurfer.create({
          container:     promoContainerRef.current,
          waveColor:     promoColor,
          progressColor: promoProgressColor,
          height:        80,
          barWidth: 2, barGap: 1, barRadius: 2,
          // WHY interact: false — we own the click logic so we can distinguish
          // a quick click (seek) from a press-and-hold (commit + mix).
          interact: false,
          url: blobUrl,
        });

        ws.on("ready",      () => { if (!cancelled) { setPromoDuration(ws.getDuration()); setPromoLoading(false); } });
        ws.on("timeupdate", (t) => { if (!cancelled) setCurrentTime(t); });
        ws.on("play",       () => { if (!cancelled) setIsPlaying(true);  });
        ws.on("pause",      () => { if (!cancelled) setIsPlaying(false); });
        ws.on("finish",     () => { if (!cancelled) { setIsPlaying(false); setCurrentTime(0); } });
        ws.on("error",      (e) => { if (!cancelled) { setPromoError(String(e)); setPromoLoading(false); } });

        promoWsRef.current = ws;
      });

    return () => {
      cancelled = true;
      promoWsRef.current?.destroy(); promoWsRef.current = null;
      if (promoBlobRef.current) { URL.revokeObjectURL(promoBlobRef.current); promoBlobRef.current = null; }
      if (mixBlobRef.current)   { URL.revokeObjectURL(mixBlobRef.current);   mixBlobRef.current   = null; }
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [promoFile]);

  // ── Load tag → tag WaveSurfer (overlay) ────────────────────────────────────

  useEffect(() => {
    if (!tagContainerRef.current || !tagFile) return;
    let cancelled = false;

    tagWsRef.current?.destroy(); tagWsRef.current = null;
    if (tagBlobRef.current) { URL.revokeObjectURL(tagBlobRef.current); tagBlobRef.current = null; }

    setTagError(null); setTagLoading(true); setTagDuration(0);

    loadAsBlobUrl(tagFile, (msg) => { if (!cancelled) { setTagError(msg); setTagLoading(false); } })
      .then((blobUrl) => {
        if (cancelled || !blobUrl || !tagContainerRef.current) return;
        tagBlobRef.current = blobUrl;

        const ws = WaveSurfer.create({
          container:     tagContainerRef.current,
          waveColor:     tagColor,
          progressColor: `${tagColor}88`,
          height: 60, barWidth: 2, barGap: 1, barRadius: 2,
          interact: false,
          url: blobUrl,
        });

        ws.on("ready", () => { if (!cancelled) { setTagDuration(ws.getDuration()); setTagLoading(false); } });
        ws.on("error", (e) => { if (!cancelled) { setTagError(String(e)); setTagLoading(false); } });

        tagWsRef.current = ws;
      });

    return () => {
      cancelled = true;
      tagWsRef.current?.destroy(); tagWsRef.current = null;
      if (tagBlobRef.current) { URL.revokeObjectURL(tagBlobRef.current); tagBlobRef.current = null; }
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tagFile]);

  // ── Cancel any in-flight hold animation on unmount ─────────────────────────
  useEffect(() => () => {
    if (holdRafRef.current) cancelAnimationFrame(holdRafRef.current);
  }, []);

  // ── Playback controls ──────────────────────────────────────────────────────

  const handlePlayPause = useCallback(() => {
    const ws = promoWsRef.current;
    if (!ws) return;
    if (isPlaying) {
      ws.pause();
    } else {
      ws.play();
    }
  }, [isPlaying]);

  const handleStop = useCallback(() => {
    promoWsRef.current?.stop();
    setCurrentTime(0);
  }, []);

  // ── Mix orchestration ──────────────────────────────────────────────────────
  //
  // triggerMix:    runs FFmpeg in main, swaps the WaveSurfer source to the result.
  // resetToPromo:  reverts to the original promo audio so Play hears it raw again.

  const triggerMix = useCallback(async (insertSec: number) => {
    if (!promoFile || !tagFile) return;

    setMixState("mixing");
    setMixError(null);

    // Pause current playback while the mix renders — playing one source while we
    // load another in the same WaveSurfer can leave it in an inconsistent state.
    promoWsRef.current?.pause();

    const result = await window.bridgeApi.previewPromoMix(
      promoFile,
      tagFile,
      insertSec,
      { duckLevelDb, duckAttackMs, duckReleaseMs, tagGainDb }
    );

    if (!result.success || !result.data) {
      setMixState("error");
      setMixError(result.error ?? "Mix failed");
      return;
    }

    // Revoke the previous mix blob before replacing it
    if (mixBlobRef.current) { URL.revokeObjectURL(mixBlobRef.current); mixBlobRef.current = null; }

    const blobUrl = base64ToBlobUrl(result.data.data, result.data.mimeType);
    mixBlobRef.current = blobUrl;

    // Swap WaveSurfer's source — keep the same instance so duration/playhead
    // tracking continue working without recreating event handlers.
    promoWsRef.current?.load(blobUrl);
    setMixState("ready");
  }, [promoFile, tagFile, duckLevelDb, duckAttackMs, duckReleaseMs, tagGainDb]);

  const handleResetToPromo = useCallback(() => {
    if (!promoBlobRef.current || !promoWsRef.current) return;
    promoWsRef.current.pause();
    promoWsRef.current.load(promoBlobRef.current);
    if (mixBlobRef.current) { URL.revokeObjectURL(mixBlobRef.current); mixBlobRef.current = null; }
    setMixState("none");
    setMixError(null);
  }, []);

  // Re-runs the mix at the current preview position — useful after tweaking
  // duck level / attack / release without needing to hold again.
  const handleRemix = useCallback(() => {
    triggerMix(previewSec);
  }, [triggerMix, previewSec]);

  // ── Timeline geometry helper ───────────────────────────────────────────────

  const fracFromEvent = useCallback((e: React.MouseEvent | MouseEvent): number => {
    const rect = timelineRef.current?.getBoundingClientRect();
    if (!rect) return 0;
    return Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
  }, []);

  // ── Hold logic ─────────────────────────────────────────────────────────────

  const cancelHold = useCallback(() => {
    if (holdRafRef.current !== null) {
      cancelAnimationFrame(holdRafRef.current);
      holdRafRef.current = null;
    }
    holdStartRef.current = null;
    holdSecRef.current   = null;
    setHoldProgress(0);
    setHoldFrac(null);
  }, []);

  const handleTimelineMouseDown = useCallback((e: React.MouseEvent) => {
    if (!promoDuration || markerDragRef.current) return;
    e.preventDefault();

    const frac = fracFromEvent(e);
    const sec  = frac * promoDuration;

    holdStartRef.current = performance.now();
    holdSecRef.current   = sec;
    setHoldFrac(frac);
    setHoldProgress(0);

    const tick = () => {
      if (holdStartRef.current === null) return;
      const elapsed  = performance.now() - holdStartRef.current;
      const progress = Math.min(elapsed / HOLD_DURATION_MS, 1);
      setHoldProgress(progress);

      if (progress >= 1) {
        // Hold completed — commit + trigger mix
        const finalSec = holdSecRef.current ?? sec;
        holdRafRef.current   = null;
        holdStartRef.current = null;
        holdSecRef.current   = null;
        setHoldProgress(0);
        setHoldFrac(null);

        setPreviewSec(finalSec);
        onInsertionChange?.(finalSec);
        triggerMix(finalSec);
      } else {
        holdRafRef.current = requestAnimationFrame(tick);
      }
    };

    holdRafRef.current = requestAnimationFrame(tick);
  }, [promoDuration, fracFromEvent, onInsertionChange, triggerMix]);

  const handleTimelineMouseUp = useCallback((e: React.MouseEvent) => {
    if (markerDragRef.current) return;

    // Released before hold completed → treat as a quick click (seek + play)
    if (holdStartRef.current !== null) {
      const elapsed = performance.now() - holdStartRef.current;
      cancelHold();

      if (elapsed < HOLD_DURATION_MS && promoDuration && promoWsRef.current) {
        const frac = fracFromEvent(e);
        promoWsRef.current.seekTo(frac);
        if (!isPlaying) promoWsRef.current.play();
      }
    }
  }, [promoDuration, fracFromEvent, isPlaying, cancelHold]);

  const handleTimelineMouseMove = useCallback((e: React.MouseEvent) => {
    if (!promoDuration) return;
    setHoverFrac(fracFromEvent(e));
  }, [promoDuration, fracFromEvent]);

  const handleTimelineMouseLeave = useCallback(() => {
    cancelHold();
    setHoverFrac(null);
  }, [cancelHold]);

  // ── Insertion marker drag ──────────────────────────────────────────────────
  // Drag = fine-tune the position. On release we trigger a remix at the new spot
  // so the user immediately hears the adjustment.

  const handleMarkerMouseDown = useCallback((e: React.MouseEvent) => {
    if (!promoDuration) return;
    e.preventDefault();
    e.stopPropagation();
    markerDragRef.current = true;

    let lastSec = previewSec;

    const onMove = (mv: MouseEvent) => {
      const rect = timelineRef.current?.getBoundingClientRect();
      if (!rect) return;
      const sec = Math.max(0, Math.min(promoDuration, ((mv.clientX - rect.left) / rect.width) * promoDuration));
      lastSec = sec;
      setPreviewSec(sec);
      onInsertionChange?.(sec);
    };

    const onUp = () => {
      markerDragRef.current = false;
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup",   onUp);
      // Remix at the dropped position so playback reflects the new spot
      triggerMix(lastSec);
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup",   onUp);
  }, [promoDuration, previewSec, onInsertionChange, triggerMix]);

  // ── Derived layout values ──────────────────────────────────────────────────

  const insertionFrac  = promoDuration > 0 ? Math.min(1, previewSec / promoDuration) : 0;
  const tagWidthFrac   = promoDuration > 0 && tagDuration > 0
    ? Math.min(1 - insertionFrac, tagDuration / promoDuration)
    : 0;
  const ghostWidthFrac = promoDuration > 0 && tagDuration > 0
    ? Math.min(1 - (hoverFrac ?? 0), tagDuration / promoDuration)
    : 0;
  const holdWidthFrac  = promoDuration > 0 && tagDuration > 0 && holdFrac !== null
    ? Math.min(1 - holdFrac, tagDuration / promoDuration)
    : 0;

  const attackSec  = duckAttackMs  / 1000;
  const releaseSec = duckReleaseMs / 1000;
  const duckStartFrac = promoDuration > 0 ? Math.max(0, (previewSec - attackSec) / promoDuration) : 0;
  const duckEndFrac   = promoDuration > 0 ? Math.min(1, (previewSec + tagDuration + releaseSec) / promoDuration) : 0;
  const playheadFrac  = promoDuration > 0 ? currentTime / promoDuration : 0;

  const isHolding = holdFrac !== null;

  // ── Styles ─────────────────────────────────────────────────────────────────

  const wrapStyle: React.CSSProperties = {
    display: "flex",
    flexDirection: "column",
    gap: tokens.spacing.sm,
    backgroundColor: colors.background.primary,
    borderRadius: tokens.borderRadius.md,
    border: `${tokens.brushStroke.thin} solid ${colors.ink.faint}`,
    padding: tokens.spacing.md,
    overflow: "hidden",
  };

  const timelineStyle: React.CSSProperties = {
    position: "relative",
    height: "100px",
    userSelect: "none",
    cursor: promoDuration > 0 ? "crosshair" : "default",
  };

  // ── Empty state ────────────────────────────────────────────────────────────

  if (!promoFile) {
    return (
      <div style={{ ...wrapStyle, alignItems: "center", justifyContent: "center", height: "80px" }}>
        <span style={{ fontSize: tokens.fontSize.sm, color: colors.ink.light }}>
          Select a local promo folder with a sample file to preview the waveform
        </span>
      </div>
    );
  }

  // ── Mix status text ────────────────────────────────────────────────────────
  const mixStatusText: string =
    mixState === "mixing" ? "Mixing…"
    : mixState === "ready" ? "Mix ready · Press Play"
    : mixState === "error" ? "Mix failed"
    : "Hold on the waveform to place the tag";

  const mixStatusColor: string =
    mixState === "ready" ? tagColor
    : mixState === "error" ? colors.semantic.error
    : colors.ink.medium;

  // ── Render ──────────────────────────────────────────────────────────────────

  return (
    <div style={wrapStyle}>

      {/* ── Timeline ─────────────────────────────────────────────────────── */}
      <div
        ref={timelineRef}
        style={timelineStyle}
        onMouseMove={handleTimelineMouseMove}
        onMouseLeave={handleTimelineMouseLeave}
        onMouseDown={handleTimelineMouseDown}
        onMouseUp={handleTimelineMouseUp}
      >
        {/* Duck region shading at the committed insertion point */}
        {promoDuration > 0 && tagDuration > 0 && (
          <div style={{
            position: "absolute", top: 0, bottom: 0,
            left:  `${duckStartFrac * 100}%`,
            width: `${(duckEndFrac - duckStartFrac) * 100}%`,
            backgroundColor: `${tagColor}18`,
            borderLeft:  `1px dashed ${tagColor}55`,
            borderRight: `1px dashed ${tagColor}55`,
            pointerEvents: "none",
          }} />
        )}

        {/* Promo waveform (or mix waveform once a mix is loaded) */}
        <div style={{ position: "absolute", inset: 0, top: "10px", pointerEvents: "none" }}>
          <div ref={promoContainerRef} />
        </div>

        {/* Real tag overlay at the committed insertion point */}
        {tagFile && (
          <div style={{
            position: "absolute",
            top: "20px",
            left:  `${insertionFrac * 100}%`,
            width: `${tagWidthFrac   * 100}%`,
            height: "60px",
            pointerEvents: "none",
            opacity: 0.85,
            overflow: "hidden",
          }}>
            <div ref={tagContainerRef} style={{ width: "100%", height: "100%" }} />
          </div>
        )}

        {/* Hover ghost — only shown when not in a hold (otherwise the hold
            indicator at the held position takes over for clarity) */}
        {!isHolding && hoverFrac !== null && tagDuration > 0 && promoDuration > 0 && (
          <div style={{
            position: "absolute",
            top: "20px",
            left:  `${hoverFrac      * 100}%`,
            width: `${ghostWidthFrac * 100}%`,
            height: "60px",
            pointerEvents: "none",
            border: `1px dashed ${tagColor}`,
            borderRadius: tokens.borderRadius.sm,
            backgroundColor: `${tagColor}20`,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            overflow: "hidden",
          }}>
            <span style={{
              fontSize: "10px",
              color: tagColor,
              opacity: 0.85,
              whiteSpace: "nowrap",
              paddingInline: "4px",
              pointerEvents: "none",
            }}>
              hold to place &amp; mix
            </span>
          </div>
        )}

        {/* Hold indicator — appears at the held position while the user holds.
            The width of the inner fill bar reflects hold progress (0..1). */}
        {isHolding && holdFrac !== null && tagDuration > 0 && promoDuration > 0 && (
          <div style={{
            position: "absolute",
            top: "20px",
            left:  `${holdFrac       * 100}%`,
            width: `${holdWidthFrac  * 100}%`,
            height: "60px",
            pointerEvents: "none",
            border: `2px solid ${tagColor}`,
            borderRadius: tokens.borderRadius.sm,
            backgroundColor: `${tagColor}${Math.round(0x20 + holdProgress * 0x40).toString(16).padStart(2, "0")}`,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            overflow: "hidden",
            boxShadow: `0 0 0 1px ${tagColor}66`,
          }}>
            <span style={{
              fontSize: "10px",
              color: tagColor,
              fontWeight: 600,
              whiteSpace: "nowrap",
              paddingInline: "4px",
              pointerEvents: "none",
            }}>
              {holdProgress < 1 ? "holding…" : "mixing…"}
            </span>
            {/* Progress bar at the bottom */}
            <div style={{
              position: "absolute",
              bottom: 0, left: 0,
              height: "3px",
              width: `${holdProgress * 100}%`,
              backgroundColor: tagColor,
              transition: "none",
            }} />
          </div>
        )}

        {/* Hover cursor line + timestamp tooltip */}
        {hoverFrac !== null && promoDuration > 0 && (
          <div style={{
            position: "absolute",
            top: 0, bottom: 0,
            left: `${hoverFrac * 100}%`,
            width: "1px",
            backgroundColor: colors.ink.light,
            opacity: 0.5,
            pointerEvents: "none",
            zIndex: 4,
          }}>
            <div style={{
              position: "absolute",
              bottom: "calc(100% + 2px)",
              left: "50%",
              transform: "translateX(-50%)",
              backgroundColor: colors.background.elevated,
              color: colors.ink.medium,
              fontSize: "10px",
              padding: "1px 4px",
              borderRadius: tokens.borderRadius.sm,
              border: `1px solid ${colors.ink.faint}`,
              whiteSpace: "nowrap",
              pointerEvents: "none",
            }}>
              {formatTime(hoverFrac * promoDuration)}
            </div>
          </div>
        )}

        {/* Playhead */}
        {promoDuration > 0 && (
          <div style={{
            position: "absolute", top: 0, bottom: 0,
            left: `${playheadFrac * 100}%`,
            width: "1px",
            backgroundColor: colors.ink.medium,
            opacity: 0.4,
            pointerEvents: "none",
            zIndex: 5,
          }} />
        )}

        {/* Insertion marker — draggable for fine-tuning */}
        {promoDuration > 0 && (
          <div
            style={{
              position: "absolute", top: 0, bottom: 0,
              left: `${insertionFrac * 100}%`,
              width: "2px",
              backgroundColor: tagColor,
              transform: "translateX(-50%)",
              cursor: "ew-resize",
              zIndex: 10,
            }}
            onMouseDown={handleMarkerMouseDown}
          >
            {/* Handle circle */}
            <div style={{
              position: "absolute",
              top: "-6px", left: "50%",
              transform: "translateX(-50%)",
              width: "12px", height: "12px",
              backgroundColor: tagColor,
              borderRadius: "50%",
              border: `2px solid ${colors.background.primary}`,
              boxShadow: colors.shadow.subtle,
            }} />
            {/* Label below marker */}
            <div style={{
              position: "absolute",
              top: "calc(100% + 2px)",
              left: "50%",
              transform: "translateX(-50%)",
              fontSize: "10px",
              color: tagColor,
              whiteSpace: "nowrap",
              pointerEvents: "none",
            }}>
              {formatTime(previewSec)}
            </div>
          </div>
        )}
      </div>

      {/* ── Status messages ───────────────────────────────────────────────── */}
      {(promoLoading || tagLoading) && (
        <div style={{ fontSize: tokens.fontSize.xs, color: colors.ink.light }}>
          {promoLoading && "Loading promo waveform…"}
          {promoLoading && tagLoading && "  ·  "}
          {tagLoading && "Loading tag waveform…"}
        </div>
      )}
      {promoError && <div style={{ fontSize: tokens.fontSize.xs, color: colors.semantic.error }}>Promo: {promoError}</div>}
      {tagError   && <div style={{ fontSize: tokens.fontSize.xs, color: colors.semantic.warning }}>Tag: {tagError}</div>}
      {mixError   && <div style={{ fontSize: tokens.fontSize.xs, color: colors.semantic.error }}>Mix: {mixError}</div>}

      {/* ── Controls ──────────────────────────────────────────────────────── */}
      <div style={{ display: "flex", alignItems: "center", gap: tokens.spacing.sm, flexWrap: "wrap" }}>
        <Button
          size="sm"
          variant={isPlaying ? "secondary" : "primary"}
          onClick={handlePlayPause}
          disabled={!promoDuration || mixState === "mixing"}
        >
          {isPlaying ? "Pause" : mixState === "ready" ? "▶ Play Mix" : "▶ Play Promo"}
        </Button>
        <Button size="sm" variant="ghost" onClick={handleStop} disabled={!promoDuration}>
          Stop
        </Button>
        <span style={{ fontSize: tokens.fontSize.xs, fontFamily: "monospace", color: colors.ink.medium, minWidth: "80px" }}>
          {formatTime(currentTime)} / {formatTime(promoDuration)}
        </span>
        {tagDuration > 0 && (
          <span style={{ fontSize: tokens.fontSize.xs, fontFamily: "monospace", color: tagColor }}>
            Tag @ {formatTime(previewSec)} · {formatTime(tagDuration)} long
          </span>
        )}

        {/* Re-mix at current marker — useful after tweaking duck/attack/release */}
        {tagFile && mixState === "ready" && (
          <Button size="sm" variant="secondary" onClick={handleRemix} disabled={!promoDuration || mixState === "mixing"}>
            ↻ Re-mix
          </Button>
        )}

        {/* Revert to the original promo audio */}
        {mixState === "ready" && (
          <Button size="sm" variant="ghost" onClick={handleResetToPromo}>
            Hear original
          </Button>
        )}
      </div>

      {/* ── Mix status line ───────────────────────────────────────────────── */}
      <div style={{ fontSize: tokens.fontSize.xs, color: mixStatusColor, fontWeight: mixState === "ready" ? 600 : 400 }}>
        {mixStatusText}
      </div>

      {/* ── Legend ────────────────────────────────────────────────────────── */}
      <div style={{ display: "flex", gap: tokens.spacing.md, fontSize: tokens.fontSize.xs, color: colors.ink.light, flexWrap: "wrap" }}>
        <span>
          <span style={{ display: "inline-block", width: "8px", height: "8px", borderRadius: "50%", backgroundColor: promoColor, marginRight: "4px", verticalAlign: "middle" }} />
          {mixState === "ready" ? "Mixed audio" : "Promo"}
        </span>
        {tagFile && (
          <span>
            <span style={{ display: "inline-block", width: "8px", height: "8px", borderRadius: "50%", backgroundColor: tagColor, marginRight: "4px", verticalAlign: "middle" }} />
            Tag overlay
          </span>
        )}
        {tagDuration > 0 && (
          <span style={{ color: `${tagColor}99` }}>
            Duck: ↓{attackSec.toFixed(1)}s · ↑{releaseSec.toFixed(1)}s
          </span>
        )}
        <span style={{ color: colors.ink.faint }}>
          Quick click = seek · Hold {(HOLD_DURATION_MS / 1000).toFixed(1)}s = place &amp; mix · Drag marker = fine-tune
        </span>
      </div>
    </div>
  );
};
