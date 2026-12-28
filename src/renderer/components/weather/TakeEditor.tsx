/**
 * TakeEditor — waveform review + splice editing for a recorded weather take.
 *
 * WHY this exists: announcers sometimes flub a line mid-take. Rather than
 * re-recording the whole forecast, they drag-select the bad spot on the
 * waveform and cut it out; the delivered file is the edited audio.
 *
 * Editing model: the source of truth is a plain PCM buffer (raw Float32
 * samples captured by RecorderPanel's AudioWorklet — NOT a MediaRecorder
 * blob; Chromium's decodeAudioData cannot decode its own webm/pcm output,
 * which is exactly the bug that motivated this design). Each cut splices the
 * samples and re-encodes a 16-bit PCM WAV blob, which is (a) pushed upward
 * via onEditedBlobChange so RecorderPanel delivers the EDITED audio, and
 * (b) loaded into wavesurfer for display/playback (wavesurfer decodes WAV —
 * universally supported). Undo keeps a small stack of previous buffers.
 *
 * Rendering reuses wavesurfer.js + RegionsPlugin — the same stack as the
 * profile trim editor (components/audio/Waveform.tsx) — so the app keeps one
 * waveform idiom.
 */
import React, { useEffect, useRef, useState } from "react";
import WaveSurfer from "wavesurfer.js";
import RegionsPlugin, { Region } from "wavesurfer.js/dist/plugins/regions.js";
import { Button, Input } from "../";
import { useTheme } from "../../theme";
import { encodeWavPcm16, splicePcm, applyGainPcm, type PcmBufferLike } from "./takeAudio";
import { ProcessingPanel } from "./ProcessingPanel";
import type { AudioProcessingConfig } from "../../../shared/types";

interface TakeEditorProps {
  /** The captured take as raw PCM samples. */
  buffer: PcmBufferLike;
  /** Fires with the current edited WAV whenever the audio changes (including
   *  once on mount) — RecorderPanel delivers this blob. */
  onEditedBlobChange: (wav: Blob) => void;
  /** Effective processing chain for this take (sliders edit this). */
  processingPreset: AudioProcessingConfig;
  /** The saved Weather preset — baseline for dirty/reset. */
  savedPreset: AudioProcessingConfig;
  onProcessingChange: (preset: AudioProcessingConfig) => void;
  /** Disables editing controls while the take is uploading. */
  disabled?: boolean;
}

const blobToBase64 = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      const idx = result.indexOf(",");
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(reader.error ?? new Error("FileReader failed"));
    reader.readAsDataURL(blob);
  });

const base64ToBlob = (b64: string, type: string): Blob => {
  const bytes = atob(b64);
  const arr = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) arr[i] = bytes.charCodeAt(i);
  return new Blob([arr], { type });
};

/** Max undo depth — each entry is a full sample buffer (~10 MB/30 s stereo). */
const MAX_UNDO = 10;

