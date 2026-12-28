/**
 * PromoTab - Configure promo/trailer handling, including automatic tag mixing.
 *
 * Layout (4 cards):
 *   1. Promo Source       — enable toggle + source mode (FTP Browse or Filename Suffix)
 *   2. Tag Mixing         — configure the pre-recorded tag, speech-end detection, ducking
 *   3. Processing Overrides — optional different audio settings (e.g. louder normalization)
 *   4. Export Overrides   — optional different export folder
 *
 * WHY inline styles (not CSS modules): consistent with the rest of the ProfileEditor family —
 * all styling uses theme tokens so the tab looks correct on Washi (light), Yoru (dark),
 * and Cyber (dark) without conditional class names.
 */
import React, { useState, useEffect, useMemo } from "react";
import { Card, Input, Toggle, Select, TimePicker12h } from "../../components";
import { PathSelector } from "../../components/forms";
import { Button } from "../../components/ui/Button";
import { FtpBrowserModal } from "../../components/ftp/FtpBrowserModal";
import { PromoWaveformVisualizer } from "../../components/visualizer/PromoWaveformVisualizer";
import { useTheme } from "../../theme";
import type {
  PromoConfig,
  AudioProcessingConfig,
  ExportConfig,
  PromoTagMixConfig,
  SpeechEndDetectionMethod,
  FtpConnectionConfig,
  SourceConfig,
} from "../../../shared/types";

interface PromoTabProps {
  value: PromoConfig;
  onChange: (config: PromoConfig) => void;
  mainAudio: AudioProcessingConfig;
  mainExport: ExportConfig;
  /** Main source config — used to inherit FTP credentials for promo browsing */
  source: SourceConfig;
}

const detectionMethodOptions: Array<{ value: SpeechEndDetectionMethod; label: string }> = [
  { value: "auto", label: "Auto — detect where the host stops speaking" },
  { value: "manual", label: "Manual — set cue per-promo on the To-Do page" },
  { value: "fixed", label: "Fixed cue — same insertion point for every promo of this show" },
];

/**
 * Default tag mix configuration applied when the user first enables tag mixing.
 * Values are chosen for natural-sounding broadcast radio output.
 */
const DEFAULT_TAG_MIX: PromoTagMixConfig = {
  enabled: false,
  tagFile: "",
  autoApprove: false,
  detection: {
    method: "auto",
    // Speech recognition is the only automatic method; `engine` is written
    // so older builds reading this profile behave the same way.
    engine: "whisper",
    silenceThresholdDb: -35,
    silenceMinDurationSec: 0.5,
    // About a second is where tags are usually placed by hand.
    insertionDelaySec: 1.0,
    manualCueSec: undefined,
  },
  mixing: {
    duckLevelDb: -14,
    duckAttackMs: 600,
    duckReleaseMs: 1200,
    tagGainDb: 0,
  },
};

/** File type filters shown in the "Select tag file" dialog. */
const TAG_FILE_FILTERS = [
  { name: "Audio Files", extensions: ["wav", "mp3", "aiff", "flac", "aac"] },
  { name: "WAV (Recommended)", extensions: ["wav"] },
  { name: "All Files", extensions: ["*"] },
];

