// WHY import type: type-only imports are erased at compile time, so this circular
// reference (types.ts → reportTypes.ts → types.ts) is safe.
import type { BillingConfig } from "./reportTypes";

export type SourceType = "folder" | "ftp" | "sftp";

export type DownloadStrategy =
  | "today_and_future" // default: only download files dated today or later (based on filename tokens)
  | "all_matching" // download all files matching pattern (ignores date window)
  | "newest_only" // download only newest matching file (after date filter)
  | "not_yet_downloaded"; // download matching files that have not been downloaded before

export interface SourceConfig {
  type: SourceType;
  path: string;
  credentials?: {
    user: string;
    pass: string;
  };
  schedule?: string;
  filePattern: string;
  /**
   * A sample filename used for metadata preview.
   * Persisted so the preview works without re-browsing the source.
   */
  sampleFilename?: string;
  secure?: boolean | "implicit"; // FTPS
  rejectUnauthorized?: boolean; // Certificate verification
  /**
   * Enables the "smart" FTP/SFTP download strategy logic (date-window filtering + download history dedupe).
   *
   * WHY: Some feeds (e.g. hourly news) are intended to be "dumb": connect, download the current matches,
   * overwrite what you had, and disconnect.
   *
   * When false (default), the poller should:
   * - download all matching files every poll
   * - overwrite the local copies
   * - skip all date filtering and history-based skipping
   *
   * When true, the poller will apply `downloadStrategy`, `downloadAllHistorical`, and download history.
   */
  useDownloadStrategy?: boolean;
  /**
   * When true, processes files when they change (update in place).
   * Useful for static filenames that get overwritten with new content.
   * Default: false (only process new files)
   */
  watchForChanges?: boolean;
  /**
   * When true, re-downloads files even if already in download history.
   * Useful for static files that update hourly without filename changes.
   * Default: false (skip files already downloaded)
   */
  forceRedownload?: boolean;
  /**
   * When true, downloads all files matching the pattern.
   * When false, only downloads files from current day onward.
   * Default: false (only download current/future files)
   */
  downloadAllHistorical?: boolean;

  /**
   * Controls how the poller selects which matching files to download.
   * WHY: Different stations have different expectations for initial sync
   * (historical backfill) vs day-to-day operation (today+future only).
   *
   * Notes:
   * - If omitted, defaults to "today_and_future".
   * - If downloadAllHistorical is true, it behaves like "all_matching".
   */
  downloadStrategy?: DownloadStrategy;

  // ── Folder-specific options (ignored by FTP/SFTP poller) ──────────────
  /**
   * How to handle source files after processing.
   * - 'copy': Copy to holding folder, leave original in place (default)
   * - 'move': Copy to holding, then delete source after verified copy
   */
  fileHandling?: "copy" | "move";
  /**
   * Whether to process existing matching files on watcher startup.
   * Default: true (scan and process files already in the folder)
   */
  processExisting?: boolean;
  /**
   * Date filtering for incoming files.
   * - 'today_future': Only process files with today's date or later (default)
   * - 'all': Process all matching files regardless of date
   */
  dateFilter?: "today_future" | "all";
  /**
   * When true, blocks re-processing within safetyCutoffMinutes of a scheduled release.
   * Only applies in Continuously Updated mode (watchForChanges=true).
   * Default: true
   */
  safetyCutoffEnabled?: boolean;
  /**
   * Minutes before scheduled release to stop accepting file updates.
   * Only used when safetyCutoffEnabled is true.
   * Valid range: 1-60. Default: 5
   */
  safetyCutoffMinutes?: number;
}

export interface TrimConfig {
  enabled: boolean;
  start: number;
  end: number;
  sampleFile?: string;
}

export interface NormalizationConfig {
  enabled: boolean;
  targetLufs: number;
  type: "ebu" | "peak";
  truePeak: number;
  lra: number;
}

export interface CompressionConfig {
  enabled: boolean;
  threshold: number;
  ratio: number;
  attack: number;
  release: number;
}

export interface EqSettings {
  frequency: number;
  q: number;
  gain: number;
}

