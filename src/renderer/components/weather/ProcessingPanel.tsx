/**
 * ProcessingPanel — per-take sliders for the broadcast processing chain.
 *
 * WHY per-take: the saved Weather preset is the default sound, but takes
 * differ (room, mic distance, delivery energy). These sliders tweak the
 * SAME AudioProcessingConfig the FFmpeg chain consumes; TakeEditor renders
 * the audible preview through the real pipeline and finalize delivers with
 * exactly these values — no approximation between preview and air.
 */
import React from "react";
import { Toggle } from "../";
import { useTheme } from "../../theme";
import type { AudioProcessingConfig } from "../../../shared/types";

interface ProcessingPanelProps {
  preset: AudioProcessingConfig;
  onChange: (preset: AudioProcessingConfig) => void;
  onReset: () => void;
  /** True when the sliders differ from the saved Weather preset. */
  dirty: boolean;
  disabled?: boolean;
}

interface SliderSpec {
  label: string;
  min: number;
  max: number;
  step: number;
  unit: string;
  get: (p: AudioProcessingConfig) => number;
  set: (p: AudioProcessingConfig, v: number) => AudioProcessingConfig;
}

const COMP_SLIDERS: SliderSpec[] = [
  {
    label: "Threshold", min: -40, max: 0, step: 1, unit: "dB",
    get: (p) => p.compression.threshold,
    set: (p, v) => ({ ...p, compression: { ...p.compression, threshold: v } }),
  },
  {
    label: "Ratio", min: 1, max: 10, step: 0.5, unit: ":1",
    get: (p) => p.compression.ratio,
    set: (p, v) => ({ ...p, compression: { ...p.compression, ratio: v } }),
  },
  {
    label: "Attack", min: 1, max: 50, step: 1, unit: "ms",
    get: (p) => p.compression.attack,
    set: (p, v) => ({ ...p, compression: { ...p.compression, attack: v } }),
  },
  {
    label: "Release", min: 20, max: 500, step: 10, unit: "ms",
    get: (p) => p.compression.release,
    set: (p, v) => ({ ...p, compression: { ...p.compression, release: v } }),
  },
];

const EQ_SLIDERS: SliderSpec[] = [
  {
    label: "Frequency", min: 60, max: 8000, step: 20, unit: "Hz",
    get: (p) => p.eq.settings.frequency,
    set: (p, v) => ({ ...p, eq: { ...p.eq, settings: { ...p.eq.settings, frequency: v } } }),
  },
  {
    label: "Gain", min: -12, max: 12, step: 0.5, unit: "dB",
    get: (p) => p.eq.settings.gain,
    set: (p, v) => ({ ...p, eq: { ...p.eq, settings: { ...p.eq.settings, gain: v } } }),
  },
  {
    label: "Q", min: 0.3, max: 5, step: 0.1, unit: "",
    get: (p) => p.eq.settings.q,
    set: (p, v) => ({ ...p, eq: { ...p.eq, settings: { ...p.eq.settings, q: v } } }),
  },
];

const NORM_SLIDERS: SliderSpec[] = [
  {
    label: "Target", min: -24, max: -10, step: 0.5, unit: "LUFS",
    get: (p) => p.normalization.targetLufs,
    set: (p, v) => ({ ...p, normalization: { ...p.normalization, targetLufs: v } }),
  },
  {
    label: "True peak", min: -3, max: 0, step: 0.1, unit: "dBTP",
    get: (p) => p.normalization.truePeak,
    set: (p, v) => ({ ...p, normalization: { ...p.normalization, truePeak: v } }),
  },
];

export const ProcessingPanel: React.FC<ProcessingPanelProps> = ({
  preset,
  onChange,
  onReset,
  dirty,
  disabled,
}) => {
  const { colors, tokens } = useTheme();

  const groupStyle: React.CSSProperties = {
    display: "flex",
    flexDirection: "column",
    gap: "6px",
    padding: "10px 12px",
    borderRadius: tokens.borderRadius.md,
    border: `1px solid ${colors.ink.faint}`,
    backgroundColor: colors.background.secondary,
    minWidth: "220px",
    flex: 1,
  };

  const groupHeadStyle: React.CSSProperties = {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    fontSize: tokens.fontSize.xs,
    fontWeight: 700,
    color: colors.ink.darkest,
    textTransform: "uppercase",
    letterSpacing: "0.04em",
  };

  const renderSlider = (spec: SliderSpec, enabled: boolean) => (
    <div key={spec.label} style={{ display: "flex", alignItems: "center", gap: "8px" }}>
      <span style={{ fontSize: tokens.fontSize.xs, color: colors.ink.medium, width: "68px" }}>
        {spec.label}
      </span>
      <input
        type="range"
        min={spec.min}
        max={spec.max}
        step={spec.step}
        value={spec.get(preset)}
        onChange={(e) => onChange(spec.set(preset, parseFloat(e.target.value)))}
        disabled={disabled || !enabled}
        style={{ flex: 1, accentColor: colors.accent.primary }}
      />
      <span
        style={{
          fontSize: tokens.fontSize.xs,
          color: enabled ? colors.ink.darkest : colors.ink.light,
          width: "76px",
          textAlign: "right",
          fontVariantNumeric: "tabular-nums",
        }}
      >
        {spec.get(preset)} {spec.unit}
      </span>
    </div>
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: tokens.spacing.sm }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <span style={{ fontSize: tokens.fontSize.sm, fontWeight: 600, color: colors.ink.darkest }}>
          Processing{dirty ? " (adjusted for this take)" : ""}
        </span>
        <button
          onClick={onReset}
          disabled={disabled || !dirty}
          style={{
            border: "none",
            background: "none",
            cursor: dirty ? "pointer" : "default",
            fontSize: tokens.fontSize.xs,
            color: dirty ? colors.accent.primary : colors.ink.light,
            fontFamily: "inherit",
          }}
        >
          Reset to saved preset
        </button>
      </div>
      <div style={{ display: "flex", gap: tokens.spacing.sm, flexWrap: "wrap" }}>
        <div style={groupStyle}>
          <div style={groupHeadStyle}>
            Compression
            <Toggle
              label=""
              checked={preset.compression.enabled}
              onChange={(v) => onChange({ ...preset, compression: { ...preset.compression, enabled: v } })}
              disabled={disabled}
            />
          </div>
          {COMP_SLIDERS.map((s) => renderSlider(s, preset.compression.enabled))}
        </div>
        <div style={groupStyle}>
          <div style={groupHeadStyle}>
            EQ (peaking band)
            <Toggle
              label=""
              checked={preset.eq.enabled}
              onChange={(v) => onChange({ ...preset, eq: { ...preset.eq, enabled: v } })}
              disabled={disabled}
            />
          </div>
          {EQ_SLIDERS.map((s) => renderSlider(s, preset.eq.enabled))}
        </div>
        <div style={groupStyle}>
          <div style={groupHeadStyle}>
            Loudness
            <Toggle
              label=""
              checked={preset.normalization.enabled}
              onChange={(v) =>
                onChange({ ...preset, normalization: { ...preset.normalization, enabled: v } })
              }
              disabled={disabled}
            />
          </div>
          {NORM_SLIDERS.map((s) => renderSlider(s, preset.normalization.enabled))}
        </div>
      </div>
    </div>
  );
};
