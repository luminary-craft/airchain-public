/**
 * SourceTab - Configure the input source (folder, FTP, SFTP).
 */
import React, { useState, useMemo, useEffect } from "react";
import { Select, Input, Card, Button, Toggle, Checkbox } from "../../components";
import { PathSelector, CredentialsInput, CronScheduler } from "../../components/forms";
import { FtpBrowserModal } from "../../components/ftp";
import { BlockBuilder } from "../../components/pattern/BlockBuilder";
import { useTheme } from "../../theme";
import type {
  SourceConfig,
  SourceType,
  FtpConnectionConfig,
  PatternBlock,
  DownloadStrategy,
} from "../../../shared/types";

interface SourceTabProps {
  value: SourceConfig;
  onChange: (config: SourceConfig) => void;
  showName?: string;
  showPrefix?: string;
  onSampleFileChange?: (filename: string) => void;
}

const sourceTypeOptions = [
  { value: "folder", label: "Local/Network Folder" },
  { value: "ftp", label: "FTP Server" },
  { value: "sftp", label: "SFTP Server (SSH)" },
];

const downloadStrategyOptions: Array<{ value: DownloadStrategy; label: string }> = [
  { value: "today_and_future", label: "Today + future only (recommended)" },
  { value: "not_yet_downloaded", label: "Not yet downloaded" },
  { value: "newest_only", label: "Newest matching only" },
  { value: "all_matching", label: "All matching files" },
];

/**
 * Parses a URL like sftp://host:port/path into components.
 */