export interface EqConfig {
  enabled: boolean;
  settings: EqSettings;
}

export type ChainModule = "trim" | "eq" | "comp" | "norm";

export interface AudioProcessingConfig {
  trim: TrimConfig;
  normalization: NormalizationConfig;
  compression: CompressionConfig;
  eq: EqConfig;
  chainOrder: ChainModule[];
}

export interface RenamingConfig {
  holdingTemplate: string;
  releaseTemplate: string;
}

export interface MetadataConfig {
  // parserRegex: string; // Deprecated - uses source filePattern
  renaming: RenamingConfig;
  map: {
    title: string;
    artist: string;
    cutId: string;
  };
  cart: {
    categoryId: string;
    outcue: string;
    startDate?: string;
    endDate?: string;
    /** CART StartTime (HH:MM:SS). Default: "00:00:00" */
    startTime?: string;
    /** CART EndTime (HH:MM:SS). Default: "23:59:00" (end of active day) */
    endTime?: string;
  };
  additional: {
    album: string;
    year: string;
    genre: string;
    comment: string;
  };
  customFields?: CustomField[];  // User-defined metadata fields
}

/**
 * Custom metadata field definition
 * Allows users to add their own metadata beyond standard BWF/CART
 */
export interface CustomField {
  id: string;              // Unique identifier
  name: string;            // Field name (e.g., "Sponsor", "Episode")
  value: string;           // Template with {token} placeholders
  targetChunk?: 'bext' | 'cart' | 'id3';  // Where to write (optional)
}

/**
 * All audio formats supported for export output.
 *
 * Metadata support summary (determines what Metadata tab fields are useful):
 *   wav  → Full BWF BEXT + CART + RIFF INFO (best for broadcast automation)
 *   aiff → Partial RIFF INFO only (Mac environments, limited metadata)
 *   flac → Vorbis comment tags only (no BWF/CART)
 *   mp3  → No metadata written (MetadataService is WAV-only)
 *   aac  → No metadata written
 *   mp2  → No metadata written (legacy broadcast codec)
 */
export type AudioFormat = "wav" | "mp3" | "flac" | "aac" | "aiff" | "mp2";

/**
 * PCM bit depth for WAV and AIFF outputs.
 * 16-bit: CD quality, universally compatible.
 * 24-bit: Broadcast/production grade, larger files, better headroom.
 */
export type WavBitDepth = "16" | "24";

/**
 * Sample rate for WAV, AIFF, and FLAC outputs.
 * 44100: CD standard, most common for music/podcast.
 * 48000: Video/TV production standard.
 */
export type WavSampleRate = 44100 | 48000;

/**
 * MP3 and MP2 encoding bitrate in kbps.
 * Higher = better quality, larger file.
 * 192 is near-transparent for speech; 320 is max quality.
 */
export type Mp3Bitrate = "128" | "192" | "256" | "320";

/**
 * AAC encoding bitrate in kbps.
 * 192 kbps AAC is considered transparent quality for speech/music.
 */
export type AacBitrate = "128" | "192" | "256" | "320";

export interface ExportConfig {
  path: string;
  /**
   * Output audio format. WAV is strongly recommended for broadcast automation
   * because it is the only format with full BWF/CART metadata support.
   */
  format: AudioFormat;
  /**
   * WAV / AIFF bit depth. Default: "16".
   * Use "24" for broadcast-grade production chains or when source is 24-bit.
   */
  wavBitDepth?: WavBitDepth;
  /**
   * WAV / AIFF / FLAC sample rate. Default: 44100.
   * Use 48000 for TV/video production workflows.
   */
  wavSampleRate?: WavSampleRate;
  /**
   * MP3 / MP2 bitrate in kbps. Default: "320".
   * 192 is sufficient for speech; 320 for music or archival quality.
   */
  mp3Bitrate?: Mp3Bitrate;
  /**
   * AAC bitrate in kbps. Default: "192".
   * 192 kbps AAC is widely considered transparent for both speech and music.
   */
  aacBitrate?: AacBitrate;
}

