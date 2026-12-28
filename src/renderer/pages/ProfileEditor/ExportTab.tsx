/**
 * ExportTab - Configure output destination and audio format.
 *
 * Format guide (metadata support drives the recommendation order):
 *   WAV   → Full BWF/CART broadcast metadata. Best choice for automation systems.
 *   FLAC  → Lossless, no broadcast metadata. Good for archive/modern systems.
 *   AAC   → High-quality compressed, no metadata. Useful for streaming delivery.
 *   MP3   → Wide compatibility, no metadata. Falls back to WAV if metadata matters.
 *   AIFF  → Mac-native uncompressed, limited metadata. For Mac-based workflows.
 *   MP2   → Legacy broadcast codec. Only needed for older automation systems.
 *
 * WHY inline styles over CSS modules: consistent with the rest of the ProfileEditor
 * component family — all styling goes through the theme tokens so it stays
 * theme-safe across Washi (light), Yoru (dark), and Cyber (dark) themes.
 */
import React, { useState } from "react";
import { Card, Select } from "../../components";
import { PathSelector } from "../../components/forms";
import { useTheme } from "../../theme";
import type { ExportConfig, AudioFormat, WavBitDepth, WavSampleRate, Mp3Bitrate, AacBitrate } from "../../../shared/types";

interface ExportTabProps {
  value: ExportConfig;
  onChange: (config: ExportConfig) => void;
}

// ── Format option definitions ─────────────────────────────────────────────────
//
// Each format carries:
//   metadataLevel  - drives the info-box colour and recommendation text
//   advancedGroup  - which Advanced panel to show below the format card
//
type MetadataLevel = "full" | "limited" | "none";
type AdvancedGroup = "pcm" | "compressed" | "aac" | null;

interface FormatMeta {
  label: string;
  description: string;          // One-line plain-English description for non-technical users
  metadataLevel: MetadataLevel;
  advancedGroup: AdvancedGroup;
}

const FORMAT_META: Record<AudioFormat, FormatMeta> = {
  wav: {
    label: "WAV (PCM, uncompressed)",
    description: "Lossless, universally compatible. Supports all broadcast metadata (BWF/CART/BEXT).",
    metadataLevel: "full",
    advancedGroup: "pcm",
  },
  flac: {
    label: "FLAC (lossless, compressed)",
    description: "Same quality as WAV but ~40–60% smaller. Growing support in modern automation systems.",
    metadataLevel: "none",
    advancedGroup: "pcm",
  },
  aiff: {
    label: "AIFF (uncompressed, Mac-native)",
    description: "Apple's uncompressed audio format. Use for Mac-based automation or Final Cut Pro workflows.",
    metadataLevel: "limited",
    advancedGroup: "pcm",
  },
  mp3: {
    label: "MP3 (compressed, wide compatibility)",
    description: "Widely supported compressed format. Smaller files, but no broadcast metadata will be written.",
    metadataLevel: "none",
    advancedGroup: "compressed",
  },
  aac: {
    label: "AAC / M4A (compressed, high quality)",
    description: "Better quality than MP3 at the same file size. No broadcast metadata will be written.",
    metadataLevel: "none",
    advancedGroup: "aac",
  },
  mp2: {
    label: "MP2 (legacy broadcast)",
    description: "MPEG-1 Layer II — only needed for older automation systems (e.g. Enco DAD, some WideOrbit installs).",
    metadataLevel: "none",
    advancedGroup: "compressed",
  },
};

const formatOptions = (Object.keys(FORMAT_META) as AudioFormat[]).map((f) => ({
  value: f,
  label: FORMAT_META[f].label,
}));

// ── Sub-option definitions ────────────────────────────────────────────────────

const bitDepthOptions: Array<{ value: WavBitDepth; label: string }> = [
  { value: "16", label: "16-bit (CD quality, maximum compatibility)" },
  { value: "24", label: "24-bit (broadcast/production grade, larger files)" },
];

const sampleRateOptions: Array<{ value: WavSampleRate; label: string }> = [
  { value: 44100, label: "44,100 Hz (CD standard, music & podcast)" },
  { value: 48000, label: "48,000 Hz (video/TV production standard)" },
];