const parseServerUrl = (
  url: string,
  type: "ftp" | "sftp"
): Partial<FtpConnectionConfig> & { remotePath: string } => {
  try {
    // Handle URLs like sftp://host:port/path or sftp://host/path
    const withoutProtocol = url.replace(/^(s?ftp):\/\//, "");
    const [hostPort, ...pathParts] = withoutProtocol.split("/");
    const [host, portStr] = hostPort.split(":");
    const port = portStr ? parseInt(portStr, 10) : type === "sftp" ? 22 : 21;
    const remotePath = "/" + pathParts.join("/");

    return {
      type,
      host: host || "",
      port,
      remotePath,
    };
  } catch {
    return {
      type,
      host: "",
      port: type === "sftp" ? 22 : 21,
      remotePath: "/",
    };
  }
};

/**
 * Updates (or injects) the port portion of an ftp/sftp URL while preserving the remote path.
 * WHY: Security + port changes must be applied in a single update; multiple sequential updates can
 * lose changes because `value` is stale until React re-renders.
 */
const setServerUrlPort = (url: string, type: "ftp" | "sftp", port: number): string => {
  try {
    const withoutProtocol = url.replace(/^(s?ftp):\/\//, "");
    const [hostPort, ...pathParts] = withoutProtocol.split("/");
    const [host] = hostPort.split(":");
    const remotePath = "/" + pathParts.join("/");

    return `${type}://${host || ""}:${port}${remotePath === "/" ? "" : remotePath}`;
  } catch {
    return url;
  }
};

// ── Profile Mode helpers ─────────────────────────────────────────────────────
//
// The engine has three distinct operating modes, but previously exposed them as
// four independent toggles with no unified mental model. These helpers make the
// relationship explicit and allow the mode selector to set all flags atomically.

type ProfileMode = "scheduled" | "rewrite" | "news";

/**
 * Derive the current operating mode from the three underlying source flags.
 *
 * Priority order:
 *   1. useDownloadStrategy=false → News (dumb downloader, always re-fetches everything)
 *   2. forceRedownload || watchForChanges → Rewrite (smart filter, latest-wins)
 *   3. Otherwise → Scheduled (smart filter, dedupe, hold-and-release)
 */
function deriveMode(source: SourceConfig): ProfileMode {
  if (!source.useDownloadStrategy) return "news";
  if (source.forceRedownload || source.watchForChanges) return "rewrite";
  return "scheduled";
}

/**
 * Apply a mode by setting all three flags atomically.
 *
 * WHY atomic: Partial flag states (e.g. useDownloadStrategy=true but forceRedownload=undefined)
 * can put the engine into an unexpected hybrid mode. Always set all three together so the
 * resulting config unambiguously matches one of the three documented modes.
 */
function applyMode(source: SourceConfig, mode: ProfileMode): SourceConfig {
  switch (mode) {
    case "news":
      // News Mode: disable smart strategy, clear rewrite flags.
      // The poller downloads all matches every poll and overwrites — no filtering, no dedupe.
      return { ...source, useDownloadStrategy: false, forceRedownload: false, watchForChanges: false };
    case "rewrite":
      // Continuously Updated: enable smart strategy (date filtering still applies) but
      // bypass dedupe so the latest version always replaces the previous one.
      return { ...source, useDownloadStrategy: true, forceRedownload: true, watchForChanges: true };
    case "scheduled":
      // Scheduled: full smart mode — filtering, dedupe, hold-and-release.
      return { ...source, useDownloadStrategy: true, forceRedownload: false, watchForChanges: false };
  }
}
// ─────────────────────────────────────────────────────────────────────────────

export const SourceTab: React.FC<SourceTabProps> = ({ value, onChange, showName, showPrefix, onSampleFileChange }) => {
  const { colors, tokens } = useTheme();
  const [isBrowserOpen, setIsBrowserOpen] = useState(false);
  // Controls the Advanced Options disclosure panel in the Profile Mode card.
  // Default collapsed — most users only need to pick a mode tile.
  const [showAdvanced, setShowAdvanced] = useState(false);
  // Initialize sampleFiles from persisted sampleFilename if available
  const [sampleFiles, setSampleFiles] = useState<string[]>(
    value.sampleFilename ? [value.sampleFilename] : []
  );
  const [patternBlocks, setPatternBlocks] = useState<PatternBlock[]>([]);

  // FTP/SFTP profiles available for "Copy connection from" dropdown.
  // WHY: When an FTP server hosts multiple shows, the user shouldn't have to
  // re-enter host, port, credentials, and security settings for each profile.
  const [ftpProfiles, setFtpProfiles] = useState<Array<{ id: number; name: string; source: SourceConfig }>>([]);

  useEffect(() => {
    if (value.type === "ftp" || value.type === "sftp") {
      window.bridgeApi.getProfiles().then((result) => {
        if (result.success && result.data) {
          const remoteProfiles = result.data.filter(
            (p) => (p.source.type === "ftp" || p.source.type === "sftp") && p.source.path
          );
          setFtpProfiles(remoteProfiles.map((p) => ({ id: p.id, name: p.name, source: p.source })));
        }
      });
    }
  }, [value.type]);

  /**
   * Copies connection settings (host, port, credentials, security) from an
   * existing profile. Only copies the connection — not the remote path,
   * file pattern, schedule, or download strategy.
   */
  const copyConnectionFrom = (profileId: number) => {
    const donor = ftpProfiles.find((p) => p.id === profileId);
    if (!donor) return;

    const parsed = parseServerUrl(donor.source.path || "", donor.source.type as "ftp" | "sftp");
    // Build URL with donor's host+port but keep remote path empty for the user to browse.
    const url = `${donor.source.type}://${parsed.host}:${parsed.port || (donor.source.type === "sftp" ? 22 : 21)}`;

    onChange({
      ...value,
      type: donor.source.type,
      path: url,
      credentials: donor.source.credentials ? { ...donor.source.credentials } : undefined,
      secure: donor.source.secure,
      rejectUnauthorized: donor.source.rejectUnauthorized,
    });
  };

  /**
   * Generates a pattern for a given file list, using intelligent detection
   * or falling back to a literal match if no date pattern is found.
   * Returns the pattern and blocks without triggering side effects.
   */
  const generatePatternForFiles = async (
    files: string[]
  ): Promise<{ pattern: string; blocks: PatternBlock[] }> => {
    console.log("[Pattern] generatePatternForFiles called with:", files);
    if (files.length === 0) return { pattern: value.filePattern, blocks: [] };

    try {
      console.log("[Pattern] Attempting intelligent detection...");
      const result = await window.bridgeApi.patternDetectIntelligent(files);
      console.log("[Pattern] Detection result:", result);

      if (result.success && result.data && result.data.pattern) {
        console.log("[Pattern] Detection successful:", result.data.pattern);
        return {
          pattern: result.data.pattern,
          blocks: result.data.blocks,
        };
      }
    } catch (err) {
      console.warn("[Pattern] Intelligent detection failed, using literal fallback:", err);
    }

    // Literal fallback for non-date files
    const filename = files[0];
    const escapedFilename = filename.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const literalPattern = `^${escapedFilename}$`;
    console.log("[Pattern] Using literal fallback:", literalPattern);

    return {
      pattern: literalPattern,
      blocks: [],
    };
  };

  /**
   * Narrows a raw directory listing to files sharing the selected file's
   * prefix and extension so the pattern detector doesn't see unrelated shows.
   * Mirrors the same logic in PromoTab to keep the two pickers consistent.
   */
  const narrowCandidates = (filename: string, pool: string[]): string[] => {
    const ext = (filename.match(/\.[^.]+$/) || [""])[0].toLowerCase();
    const stem = filename.replace(/\.[^.]+$/, "");
    const prefixMatch = stem.match(/^[A-Za-z_]+/);
    const prefix = prefixMatch ? prefixMatch[0] : "";

    let candidates = pool.filter((f) => f !== filename);
    if (prefix.length >= 2) {
      const similar = candidates.filter(
        (f) => f.startsWith(prefix) && f.toLowerCase().endsWith(ext)
      );
      if (similar.length >= 2) candidates = similar;
    }
    if (candidates.length > 30) {
      const sameExt = candidates.filter((f) => f.toLowerCase().endsWith(ext));
      if (sameExt.length >= 2) candidates = sameExt;
    }
    return [filename, ...candidates.slice(0, 19)];
  };

  /**
   * Shared helper to update path + pattern atomically.
   *
   * @param preferredFile - The file the user explicitly clicked. When provided
   *   it is placed first in the sample list (so the detector uses it as the
   *   anchor) and becomes the persisted sampleFilename. Without it, the first
   *   file in the directory listing is used as the anchor — which was the
   *   previous behavior that ignored the user's choice in the FTP browser.
   */
  const updateSourceDetails = async (
    newPath: string,
    files: string[],
    preferredFile?: string
  ) => {
    // If a specific file was clicked, put it first and narrow to similar files.
    // WHY: the pattern detector uses samples[0] as the reference filename; the
    // wrong anchor produces generic patterns like ([A-Za-z]+) instead of literal
    // show prefixes like MTYX_.
    const anchor = preferredFile ?? (files.length > 0 ? files[0] : undefined);
    const samples = anchor ? narrowCandidates(anchor, files) : files;

    const { pattern, blocks } = await generatePatternForFiles(samples);

    setPatternBlocks(blocks);
    setSampleFiles(samples);

    const sampleFilename = anchor ?? value.sampleFilename;
    if (sampleFilename) onSampleFileChange?.(sampleFilename);

    onChange({
      ...value,
      path: newPath,
      filePattern: pattern,
      sampleFilename,
    });
  };

  const sectionStyle: React.CSSProperties = {
    display: "flex",
    flexDirection: "column",
    gap: "20px",
  };

  const update = <K extends keyof SourceConfig>(key: K, val: SourceConfig[K]) => {
    onChange({ ...value, [key]: val });
  };

  // Derive the current mode on every render — never stored as separate state.
  // WHY: Keeping mode derived (not stored) means the Advanced toggles and the
  // mode tiles always agree with no risk of them drifting out of sync.
  const currentMode = deriveMode(value);

  // Parse current URL to get connection config for the browser
  const connectionConfig = useMemo((): Partial<FtpConnectionConfig> => {
    if (value.type !== "ftp" && value.type !== "sftp") return {};

    const parsed = parseServerUrl(value.path || "", value.type);
    return {
      type: value.type,
      host: parsed.host,
      port: parsed.port,
      username: value.credentials?.user || "",
      password: value.credentials?.pass || "",
      secure: value.secure,
      rejectUnauthorized: value.rejectUnauthorized,
    };
  }, [value.path, value.type, value.credentials, value.secure, value.rejectUnauthorized]);

  // Handle path selection from FTP browser
  const handlePathSelect = async (fullPath: string, files: string[], preferredFile?: string) => {
    if (files.length > 0) {
      // Pass preferredFile so updateSourceDetails can anchor the pattern on the
      // user's clicked file (not just whatever files[0] happens to be).
      await updateSourceDetails(fullPath, files, preferredFile);
    } else if (preferredFile) {
      // No directory listing available — fall back to single file
      await updateSourceDetails(fullPath, [preferredFile], preferredFile);
    } else {
      // Just update path and fetch files later
      update("path", fullPath);
      fetchSampleFiles(fullPath);
    }
  };

  // Fetch sample files for pattern preview
  const fetchSampleFiles = async (path: string) => {
    if (!path) return;

    if (value.type === "folder") {
      try {
        const result = await window.bridgeApi.listDirectory(path);
        if (result.success && result.data) {
          const filenames = result.data.slice(0, 20);
          setSampleFiles(filenames);
          if (filenames.length > 0) {
            onSampleFileChange?.(filenames[0]);
            // Persist sample filename to profile
            onChange({ ...value, sampleFilename: filenames[0] });
          }
        }
      } catch (err) {
        console.error("Failed to fetch local sample files:", err);
      }
      return;
    }

    if (value.type !== "ftp" && value.type !== "sftp") return;

    const parsed = parseServerUrl(path, value.type);
    const config: FtpConnectionConfig = {
      type: value.type,
      host: parsed.host || "",
      port: parsed.port || (value.type === "sftp" ? 22 : 21),
      username: value.credentials?.user || "",
      password: value.credentials?.pass || "",
      // WHY: Browsing/refresh should respect FTPS settings too; otherwise implicit TLS profiles
      // will only work inside the Browse modal (where initialConfig includes these flags).
      secure: value.secure,
      rejectUnauthorized: value.rejectUnauthorized,
    };

    try {
      const result = await window.bridgeApi.ftpList(config, parsed.remotePath);
      if (result.success) {
        // Get just the filenames (not directories)
        const filenames = result.files
          .filter((f) => !f.isDirectory)
          .map((f) => f.name)
          .slice(0, 20); // Limit to 20 files for preview
        setSampleFiles(filenames);
        if (filenames.length > 0) {
          onSampleFileChange?.(filenames[0]);
          // Persist sample filename to profile
          onChange({ ...value, sampleFilename: filenames[0] });
        }
      }
    } catch (err) {
      console.error("Failed to fetch sample files:", err);
    }
  };

  /**
   * Auto-detect pattern from a file selected in the FTP browser.
   *
   * WHY directoryFiles: the pattern detector produces far more reliable results
   * with multiple filenames — it can distinguish constant prefixes from variable
   * ones and lock in the date format. With a single file, heuristics misidentify
   * prefixes containing numbers (e.g. MTYX_MTP5_) and produce capture groups
   * that don't match even the original file.
   */
  const autoDetectPatternFromFile = async (filename: string, directoryFiles?: string[]) => {
    // Prefer full directory listing > previously loaded sampleFiles > single file.
    // Always place the user's selected file FIRST — the pattern detector uses
    // samples[0] as the reference, so it must be the file the user clicked.
    const rawList =
      (directoryFiles && directoryFiles.length > 0) ? directoryFiles
        : sampleFiles.length > 0 ? sampleFiles
          : [filename];

    // Pre-filter to files resembling the selected one (same show convention).
    // WHY: directories can contain files from many different shows — passing
    // unrelated files to the detector produces unreliable patterns.
    const ext = (filename.match(/\.[^.]+$/) || [''])[0].toLowerCase();
    const stem = filename.replace(/\.[^.]+$/, '');
    const prefixMatch = stem.match(/^[A-Za-z_]+/);
    const prefix = prefixMatch ? prefixMatch[0] : '';

    let pool = rawList.filter(f => f !== filename);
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

    const others = pool.slice(0, 19);
    const samples = [filename, ...others];

    const { pattern, blocks } = await generatePatternForFiles(samples);

    setPatternBlocks(blocks);
    setSampleFiles(samples);
    onSampleFileChange?.(filename);

    // Single update to avoid race conditions (including sampleFilename persistence)
    onChange({
      ...value,
      filePattern: pattern,
      sampleFilename: filename,
    });
  };

  /**
   * Handles the unified local folder browse: user picks a FILE, we derive
   * the folder path from it, read the full directory listing, and auto-detect
   * the pattern. One click does everything — same UX as the FTP browser.
   *
   * WHY file dialog instead of folder dialog: a folder dialog doesn't let
   * the user indicate WHICH file to base the pattern on. By opening a file
   * dialog, we get both the folder (parent directory) and the user's chosen
   * sample file in a single interaction.
   */
  const handleLocalFileBrowse = async (selectedPath: string) => {
    if (!selectedPath) return;

    // PathSelector passes the full file path from the native dialog.
    // Extract filename and parent directory.
    const filename = selectedPath.split(/[\\/]/).pop() || selectedPath;
    const dirPath = selectedPath.substring(0, selectedPath.length - filename.length - 1);

    // Read directory listing for multi-sample pattern detection
    let samples = [filename];
    try {
      const dirResult = await window.bridgeApi.listDirectory(dirPath);
      if (dirResult.success && dirResult.data && dirResult.data.length > 0) {
        // Pre-filter to files that look like the same show as the selected file.
        // WHY: dump folders can have 100+ files from many different shows.
        // Passing unrelated files to the detector produces garbage patterns.
        const ext = (filename.match(/\.[^.]+$/) || [''])[0].toLowerCase();
        const stem = filename.replace(/\.[^.]+$/, '');
        const prefixMatch = stem.match(/^[A-Za-z_]+/);
        const prefix = prefixMatch ? prefixMatch[0] : '';

        let pool = dirResult.data.filter(f => f !== filename);
        // Narrow to files with same prefix + extension (same show)
        if (prefix.length >= 2) {
          const similar = pool.filter(f =>
            f.startsWith(prefix) && f.toLowerCase().endsWith(ext)
          );
          if (similar.length >= 2) pool = similar;
        }
        // If prefix filter didn't help, at least match extension
        if (pool.length > 30) {
          const sameExt = pool.filter(f => f.toLowerCase().endsWith(ext));
          if (sameExt.length >= 2) pool = sameExt;
        }

        const others = pool.slice(0, 19);
        samples = [filename, ...others];
      }
    } catch {
      // listDirectory failed — fall back to single file
    }

    const { pattern, blocks } = await generatePatternForFiles(samples);

    setPatternBlocks(blocks);
    setSampleFiles(samples);
    onSampleFileChange?.(filename);

    // Single atomic update: folder path + pattern + sample filename
    onChange({
      ...value,
      path: dirPath,
      filePattern: pattern,
      sampleFilename: filename,
    });
  };

  // Row style for inline elements
  const rowStyle: React.CSSProperties = {
    display: "flex",
    gap: tokens.spacing.sm,
    alignItems: "flex-end",
  };

  return (
    <div style={sectionStyle}>
      <Card title="Source Type" subtitle="Where should we look for incoming files?">
        <Select
          label="Source Type"
          options={sourceTypeOptions}
          value={value.type}
          onChange={(v) => update("type", v as SourceType)}
        />
      </Card>

      {value.type === "folder" && (
        <Card title="Watch Folder" subtitle="Browse to a file in the target folder — the folder path and file pattern will be set automatically">
          <PathSelector
            label="Folder Path"
            type="file"
            value={value.path}
            onChange={(path) => update("path", path)}
            onBrowse={handleLocalFileBrowse}
            placeholder="C:\Audio\Incoming\ShowName"
            filters={[
              { name: "Audio Files", extensions: ["mp3", "wav", "mp2", "flac", "aac", "m4a", "ogg", "wma"] },
              { name: "All Files", extensions: ["*"] },
            ]}
          />
          {value.sampleFilename && (
            <span style={{ fontSize: tokens.fontSize.xs, color: colors.ink.light, marginTop: tokens.spacing.xs }}>
              Pattern from: <code style={{ fontFamily: "monospace", color: colors.ink.medium }}>{value.sampleFilename}</code>
            </span>
          )}
        </Card>
      )}

      {(value.type === "ftp" || value.type === "sftp") && (
        <>
          <Card title="Server Connection" subtitle="FTP/SFTP server details and remote path">
            <div style={{ display: "flex", flexDirection: "column", gap: tokens.spacing.md }}>
              {/* Copy connection from an existing profile — saves re-entering server details */}
              {ftpProfiles.length > 0 && (
                <Select
                  label="Copy connection from"
                  options={[
                    { value: "", label: "— Select a profile —" },
                    ...ftpProfiles.map((p) => ({
                      value: String(p.id),
                      label: `${p.name} (${p.source.type.toUpperCase()})`,
                    })),
                  ]}
                  value=""
                  onChange={(v) => {
                    if (v) copyConnectionFrom(Number(v));
                  }}
                />
              )}

              <CredentialsInput
                value={value.credentials || { user: "", pass: "" }}
                onChange={(creds) => update("credentials", creds)}
              />

              <div style={rowStyle}>
                <div style={{ flex: 1 }}>
                  <Input
                    label={value.type === "sftp" ? "SFTP URL" : "FTP URL"}
                    value={value.path}
                    onChange={(e) => update("path", e.target.value)}
                    placeholder={
                      value.type === "sftp"
                        ? "sftp://server.com:22/path/to/shows"
                        : "ftp://server.com:21/path/to/shows"
                    }
                  />
                </div>
                <Button
                  variant="secondary"
                  onClick={() => setIsBrowserOpen(true)}
                  style={{ marginBottom: "1px" }}
                >
                  Browse...
                </Button>
              </div>

              {value.type === "ftp" && (
                <>
                  <Select
                    label="Security"
                    value={
                      value.secure === true
                        ? "explicit"
                        : value.secure === "implicit"
                          ? "implicit"
                          : "false"
                    }
                    options={[
                      { value: "false", label: "Plain FTP (Insecure)" },
                      { value: "explicit", label: "Explicit TLS (FTPS) - Recommended" },
                      { value: "implicit", label: "Implicit TLS (FTPS)" },
                    ]}
                    onChange={(val) => {
                      let secure: boolean | "implicit" = false;
                      if (val === "explicit") secure = true;
                      if (val === "implicit") secure = "implicit";

                      // WHY: Do a single atomic update; multiple `update()` calls can lose changes
                      // because `value` doesn't reflect the first update until the next render.
                      let nextPath = value.path;
                      const parsed = parseServerUrl(value.path || "", "ftp");

                      // Auto-update default FTPS ports when toggling security.
                      // - implicit FTPS commonly uses 990
                      // - plain/explicit FTP commonly uses 21
                      if (val === "implicit" && parsed.port !== 990) {
                        nextPath = setServerUrlPort(value.path || "ftp://:21", "ftp", 990);
                      } else if ((val === "explicit" || val === "false") && parsed.port === 990) {
                        nextPath = setServerUrlPort(value.path || "ftp://:990", "ftp", 21);
                      }

                      onChange({
                        ...value,
                        secure,
                        path: nextPath,
                      });
                    }}
                  />

                  {value.secure && (
                    <Checkbox
                      label="Verify Server Certificate"
                      checked={value.rejectUnauthorized !== false}
                      onChange={(checked) => update("rejectUnauthorized", checked)}
                    />
                  )}
                </>
              )}

              <div
                style={{
                  fontSize: tokens.fontSize.xs,
                  color: colors.ink.light,
                  padding: `${tokens.spacing.sm} ${tokens.spacing.md}`,
                  backgroundColor: colors.background.tertiary,
                  borderRadius: tokens.borderRadius.md,
                }}
              >
                Click "Browse" to connect to the server, navigate to the folder containing your
                files, and click a file to auto-generate the pattern.
              </div>
            </div>
          </Card>

          <Card title="Polling Schedule" subtitle="How often to check for new files">
            <CronScheduler
              value={value.schedule || "0 * * * *"}
              onChange={(cron) => update("schedule", cron)}
            />
          </Card>
        </>
      )}

      <Card
        title="File Pattern"
        subtitle={
          value.type === "folder"
            ? "Only process files matching this pattern"
            : "Pattern to identify and parse filenames (extracts date for organization)"
        }
      >
        <div style={{ display: "flex", flexDirection: "column", gap: tokens.spacing.md }}>
          {patternBlocks.length > 0 ? (
            <BlockBuilder
              blocks={patternBlocks}
              onChange={setPatternBlocks}
              onGenerate={() => {
                let pattern = "^";
                patternBlocks.forEach((block) => {
                  switch (block.type) {
                    case "showPrefix":
                      pattern += "(?<showPrefix>[A-Za-z]+)";
                      break;
                    case "showName":
                      pattern += "(?<showName>[A-Za-z0-9\\s_-]+)";
                      break;
                    case "date":
                      switch (block.format) {
                        case "YYYY":
                          pattern += "(?<year>\\d{4})";
                          break;
                        case "YY":
                          pattern += "(?<year>\\d{2})";
                          break;
                        case "MM":
                          pattern += "(?<month>\\d{2})";
                          break;
                        case "DD":
                          pattern += "(?<day>\\d{2})";
                          break;
                        case "YYYY-MM-DD":
                          pattern += "(?<date>\\d{4}-\\d{2}-\\d{2})";
                          break;
                        case "MM-DD-YY":
                          pattern += "(?<date>\\d{2}-\\d{2}-\\d{2})";
                          break;
                        case "YYMMDD":
                          pattern += "(?<date>\\d{6})";
                          break;
                        case "YYYYMMDD":
                          pattern += "(?<date>\\d{8})";
                          break;
                        case "MMDDYY":
                          pattern += "(?<month>\\d{2})(?<day>\\d{2})(?<year>\\d{2})";
                          break;
                        default:
                          pattern += "(?<year>\\d{4})";
                      }
                      break;
                    case "text":
                      pattern += block.value?.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") || "";
                      break;
                    case "separator":
                      pattern += block.value?.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") || "";
                      break;
                    case "extension":
                      pattern += `\\.${block.value?.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") || "mp3"
                        }`;
                      break;
                  }
                });
                pattern += "$";
                onChange({ ...value, filePattern: pattern });
              }}
              sampleFilename={sampleFiles[0]}
              sampleFiles={sampleFiles}
              showName={showName}
              showPrefix={showPrefix}
            />
          ) : (
            <Input
              label="Filename Pattern (Regex)"
              value={value.filePattern}
              onChange={(e) => update("filePattern", e.target.value)}
              placeholder=".*\.(wav|mp3)$"
              helperText="Use regex to filter files. Example: ShowName.*\.mp3$"
              style={{ fontFamily: "monospace" }}
            />
          )}

          {/* Inline Pattern Match Preview */}
          <div
            style={{
              paddingTop: tokens.spacing.md,
              borderTop: `${tokens.brushStroke.thin} solid ${colors.ink.faint}`,
              display: "flex",
              flexDirection: "column",
              gap: tokens.spacing.sm,
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span
                style={{
                  fontSize: tokens.fontSize.xs,
                  fontWeight: tokens.fontWeight.semibold,
                  color: colors.ink.medium,
                  textTransform: "uppercase",
                  letterSpacing: "0.5px",
                }}
              >
                Match Preview
              </span>
              <div style={{ display: "flex", alignItems: "center", gap: tokens.spacing.sm }}>
                <span style={{ fontSize: tokens.fontSize.xs, color: colors.ink.light }}>
                  {sampleFiles.length > 0 ? `Found ${sampleFiles.length} files` : "No files loaded"}
                </span>
                <Button variant="ghost" size="sm" onClick={() => fetchSampleFiles(value.path)}>
                  Refresh
                </Button>
              </div>
            </div>

            {sampleFiles.length > 0 ? (
              <div
                style={{
                  maxHeight: "180px",
                  overflowY: "auto",
                  border: `${tokens.brushStroke.thin} solid ${colors.ink.faint}`,
                  borderRadius: tokens.borderRadius.sm,
                  backgroundColor: colors.background.tertiary,
                }}
              >
                {sampleFiles.map((filename, index) => {
                  let isMatch = false;
                  try {
                    isMatch = new RegExp(value.filePattern).test(filename);
                  } catch {
                    isMatch = false;
                  }

                  return (
                    <div
                      key={index}
                      style={{
                        padding: "6px 12px",
                        borderBottom:
                          index < sampleFiles.length - 1
                            ? `1px solid ${colors.ink.faint}`
                            : "none",
                        display: "flex",
                        alignItems: "center",
                        gap: tokens.spacing.sm,
                        backgroundColor: isMatch ? `${colors.semantic.success}08` : "transparent",
                      }}
                    >
                      <span
                        style={{
                          fontSize: "14px",
                          color: isMatch ? colors.semantic.success : colors.ink.light,
                        }}
                      >
                        {isMatch ? "✓" : "✗"}
                      </span>
                      <span
                        style={{
                          fontFamily: "monospace",
                          fontSize: "12px",
                          color: isMatch ? colors.ink.darkest : colors.ink.medium,
                          opacity: isMatch ? 1 : 0.6,
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                        }}
                      >
                        {filename}
                      </span>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div
                style={{
                  padding: tokens.spacing.md,
                  textAlign: "center",
                  color: colors.ink.light,
                  backgroundColor: colors.background.tertiary,
                  borderRadius: tokens.borderRadius.sm,
                  fontSize: tokens.fontSize.xs,
                  fontStyle: "italic",
                }}
              >
                Choose a source and click "Refresh" to see matches
              </div>
            )}
          </div>
        </div>
      </Card>

      {/* ── Profile Mode ─────────────────────────────────────────────────────── */}
      {/* Replaces the old "Static Filename Mode" card + "Download Options" card.
          WHY: Four independent toggles across two cards gave no clear mental model.
          Three explicit mode tiles make the relationship obvious and guide new users
          to the right setting without needing to understand all the underlying flags. */}
      <Card
        title="Profile Mode"
        subtitle="How should this profile handle incoming files?"
      >
        <div style={{ display: "flex", flexDirection: "column", gap: tokens.spacing.lg }}>

          {/* ── Mode Tiles ── */}
          {/* WHY conditional: Folder sources don't use News/Latest (re-download everything
              doesn't apply to local file watching). Folder mode labels/descriptions are
              rewritten to match the watchfolder mental model. */}
          <div style={{ display: "flex", gap: tokens.spacing.sm }}>
            {(value.type === "folder"
              ? ([
                  {
                    id: "scheduled" as ProfileMode,
                    icon: "",
                    label: "Scheduled Watch",
                    desc: "Watch for new files matching the pattern. Files are queued through the hold-and-release pipeline.",
                  },
                  {
                    id: "rewrite" as ProfileMode,
                    icon: "",
                    label: "Continuously Updated",
                    desc: "For shows that overwrite the same file until airtime. Re-processes on every change.",
                  },
                ] as const)
              : ([
                  {
                    id: "scheduled" as ProfileMode,
                    icon: "",
                    label: "Scheduled",
                    desc: "Download each unique file once. Smart date filtering. Hold for timed release.",
                  },
                  {
                    id: "rewrite" as ProfileMode,
                    icon: "",
                    label: "Continuously Updated",
                    desc: "Always replace with the latest version. Good for shows updated until airtime.",
                  },
                  {
                    id: "news" as ProfileMode,
                    icon: "",
                    label: "News / Latest",
                    desc: "Re-download all matching files every poll. No filtering or deduplication.",
                  },
                ] as const)
            ).map((tile) => {
              const isSelected = currentMode === tile.id;
              return (
                <div
                  key={tile.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => onChange(applyMode(value, tile.id))}
                  onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") onChange(applyMode(value, tile.id)); }}
                  style={{
                    flex: 1,
                    cursor: "pointer",
                    padding: tokens.spacing.md,
                    borderRadius: tokens.borderRadius.md,
                    // WHY 2px border: selected state needs to be visible without a heavy shadow.
                    // WHY colors.accent.primary: theme uses accent.* for brand/action colors;
                    // colors.brand does not exist in the ThemeColors interface.
                    border: `2px solid ${isSelected ? colors.accent.primary : colors.ink.faint}`,
                    backgroundColor: isSelected ? `${colors.accent.primary}12` : "transparent",
                    display: "flex",
                    flexDirection: "column",
                    gap: tokens.spacing.xs,
                    userSelect: "none",
                  }}
                >
                  <span style={{ fontSize: "20px", lineHeight: 1 }}>{tile.icon}</span>
                  <span
                    style={{
                      fontSize: tokens.fontSize.sm,
                      fontWeight: tokens.fontWeight.semibold,
                      color: isSelected ? colors.accent.primary : colors.ink.darkest,
                    }}
                  >
                    {tile.label}
                  </span>
                  <span
                    style={{
                      fontSize: tokens.fontSize.xs,
                      color: colors.ink.medium,
                      lineHeight: 1.4,
                    }}
                  >
                    {tile.desc}
                  </span>
                </div>
              );
            })}
          </div>

          {/* ── Contextual options for Scheduled mode only ── */}
          {/* WHY show only for Scheduled: Rewrite and News have no meaningful sub-options —
              their behaviour is self-contained. Showing the strategy dropdown for those
              modes would be confusing (it has no effect). */}
          {currentMode === "scheduled" && value.type !== "folder" && (
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: tokens.spacing.md,
                paddingTop: tokens.spacing.sm,
                borderTop: `${tokens.brushStroke.thin} solid ${colors.ink.faint}`,
              }}
            >
              <Select
                label="Download Strategy"
                value={value.downloadStrategy || "today_and_future"}
                options={downloadStrategyOptions}
                // Disable when "all matching" is locked via the historical toggle
                disabled={!!value.downloadAllHistorical}
                onChange={(next) => {
                  const nextStrategy = next as DownloadStrategy;
                  // WHY sync: Selecting "all_matching" is semantically identical to enabling
                  // downloadAllHistorical, so we keep both fields in sync.
                  if (nextStrategy === "all_matching") {
                    onChange({ ...value, downloadStrategy: nextStrategy, downloadAllHistorical: true });
                    return;
                  }
                  onChange({ ...value, downloadStrategy: nextStrategy, downloadAllHistorical: false });
                }}
              />
              <Toggle
                checked={value.downloadAllHistorical || false}
                onChange={(checked) => {
                  if (checked) {
                    onChange({ ...value, downloadAllHistorical: true, downloadStrategy: "all_matching" });
                    return;
                  }
                  onChange({
                    ...value,
                    downloadAllHistorical: false,
                    downloadStrategy: value.downloadStrategy === "all_matching" ? "today_and_future" : value.downloadStrategy,
                  });
                }}
                label="Download all historical files"
              />
              <p style={{ fontSize: tokens.fontSize.xs, color: colors.ink.light, margin: 0 }}>
                When enabled, downloads all matching files including past airdates. Otherwise the selected strategy applies (default: today + future only).
              </p>
            </div>
          )}

          {/* ── Watch Options (folder sources only) ── */}
          {/* WHY separate section: Folder sources have a different operational model than
              FTP/SFTP. These options control how the watcher handles files in the watched
              directory — concepts that don't apply to remote polling. */}
          {value.type === "folder" && (
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: tokens.spacing.md,
                paddingTop: tokens.spacing.sm,
                borderTop: `${tokens.brushStroke.thin} solid ${colors.ink.faint}`,
              }}
            >
              <div style={{ fontSize: tokens.fontSize.sm, fontWeight: tokens.fontWeight.semibold, color: colors.ink.darkest }}>
                Watch Options
              </div>

              <Toggle
                checked={value.processExisting ?? true}
                onChange={(checked) => onChange({ ...value, processExisting: checked })}
                label="Process existing files on startup"
              />
              <p style={{ fontSize: tokens.fontSize.xs, color: colors.ink.light, margin: 0, marginTop: "-8px" }}>
                Scan and process matching files already in the folder when the profile starts.
              </p>

              {/* File handling: copy vs move */}
              <div>
                <div style={{ fontSize: tokens.fontSize.sm, color: colors.ink.medium, marginBottom: tokens.spacing.xs }}>
                  File Handling
                </div>
                <div style={{ display: "flex", gap: tokens.spacing.md }}>
                  {(["copy", "move"] as const).map((mode) => (
                    <label
                      key={mode}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: tokens.spacing.xs,
                        cursor: "pointer",
                        fontSize: tokens.fontSize.sm,
                        color: colors.ink.darkest,
                      }}
                    >
                      <input
                        type="radio"
                        name="fileHandling"
                        checked={(value.fileHandling ?? "copy") === mode}
                        onChange={() => onChange({ ...value, fileHandling: mode })}
                        style={{ accentColor: colors.accent.primary }}
                      />
                      {mode === "copy" ? "Copy (leave original)" : "Move (remove after processing)"}
                    </label>
                  ))}
                </div>
              </div>

              {/* Date filtering */}
              <Toggle
                checked={(value.dateFilter ?? "today_future") === "today_future"}
                onChange={(checked) =>
                  onChange({ ...value, dateFilter: checked ? "today_future" : "all" })
                }
                label="Only process today & future dates"
              />

              {/* Safety cutoff (Continuously Updated mode only) */}
              {currentMode === "rewrite" && (
                <div style={{ display: "flex", flexDirection: "column", gap: tokens.spacing.sm }}>
                  <Toggle
                    checked={value.safetyCutoffEnabled ?? true}
                    onChange={(checked) => onChange({ ...value, safetyCutoffEnabled: checked })}
                    label="Safety cutoff before release"
                  />
                  {(value.safetyCutoffEnabled ?? true) && (
                    <div style={{ display: "flex", alignItems: "center", gap: tokens.spacing.sm, paddingLeft: tokens.spacing.lg }}>
                      <span style={{ fontSize: tokens.fontSize.sm, color: colors.ink.medium }}>
                        Stop accepting updates
                      </span>
                      <input
                        type="number"
                        min={1}
                        max={60}
                        value={value.safetyCutoffMinutes ?? 5}
                        onChange={(e) => {
                          const val = Math.max(1, Math.min(60, Number(e.target.value) || 5));
                          onChange({ ...value, safetyCutoffMinutes: val });
                        }}
                        style={{
                          width: "60px",
                          padding: `${tokens.spacing.xs} ${tokens.spacing.sm}`,
                          borderRadius: tokens.borderRadius.sm,
                          border: `1px solid ${colors.ink.faint}`,
                          backgroundColor: colors.background.primary,
                          color: colors.ink.darkest,
                          fontSize: tokens.fontSize.sm,
                          textAlign: "center" as const,
                        }}
                      />
                      <span style={{ fontSize: tokens.fontSize.sm, color: colors.ink.medium }}>
                        minutes before release
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* ── Advanced Options disclosure ── */}
          {/* WHY keep these: Power users may have unusual flag combos, or may want to
              diagnose what flags are active on an existing profile without guessing from
              the tile. The Advanced section shows the raw flags exactly as they are. */}
          <div style={{ borderTop: `${tokens.brushStroke.thin} solid ${colors.ink.faint}`, paddingTop: tokens.spacing.sm }}>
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
                <Toggle
                  checked={value.useDownloadStrategy || false}
                  onChange={(checked) => onChange({ ...value, useDownloadStrategy: checked })}
                  label="Enable Smart Download Strategy"
                />
                <Toggle
                  checked={value.watchForChanges || false}
                  onChange={(checked) => update("watchForChanges", checked)}
                  label="Watch for file changes (local folder)"
                />
                <Toggle
                  checked={value.forceRedownload || false}
                  onChange={(checked) => onChange({ ...value, forceRedownload: checked })}
                  disabled={!value.useDownloadStrategy}
                  label="Force re-download (ignore download history)"
                />
                <Toggle
                  checked={value.downloadAllHistorical || false}
                  onChange={(checked) => {
                    if (checked) {
                      onChange({ ...value, downloadAllHistorical: true, downloadStrategy: "all_matching" });
                      return;
                    }
                    onChange({
                      ...value,
                      downloadAllHistorical: false,
                      downloadStrategy: value.downloadStrategy === "all_matching" ? "today_and_future" : value.downloadStrategy,
                    });
                  }}
                  disabled={!value.useDownloadStrategy}
                  label="Download all historical files"
                />
                <p style={{ fontSize: tokens.fontSize.xs, color: colors.ink.light, margin: 0 }}>
                  Changes here update the mode tile above automatically.
                </p>
              </div>
            )}
          </div>

        </div>
      </Card>

      {/* FTP Browser Modal */}
      <FtpBrowserModal
        isOpen={isBrowserOpen}
        onClose={() => setIsBrowserOpen(false)}
        onSelectPath={handlePathSelect}
        onSelectFile={autoDetectPatternFromFile}
        initialConfig={connectionConfig}
      />
    </div >
  );
};