/**
 * Speech-end detection method for promo tag mixing.
 *
 * "auto"   — Speech recognition finds the host's last spoken word.
 * "manual" — User specifies the exact cue point per-promo via the To-Do page
 *            before release (tagging_state=manual_pending until they approve).
 * "fixed"  — User sets a single cue point once in the profile; the engine
 *            applies it to every future promo automatically (no per-promo
 *            interaction). Useful for shows whose tag placement is always
 *            identical. Respects autoApprove like "auto".
 */
export type SpeechEndDetectionMethod = "auto" | "manual" | "fixed";

/**
 * Which detector produced a cue. Recorded on every mix report.
 *
 * "whisper" — speech recognition; the only automatic method since Dec 2026.
 * "dsp"     — the signal-based stand-in, used only when recognition has no
 *             result. The review holds every promo it places.
 * "silero"  — no longer used for promos; kept so older stored reports and
 *             profiles still type-check.
 */
export type SpeechEndDetectionEngine = "dsp" | "silero" | "whisper";

/**
 * Where the tag insertion point came from.
 *  - "auto":     a detector located the end of speech
 *  - "fixed":    the profile's stored cue, applied to every promo
 *  - "manual":   a cue the operator placed on the To-Do page
 *  - "fallback": detection found nothing, so "one second before the end" was
 *                used. This is a guess and never passes automated review.
 */
export type TagCueSource = "auto" | "fixed" | "manual" | "fallback";

/**
 * Everything measured while mixing a tag into one promo.
 *
 * WHY this exists: processTagMix used to return a bare boolean, so nothing
 * downstream could tell a confident mix from a guess, or even from "the tag
 * file was missing and nothing was mixed". The automated review
 * (services/promoMixReview.ts) judges this report before a promo may be
 * auto-approved. All durations are seconds; all levels are dBFS.
 */
export interface TagMixReport {
  /** True only if the mixed file was written and replaced the promo. */
  mixed: boolean;
  /** Human-readable reason when mixed is false. */
  failureReason?: string;
  cueSource: TagCueSource;
  /** Detector that produced the cue (auto only). */
  engine?: SpeechEndDetectionEngine;
  /** Detected end of speech; null for fixed/manual cues or when detection failed. */
  speechEndSec: number | null;
  /**
   * End of speech according to the OTHER detector, run purely as a cross-check.
   * null = that detector found nothing; undefined = it was not run.
   */
  secondOpinionSec?: number | null;
  /** Which detector gave the second opinion ("whisper" = speech recognition). */
  secondOpinionEngine?: SpeechEndDetectionEngine;
  /** Last words speech recognition heard, so the operator can see what it found. */
  secondOpinionWords?: string;
  /** Where the tag starts (cue + insertion delay). */
  insertionSec: number | null;
  promoDurationSec: number | null;
  tagDurationSec: number | null;
  /**
   * Duration of the mixed file. Longer than the promo is NORMAL here: station
   * tags usually start over the music tail and run past the promo's end.
   */
  outputDurationSec: number | null;
  promoMeanDb: number | null;
  tagMeanDb: number | null;
  /** Peak of the mixed file (informational; brief full-scale peaks are common). */
  outputMaxDb: number | null;
  /**
   * Fraction (0..1) of the mixed file's samples within 1 dB of full scale.
   * A few stray peaks give ~0.00003; a tag mixed far too hot gives much more.
   */
  outputNearClipRatio: number | null;
}

/** One automated check on a tag mix. Ids are stable; UI and tests key on them. */
export type TagReviewCheckId =
  | "tag_mixed"
  | "cue_detected"
  | "mix_length"
  | "promo_length"
  | "speech_after_cue"
  | "detector_agreement"
  | "cue_history"
  | "levels";

export interface TagReviewCheck {
  id: TagReviewCheckId;
  /** "skipped" = not enough information to judge; never blocks approval. */
  status: "pass" | "fail" | "skipped";
  /** Plain-English explanation shown to the operator. */
  detail: string;
}

/**
 * Result of the automated review of one tag mix.
 * verdict "flag" means at least one check failed and a person must listen
 * before release, even on an auto-approve profile.
 */