const mp3BitrateOptions: Array<{ value: Mp3Bitrate; label: string }> = [
  { value: "128", label: "128 kbps (smaller files, acceptable for speech)" },
  { value: "192", label: "192 kbps (near-transparent for speech)" },
  { value: "256", label: "256 kbps (high quality)" },
  { value: "320", label: "320 kbps (maximum quality)" },
];

const aacBitrateOptions: Array<{ value: AacBitrate; label: string }> = [
  { value: "128", label: "128 kbps (smaller files, good for speech)" },
  { value: "192", label: "192 kbps (transparent quality — recommended)" },
  { value: "256", label: "256 kbps (high quality)" },
  { value: "320", label: "320 kbps (maximum quality)" },
];

// ─────────────────────────────────────────────────────────────────────────────

export const ExportTab: React.FC<ExportTabProps> = ({ value, onChange }) => {
  const { colors, tokens } = useTheme();
  // Advanced options disclosure — default closed so the common case is uncluttered.
  const [showAdvanced, setShowAdvanced] = useState(false);

  const sectionStyle: React.CSSProperties = {
    display: "flex",
    flexDirection: "column",
    gap: "20px",
  };

  // ── Info box helpers ──────────────────────────────────────────────────────
  // Each metadata level maps to a semantic color from the theme so the box
  // is readable on every theme (Washi light, Yoru dark, Cyber dark).
  const infoBoxBase: React.CSSProperties = {
    padding: `${tokens.spacing.sm} ${tokens.spacing.md}`,
    backgroundColor: colors.background.tertiary,
    borderRadius: tokens.borderRadius.md,
    fontSize: tokens.fontSize.xs,
    display: "flex",
    flexDirection: "column",
    gap: tokens.spacing.xs,
    marginTop: tokens.spacing.md,
  };

  const meta = FORMAT_META[value.format];

  // Derive the left-border accent and badge text for the current format's metadata level.
  const { borderColor, badgeColor, badgeText } = ((): {
    borderColor: string;
    badgeColor: string;
    badgeText: string;
  } => {
    switch (meta.metadataLevel) {
      case "full":
        return {
          borderColor: colors.semantic.success,
          badgeColor: colors.semantic.success,
          badgeText: "✓ Full metadata support (BWF/CART/BEXT) — recommended for broadcast",
        };
      case "limited":
        return {
          borderColor: colors.semantic.warning,
          badgeColor: colors.semantic.warning,
          badgeText: "Limited metadata — RIFF INFO tags only. BWF/CART chunks will not be written.",
        };
      case "none":
      default:
        return {
          borderColor: colors.semantic.warning,
          badgeColor: colors.semantic.warning,
          // WHY this exact wording: the MetadataService uses prx-wavefile (WAV-only).
          // For all non-WAV formats, the metadata injection step is skipped entirely —
          // zero tags are written, including ID3. This is the correct honest warning.
          badgeText: "No metadata will be written. Automation systems relying on cart/title data should use WAV instead.",
        };
    }
  })();

  const advancedGroup = meta.advancedGroup;

  return (
    <div style={sectionStyle}>

      {/* ── Output Destination ──────────────────────────────────────────── */}
      <Card title="Output Destination" subtitle="Where processed files should be saved">
        <PathSelector
          label="Export Folder"
          type="folder"
          value={value.path}
          onChange={(path) => onChange({ ...value, path })}
          placeholder="C:\Audio\Processed\ShowName"
        />
        <div
          style={{
            ...infoBoxBase,
            borderLeft: `3px solid ${colors.accent.primary}`,
          }}
        >
          <span style={{ color: colors.accent.primary, fontWeight: tokens.fontWeight.semibold }}>
            Tip
          </span>
          <span style={{ color: colors.ink.medium }}>
            Point this to your automation system&apos;s import watch folder (e.g. Enco DAD,
            WideOrbit, RCS Zetta, RadioDJ).
          </span>
        </div>
      </Card>

      {/* ── Output Format ───────────────────────────────────────────────── */}
      <Card title="Output Format" subtitle="File format for processed audio">
        <Select
          label="Format"
          options={formatOptions}
          value={value.format}
          onChange={(v) =>
            onChange({
              ...value,
              format: v as AudioFormat,
              // Reset advanced options when switching format family so stale
              // values from a previous format don't silently carry over.
              ...(v !== "wav" && v !== "aiff" && v !== "flac"
                ? { wavBitDepth: undefined, wavSampleRate: undefined }
                : {}),
              ...(v !== "mp3" && v !== "mp2" ? { mp3Bitrate: undefined } : {}),
              ...(v !== "aac" ? { aacBitrate: undefined } : {}),
            })
          }
        />

        {/* Metadata support info box — colour and text driven by format */}
        <div
          style={{
            ...infoBoxBase,
            borderLeft: `3px solid ${borderColor}`,
          }}
        >
          <span style={{ color: badgeColor, fontWeight: tokens.fontWeight.semibold }}>
            {badgeText}
          </span>
          <span style={{ color: colors.ink.medium }}>
            {meta.description}
          </span>
        </div>

        {/* ── Advanced Options disclosure ─────────────────────────────── */}
        {/* WHY show for all formats: bit depth / sample rate / bitrate are
            optional power-user settings. Keeping them under an Advanced
            toggle avoids overwhelming non-technical users. */}
        {advancedGroup !== null && (
          <div
            style={{
              borderTop: `${tokens.brushStroke.thin} solid ${colors.ink.faint}`,
              paddingTop: tokens.spacing.sm,
              marginTop: tokens.spacing.lg,
            }}
          >
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              style={{
                background: "none",
                border: "none",
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                gap: tokens.spacing.xs,
                color: colors.ink.medium,
                fontSize: tokens.fontSize.xs,
                padding: 0,
                fontFamily: "inherit",
              }}
            >
              <span
                style={{
                  display: "inline-block",
                  transition: "transform 0.15s",
                  transform: showAdvanced ? "rotate(90deg)" : "rotate(0deg)",
                }}
              >
                ▸
              </span>
              Advanced Options
            </button>

            {showAdvanced && (
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: tokens.spacing.md,
                  marginTop: tokens.spacing.md,
                  paddingLeft: tokens.spacing.md,
                  borderLeft: `2px solid ${colors.ink.faint}`,
                }}
              >
                {/* PCM group: WAV, AIFF, FLAC — bit depth + sample rate */}
                {advancedGroup === "pcm" && (
                  <>
                    {/* FLAC doesn't use the bit-depth codec flag the same way — skip it */}
                    {value.format !== "flac" && (
                      <Select
                        label="Bit Depth"
                        options={bitDepthOptions}
                        value={value.wavBitDepth ?? "16"}
                        onChange={(v) => onChange({ ...value, wavBitDepth: v as WavBitDepth })}
                      />
                    )}
                    <Select
                      label="Sample Rate"
                      options={sampleRateOptions}
                      value={value.wavSampleRate ?? 44100}
                      onChange={(v) =>
                        onChange({ ...value, wavSampleRate: parseInt(v as string, 10) as WavSampleRate })
                      }
                    />
                    <p style={{ fontSize: tokens.fontSize.xs, color: colors.ink.light, margin: 0 }}>
                      {value.format === "flac"
                        ? "FLAC stores bit depth from the audio stream automatically. Only sample rate is configurable here."
                        : "Use 24-bit / 48 kHz for TV or video production workflows. 16-bit / 44.1 kHz is standard for radio broadcast."}
                    </p>
                  </>
                )}

                {/* Compressed group: MP3, MP2 — bitrate */}
                {advancedGroup === "compressed" && (
                  <>
                    <Select
                      label="Bitrate"
                      options={mp3BitrateOptions}
                      value={value.mp3Bitrate ?? "320"}
                      onChange={(v) => onChange({ ...value, mp3Bitrate: v as Mp3Bitrate })}
                    />
                    <p style={{ fontSize: tokens.fontSize.xs, color: colors.ink.light, margin: 0 }}>
                      192 kbps is near-transparent for speech. 320 kbps is recommended for music or when file size is not a concern.
                    </p>
                  </>
                )}

                {/* AAC group: AAC — separate bitrate options */}
                {advancedGroup === "aac" && (
                  <>
                    <Select
                      label="Bitrate"
                      options={aacBitrateOptions}
                      value={value.aacBitrate ?? "192"}
                      onChange={(v) => onChange({ ...value, aacBitrate: v as AacBitrate })}
                    />
                    <p style={{ fontSize: tokens.fontSize.xs, color: colors.ink.light, margin: 0 }}>
                      192 kbps AAC is widely considered transparent quality for both speech and music.
                    </p>
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </Card>
    </div>
  );
};
