/**
 * RecorderPanel — in-app mic capture for the weather take.
 *
 * Capture is raw PCM via an AudioWorklet tapping the same stream as the
 * level meter — NOT MediaRecorder. WHY: Chromium's MediaRecorder prefers
 * webm/pcm, which its own decodeAudioData cannot decode (crbug 673782
 * family) — the TakeEditor could never open such takes. Raw samples have no
 * container to mis-decode, and the capture is genuinely lossless.
 *
 * Flow: idle (device picker) → recording (timer + level meter) → review
 * (waveform TakeEditor: play, drag-select a flub, cut it out, undo; Re-take
 * or Use this take) → back to idle after a successful upload. What gets
 * delivered is the EDITED audio (TakeEditor's WAV). Tracks are always
 * stopped on stop/unmount — this app runs on shared studio machines where a
 * stuck-open mic is a real annoyance for whoever uses the booth next.
 */
import React, { useEffect, useRef, useState } from "react";
import { Card, Button, Select } from "../";
import { TakeEditor } from "./TakeEditor";
import { quantaToBuffer, type PcmBufferLike } from "./takeAudio";
import { useTheme } from "../../theme";
import type { AudioProcessingConfig } from "../../../shared/types";

/**
 * AudioWorklet processor: forwards every 128-frame quantum to the main
 * thread as copied Float32Arrays. Registered from an inline blob URL so no
 * separate worklet asset has to survive the electron-vite bundling.
 */
const WORKLET_SOURCE = `
class WxPcmCapture extends AudioWorkletProcessor {
  process(inputs) {
    const input = inputs[0];
    if (input && input.length > 0 && input[0].length > 0) {
      this.port.postMessage(input.map((ch) => ch.slice(0)));
    }
    return true;
  }
}
registerProcessor("wx-pcm-capture", WxPcmCapture);
`;

let workletUrl: string | null = null;
const getWorkletUrl = (): string => {
  if (!workletUrl) {
    workletUrl = URL.createObjectURL(new Blob([WORKLET_SOURCE], { type: "application/javascript" }));
  }
  return workletUrl;
};

interface RecorderPanelProps {
  /** Called when a take is saved: the temp path plus the per-take processing
   *  chain the announcer previewed (delivery uses exactly this). */
  onTakeReady: (takePath: string, processingPreset: AudioProcessingConfig) => void;
  /** The saved Weather broadcast preset — baseline for the editor sliders. */
  savedPreset: AudioProcessingConfig;
  /** Seconds before the elapsed timer turns amber (target read length). Default 30. */
  targetSeconds?: number;
}

type RecorderPhase = "idle" | "recording" | "review" | "uploading";

const NUM_METER_BARS = 24;