export interface TagReview {
  verdict: "pass" | "flag";
  checks: TagReviewCheck[];
  report: TagMixReport;
  reviewedAt: string;
}

/**
 * Configuration for automatically mixing a pre-recorded tag into a promo file.
 *
 * Broadcast workflow problem this solves:
 *   Promos arrive as: [host talking over background music] → [background music continues]
 *   We need to insert a tag when the HOST stops, not when ALL audio stops.
 *   Standard silence detection fails because the background music keeps playing.
 *
 * Solution flow:
 *   1. Detect where the host's speech ends (audio drops below silenceThresholdDb)
 *   2. Add insertionDelaySec of breathing room
 *   3. Delay the tag file to that insertion point
 *   4. Apply a smooth volume envelope to duck the background during the tag
 *   5. Mix promo + delayed tag into the final output (replaces the input file in-place)
 */
export interface PromoTagMixConfig {
  enabled: boolean;
  /** Absolute path to the pre-recorded tag audio file (WAV recommended) */
  tagFile: string;
  /**
   * Auto-approve tagged promos for this profile without human verification.
   *
   * When false (default), auto-tagged promos land in the To-Do "Awaiting
   * Verification" section; a human must approve before release.
   *
   * When true, the mix is immediately marked approved and armed for release
   * on capture — intended for shows whose promos are so consistent that
   * verification adds no value. Ignored in manual-detection mode.
   */
  autoApprove?: boolean;
  detection: {
    method: SpeechEndDetectionMethod;
    /**
     * @deprecated No longer read. Automatic detection always uses speech
     * recognition. Kept because existing profiles still carry the field.
     */
    engine?: SpeechEndDetectionEngine;
    /**
     * @deprecated No longer read (the Silero option was removed for promos).
     * Was: Speech probability threshold (0..1). Frames with Silero
     * probability at or above this value count as speech. Default 0.5 matches
     * the Silero reference implementation. Lower values are more permissive
     * (catch soft speech but may latch onto noise); higher values are stricter.
     */
    sileroThreshold?: number;
    /**
     * AUTO: Audio below this level is treated as "no voice present" (dB).
     *
     * WHY: Background music typically sits at -30 to -40 dBFS; voice peaks at
     * -10 to -20 dBFS. Setting threshold around -35 dB correctly separates
     * "background music only" from "host is speaking" periods.
     *
     * Increase (e.g. -25 dB) if detection fires too early on quiet speech.
     * Decrease (e.g. -40 dB) if the background music is unusually quiet.
     *
     * Default: -35 dB
     */
    silenceThresholdDb: number;
    /**
     * AUTO: Minimum duration of sub-threshold audio to count as speech end (seconds).
     *
     * WHY: Prevents brief pauses in the host's speech (e.g. taking a breath)
     * from being misidentified as the speech ending. 0.5s skips most natural pauses.
     *
     * Default: 0.5s
     */
    silenceMinDurationSec: number;
    /**
     * Breathing room added after detected (or manual) speech end before tag begins (seconds).
     *
     * Applies to both auto and manual modes. A small delay sounds more natural
     * than an immediate cut-in. 0.3s is typically imperceptible to listeners.
     *
     * Default: 0.3s
     */
    insertionDelaySec: number;
    /**
     * MANUAL or FIXED mode: Exact insertion cue point in seconds from start of promo.
     * - MANUAL: per-promo value written from the To-Do page.
     * - FIXED:  single value configured once in the PromoTab and reused for every promo.
     * insertionDelaySec is still added on top of this value.
     */
    manualCueSec?: number;
  };
  mixing: {
    /**
     * How much to reduce the background music level while the tag plays (negative dB).
     *
     * -12 dB: background clearly audible under the tag (subtle duck)
     * -14 dB: background present but secondary (recommended default)
     * -20 dB: background nearly inaudible (aggressive duck)
     *
     * Default: -14 dB
     */
    duckLevelDb: number;
    /**
     * Time for the background music to fade DOWN to the ducked level (milliseconds).
     *
     * Longer = smoother, more gradual fade-in. Too long and the tag overlaps with
     * the un-ducked background. 600ms is smooth and natural for most promos.
     *
     * Default: 600ms
     */
    duckAttackMs: number;
    /**
     * Time for the background music to fade back UP after the tag ends (milliseconds).
     *
     * Longer = smoother recovery. 1200ms gives a gentle fade-up that feels natural.
     *
     * Default: 1200ms
     */
    duckReleaseMs: number;
    /**
     * Gain adjustment applied to the tag file before mixing (dB).
     *
     * 0 = no change. Increase (e.g. +3 dB) if the tag sounds too quiet relative
     * to the promo; decrease if it sounds too loud.
     *
     * Default: 0 dB
     */
    tagGainDb: number;
  };
}