export const TakeEditor: React.FC<TakeEditorProps> = ({
  buffer,
  onEditedBlobChange,
  processingPreset,
  savedPreset,
  onProcessingChange,
  disabled,
}) => {
  const { colors, tokens } = useTheme();

  const containerRef = useRef<HTMLDivElement>(null);
  const wsRef = useRef<WaveSurfer | null>(null);
  const regionsRef = useRef<RegionsPlugin | null>(null);
  const bufferRef = useRef<PcmBufferLike | null>(null);
  const undoRef = useRef<PcmBufferLike[]>([]);
  const currentUrlRef = useRef<string | null>(null);
  /** Raw edited WAV (source for previews and delivery). */
  const rawWavRef = useRef<Blob | null>(null);
  const processedUrlRef = useRef<string | null>(null);
  /** Preview generation counter — a newer render invalidates older results. */
  const previewSeqRef = useRef(0);
  const previewTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [selection, setSelection] = useState<{ start: number; end: number } | null>(null);
  const [durationSec, setDurationSec] = useState(0);
  const [undoDepth, setUndoDepth] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  /** dB applied by "Apply gain" — kept as text so "-" mid-typing survives. */
  const [gainDbText, setGainDbText] = useState("-3");
  /** A/B monitor: raw edited audio vs the real-FFmpeg-chain preview. */
  const [monitor, setMonitor] = useState<"raw" | "processed">("raw");
  const [previewState, setPreviewState] = useState<"idle" | "rendering" | "error">("idle");
  const [previewError, setPreviewError] = useState<string | null>(null);

  const onChangeRef = useRef(onEditedBlobChange);
  useEffect(() => { onChangeRef.current = onEditedBlobChange; }, [onEditedBlobChange]);

  const monitorRef = useRef(monitor);
  monitorRef.current = monitor;
  const presetRef = useRef(processingPreset);
  presetRef.current = processingPreset;

  const loadIntoWaveform = (url: string) => {
    regionsRef.current?.clearRegions();
    setSelection(null);
    wsRef.current?.load(url).catch(() => {
      // load() rejects on destroy-during-load; real failures also fire "error".
    });
  };

  /**
   * Render the current raw WAV through the REAL FFmpeg chain and show it.
   * Debounced by callers; generation counter discards superseded renders.
   */
  const renderPreview = async () => {
    const wav = rawWavRef.current;
    if (!wav) return;
    const seq = ++previewSeqRef.current;
    setPreviewState("rendering");
    setPreviewError(null);
    try {
      const b64 = await blobToBase64(wav);
      const res = await window.bridgeApi.weatherPreviewProcess(b64, presetRef.current);
      if (seq !== previewSeqRef.current) return; // superseded by a newer tweak
      if (!res.success || !res.data) {
        setPreviewState("error");
        setPreviewError(res.error || "Preview render failed");
        setMonitor("raw");
        return;
      }
      const url = URL.createObjectURL(base64ToBlob(res.data.wavBase64, "audio/wav"));
      if (processedUrlRef.current) URL.revokeObjectURL(processedUrlRef.current);
      processedUrlRef.current = url;
      setPreviewState("idle");
      if (monitorRef.current === "processed") loadIntoWaveform(url);
    } catch (err) {
      if (seq !== previewSeqRef.current) return;
      setPreviewState("error");
      setPreviewError(err instanceof Error ? err.message : "Preview render failed");
      setMonitor("raw");
    }
  };

  const schedulePreview = () => {
    if (previewTimerRef.current) clearTimeout(previewTimerRef.current);
    previewTimerRef.current = setTimeout(() => { void renderPreview(); }, 700);
  };

  /** Re-encode the current buffer, notify the parent, reload the waveform. */
  const commitBuffer = (buf: PcmBufferLike) => {
    bufferRef.current = buf;
    setDurationSec(buf.duration);
    const wav = encodeWavPcm16(buf);
    rawWavRef.current = wav;
    onChangeRef.current(wav);
    const url = URL.createObjectURL(wav);
    if (currentUrlRef.current) URL.revokeObjectURL(currentUrlRef.current);
    currentUrlRef.current = url;
    // Any edit invalidates the processed preview.
    if (processedUrlRef.current) {
      URL.revokeObjectURL(processedUrlRef.current);
      processedUrlRef.current = null;
    }
    if (monitorRef.current === "processed") {
      schedulePreview();
    } else {
      loadIntoWaveform(url);
    }
  };

  // Mount: create wavesurfer + regions, then commit the initial take.
  useEffect(() => {
    if (!containerRef.current) return;
    const regions = RegionsPlugin.create();
    const ws = WaveSurfer.create({
      container: containerRef.current,
      height: 96,
      waveColor: colors.accent.primary,
      progressColor: colors.ink.medium,
      cursorColor: colors.ink.darkest,
      normalize: true,
    });
    ws.registerPlugin(regions);
    // Drag on the waveform selects the region to cut.
    regions.enableDragSelection({ color: `${colors.semantic.error}30` });
    regions.on("region-created", (region: Region) => {
      // Single-selection model: a new drag replaces the previous selection.
      regions.getRegions().forEach((r) => { if (r.id !== region.id) r.remove(); });
      setSelection({ start: region.start, end: region.end });
    });
    regions.on("region-updated", (region: Region) => {
      setSelection({ start: region.start, end: region.end });
    });
    ws.on("ready", () => {
      setReady(true);
      setLoadError(null); // a successful load supersedes any earlier failure
    });
    ws.on("play", () => setPlaying(true));
    ws.on("pause", () => setPlaying(false));
    ws.on("finish", () => setPlaying(false));
    ws.on("error", (err) => {
      // Interrupting an in-flight load (every cut/undo reloads the waveform)
      // surfaces as an AbortError — routine, not a failure. Only real load
      // problems get the banner; a later successful "ready" clears it.
      const msg = err instanceof Error ? err.message : String(err ?? "Waveform failed to load");
      const name = err instanceof DOMException ? err.name : "";
      if (name === "AbortError" || /abort/i.test(msg)) return;
      setLoadError(msg);
    });
    wsRef.current = ws;
    regionsRef.current = regions;

    commitBuffer(buffer);

    return () => {
      ws.destroy();
      wsRef.current = null;
      regionsRef.current = null;
      if (previewTimerRef.current) clearTimeout(previewTimerRef.current);
      previewSeqRef.current++; // invalidate any in-flight preview render
      if (currentUrlRef.current) URL.revokeObjectURL(currentUrlRef.current);
      currentUrlRef.current = null;
      if (processedUrlRef.current) URL.revokeObjectURL(processedUrlRef.current);
      processedUrlRef.current = null;
      undoRef.current = [];
    };
    // A new take = a new buffer prop; theme colors are stable within review.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [buffer]);

  // Slider tweaks re-render the preview (debounced) while monitoring the
  // processed sound — "reflected in the editor when I change it".
  useEffect(() => {
    if (monitor !== "processed") return;
    schedulePreview();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [processingPreset, monitor]);

  // Editing is raw-only (see handleCut): while monitoring the processed
  // render the cut/gain controls lock so a splice can't land on drifted times.
  const editLocked = monitor === "processed";

  const handleMonitor = (next: "raw" | "processed") => {
    if (next === monitor) return;
    setMonitor(next);
    monitorRef.current = next; // renderPreview may consult it before re-render
    if (next === "raw") {
      if (currentUrlRef.current) loadIntoWaveform(currentUrlRef.current);
    } else if (processedUrlRef.current) {
      loadIntoWaveform(processedUrlRef.current);
    } else {
      // No cached render — kick one off immediately (no debounce on toggle).
      if (previewTimerRef.current) clearTimeout(previewTimerRef.current);
      void renderPreview();
    }
  };

  const handleCut = () => {
    // Edits apply to the RAW samples; while monitoring the processed render
    // the displayed timeline may drift a hair (loudnorm), so editing is
    // raw-monitor-only to keep cuts sample-accurate.
    if (monitorRef.current === "processed") return;
    const buf = bufferRef.current;
    if (!buf || !selection) return;
    if (selection.end - selection.start < 0.02) return; // ignore accidental micro-drags
    if (selection.end - selection.start >= buf.duration - 0.05) return; // refuse to cut everything
    undoRef.current.push(buf);
    if (undoRef.current.length > MAX_UNDO) undoRef.current.shift();
    setUndoDepth(undoRef.current.length);
    commitBuffer(splicePcm(buf, selection.start, selection.end));
  };

  const handleUndo = () => {
    const prev = undoRef.current.pop();
    if (!prev) return;
    setUndoDepth(undoRef.current.length);
    commitBuffer(prev);
  };

  const handleApplyGain = () => {
    if (monitorRef.current === "processed") return; // see handleCut
    const buf = bufferRef.current;
    if (!buf || !selection) return;
    const db = parseFloat(gainDbText);
    if (!isFinite(db) || db === 0) return;
    // Same clamp the UI advertises; extreme boosts just clip in the WAV.
    const clamped = Math.max(-24, Math.min(24, db));
    undoRef.current.push(buf);
    if (undoRef.current.length > MAX_UNDO) undoRef.current.shift();
    setUndoDepth(undoRef.current.length);
    commitBuffer(applyGainPcm(buf, selection.start, selection.end, clamped));
  };

  // Keyboard shortcuts: Space = play/pause, Delete/Backspace = cut selection,
  // Ctrl/Cmd+Z = undo. Window-level because the waveform isn't focusable —
  // but never while the announcer is typing in the script textarea or any
  // input elsewhere on the page.
  const keyHandlersRef = useRef({ handleCut, handleUndo, disabled, ready });
  keyHandlersRef.current = { handleCut, handleUndo, disabled, ready };
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select" || target?.isContentEditable) return;
      const h = keyHandlersRef.current;
      if (h.disabled) return;
      if (e.code === "Space") {
        e.preventDefault(); // keep the page from scrolling
        if (h.ready) wsRef.current?.playPause();
      } else if (e.code === "Delete" || e.code === "Backspace") {
        e.preventDefault();
        h.handleCut();
      } else if ((e.ctrlKey || e.metaKey) && e.code === "KeyZ") {
        e.preventDefault();
        h.handleUndo();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: tokens.spacing.sm }}>
      {loadError && (
        // Loud on purpose — a quiet failure here already bit us once (the
        // decodeAudioData incident): the user saw "no editor" and no reason.
        <div
          style={{
            padding: "10px 12px",
            borderRadius: tokens.borderRadius.md,
            border: `1px solid ${colors.semantic.error}`,
            backgroundColor: `${colors.semantic.error}15`,
            color: colors.semantic.error,
            fontSize: tokens.fontSize.sm,
          }}
        >
          Waveform failed to load: {loadError}. You can still deliver the take
          as recorded, or Re-take.
        </div>
      )}
      <div
        ref={containerRef}
        style={{
          width: "100%",
          minHeight: "96px",
          borderRadius: tokens.borderRadius.md,
          backgroundColor: colors.background.tertiary,
          border: `1px solid ${colors.ink.faint}`,
        }}
      />
      <div style={{ display: "flex", alignItems: "center", gap: tokens.spacing.sm, flexWrap: "wrap" }}>
        <Button variant="secondary" size="sm" onClick={() => wsRef.current?.playPause()} disabled={!ready || disabled}>
          {playing ? "Pause" : "▶ Play"}
        </Button>
        {/* A/B monitor: raw edited audio vs the real broadcast-chain render. */}
        <div style={{ display: "flex", gap: "2px" }}>
          {(["raw", "processed"] as const).map((m) => (
            <button
              key={m}
              onClick={() => handleMonitor(m)}
              disabled={disabled}
              style={{
                padding: "4px 10px",
                fontSize: tokens.fontSize.xs,
                fontWeight: 600,
                fontFamily: "inherit",
                cursor: "pointer",
                border: `1px solid ${monitor === m ? colors.accent.primary : colors.ink.faint}`,
                backgroundColor: monitor === m ? `${colors.accent.primary}20` : "transparent",
                color: monitor === m ? colors.accent.primary : colors.ink.medium,
                borderRadius: m === "raw" ? "6px 0 0 6px" : "0 6px 6px 0",
              }}
            >
              {m === "raw" ? "Raw" : previewState === "rendering" ? "Processed…" : "Processed"}
            </button>
          ))}
        </div>
        <Button variant="danger" size="sm" onClick={handleCut} disabled={!selection || disabled || editLocked}>
          ✂ Cut selection
        </Button>
        <div style={{ display: "flex", alignItems: "center", gap: "4px" }}>
          <div style={{ width: "72px" }}>
            <Input
              value={gainDbText}
              onChange={(e) => setGainDbText(e.target.value)}
              disabled={disabled || editLocked}
            />
          </div>
          <span style={{ fontSize: tokens.fontSize.xs, color: colors.ink.light }}>dB</span>
          <Button variant="secondary" size="sm" onClick={handleApplyGain} disabled={!selection || disabled || editLocked}>
            Apply gain
          </Button>
        </div>
        <Button variant="ghost" size="sm" onClick={handleUndo} disabled={undoDepth === 0 || disabled || editLocked}>
          ↩ Undo
        </Button>
        <span style={{ fontSize: tokens.fontSize.xs, color: colors.ink.light }}>
          {durationSec.toFixed(1)}s
          {editLocked
            ? " — switch to Raw to cut or gain"
            : selection
              ? ` — selected ${(selection.end - selection.start).toFixed(2)}s @ ${selection.start.toFixed(2)}s`
              : " — drag to select, then Cut or Apply gain"}
        </span>
      </div>
      {previewError && (
        <span style={{ fontSize: tokens.fontSize.xs, color: colors.semantic.error }}>
          Processed preview failed: {previewError} — monitoring raw audio.
        </span>
      )}
      <ProcessingPanel
        preset={processingPreset}
        onChange={onProcessingChange}
        onReset={() => onProcessingChange(savedPreset)}
        dirty={JSON.stringify(processingPreset) !== JSON.stringify(savedPreset)}
        disabled={disabled}
      />
      <span style={{ fontSize: tokens.fontSize.xs, color: colors.ink.light }}>
        Keys: Space = play/pause · Del = cut selection · Ctrl+Z = undo. Gain range −24 to +24 dB
        (e.g. −3 tames a loud breath, +3 lifts a quiet phrase). The Processed monitor renders
        through the actual broadcast chain — what you hear there is exactly what gets delivered.
      </span>
    </div>
  );
};