export const RecorderPanel: React.FC<RecorderPanelProps> = ({
  onTakeReady,
  savedPreset,
  targetSeconds = 30,
}) => {
  const { colors, tokens } = useTheme();

  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [deviceId, setDeviceId] = useState<string>("");
  const [phase, setPhase] = useState<RecorderPhase>("idle");
  const [elapsedMs, setElapsedMs] = useState(0);
  const [levels, setLevels] = useState<number[]>(() => new Array(NUM_METER_BARS).fill(0));
  const [reviewBuffer, setReviewBuffer] = useState<PcmBufferLike | null>(null);
  // The spliced WAV from TakeEditor — this is what gets delivered. Set on
  // mount (unedited pass-through) and after every cut/undo.
  const [editedBlob, setEditedBlob] = useState<Blob | null>(null);
  // Per-take processing chain, seeded from the saved preset; the editor's
  // sliders mutate this, and it's what finalize applies on delivery.
  const [takePreset, setTakePreset] = useState<AudioProcessingConfig>(savedPreset);
  const [error, setError] = useState<string | null>(null);

  const streamRef = useRef<MediaStream | null>(null);
  /** Captured worklet quanta (each: one Float32Array per channel). */
  const quantaRef = useRef<Float32Array[][]>([]);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const rafRef = useRef<number | null>(null);
  const startTimeRef = useRef<number>(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  /** Stops mic tracks and tears down the AudioContext analyser — releasing
   *  the mic matters on shared studio machines, so this runs on every exit
   *  path (stop button, error, unmount). */
  const releaseStream = () => {
    if (rafRef.current != null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    analyserRef.current = null;
  };

  const enumerateMics = async () => {
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      const mics = all.filter((d) => d.kind === "audioinput");
      setDevices(mics);
      // Keep the current selection if it's still present; otherwise default
      // to the first available mic so Select never renders an empty value.
      setDeviceId((prev) => (mics.some((m) => m.deviceId === prev) ? prev : mics[0]?.deviceId ?? ""));
    } catch (err) {
      // enumerateDevices rarely throws (permission isn't required to list
      // devices, just to read their labels) — but tolerate it defensively.
      console.error("[RecorderPanel] enumerateDevices failed:", err);
    }
  };

  useEffect(() => {
    enumerateMics();
    navigator.mediaDevices.addEventListener("devicechange", enumerateMics);
    return () => {
      navigator.mediaDevices.removeEventListener("devicechange", enumerateMics);
      // Always release the mic on unmount — even mid-recording. Captured
      // quanta are simply discarded; there is no async onstop to race.
      releaseStream();
      quantaRef.current = [];
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Drives the 24-bar level meter from an AnalyserNode on the shared ctx. */
  const startMeter = (analyser: AnalyserNode) => {
    const data = new Uint8Array(analyser.fftSize);
    const tick = () => {
      analyser.getByteTimeDomainData(data);
      // RMS-ish level: mean absolute deviation from the 128 (silence) midpoint,
      // normalized to 0..1. Cheap and good enough for a VU-style bar meter.
      let sum = 0;
      for (let i = 0; i < data.length; i++) sum += Math.abs(data[i] - 128);
      const level = Math.min(1, (sum / data.length / 128) * 3.5);
      setLevels((prev) => {
        const next = prev.slice(1);
        next.push(level);
        return next;
      });
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
  };

  const handleStart = async () => {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: deviceId ? { deviceId } : true,
      });
      streamRef.current = stream;

      // One AudioContext feeds both the level meter and the PCM capture.
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      audioCtxRef.current = ctx;
      await ctx.audioWorklet.addModule(getWorkletUrl());
      const source = ctx.createMediaStreamSource(stream);

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      source.connect(analyser);
      analyserRef.current = analyser;

      quantaRef.current = [];
      const capture = new AudioWorkletNode(ctx, "wx-pcm-capture");
      capture.port.onmessage = (e: MessageEvent<Float32Array[]>) => {
        quantaRef.current.push(e.data);
      };
      source.connect(capture);
      // A worklet only runs while pulled toward the destination; the zero
      // gain keeps the announcer from hearing themselves through the app.
      const mute = ctx.createGain();
      mute.gain.value = 0;
      capture.connect(mute);
      mute.connect(ctx.destination);

      startMeter(analyser);
      startTimeRef.current = Date.now();
      setElapsedMs(0);
      timerRef.current = setInterval(() => {
        setElapsedMs(Date.now() - startTimeRef.current);
      }, 100);
      setPhase("recording");
    } catch (err) {
      releaseStream();
      const name = err instanceof DOMException ? err.name : "";
      if (name === "NotAllowedError") {
        setError(
          "Microphone access was denied. Allow mic access for this app in Windows Settings → Privacy → Microphone, then retry."
        );
      } else if (name === "NotFoundError" || devices.length === 0) {
        setError("No microphone found. Plug one in — the list updates automatically.");
      } else {
        setError(err instanceof Error ? err.message : "Could not start recording.");
      }
    }
  };

  const handleStop = () => {
    // Synchronous by design: read the sample rate, tear down the graph, then
    // assemble the captured quanta into one PCM buffer. No async recorder
    // callbacks to race, no double-stop hazard (phase guard below).
    if (phase !== "recording") return;
    const sampleRate = audioCtxRef.current?.sampleRate ?? 48000;
    releaseStream();
    const buffer = quantaToBuffer(quantaRef.current, sampleRate);
    quantaRef.current = [];
    if (buffer.length === 0) {
      setError("Nothing was captured — check the microphone and try again.");
      setPhase("idle");
      return;
    }
    setReviewBuffer(buffer);
    setEditedBlob(null); // TakeEditor repopulates on mount
    setPhase("review");
  };

  const handleRetake = () => {
    setReviewBuffer(null);
    setEditedBlob(null);
    setTakePreset(savedPreset); // each take starts from the saved chain
    setLevels(new Array(NUM_METER_BARS).fill(0));
    setPhase("idle");
  };

  const handleUseTake = async () => {
    // TakeEditor commits a WAV on mount (unedited) and after every cut/undo —
    // this is always the current take, edited or not.
    const takeBlob = editedBlob;
    if (!takeBlob) return;
    setPhase("uploading");
    setError(null);
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const result = reader.result as string;
          // Strip the "data:<mime>;base64," prefix — the IPC channel wants
          // raw base64 and re-derives the extension from the mimeType arg.
          const idx = result.indexOf(",");
          resolve(idx >= 0 ? result.slice(idx + 1) : result);
        };
        reader.onerror = () => reject(reader.error ?? new Error("FileReader failed"));
        reader.readAsDataURL(takeBlob);
      });
      const res = await window.bridgeApi.weatherSaveTake(base64, takeBlob.type);
      if (!res.success || !res.data) {
        setError(res.error || "Failed to save the take.");
        setPhase("review");
        return;
      }
      onTakeReady(res.data.takePath, takePreset);
      handleRetake(); // reset for the next take, mirrors idle state
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save the take.");
      setPhase("review");
    }
  };

  const elapsedSeconds = elapsedMs / 1000;
  const overTarget = elapsedSeconds > targetSeconds;

  // ── Styles ────────────────────────────────────────────────────────────────
  const rowStyle: React.CSSProperties = {
    display: "flex",
    alignItems: "center",
    gap: tokens.spacing.md,
    flexWrap: "wrap",
  };

  const timerStyle: React.CSSProperties = {
    fontSize: "28px",
    fontWeight: 700,
    fontFamily: "Consolas, 'Courier New', monospace",
    color: overTarget ? colors.semantic.warning : colors.ink.darkest,
    minWidth: "90px",
  };

  const meterContainerStyle: React.CSSProperties = {
    display: "flex",
    alignItems: "flex-end",
    gap: "2px",
    height: "40px",
    flex: 1,
    minWidth: "160px",
  };

  const meterBarStyle = (level: number): React.CSSProperties => ({
    flex: 1,
    height: `${Math.max(4, level * 100)}%`,
    borderRadius: "1px",
    backgroundColor:
      level > 0.85 ? colors.semantic.error : level > 0.5 ? colors.semantic.warning : colors.accent.primary,
    transition: "height 60ms linear",
  });

  const errorStyle: React.CSSProperties = {
    padding: "10px 12px",
    borderRadius: tokens.borderRadius.md,
    border: `1px solid ${colors.semantic.error}`,
    backgroundColor: `${colors.semantic.error}15`,
    color: colors.semantic.error,
    fontSize: tokens.fontSize.sm,
  };

  return (
    <Card title="Recorder">
      {error && <div style={{ ...errorStyle, marginBottom: tokens.spacing.sm }}>{error}</div>}

      {phase === "idle" && (
        <div style={{ display: "flex", flexDirection: "column", gap: tokens.spacing.md }}>
          <Select
            label="Microphone"
            options={
              devices.length > 0
                ? devices.map((d, i) => ({ value: d.deviceId, label: d.label || `Microphone ${i + 1}` }))
                : [{ value: "", label: "No microphone found" }]
            }
            value={deviceId}
            onChange={setDeviceId}
            disabled={devices.length === 0}
          />
          {/* Explicit guidance: the empty-device state must be
              self-explanatory, not just a disabled button. devicechange events
              re-run enumerateMics, so plugging a mic in fixes this live. */}
          {devices.length === 0 && (
            <span style={{ fontSize: tokens.fontSize.xs, color: colors.semantic.warning }}>
              No microphone found. Plug one in — the list updates automatically.
            </span>
          )}
          <div>
            <Button variant="primary" onClick={handleStart} disabled={devices.length === 0}>
              ● Start Recording
            </Button>
          </div>
        </div>
      )}

      {phase === "recording" && (
        <div style={{ display: "flex", flexDirection: "column", gap: tokens.spacing.md }}>
          <div style={rowStyle}>
            <span style={timerStyle}>{elapsedSeconds.toFixed(1)}s</span>
            <div style={meterContainerStyle}>
              {levels.map((lvl, i) => (
                <div key={i} style={meterBarStyle(lvl)} />
              ))}
            </div>
          </div>
          {overTarget && (
            <span style={{ fontSize: tokens.fontSize.xs, color: colors.semantic.warning }}>
              Over the {targetSeconds}s target — wrap it up.
            </span>
          )}
          <div>
            <Button variant="danger" onClick={handleStop}>
              ■ Stop
            </Button>
          </div>
        </div>
      )}

      {(phase === "review" || phase === "uploading") && reviewBuffer && (
        <div style={{ display: "flex", flexDirection: "column", gap: tokens.spacing.md }}>
          <TakeEditor
            buffer={reviewBuffer}
            onEditedBlobChange={setEditedBlob}
            processingPreset={takePreset}
            savedPreset={savedPreset}
            onProcessingChange={setTakePreset}
            disabled={phase === "uploading"}
          />
          <div style={{ display: "flex", gap: tokens.spacing.sm }}>
            <Button variant="ghost" onClick={handleRetake} disabled={phase === "uploading"}>
              Re-take
            </Button>
            <Button
              variant="primary"
              onClick={handleUseTake}
              loading={phase === "uploading"}
              disabled={phase !== "uploading" && !editedBlob}
            >
              Use this take
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
};