export interface PromoConfig {
  enabled: boolean;
  suffix: string;

  /** Remote directory path on the same FTP/SFTP server (e.g. "/shows/promos/") */
  remotePath?: string;
  /**
   * Local folder path where promo files land (e.g. "C:/Audio/Promos").
   * WHY separate from main source path: some stations dump promos into a
   * different directory than the main show files, and the user wants to
   * detect them via pattern rather than a filename suffix.
   * Mutually exclusive with remotePath — only one source mode is active at a time.
   */
  localPath?: string;
  /** Regex pattern with date-token named groups for matching promo files */
  filePattern?: string;
  /** Sample filename from FTP browse — persisted for pattern preview */
  sampleFilename?: string;

  /**
   * Release filename template for the processed promo (without extension).
   * Supports the same {year}, {month}, {day} tokens as the main show's release template.
   *
   * WHY: Without a separate name, promos inherit the main show's holdingTemplate /
   * releaseTemplate and overwrite the main show file on release.
   *
   * Example: "MusicToYouPromo" or "MTYX_{month}{day}{year}"
   */
  releaseFilename?: string;

  /**
   * Optional tag mixing configuration.
   * When set and enabled, a pre-recorded tag file is automatically mixed into
   * the processed promo at the point where the host's speech ends.
   */
  tagMix?: PromoTagMixConfig;
  processingOverride?: AudioProcessingConfig;
  exportOverride?: ExportConfig;

  /**
   * Promo-specific metadata overrides.
   *
   * WHY separate from the main metadata: promos need their own cut IDs (so
   * automation systems don't confuse the promo with the main show file),
   * their own CART category (e.g. "PROMO" vs "SHOW"), and their own
   * active/expiration dates (typically same-day-only).
   *
   * Fields that are undefined inherit from the parent profile's metadata config.
   * This avoids duplicating the entire MetadataConfig when only 2–3 fields differ.
   */
  metadataOverride?: {
    /** Cut ID template for promos (e.g. "MTYX-PR-{month}{day}") */
    cutId?: string;
    /** CART category ID for promos (e.g. "PROMO") */
    categoryId?: string;
    /** CART outcue for promos */
    outcue?: string;
    /** Title template for promos — inherits from main profile if not set */
    title?: string;
    /** Artist template for promos — inherits from main profile if not set */
    artist?: string;
    /**
     * CART startDate template for promos (e.g. "{year}/{month}/{day}").
     * WHY: promos may air only on the day they're for, while the main show
     * file may be valid for a longer window.
     */
    startDate?: string;
    /**
     * CART endDate template for promos. Defaults to same as startDate
     * (same-day expiration) if not explicitly set.
     */
    endDate?: string;
    /**
     * CART startTime for promos (HH:MM:SS). Inherits from main profile if not set.
     * Default fallback: "00:00:00" (midnight).
     */
    startTime?: string;
    /**
     * CART endTime for promos (HH:MM:SS). Inherits from main profile if not set.
     * Default fallback: "23:59:00" (end of day).
     */
    endTime?: string;
  };