export const PromoTab: React.FC<PromoTabProps> = ({ value, onChange, mainAudio, mainExport, source }) => {
  const { colors, tokens } = useTheme();

  // ── Promo source state ──────────────────────────────────────────────────
  const [showFtpBrowser, setShowFtpBrowser] = useState(false);
  const [promoFiles, setPromoFiles] = useState<string[]>([]);
  // Async fallback for the waveform preview: most recent matching file found by
  // scanning the promo folder. Only consulted when no sampleFilename is pinned;
  // the pinned path itself is derived during render (see pinnedPromoPreviewPath).
  const [scannedPromoPreviewPath, setScannedPromoPreviewPath] = useState<string | null>(null);

  // Determine current detection mode from config state.
  // WHY: we use remotePath/localPath presence as the discriminator.
  //   localPath  defined → local folder mode
  //   remotePath defined → FTP mode
  //   neither defined    → filename suffix mode (legacy)
  // The fields are mutually exclusive — switching modes clears the others.
  const detectionMode: "ftp" | "folder" | "suffix" =
    value.localPath !== undefined ? "folder"
    : value.remotePath !== undefined ? "ftp"
    : "suffix";

  /**
   * Build an FTP connection config from the main source config.
   * WHY: PromoTab reuses the same server credentials as the main source
   * so users don't have to configure two separate connections for the same server.
   * Returns null if the source type is not FTP/SFTP (e.g. local folder).
   */
  const ftpConnectionConfig: FtpConnectionConfig | null =
    source.type === "ftp" || source.type === "sftp"
      ? {
          type: source.type,
          host: (() => {
            try {
              const url = new URL(source.path);
              return url.hostname;
            } catch {
              // Fallback: parse host from raw path like ftp://hostname/path
              const match = source.path.match(/^(?:s?ftp):\/\/([^:/]+)/);
              return match?.[1] || "";
            }
          })(),
          port: (() => {
            try {
              const url = new URL(source.path);
              return url.port ? Number(url.port) : source.type === "sftp" ? 22 : 21;
            } catch {
              // Fallback: parse port from raw path like ftp://hostname:21/path
              const match = source.path.match(/:(\d+)/);
              return match ? Number(match[1]) : source.type === "sftp" ? 22 : 21;
            }
          })(),
          username: source.credentials?.user || "",
          password: source.credentials?.pass || "",
          secure: source.secure,
          rejectUnauthorized: source.rejectUnauthorized,
        }
      : null;

  /**
   * Narrows a raw directory listing to files that share the same prefix and extension
   * as the selected file. This prevents the intelligent pattern detector from seeing
   * files from unrelated shows and falling back to a generic `[A-Za-z]+` capture group.
   *
   * WHY: A promo folder often holds promos from multiple shows (e.g. MusicToYou,
   * AdventuresInOrbit). Without narrowing, the detector sees different prefixes,
   * `beforeIsConstant` becomes false, and the regex emits `(?<showPrefix>[A-Za-z]+)`
   * instead of the literal prefix. Then the watcher matches every file in the folder.
   */
  const narrowCandidates = (filename: string, pool: string[]): string[] => {
    const ext = (filename.match(/\.[^.]+$/) || [""])[0].toLowerCase();
    const stem = filename.replace(/\.[^.]+$/, "");
    // Grab the leading alphabetic+underscore prefix (e.g. "MusicToYouWkdPromo_")
    const prefixMatch = stem.match(/^[A-Za-z_]+/);
    const prefix = prefixMatch ? prefixMatch[0] : "";

    let candidates = pool.filter((f) => f !== filename);
    if (prefix.length >= 2) {
      const similar = candidates.filter(
        (f) => f.startsWith(prefix) && f.toLowerCase().endsWith(ext)
      );
      if (similar.length >= 2) candidates = similar;
    }
    // Cap at 20 samples — the detector doesn't need hundreds
    if (candidates.length > 30) {
      const sameExt = candidates.filter((f) => f.toLowerCase().endsWith(ext));
      if (sameExt.length >= 2) candidates = sameExt;
    }
    return [filename, ...candidates.slice(0, 19)];
  };

  /**
   * Handle file selection from FTP browser — auto-detect pattern from the sample filename.
   * Uses the intelligent pattern detector via IPC; falls back to a literal-match regex on failure.
   *
   * WHY we accept directoryFiles from the FTP browser instead of relying on promoFiles state:
   * promoFiles is only populated when the user clicks "Select This Path", but this callback
   * fires on single-click inside the browser (before path selection). The FTP browser
   * passes its current directory listing so the detector can see all filenames and correctly
   * distinguish constant parts (e.g. "MTYX_MTP5_") from variable parts (dates).
   */
  const handlePromoFileSelect = async (filename: string, directoryFiles?: string[]) => {
    // Prefer files passed from the browser, fall back to promoFiles state, then just the sample
    const rawPool =
      (directoryFiles && directoryFiles.length > 0) ? directoryFiles
      : promoFiles.length > 0 ? promoFiles
      : [filename];
    // Narrow to files sharing the same prefix + extension as the selected file
    // WHY: without this, multi-show directories produce a generic [A-Za-z]+ capture
    const samples = narrowCandidates(filename, rawPool);
    try {
      const result = await window.bridgeApi.patternDetectIntelligent(samples);
      const pattern =
        result.success && result.data?.pattern
          ? result.data.pattern
          : `^${filename.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`;

      onChange({
        ...value,
        filePattern: pattern,
        sampleFilename: filename,
      });
    } catch (err) {
      console.warn("[PromoTab] Pattern detection failed:", err);
      // Graceful fallback: escape the filename and use it as a literal pattern
      const escaped = filename.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      onChange({
        ...value,
        filePattern: `^${escaped}$`,
        sampleFilename: filename,
      });
    }
  };

  /**
   * Handle path (directory) selection from FTP browser.
   * Strips the protocol + host from the full URL to get the bare remote path.
   * Also stores the directory listing for pattern preview.
   *
   * WHY we combine remotePath + pattern into a single onChange call:
   * handlePromoFileSelect is async (awaits IPC). If we called onChange({remotePath})
   * first and then handlePromoFileSelect, the async callback would use the stale
   * `value` closure (without remotePath) and overwrite it back to undefined.
   * Combining them into one call avoids this race condition.
   */
  const handlePromoPathSelect = async (fullPath: string, files: string[], selectedFilename?: string) => {
    // Extract the path portion after "ftp://host:port" or "sftp://host:port"
    const pathMatch = fullPath.match(/^(?:s?ftp):\/\/[^/]+(\/.*)/);
    const remotePath = pathMatch?.[1] || "/";

    setPromoFiles(files);

    // If the user also clicked a file in the browser, detect the pattern and
    // set remotePath + filePattern + sampleFilename in a single onChange call.
    if (selectedFilename) {
      // Narrow to files sharing the same prefix + extension as the selected file
      // WHY: without this, multi-show directories produce a generic [A-Za-z]+ capture
      const rawPool = files.length > 0 ? files : [selectedFilename];
      const samples = narrowCandidates(selectedFilename, rawPool);
      try {
        const result = await window.bridgeApi.patternDetectIntelligent(samples);
        const pattern =
          result.success && result.data?.pattern
            ? result.data.pattern
            : `^${selectedFilename.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`;

        onChange({
          ...value,
          remotePath,
          filePattern: pattern,
          sampleFilename: selectedFilename,
        });
      } catch (err) {
        console.warn("[PromoTab] Pattern detection failed:", err);
        const escaped = selectedFilename.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        onChange({
          ...value,
          remotePath,
          filePattern: `^${escaped}$`,
          sampleFilename: selectedFilename,
        });
      }
    } else {
      onChange({
        ...value,
        remotePath,
      });
    }
  };

  /**
   * Handle local folder file selection — same UX as the main SourceTab.
   * User browses to a sample promo file; we derive the parent folder, read the
   * directory listing, and run intelligent pattern detection on the samples.
   *
   * WHY this mirrors SourceTab.handleLocalFileBrowse: the user mental model
   * should be identical — "click a file, I'll figure out the folder and pattern."
   */
  const handleLocalPromoFileBrowse = async (selectedPath: string) => {
    if (!selectedPath) return;

    // PathSelector returns the full file path from the native file dialog.
    const filename = selectedPath.split(/[\\/]/).pop() || selectedPath;
    const dirPath = selectedPath.substring(0, selectedPath.length - filename.length - 1);

    // Read the folder listing so the detector has multiple samples to work with.
    // Fall back to a single-file pattern if listing fails.
    let samples = [filename];
    try {
      const dirResult = await window.bridgeApi.listDirectory(dirPath);
      if (dirResult.success && dirResult.data && dirResult.data.length > 0) {
        // Narrow candidates to files that share the same prefix + extension as the
        // selected file — avoids polluting the pattern with unrelated dump files.
        const ext = (filename.match(/\.[^.]+$/) || [''])[0].toLowerCase();
        const stem = filename.replace(/\.[^.]+$/, '');
        const prefixMatch = stem.match(/^[A-Za-z_]+/);
        const prefix = prefixMatch ? prefixMatch[0] : '';

        let pool = dirResult.data.filter(f => f !== filename);
        if (prefix.length >= 2) {
          const similar = pool.filter(f =>
            f.startsWith(prefix) && f.toLowerCase().endsWith(ext)
          );
          if (similar.length >= 2) pool = similar;
        }
        if (pool.length > 30) {
          const sameExt = pool.filter(f => f.toLowerCase().endsWith(ext));
          if (sameExt.length >= 2) pool = sameExt;
        }
        samples = [filename, ...pool.slice(0, 19)];
      }
    } catch {
      // listDirectory threw — proceed with just the selected file
    }

    // Track the samples so the match preview can show which files will be picked up
    setPromoFiles(samples);

    // Intelligent pattern detection with literal fallback
    try {
      const result = await window.bridgeApi.patternDetectIntelligent(samples);
      const pattern =
        result.success && result.data?.pattern
          ? result.data.pattern
          : `^${filename.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`;

      onChange({
        ...value,
        localPath: dirPath,
        filePattern: pattern,
        sampleFilename: filename,
      });
    } catch (err) {
      console.warn("[PromoTab] Local pattern detection failed:", err);
      const escaped = filename.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      onChange({
        ...value,
        localPath: dirPath,
        filePattern: `^${escaped}$`,
        sampleFilename: filename,
      });
    }
  };

  // ── Style helpers ──────────────────────────────────────────────────────────

  const sectionStyle: React.CSSProperties = {
    display: "flex",
    flexDirection: "column",
    gap: "20px",
  };

  const gridStyle: React.CSSProperties = {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
    gap: "16px",
  };

  const infoBoxBase: React.CSSProperties = {
    padding: `${tokens.spacing.sm} ${tokens.spacing.md}`,
    backgroundColor: colors.background.tertiary,
    borderRadius: tokens.borderRadius.md,
    fontSize: tokens.fontSize.xs,
    color: colors.ink.medium,
    marginTop: tokens.spacing.md,
  };

  const subSectionLabelStyle: React.CSSProperties = {
    fontSize: tokens.fontSize.xs,
    fontWeight: tokens.fontWeight.semibold,
    color: colors.ink.medium,
    textTransform: "uppercase" as const,
    letterSpacing: "0.05em",
    marginBottom: tokens.spacing.sm,
    marginTop: tokens.spacing.md,
    paddingBottom: tokens.spacing.xs,
    borderBottom: `${tokens.brushStroke.thin} solid ${colors.ink.faint}`,
  };

  /**
   * Quick-fill button style for date/time presets in the metadata override section.
   * Mirrors the dateButtonStyle from MetadataTab for visual consistency.
   */
  const quickFillStyle: React.CSSProperties = {
    padding: "2px 8px",
    fontSize: tokens.fontSize.xs,
    backgroundColor: colors.background.tertiary,
    border: `1px solid ${colors.ink.faint}`,
    borderRadius: tokens.borderRadius.sm,
    color: colors.ink.medium,
    cursor: "pointer",
  };

  // ── TagMix helpers ─────────────────────────────────────────────────────────

  /**
   * Returns the current tagMix config, falling back to defaults if not yet set.
   * WHY: tagMix is optional on PromoConfig — it won't exist on profiles created
   * before this feature was added. Spreading DEFAULT_TAG_MIX ensures we always have
   * a complete config object to work with in the UI.
   */
  const tagMix: PromoTagMixConfig = value.tagMix ?? DEFAULT_TAG_MIX;

  const updateTagMix = (updates: Partial<PromoTagMixConfig>) => {
    onChange({ ...value, tagMix: { ...tagMix, ...updates } });
  };

  const updateDetection = (updates: Partial<PromoTagMixConfig["detection"]>) => {
    updateTagMix({ detection: { ...tagMix.detection, ...updates } });
  };

  const updateMixing = (updates: Partial<PromoTagMixConfig["mixing"]>) => {
    updateTagMix({ mixing: { ...tagMix.mixing, ...updates } });
  };

  // ── Waveform preview path ──────────────────────────────────────────────────
  //
  // Resolves to the best local promo file available for waveform preview:
  //   1. Explicit sample file set by the user via the folder browse (first choice)
  //   2. Most recent file in the promo folder that matches the file pattern (fallback)
  //   3. null — FTP / suffix modes have no local copy to display
  //
  // WHY split into useMemo + effect (was one effect with sync setState): the
  // pinned path is a pure derivation and needs no state or effect; only the
  // folder scan is genuinely async.
  // WHY match the folder's own separator: a UNC/Windows folder joined with "/"
  // produced mixed paths like "\\server\share\INBOX/file.wav". Windows tolerates
  // that, but it looks broken in error messages and is easy to misdiagnose.
  const joinFolderPath = (folder: string, name: string): string => {
    if (folder.endsWith("/") || folder.endsWith("\\")) return `${folder}${name}`;
    return `${folder}${folder.includes("\\") ? "\\" : "/"}${name}`;
  };

  const pinnedPromoPreviewPath = useMemo(() => {
    if (detectionMode !== "folder" || !value.localPath || !value.sampleFilename) return null;
    return joinFolderPath(value.localPath, value.sampleFilename);
  }, [detectionMode, value.localPath, value.sampleFilename]);

  // True when the folder listing succeeded but no longer contains the pinned
  // sample. WHY: pinned samples are chosen once and promo folders like INBOX are
  // cleaned up over time, so the pin goes stale and the waveform shows
  // "File not found". In that case we fall back to the folder scan below.
  const [pinnedSampleMissing, setPinnedSampleMissing] = useState(false);

  useEffect(() => {
    // Always list in folder mode: needed both to pick a fallback sample and to
    // verify the pinned one still exists.
    if (detectionMode !== "folder" || !value.localPath) return;

    let cancelled = false;
    window.bridgeApi.listDirectory(value.localPath).then((result) => {
      if (cancelled) return;
      if (!result.success || !result.data) {
        // Listing failed (share offline?) — keep the pin rather than guess.
        setPinnedSampleMissing(false);
        setScannedPromoPreviewPath(null);
        return;
      }
      const listing = result.data;
      setPinnedSampleMissing(!!value.sampleFilename && !listing.includes(value.sampleFilename));
      const pattern = value.filePattern;
      const candidates = pattern
        ? listing.filter((f) => { try { return new RegExp(pattern).test(f); } catch { return false; } })
        : listing;
      const pick = candidates[candidates.length - 1] ?? null;
      setScannedPromoPreviewPath(pick ? joinFolderPath(value.localPath!, pick) : null);
    }).catch(() => {
      if (cancelled) return;
      setPinnedSampleMissing(false);
      setScannedPromoPreviewPath(null);
    });

    return () => { cancelled = true; };
  }, [detectionMode, value.localPath, value.sampleFilename, value.filePattern]);

  const resolvedPromoPreviewPath =
    detectionMode === "folder" && value.localPath
      ? (pinnedPromoPreviewPath && !pinnedSampleMissing
          ? pinnedPromoPreviewPath
          : scannedPromoPreviewPath)
      : null;

  // Insertion point for the visualizer: use manualCueSec in manual mode, or
  // insertionDelaySec alone in auto mode (rough visual anchor — actual position
  // is unknown until the file is processed).
  const usesStoredCueUi =
    (tagMix.detection.method === "manual" || tagMix.detection.method === "fixed") &&
    tagMix.detection.manualCueSec != null;
  const visualizerInsertionSec = usesStoredCueUi
    ? (tagMix.detection.manualCueSec as number) + tagMix.detection.insertionDelaySec
    : tagMix.detection.insertionDelaySec;

  // ── Processing/export override helpers ────────────────────────────────────

  const handleProcessingOverride = (key: string, val: unknown) => {
    const current = value.processingOverride || mainAudio;
    onChange({
      ...value,
      processingOverride: { ...current, [key]: val } as AudioProcessingConfig,
    });
  };

  const handleExportOverride = (key: keyof ExportConfig, val: string) => {
    const current = value.exportOverride || mainExport;
    onChange({
      ...value,
      exportOverride: { ...current, [key]: val } as ExportConfig,
    });
  };

  /**
   * Updates a single field in the promo metadata override.
   * Empty strings are stored as undefined so the parent profile's value is inherited.
   */
  const updateMetaOverride = (key: string, val: string) => {
    const current = value.metadataOverride || {};
    // WHY no trim(): trim() strips trailing spaces AS the user types them,
    // making it impossible to type "Music To You" (the space after "To" is
    // eaten on the re-render before you can type the next word). We only
    // convert fully-empty strings to undefined so the parent profile's value
    // is inherited when the field is cleared.
    const cleaned = val === "" ? undefined : val;
    onChange({
      ...value,
      metadataOverride: { ...current, [key]: cleaned },
    });
  };

  // ── Render ─────────────────────────────────────────────────────────────────

  return (
    <div style={sectionStyle}>

      {/* ── Card 1: Promo Source ─────────────────────────────────────────── */}
      {/* This is the primary configuration card — open by default. Others
          below are collapsed so the tab isn't overwhelming on first open. */}
      <Card
        title="Promo Source"
        subtitle="Identify and locate promotional files for this show"
        collapsible
        defaultExpanded
      >
        {/* Enable/disable toggle — always shown at the top */}
        <Toggle
          checked={value.enabled}
          onChange={(enabled) => onChange({ ...value, enabled })}
          label="Enable promo handling"
        />

        {!value.enabled && (
          <div style={{ ...infoBoxBase, borderLeft: `3px solid ${colors.ink.faint}` }}>
            When disabled, files matching the promo suffix will be ignored during processing.
          </div>
        )}

        {value.enabled && (
          <div style={{ marginTop: tokens.spacing.md }}>
            {/* ── Source mode radio toggle ───────────────────────────────── */}
            {/* WHY: two mutually exclusive modes — FTP Browse (new) or Filename Suffix (legacy).
                FTP Browse is disabled when no FTP/SFTP source is configured in the Source tab. */}
            <div style={{ display: "flex", gap: "12px", marginBottom: "8px", flexWrap: "wrap" }}>
              <label style={{
                display: "flex",
                alignItems: "center",
                gap: "6px",
                cursor: ftpConnectionConfig ? "pointer" : "not-allowed",
              }}>
                <input
                  type="radio"
                  checked={detectionMode === "ftp"}
                  onChange={() => {
                    // Switch to FTP mode: set remotePath, clear localPath
                    if (detectionMode !== "ftp") {
                      onChange({
                        ...value,
                        remotePath: value.remotePath || "",
                        localPath: undefined,
                      });
                    }
                  }}
                  disabled={!ftpConnectionConfig}
                />
                <span style={{ color: ftpConnectionConfig ? colors.ink.darkest : colors.ink.light }}>
                  FTP / SFTP Directory
                </span>
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: "6px", cursor: "pointer" }}>
                <input
                  type="radio"
                  checked={detectionMode === "folder"}
                  onChange={() => {
                    // Switch to local folder mode: set localPath, clear FTP fields
                    if (detectionMode !== "folder") {
                      onChange({
                        ...value,
                        localPath: value.localPath || "",
                        remotePath: undefined,
                      });
                    }
                  }}
                />
                <span style={{ color: colors.ink.darkest }}>Local Folder</span>
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: "6px", cursor: "pointer" }}>
                <input
                  type="radio"
                  checked={detectionMode === "suffix"}
                  onChange={() => {
                    // Switch to suffix mode: clear all path + pattern fields
                    onChange({
                      ...value,
                      remotePath: undefined,
                      localPath: undefined,
                      filePattern: undefined,
                      sampleFilename: undefined,
                    });
                  }}
                />
                <span style={{ color: colors.ink.darkest }}>Filename Suffix</span>
              </label>
            </div>

            {/* ── FTP mode content ───────────────────────────────────────── */}
            {detectionMode === "ftp" && (
              <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
                {/* Warning when no FTP source is configured in the Source tab */}
                {!ftpConnectionConfig && (
                  <div style={{
                    padding: "8px 12px",
                    backgroundColor: `${colors.semantic.warning}15`,
                    color: colors.semantic.warning,
                    borderRadius: tokens.borderRadius.md,
                    fontSize: tokens.fontSize.sm,
                  }}>
                    Configure an FTP/SFTP source in the Source tab first.
                  </div>
                )}

                {/* Remote directory path display + browse button */}
                <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                  <label style={{
                    color: colors.ink.medium,
                    minWidth: "110px",
                    fontSize: tokens.fontSize.sm,
                  }}>
                    Remote Directory
                  </label>
                  <input
                    type="text"
                    value={value.remotePath || ""}
                    readOnly
                    placeholder="Browse to select..."
                    style={{
                      flex: 1,
                      padding: "6px 10px",
                      backgroundColor: colors.background.tertiary,
                      color: colors.ink.darkest,
                      border: `1px solid ${colors.ink.faint}`,
                      borderRadius: tokens.borderRadius.md,
                      fontSize: tokens.fontSize.sm,
                      fontFamily: "monospace",
                    }}
                  />
                  <Button
                    size="sm"
                    onClick={() => setShowFtpBrowser(true)}
                    disabled={!ftpConnectionConfig}
                  >
                    Browse FTP
                  </Button>
                </div>

                {/* Sample filename display — set when user picks a file in the browser */}
                {value.sampleFilename && (
                  <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                    <label style={{
                      color: colors.ink.medium,
                      minWidth: "110px",
                      fontSize: tokens.fontSize.sm,
                    }}>
                      Sample File
                    </label>
                    <span style={{
                      color: colors.accent.primary,
                      fontFamily: "monospace",
                      fontSize: tokens.fontSize.sm,
                    }}>
                      {value.sampleFilename}
                    </span>
                  </div>
                )}

                {/* File pattern editor + live match preview against the directory listing */}
                {value.filePattern && (
                  <>
                    <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                      <label style={{
                        color: colors.ink.medium,
                        minWidth: "110px",
                        fontSize: tokens.fontSize.sm,
                      }}>
                        File Pattern
                      </label>
                      <input
                        type="text"
                        value={value.filePattern}
                        onChange={(e) => onChange({ ...value, filePattern: e.target.value })}
                        style={{
                          flex: 1,
                          padding: "6px 10px",
                          backgroundColor: colors.background.primary,
                          color: colors.ink.darkest,
                          border: `1px solid ${colors.ink.faint}`,
                          borderRadius: tokens.borderRadius.md,
                          fontSize: tokens.fontSize.sm,
                          fontFamily: "monospace",
                        }}
                      />
                    </div>

                    {/* Match preview: shows how many files in the directory match the pattern.
                        WHY: instant feedback so users can verify the regex before saving. */}
                    {promoFiles.length > 0 && (
                      <div style={{
                        padding: "8px 12px",
                        backgroundColor: colors.background.tertiary,
                        borderRadius: tokens.borderRadius.md,
                        fontSize: tokens.fontSize.xs,
                        fontFamily: "monospace",
                        maxHeight: "120px",
                        overflow: "auto",
                      }}>
                        <div style={{ color: colors.ink.medium, marginBottom: "4px" }}>
                          Match Preview ({promoFiles.filter((f) => {
                            try { return new RegExp(value.filePattern!).test(f); } catch { return false; }
                          }).length}/{promoFiles.length} files)
                        </div>
                        {promoFiles.slice(0, 20).map((f) => {
                          let matches = false;
                          try { matches = new RegExp(value.filePattern!).test(f); } catch { /* ignore invalid regex */ }
                          return (
                            <div key={f} style={{ color: matches ? colors.semantic.success : colors.ink.light }}>
                              {matches ? "✓" : "✗"} {f}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </>
                )}

                {/* FTP Browser Modal — only rendered when we have valid connection credentials */}
                {ftpConnectionConfig && (
                  <FtpBrowserModal
                    isOpen={showFtpBrowser}
                    onClose={() => setShowFtpBrowser(false)}
                    onSelectPath={handlePromoPathSelect}
                    onSelectFile={handlePromoFileSelect}
                    lockedConfig={ftpConnectionConfig}
                    initialPath={value.remotePath || undefined}
                  />
                )}
              </div>
            )}

            {/* ── Local folder mode content ─────────────────────────────── */}
            {/* WHY a dedicated local mode: filename suffix only catches promos that share
                the main show's basename. Shows with standalone promo filenames (e.g.
                "MTYX_MTP5_04-17-26.mp2") need a folder-scan + pattern match instead. */}
            {detectionMode === "folder" && (
              <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
                <PathSelector
                  label="Promo Folder"
                  type="file"
                  value={value.localPath || ""}
                  onChange={(path) => onChange({ ...value, localPath: path })}
                  onBrowse={handleLocalPromoFileBrowse}
                  placeholder="Browse to a sample promo file..."
                  filters={[
                    { name: "Audio Files", extensions: ["mp3", "wav", "mp2", "flac", "aac", "m4a", "ogg", "wma"] },
                    { name: "All Files", extensions: ["*"] },
                  ]}
                />

                {value.sampleFilename && (
                  <span style={{ fontSize: tokens.fontSize.xs, color: colors.ink.light }}>
                    Pattern from:{" "}
                    <code style={{ fontFamily: "monospace", color: colors.ink.medium }}>
                      {value.sampleFilename}
                    </code>
                  </span>
                )}

                {/* File pattern editor — user can fine-tune the auto-detected regex */}
                {value.filePattern && (
                  <>
                    <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                      <label style={{
                        color: colors.ink.medium,
                        minWidth: "110px",
                        fontSize: tokens.fontSize.sm,
                      }}>
                        File Pattern
                      </label>
                      <input
                        type="text"
                        value={value.filePattern}
                        onChange={(e) => onChange({ ...value, filePattern: e.target.value })}
                        style={{
                          flex: 1,
                          padding: "6px 10px",
                          backgroundColor: colors.background.primary,
                          color: colors.ink.darkest,
                          border: `1px solid ${colors.ink.faint}`,
                          borderRadius: tokens.borderRadius.md,
                          fontSize: tokens.fontSize.sm,
                          fontFamily: "monospace",
                        }}
                      />
                    </div>

                    {/* Match preview against the sampled folder listing */}
                    {promoFiles.length > 0 && (
                      <div style={{
                        padding: "8px 12px",
                        backgroundColor: colors.background.tertiary,
                        borderRadius: tokens.borderRadius.md,
                        fontSize: tokens.fontSize.xs,
                        fontFamily: "monospace",
                        maxHeight: "120px",
                        overflow: "auto",
                      }}>
                        <div style={{ color: colors.ink.medium, marginBottom: "4px" }}>
                          Match Preview ({promoFiles.filter((f) => {
                            try { return new RegExp(value.filePattern!).test(f); } catch { return false; }
                          }).length}/{promoFiles.length} files)
                        </div>
                        {promoFiles.slice(0, 20).map((f) => {
                          let matches = false;
                          try { matches = new RegExp(value.filePattern!).test(f); } catch { /* ignore invalid regex */ }
                          return (
                            <div key={f} style={{ color: matches ? colors.semantic.success : colors.ink.light }}>
                              {matches ? "✓" : "✗"} {f}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </>
                )}

                <div
                  style={{
                    ...infoBoxBase,
                    borderLeft: `3px solid ${colors.accent.primary}`,
                    marginTop: 0,
                  }}
                >
                  <span style={{ color: colors.accent.primary, fontWeight: tokens.fontWeight.semibold }}>
                    How this works
                  </span>
                  <br />
                  The engine watches this folder and processes any file matching the pattern as
                  a promo. Use this for shows where promos have standalone filenames that don&apos;t
                  share the main show&apos;s basename.
                </div>
              </div>
            )}

            {/* ── Suffix mode content (legacy) ───────────────────────────── */}
            {detectionMode === "suffix" && (
              <div>
                <Input
                  label="Promo Filename Suffix"
                  value={value.suffix}
                  onChange={(e) => onChange({ ...value, suffix: e.target.value })}
                  placeholder="_PROMO"
                  helperText="Files with this suffix after the show name/date are treated as promos"
                />
                <div
                  style={{
                    ...infoBoxBase,
                    borderLeft: `3px solid ${colors.accent.primary}`,
                  }}
                >
                  <span style={{ color: colors.accent.primary, fontWeight: tokens.fontWeight.semibold }}>
                    Example
                  </span>
                  <br />
                  Main file:{" "}
                  <code style={{ color: colors.ink.darkest }}>ShowName_20250911.mp3</code>
                  <br />
                  Promo file:{" "}
                  <code style={{ color: colors.ink.darkest }}>
                    ShowName_20250911{value.suffix || "_PROMO"}.mp3
                  </code>
                </div>
              </div>
            )}
          </div>
        )}
      </Card>

      {/* ── Card 2: Tag Mixing ───────────────────────────────────────────── */}
      {value.enabled && (
        <Card
          title="Tag Mixing"
          subtitle="Automatically mix a pre-recorded station tag into each promo"
          collapsible
          defaultExpanded={!!value.tagMix?.enabled}
        >
          <Toggle
            checked={tagMix.enabled}
            onChange={(enabled) => updateTagMix({ enabled })}
            label="Enable automatic tag mixing"
          />

          {!tagMix.enabled && (
            <div style={{ ...infoBoxBase, borderLeft: `3px solid ${colors.ink.faint}` }}>
              When enabled, a pre-recorded tag (e.g. &ldquo;Hear the show weekdays at 2 PM&rdquo;)
              will automatically be mixed into the end of each promo after the host stops speaking.
              The background music fades down during the tag and fades back up afterwards.
            </div>
          )}

          {tagMix.enabled && (
            <div
              style={{
                marginTop: tokens.spacing.md,
                display: "flex",
                flexDirection: "column",
                gap: tokens.spacing.md,
              }}
            >
              {/* Tag file selector */}
              <PathSelector
                label="Tag Audio File"
                type="file"
                filters={TAG_FILE_FILTERS}
                value={tagMix.tagFile}
                onChange={(tagFile) => updateTagMix({ tagFile })}
                placeholder="C:\Audio\Tags\ShowName_Tag.wav"
              />
              <p
                style={{
                  fontSize: tokens.fontSize.xs,
                  color: colors.ink.light,
                  margin: `-${tokens.spacing.xs} 0 0 0`,
                }}
              >
                WAV recommended. This is your pre-recorded station tag (e.g. &ldquo;Hear Tunes for
                Life weekdays at 2 and 7 PM on WXYZ&rdquo;). One file per show profile — only
                re-record if the schedule changes.
              </p>

              {/* ── Waveform visualizer ───────────────────────── */}
              {/* Shows promo + tag waveforms overlaid so the user can see exactly
                  where the tag will be inserted and how the duck region sits.
                  Only renders when a local sample promo file is available (local
                  folder mode with sampleFilename set). FTP/suffix modes show the
                  "browse to sample" placeholder inside the visualizer itself. */}
              <PromoWaveformVisualizer
                promoFile={resolvedPromoPreviewPath}
                tagFile={tagMix.tagFile || null}
                insertionSec={visualizerInsertionSec}
                duckAttackMs={tagMix.mixing.duckAttackMs}
                duckReleaseMs={tagMix.mixing.duckReleaseMs}
                duckLevelDb={tagMix.mixing.duckLevelDb}
                tagGainDb={tagMix.mixing.tagGainDb}
                onInsertionChange={
                  // Wire up drag-to-set for manual and fixed modes (both store a cue);
                  // auto mode's insertion comes from detection, not user input.
                  tagMix.detection.method === "manual" || tagMix.detection.method === "fixed"
                    ? (sec) => updateDetection({ manualCueSec: Math.max(0, sec - tagMix.detection.insertionDelaySec) })
                    : undefined
                }
              />

              {/* ── Speech End Detection ──────────────────────── */}
              <div style={subSectionLabelStyle}>Speech End Detection</div>

              <Select
                label="Detection Method"
                options={detectionMethodOptions}
                value={tagMix.detection.method}
                onChange={(v) => updateDetection({ method: v as SpeechEndDetectionMethod })}
              />

              {tagMix.detection.method === "manual" && (
                <div
                  style={{
                    ...infoBoxBase,
                    borderLeft: `3px solid ${colors.accent.primary}`,
                    marginTop: 0,
                  }}
                >
                  <span
                    style={{ color: colors.accent.primary, fontWeight: tokens.fontWeight.semibold }}
                  >
                    Manual mode — requires action on the To-Do page
                  </span>
                  <br />
                  Every promo captured for this profile (now and in the future) will land in the
                  <strong> Promos Needing Tags </strong>
                  section of the To-Do page and will <em>not</em> be released until you place the
                  cue and confirm. Use this when the tag location changes per episode. Switch to
                  <strong> Auto </strong>
                  if you want the engine to place the tag unattended (with a verification step
                  before release).
                </div>
              )}

              {tagMix.detection.method === "fixed" && (
                <div
                  style={{
                    ...infoBoxBase,
                    borderLeft: `3px solid ${colors.accent.primary}`,
                    marginTop: 0,
                  }}
                >
                  <span
                    style={{ color: colors.accent.primary, fontWeight: tokens.fontWeight.semibold }}
                  >
                    Fixed cue — set once, applied to every promo
                  </span>
                  <br />
                  The cue point below is saved on the profile and reused for every promo from this
                  show. No To-Do step, no per-promo verification. Use this when the show&apos;s
                  promos are structurally consistent and the tag always lands in the same spot.
                  Drag the marker on the waveform or enter the value directly.
                </div>
              )}

              {(tagMix.detection.method === "auto" || tagMix.detection.method === "fixed") && (
                <>
                  <Toggle
                    checked={tagMix.autoApprove ?? false}
                    onChange={(autoApprove) => updateTagMix({ autoApprove })}
                    label="Auto-approve (skip human verification)"
                  />
                  <div
                    style={{
                      ...infoBoxBase,
                      borderLeft: `3px solid ${
                        tagMix.autoApprove ? colors.accent.primary : colors.ink.faint
                      }`,
                      marginTop: 0,
                    }}
                  >
                    {tagMix.autoApprove ? (
                      <>
                        <span
                          style={{ color: colors.accent.primary, fontWeight: tokens.fontWeight.semibold }}
                        >
                          Auto-approve is ON
                        </span>
                        <br />
                        Tagged promos for this profile will release without landing in the To-Do
                        verification section. Use only when this show&apos;s promos are consistent
                        and {tagMix.detection.method === "fixed"
                          ? "the fixed cue point is reliably correct."
                          : "detection is reliably correct."}
                      </>
                    ) : (
                      <>
                        <span style={{ fontWeight: tokens.fontWeight.semibold }}>Verification required</span>
                        <br />
                        Each tagged promo will appear under <strong>Promos Awaiting Verification </strong>
                        on the To-Do page. You listen and click <em>Approve</em> before release, or
                        <em> Reject</em> to send the original to the manual-tag section.
                      </>
                    )}
                  </div>
                </>
              )}

              {/* How automatic placement works. WHY there is no detector menu:
                  there used to be three (speech recognition, DSP modulation,
                  Silero). The other two were wrong often enough over music
                  beds to put tags on the host, so the choice was removed
                  (Dec 2026) and speech recognition is always used. */}
              {tagMix.detection.method === "auto" && (
                <div
                  style={{
                    ...infoBoxBase,
                    borderLeft: `3px solid ${colors.accent.primary}`,
                    marginTop: 0,
                  }}
                >
                  <span style={{ color: colors.accent.primary, fontWeight: tokens.fontWeight.semibold }}>
                    How automatic placement works
                  </span>
                  <br />
                  The promo is transcribed on this computer and the tag starts after the
                  host&apos;s last spoken word, so the music bed does not matter. If no words can
                  be recognised, an older detector stands in and that promo is always held for
                  you to check, even with auto-approve on.
                </div>
              )}

              {/* Speech recognition: the gap between the host's last word and
                  the tag.
                  WHY a slider with a range up to 3s: speech recognition marks
                  the END OF THE LAST WORD exactly. Operators
                  placing tags by hand leave about a second, so 0.3s here sounds tight. */}
              {tagMix.detection.method === "auto" && (
                <div style={{ display: "flex", flexDirection: "column", gap: "6px", maxWidth: "520px" }}>
                  <label
                    htmlFor="tag-gap-after-last-word"
                    style={{ fontSize: tokens.fontSize.sm, fontWeight: tokens.fontWeight.medium, color: colors.ink.medium }}
                  >
                    Gap after the last word
                  </label>
                  <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
                    <input
                      id="tag-gap-after-last-word"
                      data-testid="tag-gap-slider"
                      type="range"
                      min={0}
                      max={3}
                      step={0.1}
                      // A stored value outside the slider's range (or missing)
                      // must not leave the control in an impossible position.
                      value={Math.min(3, Math.max(0, Number(tagMix.detection.insertionDelaySec) || 0))}
                      onChange={(e) => {
                        const sec = parseFloat(e.target.value);
                        updateDetection({ insertionDelaySec: Number.isFinite(sec) ? sec : 0 });
                      }}
                      style={{ flex: 1, accentColor: colors.ink.darkest }}
                    />
                    <span
                      style={{
                        fontFamily: tokens.fontFamily.mono,
                        fontSize: tokens.fontSize.md,
                        color: colors.ink.darkest,
                        minWidth: "52px",
                        textAlign: "right",
                      }}
                    >
                      {(Number(tagMix.detection.insertionDelaySec) || 0).toFixed(1)} s
                    </span>
                  </div>
                  <span style={{ fontSize: tokens.fontSize.xs, color: colors.ink.light }}>
                    How long after the host's last word the tag starts. The same gap is used for
                    every promo on this show. Around 1.0 s matches where tags are placed by hand
                    here; raise it if the tag crowds the last word. Applies to the next promo
                    processed, not ones already mixed.
                  </span>
                </div>
              )}

              {(tagMix.detection.method === "manual" || tagMix.detection.method === "fixed") && (
                <div style={gridStyle}>
                  <Input
                    label="Cue Point (s)"
                    type="number"
                    min={0}
                    step={0.1}
                    value={tagMix.detection.manualCueSec ?? 0}
                    onChange={(e) =>
                      updateDetection({
                        manualCueSec: parseFloat(e.target.value) || 0,
                      })
                    }
                    helperText="Exact second from the start of the promo where the tag should begin. Listen to the promo and note the timestamp when the host finishes speaking."
                  />
                  <Input
                    label="Insertion Delay (s)"
                    type="number"
                    min={0}
                    max={2}
                    step={0.1}
                    value={tagMix.detection.insertionDelaySec}
                    onChange={(e) =>
                      updateDetection({
                        insertionDelaySec: parseFloat(e.target.value) || 0,
                      })
                    }
                    helperText="Breathing room added after the cue point before the tag begins. 0.3s is natural."
                  />
                </div>
              )}

              {/* ── Background Ducking ────────────────────────── */}
              <div style={subSectionLabelStyle}>Background Music Ducking</div>

              <p
                style={{
                  fontSize: tokens.fontSize.xs,
                  color: colors.ink.light,
                  margin: 0,
                }}
              >
                While the tag plays, the background music fades down (ducks) so the tag is clearly
                heard. These settings control how deep the duck goes and how smoothly it fades in
                and out.
              </p>

              <div style={gridStyle}>
                <Input
                  label="Duck Level (dB)"
                  type="number"
                  min={-30}
                  max={-3}
                  step={1}
                  value={tagMix.mixing.duckLevelDb}
                  onChange={(e) =>
                    updateMixing({
                      duckLevelDb: parseFloat(e.target.value) || -14,
                    })
                  }
                  helperText="-14 dB keeps background audible but clearly secondary. -20 dB is more aggressive (nearly inaudible)."
                />
                <Input
                  label="Duck Fade In (ms)"
                  type="number"
                  min={100}
                  max={2000}
                  step={50}
                  value={tagMix.mixing.duckAttackMs}
                  onChange={(e) =>
                    updateMixing({
                      duckAttackMs: parseInt(e.target.value, 10) || 600,
                    })
                  }
                  helperText="How long the background takes to fade DOWN. 600ms = smooth, gradual. Below 200ms may sound abrupt."
                />
                <Input
                  label="Duck Fade Out (ms)"
                  type="number"
                  min={100}
                  max={3000}
                  step={50}
                  value={tagMix.mixing.duckReleaseMs}
                  onChange={(e) =>
                    updateMixing({
                      duckReleaseMs: parseInt(e.target.value, 10) || 1200,
                    })
                  }
                  helperText="How long the background takes to fade back UP after the tag ends. 1200ms = smooth recovery."
                />
                <Input
                  label="Tag Gain (dB)"
                  type="number"
                  min={-12}
                  max={6}
                  step={0.5}
                  value={tagMix.mixing.tagGainDb}
                  onChange={(e) =>
                    updateMixing({
                      tagGainDb: parseFloat(e.target.value) || 0,
                    })
                  }
                  helperText="Adjust tag level if it sounds too quiet or too loud vs. the promo. 0 dB = no change."
                />
              </div>
            </div>
          )}
        </Card>
      )}

      {/* ── Card 3: Processing Overrides ─────────────────────────────────── */}
      {value.enabled && (
        <Card
          title="Processing Overrides"
          subtitle="Optional: different audio settings for promos vs. main show files"
          collapsible
          defaultExpanded={!!value.processingOverride}
        >
          <p
            style={{
              color: colors.ink.medium,
              fontSize: tokens.fontSize.sm,
              margin: `0 0 ${tokens.spacing.md} 0`,
            }}
          >
            Promos are often processed louder than main content. Override the normalization target
            here if needed. Leave blank to use the main show&apos;s audio settings.
          </p>
          <div style={gridStyle}>
            <Input
              label="Target LUFS (leave empty for main setting)"
              type="number"
              min={-30}
              max={0}
              value={value.processingOverride?.normalization?.targetLufs ?? ""}
              onChange={(e) => {
                const lufs = e.target.value ? parseFloat(e.target.value) : undefined;
                if (lufs !== undefined) {
                  handleProcessingOverride("normalization", {
                    ...(value.processingOverride?.normalization || mainAudio.normalization),
                    targetLufs: lufs,
                  });
                }
              }}
              placeholder={`${mainAudio.normalization.targetLufs} (from main)`}
              helperText="Common promo target: -14 to -16 LUFS (slightly louder than main content at -16 or -23)"
            />
          </div>
        </Card>
      )}

      {/* ── Card 4: Export Overrides ──────────────────────────────────────── */}
      {value.enabled && (
        <Card
          title="Export Overrides"
          subtitle="Optional: different output name and folder for promos"
          collapsible
          defaultExpanded={!!(value.releaseFilename || value.exportOverride)}
        >
          {/* Release filename — prevents promo from overwriting the main show file */}
          <Input
            label="Promo Release Filename"
            value={value.releaseFilename || ""}
            onChange={(e) => onChange({ ...value, releaseFilename: e.target.value || undefined })}
            placeholder="e.g. MusicToYouPromo or MTYX_{dayOfWeek}_{month}{day}{year}"
            helperText="Output filename for the processed promo (without extension). Supports {year}, {month}, {day}, {dayOfWeek} (e.g. Monday), and {dayOfWeekShort} (e.g. Mon). Leave blank to use the original filename."
          />

          <div style={{ marginTop: tokens.spacing.sm }}>
            <PathSelector
              label="Promo Export Folder (leave empty for main folder)"
              type="folder"
              value={value.exportOverride?.path || ""}
              onChange={(path) => handleExportOverride("path", path)}
              placeholder={mainExport.path || "Same as main export folder"}
            />
          </div>

          <div
            style={{
              ...infoBoxBase,
              borderLeft: `3px solid ${colors.accent.primary}`,
            }}
          >
            <span
              style={{ color: colors.accent.primary, fontWeight: tokens.fontWeight.semibold }}
            >
              Important
            </span>
            <br />
            Set a different filename to prevent the promo from overwriting the main show file.
            Use a separate folder to keep promos out of the main show&apos;s scheduled slot.
          </div>
        </Card>
      )}

      {/* ── Card 5: Promo Metadata ──────────────────────────────────────── */}
      {/* WHY separate from main metadata: promos need their own cut IDs so automation
          systems distinguish them from the main show, their own CART category (e.g. "PROMO"),
          and their own active/expiration dates (typically same-day-only). Fields left blank
          inherit from the parent profile's Metadata tab. */}
      {value.enabled && (
        <Card
          title="Promo Metadata"
          subtitle="Override metadata fields for promo files — blank fields inherit from the main profile"
          collapsible
          defaultExpanded={!!value.metadataOverride}
        >
          <div style={gridStyle}>
            <Input
              label="Cut ID"
              value={value.metadataOverride?.cutId || ""}
              onChange={(e) => updateMetaOverride("cutId", e.target.value)}
              placeholder="e.g. MTYX-PR-{month}{day}"
              helperText="Promo-specific cut ID template. Supports {year}, {month}, {day} tokens. Leave blank to use the main profile's cut ID."
            />
            <Input
              label="CART Category"
              value={value.metadataOverride?.categoryId || ""}
              onChange={(e) => updateMetaOverride("categoryId", e.target.value)}
              placeholder="e.g. PROMO"
              helperText="CART category code for promos. Common values: PROMO, PSA, LINER. Leave blank to use the main profile's category."
            />
          </div>
          <div style={gridStyle}>
            <Input
              label="Title"
              value={value.metadataOverride?.title || ""}
              onChange={(e) => updateMetaOverride("title", e.target.value)}
              placeholder="Inherit from main profile"
              helperText="Title template. Supports {showName}, {showPrefix}, date tokens. Leave blank to inherit."
            />
            <Input
              label="Artist"
              value={value.metadataOverride?.artist || ""}
              onChange={(e) => updateMetaOverride("artist", e.target.value)}
              placeholder="Inherit from main profile"
              helperText="Artist/originator. Leave blank to inherit."
            />
          </div>
          <div style={gridStyle}>
            <Input
              label="Outcue"
              value={value.metadataOverride?.outcue || ""}
              onChange={(e) => updateMetaOverride("outcue", e.target.value)}
              placeholder="Inherit from main profile"
              helperText="CART outcue text for promos. Leave blank to inherit."
            />
          </div>

          <div style={subSectionLabelStyle}>Active / Expiration Dates</div>

          <div
            style={{
              ...infoBoxBase,
              borderLeft: `3px solid ${colors.accent.primary}`,
              marginTop: 0,
            }}
          >
            <span style={{ color: colors.accent.primary, fontWeight: tokens.fontWeight.semibold }}>
              How active dates work
            </span>
            <br />
            CART startDate and endDate control when the automation system treats this promo as
            active. Outside this window, most automation systems skip or hide the file. Templates
            support date tokens like {"{year}/{month}/{day}"} — if both are left blank, the airdate
            extracted from the filename is used (same-day active window).
          </div>

          {/* ── Start / End Date with quick-fill buttons ─────────────────── */}
          <div style={gridStyle}>
            <div>
              <Input
                label="Start Date (Active From)"
                value={value.metadataOverride?.startDate || ""}
                onChange={(e) => updateMetaOverride("startDate", e.target.value)}
                placeholder="{year}-{month}-{day}"
              />
              <div style={{ display: "flex", gap: tokens.spacing.xs, marginTop: tokens.spacing.xs, flexWrap: "wrap" }}>
                {[
                  { label: "-3 Days", val: "{year}-{month}-{day-3}" },
                  { label: "-1 Day",  val: "{year}-{month}-{day-1}" },
                  { label: "File Date", val: "{year}-{month}-{day}" },
                  { label: "Compact",   val: "{year}{month}{day}" },
                ].map(({ label, val }) => (
                  <button key={label} type="button" onClick={() => updateMetaOverride("startDate", val)} style={quickFillStyle}>
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <Input
                label="End Date (Expires)"
                value={value.metadataOverride?.endDate || ""}
                onChange={(e) => updateMetaOverride("endDate", e.target.value)}
                placeholder="{year}-{month}-{day}"
              />
              <div style={{ display: "flex", gap: tokens.spacing.xs, marginTop: tokens.spacing.xs, flexWrap: "wrap" }}>
                {[
                  { label: "Same Day", val: "{year}-{month}-{day}" },
                  { label: "+1 Day",  val: "{year}-{month}-{day+1}" },
                  { label: "+3 Days", val: "{year}-{month}-{day+3}" },
                  { label: "+7 Days", val: "{year}-{month}-{day+7}" },
                  { label: "No Expiry", val: "" },
                ].map(({ label, val }) => (
                  <button key={label} type="button" onClick={() => updateMetaOverride("endDate", val)} style={quickFillStyle}>
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div
            style={{
              marginTop: tokens.spacing.sm,
              padding: tokens.spacing.sm,
              backgroundColor: colors.background.tertiary,
              borderRadius: tokens.borderRadius.sm,
              fontSize: tokens.fontSize.xs,
              color: colors.ink.light,
            }}
          >
            Use tokens like <code style={{ color: colors.ink.medium }}>{"{year}-{month}-{day}"}</code> to
            set dates dynamically. Use <code style={{ color: colors.ink.medium }}>{"{day+3}"}</code> to add
            days or <code style={{ color: colors.ink.medium }}>{"{day-1}"}</code> to subtract days
            (handles month/year rollover automatically).
          </div>

          {/* ── Start / End Time with quick-fill buttons ─────────────────── */}
          <div style={{ ...gridStyle, marginTop: tokens.spacing.md }}>
            <div>
              <TimePicker12h
                label="Active Time"
                value={value.metadataOverride?.startTime || ""}
                onChange={(v) => updateMetaOverride("startTime", v)}
              />
              <div style={{ display: "flex", gap: tokens.spacing.xs, marginTop: tokens.spacing.xs, flexWrap: "wrap" }}>
                {[
                  { label: "Midnight", val: "00:00:00" },
                  { label: "6 AM",     val: "06:00:00" },
                ].map(({ label, val }) => (
                  <button key={label} type="button" onClick={() => updateMetaOverride("startTime", val)} style={quickFillStyle}>
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <TimePicker12h
                label="Expire Time"
                value={value.metadataOverride?.endTime || ""}
                onChange={(v) => updateMetaOverride("endTime", v)}
              />
              <div style={{ display: "flex", gap: tokens.spacing.xs, marginTop: tokens.spacing.xs, flexWrap: "wrap" }}>
                {[
                  { label: "11:59 PM", val: "23:59:00" },
                  { label: "Midnight", val: "00:00:00" },
                  { label: "6 PM",     val: "18:00:00" },
                ].map(({ label, val }) => (
                  <button key={label} type="button" onClick={() => updateMetaOverride("endTime", val)} style={quickFillStyle}>
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div
            style={{
              marginTop: tokens.spacing.sm,
              padding: tokens.spacing.sm,
              backgroundColor: colors.background.tertiary,
              borderRadius: tokens.borderRadius.sm,
              fontSize: tokens.fontSize.xs,
              color: colors.ink.light,
            }}
          >
            Leave the time at defaults to inherit from the main profile
            (active at 12:00 AM, expire at 11:59 PM).
          </div>
        </Card>
      )}

      {/* ── Card 6: Release Strategy ────────────────────────────────────── */}
      {/* WHY a separate card: release timing is conceptually distinct from export paths.
          Promos default to immediate release (straight to automation), but users can
          opt into scheduled release N hours before the show so the promo airs in advance. */}
      {value.enabled && (
        <Card
          title="Release Strategy"
          subtitle="When should the processed promo be released to the automation system?"
          collapsible
          defaultExpanded={value.releaseStrategy === "before_show" || value.releaseStrategy === "smart"}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
            {/* Immediate release — default */}
            <label style={{ display: "flex", alignItems: "flex-start", gap: "8px", cursor: "pointer" }}>
              <input
                type="radio"
                name="promoReleaseStrategy"
                checked={(value.releaseStrategy ?? "smart") === "immediate"}
                onChange={() => onChange({ ...value, releaseStrategy: "immediate" })}
                style={{ marginTop: "3px" }}
              />
              <div>
                <div style={{ fontWeight: tokens.fontWeight.semibold, color: colors.ink.darkest }}>
                  Release immediately
                </div>
                <div style={{ fontSize: tokens.fontSize.xs, color: colors.ink.medium }}>
                  Copy the processed promo to the export folder as soon as processing completes.
                  Best when you want promos available in the automation system right away.
                </div>
              </div>
            </label>

            {/* Smart — current week immediate, future weeks held */}
            <label style={{ display: "flex", alignItems: "flex-start", gap: "8px", cursor: "pointer" }}>
              <input
                type="radio"
                name="promoReleaseStrategy"
                checked={(value.releaseStrategy ?? "smart") === "smart"}
                onChange={() => onChange({ ...value, releaseStrategy: "smart" })}
                style={{ marginTop: "3px" }}
              />
              <div>
                <div style={{ fontWeight: tokens.fontWeight.semibold, color: colors.ink.darkest }}>
                  Smart (weekly rotation)
                </div>
                <div style={{ fontSize: tokens.fontSize.xs, color: colors.ink.medium }}>
                  Release immediately if the promo airs in the current week (Mon–Sun).
                  Otherwise hold it in the holding folder and release the day after the
                  same weekday has aired this week. Prevents next-week files from
                  overwriting this week&apos;s 5-day promo rotation.
                </div>
              </div>
            </label>

            {/* Before show — scheduled release */}
            <label style={{ display: "flex", alignItems: "flex-start", gap: "8px", cursor: "pointer" }}>
              <input
                type="radio"
                name="promoReleaseStrategy"
                checked={value.releaseStrategy === "before_show"}
                onChange={() => onChange({ ...value, releaseStrategy: "before_show" })}
                style={{ marginTop: "3px" }}
              />
              <div>
                <div style={{ fontWeight: tokens.fontWeight.semibold, color: colors.ink.darkest }}>
                  Schedule before show
                </div>
                <div style={{ fontSize: tokens.fontSize.xs, color: colors.ink.medium }}>
                  Hold the promo and release it a set number of hours before the show&apos;s
                  scheduled airtime. Requires a schedule to be configured in the Schedule tab.
                </div>
              </div>
            </label>

            {/* Hours before input — only shown for before_show strategy */}
            {value.releaseStrategy === "before_show" && (
              <div style={{ marginLeft: "28px" }}>
                <Input
                  label="Hours before airtime"
                  type="number"
                  min={1}
                  max={168}
                  step={1}
                  value={value.releaseHoursBefore ?? 24}
                  onChange={(e) =>
                    onChange({
                      ...value,
                      releaseHoursBefore: parseInt(e.target.value, 10) || 24,
                    })
                  }
                  helperText="How many hours before the show's airtime to release the promo. Default: 24 hours (1 day ahead)."
                />
              </div>
            )}
          </div>
        </Card>
      )}
    </div>
  );
};