  /**
   * Controls when the processed promo is released to the export/automation folder.
   * - 'immediate': Release as soon as processing completes (default)
   * - 'before_show': Schedule release N hours before the main show's airtime
   * - 'smart': Release immediately if airdate is in the current week (Mon–Sun),
   *            otherwise hold until the same weekday in the preceding week has
   *            passed (release = airdate − 6 days at 00:00). Preserves a 5-day
   *            weekly rotation so next-week promos don't overwrite this week's.
   */
  releaseStrategy?: "immediate" | "before_show" | "smart";
  /**
   * Hours before the main show's airtime to release the promo.
   * Only used when releaseStrategy is 'before_show'. Default: 24
   */
  releaseHoursBefore?: number;
}

/**
 * Per-day schedule entry — each scheduled day gets its own air time
 * and optional release time override (used by "custom" strategy).
 */
export interface DayScheduleEntry {
  airtime: string;        // HH:MM format (24-hour) — when the show airs on this day
  releaseTime?: string;   // HH:MM format — optional per-day override for "custom" release strategy
}

/**
 * Schedule configuration for when a show is expected to air.
 * Uses a per-day daySchedule map so each day can have its own airtime
 * and optional release time override.
 *
 * WHY string keys: JSON.stringify coerces numeric keys to strings,
 * so we use "0"-"6" consistently to avoid surprises on round-trip.
 */
export interface ScheduleConfig {
  enabled: boolean;
  frequency: "daily" | "weekly" | "custom";
  daySchedule: Record<string, DayScheduleEntry>;  // key = "0"-"6" (Sun-Sat), string keys for JSON safety
  /**
   * Days to add to the date in a file's name to get the day it airs, for
   * suppliers who date files a day off (-1 = airs the day BEFORE the file's
   * date, +1 = the day after). Absent or 0 = the file's date is the air day.
   *
   * DISPLAY ONLY: it moves where the file appears on the calendar, week strip,
   * day details and Today card. It does not change when the file is released
   * or how downloads are matched — those keep using the file's own date.
   * Read it through getFileDateShiftDays() (scheduleUtils), never directly.
   */
  fileDateShiftDays?: number;
}

/**
 * Release configuration for the Hold & Release system.
 * Determines when processed files are moved from the holding directory
 * to the automation watchfolder.
 *
 * The same timing is used as the missed-deadline alert threshold:
 * if no file is queued by the time it was supposed to be released,
 * an alert email is sent.
 */
export interface ReleaseConfig {
  enabled: boolean;
  strategy: "before" | "custom" | "queue";  // "queue" = release at midnight after last air date
  hoursBefore?: number;   // "before" strategy: hours before airtime (default: 12)
}

export interface IShowProfile {
  id: number;
  name: string;
  active: boolean;
  showName?: string;  // Full show name (e.g., "In Tune Radio")
  showPrefix?: string;  // Show code/prefix (e.g., "ITR" - auto-detected from filename)
  source: SourceConfig & { release?: ReleaseConfig }; // Optional release config
  audio: AudioProcessingConfig;
  metadata: MetadataConfig;
  export: ExportConfig;
  promo: PromoConfig;
  schedule?: ScheduleConfig; // Optional - not all shows have schedules
  /**
   * Station-assigned cart ID for log matching (e.g. "XX0150").
   * WHY separate from metadata.map.cutId: cutId is a dynamic template that produces
   * a different value per file. billingCartId is a static station-assigned slot ID
   * that identifies the show in the automation system's air log.
   */
  billingCartId?: string;
  /** Billing configuration for invoice/report generation */
  billing?: BillingConfig;
}

/**
 * Represents a processing job for auditing and invoicing.
 */
export type JobStatus = "pending" | "processing" | "completed" | "failed";

export interface IJob {
  id: number;
  profileId: number;
  filename: string;
  durationSeconds: number | null;
  status: JobStatus;
  timestamp: string;
  metadata?: Record<string, unknown>;
  errorMessage?: string;
}

/**
 * Release Queue Item - Files waiting to be released at scheduled time
 */
export interface IReleaseQueueItem {
  id: number;
  profileId: number;
  filePath: string;
  parsedAirdate: string | null; // ISO date string
  releaseTime: string; // ISO datetime string
  // WHY: Calendar + confirmation flow introduces additional states beyond the original
  // Hold & Release queue. Keeping this union in sync prevents runtime states from turning
  // into `unknown` in the renderer.
  status:
    | "pending" // waiting for scheduled release
    | "processed" // processed but not scheduled/held
    | "scheduled" // alias used by calendar UI
    | "released"
    | "error"
    | "cancelled"
    | "confirmed";
  createdAt: string;
  releasedAt: string | null;
  errorMessage: string | null;
  /** True when this queue item is a promo file — used by the release scheduler
   *  to apply promo-specific renaming and export path instead of the main show's. */
  isPromo?: boolean;
  /** Absolute path to the pre-tag-mix copy of the promo in holding. Populated only
   *  when a reject-to-manual-tag path was needed; null once consumed or cleaned up. */
  originalFilePath?: string | null;
}

/**
 * Tracks FTP/SFTP downloads to prevent re-downloading the same file.
 */
export interface IDownloadHistory {
  id: number;
  profileId: number;
  remoteFilename: string;
  remoteMtime: string;
  localPath: string;
  downloadedAt: string;
}

/**
 * Invoice data for billing clients.
 */
export interface IInvoice {
  id: number;
  profileId: number;
  profileName: string;
  startDate: string;
  endDate: string;
  totalJobs: number;
  totalDurationSeconds: number;
  amount: number;
  createdAt: string;
  pdfPath?: string;
}

// ============================================================================
// FTP/SFTP Browser Types
// ============================================================================

/**
 * Remote file entry returned from FTP/SFTP listing.
 */
export interface RemoteFileEntry {
  name: string;
  path: string;
  size: number;
  modifyTime: Date;
  isDirectory: boolean;
  permissions?: string;
}

/**
 * Connection configuration for FTP/SFTP.
 */
export interface FtpConnectionConfig {
  type: "ftp" | "sftp";
  host: string;
  port: number;
  username: string;
  password?: string;
  privateKey?: string; // For SSH key authentication
  secure?: boolean | "implicit"; // FTPS security mode (true = explicit)
  rejectUnauthorized?: boolean; // Verify server certificate
}

/**
 * Result from browsing a remote directory.
 */
export interface FtpBrowseResult {
  success: boolean;
  path: string;
  files: RemoteFileEntry[];
  error?: string;
}

/**
 * Connection test result.
 */
export interface FtpTestResult {
  success: boolean;
  message: string;
  serverInfo?: string;
}

// ============================================================================
// Pattern Recognition Types
// ============================================================================

/**
 * A date token that can be used in pattern building.
 */
export interface DateToken {
  token: string; // e.g., "YYYY", "MM", "DD"
  description: string; // e.g., "4-digit year"
  regex: string; // e.g., "\\d{4}"
  example: string; // e.g., "2024"
}

/**
 * Block in a pattern - visual representation for drag-and-drop builder
 */
export interface PatternBlock {
  id: string;
  type: 'showPrefix' | 'showName' | 'date' | 'text' | 'separator' | 'extension';
  value?: string;  // For text/separator literals
  format?: string;  // For date blocks (YYYYMMDD, YYYY-MM-DD, etc.)
  position?: number;  // Order in pattern
}

/**
 * Predefined pattern template.
 */
export interface PatternTemplate {
  id: string;
  name: string;
  description: string;
  pattern: string;
  example: string;
}

/**
 * Result of pattern matching against a filename.
 */
export interface PatternMatch {
  matched: boolean;
  filename: string;
  extractedDate?: Date;
  captureGroups: Record<string, string>;
  highlightRanges: Array<{ start: number; end: number; group: string }>;
}

// ============================================================================
// Metadata Preset Types
// ============================================================================

/**
 * Metadata preset template for common broadcast metadata patterns.
 */
export interface MetadataPreset {
  id: string;
  name: string;
  description: string;
  parserRegex: string;
  map: {
    title: string;
    artist: string;
    cutId: string;
  };
  cart: {
    categoryId: string;
    outcue: string;
    startDate?: string;
    endDate?: string;
    startTime?: string;
    endTime?: string;
  };
  example: {
    filename: string;
    result: Record<string, string>;
  };
}

/**
 * Result of pattern detection on a list of files.
 */
export interface PatternDetectionResult {
  pattern: string;
  blocks: PatternBlock[];
  sampleFiles: string[];
  matchCount: number;
  totalFiles: number;
}

// ============================================================================
// Email Notification Types
// ============================================================================

/**
 * SMTP configuration for sending email notifications.
 */
export interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean; // true for 465 (SSL), false for 587 (STARTTLS)
  user: string;
  password: string;
}

/**
 * Email notification preferences.
 */
export interface EmailNotificationPrefs {
  recipients: string[]; // Email addresses to notify
  missedDeadline: boolean; // Notify when delivery deadline is missed
  processingErrors: boolean; // Notify on processing failures
}

/**
 * Complete email configuration.
 */
export interface EmailConfig {
  enabled: boolean;
  smtp: SmtpConfig;
  notifications: EmailNotificationPrefs;
}

/**
 * Result from testing SMTP connection.
 */
export interface EmailTestResult {
  success: boolean;
  message: string;
}

// ── Mission Control types ────────────────────────────────────────────────

/**
 * State of a single profile, as observed by the engine right now.
 * Used by MissionControl's per-profile activity grid.
 */
export type ProfileActivityState =
  | "watching"      // folder source, idle, watcher attached
  | "polling-idle"  // FTP/SFTP source between polls
  | "polling-now"   // poll currently in flight
  | "downloading"   // file transfer in progress
  | "processing"    // FFmpeg pipeline running
  | "held"          // file in holding, awaiting release
  | "released"      // most recent release within last 60 minutes
  | "error"         // latest pipeline run errored
  | "paused"        // engine globally paused
  | "idle";         // none of the above

export interface ProfileActivityStatus {
  profileId: number;
  profileName: string;
  state: ProfileActivityState;
  /** Human-readable detail line, e.g. "next check in 5h 12m" or "62%". */
  detail: string;
  /** ISO timestamp of the most recent state-change event for this profile. */
  lastEventAt: string;
  /** 0..1 progress: `processing` (FFmpeg) and `downloading` (bytes/total). */
  progress?: number;
  /** ISO release time when state === 'held'. */
  releaseTime?: string;
  /** ISO next-poll time when state === 'polling-idle'. */
  nextPollAt?: string;
}

/**
 * One entry in the ring buffer of recent engine events.
 * Surfaced by the activity ticker in MissionControl's engine half.
 */
export interface ActivityEvent {
  /** ISO timestamp of when the event occurred. */
  at: string;
  level: "info" | "warn" | "error";
  category: "poll" | "download" | "process" | "release" | "error";
  profileId?: number;
  profileName?: string;
  message: string;
}

/**
 * One row in MissionControl's "Today's lineup" — represents a single profile
 * expected to air today, with its current pipeline status.
 */
export interface TodayLineupEntry {
  profileId: number;
  profileName: string;
  /** "HH:MM" from schedule.daySchedule[<dow>], or null if no schedule. */
  airtime: string | null;
  isPromo: boolean;
  pipelineState:
    | "awaiting"     // no row yet for this profile/date
    | "downloaded"   // job ran, file in source-side staging
    | "processed"    // queued in release_queue with status='processed'
    | "held"         // status='scheduled', release_time in future
    | "released"     // status IN ('released','confirmed')
    | "error";       // status='error'
  pipelineDetail: string;
  releaseQueueId: number | null;
  errorMessage: string | null;
  /** Drives the row's one-click action button in the renderer. */
  needsAttention: "verify" | "tag" | "retry" | null;
}

export interface TodayLineupAlerts {
  errorCount: number;
  /** Profiles whose release_time has passed but file hasn't released. */
  lateDeliveryCount: number;
  /** release_queue path no longer on disk. */
  missingFileCount: number;
}

export interface TodayLineupResponse {
  /** ISO date for today (YYYY-MM-DD). */
  date: string;
  programs: TodayLineupEntry[];
  promos: TodayLineupEntry[];
  alerts: TodayLineupAlerts;
}
