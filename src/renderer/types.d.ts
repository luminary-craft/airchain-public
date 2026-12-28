/**
 * Type declarations for the renderer process.
 * Defines the bridgeApi exposed by the preload script.
 */
import type {
  IShowProfile,
  IJob,
  JobStatus,
  FtpConnectionConfig,
  FtpBrowseResult,
  FtpTestResult,
  DateToken,
  PatternTemplate,
  PatternMatch,
  PatternDetectionResult,
  MetadataPreset,
  EmailConfig,
  SmtpConfig,
  EmailTestResult,
  ActivityEvent,
  ProfileActivityStatus,
  TodayLineupResponse,
} from "../shared/types";

import type { CalendarDay, CalendarProgram } from "../main/services/calendarService";
import type {
  AirLogEntry,
  BillingConfig,
  ImportResult,
  ImportStatus,
  ReportResult,
  ReportSummary,
  IReport,
} from "../shared/reportTypes";
import type {
  MusicTrack,
  MusicImportMapping,
  MusicImportResult,
  MusicCsvInspection,
  MusicImportRequest,
} from "../shared/musicLibraryTypes";
import type {
  WeatherPageData,
  WeatherFinalizeRequest,
  WeatherFinalizeResult,
  WeatherSettings,
  WeatherDaypartKey,
  WeatherDaypartStatus,
  AlertCounty,
} from "../shared/weatherTypes";

interface IpcResponse<T = unknown> {
  success: boolean;
  data?: T;
  error?: string;
}

interface BridgeApi {
  // Profile Operations
  getProfiles: () => Promise<IpcResponse<IShowProfile[]>>;
  getActiveProfiles: () => Promise<IpcResponse<IShowProfile[]>>;
  getProfileById: (id: number) => Promise<IpcResponse<IShowProfile>>;
  saveProfile: (profile: IShowProfile) => Promise<IpcResponse<{ profileId: number }>>;
  deleteProfile: (id: number) => Promise<IpcResponse>;
  toggleProfileActive: (id: number) => Promise<IpcResponse>;
  exportProfiles: () => Promise<
    IpcResponse<{ cancelled: boolean; count: number; filePath: string | null }>
  >;
  importProfiles: () => Promise<
    IpcResponse<{ cancelled: boolean; imported: number; skipped: string[]; errors: string[] }>
  >;

  // Job Operations
  getRecentJobs: (limit?: number) => Promise<IpcResponse<IJob[]>>;
  getJobsByProfile: (profileId: number) => Promise<IpcResponse<IJob[]>>;
  getJobById: (id: number) => Promise<IpcResponse<IJob>>;
  getJobsByStatus: (status: JobStatus) => Promise<IpcResponse<IJob[]>>;
  getJobsByDateRange: (
    profileId: number,
    startDate: string,
    endDate: string
  ) => Promise<IpcResponse<IJob[]>>;
  getJobStats: (
    profileId: number,
    startDate: string,
    endDate: string
  ) => Promise<{
    success: boolean;
    data?: {
      totalJobs: number;
      totalDuration: number;
      completed: number;
      failed: number;
    };
    error?: string;
  }>;
  pruneJobsOlderThanDays: (days: number) => Promise<{ success: boolean; data?: { deleted: number }; error?: string }>;
  exportJobsCsv: (options: {
    filePath: string;
    lastNDays?: number;
    limit?: number;
  }) => Promise<{ success: boolean; data?: { rows: number }; error?: string }>;
  /** History page: jobs from the last N days (default 30), newest first. */
  getHistoryJobs: (days?: number) => Promise<IpcResponse<import("../shared/history").HistoryJob[]>>;
  /** History page: recent automated tag checks, newest first. */
  getHistoryTagReviews: (
    limit?: number
  ) => Promise<IpcResponse<import("../main/database/repositories/tagReviewRepo").TagReviewListItem[]>>;
  getJobTimeline: (jobId: number) => Promise<{
    success: boolean;
    data?: {
      job: IJob;
      events: Array<{ type: string; at: string; message: string; details?: Record<string, unknown> }>;
    };
    error?: string;
  }>;

  // Dialog Operations
  openFile: (options?: {
    title?: string;
    filters?: { name: string; extensions: string[] }[];
  }) => Promise<IpcResponse<string | null>>;
  openFiles: (options?: {
    title?: string;
    filters?: { name: string; extensions: string[] }[];
  }) => Promise<IpcResponse<string[]>>;
  openFolder: (options?: { title?: string }) => Promise<IpcResponse<string | null>>;
  saveFile: (options?: {
    title?: string;
    defaultPath?: string;
    filters?: { name: string; extensions: string[] }[];
  }) => Promise<IpcResponse<string | null>>;
  showMessage: (options: {
    type?: "none" | "info" | "error" | "question" | "warning";
    title?: string;
    message: string;
    detail?: string;
    buttons?: string[];
  }) => Promise<IpcResponse<number>>;

  // Read Audio File
  readAudioFile: (path: string) => Promise<IpcResponse<{ data: string; mimeType: string }>>;

  // Non-destructive preview mix (promo + tag rendered to temp WAV, returned as base64)
  previewPromoMix: (
    promoPath: string,
    tagPath: string,
    insertionSec: number,
    mixingConfig: {
      duckLevelDb: number;
      duckAttackMs: number;
      duckReleaseMs: number;
      tagGainDb: number;
    }
  ) => Promise<IpcResponse<{ data: string; mimeType: string }>>;

  // Settings Storage (persisted to file)
  getSetting: (key: string) => Promise<IpcResponse<unknown>>;
  setSetting: (key: string, value: unknown) => Promise<IpcResponse<void>>;

  // Shell Operations
  showInFolder: (path: string) => Promise<IpcResponse>;
  openExternal: (url: string) => Promise<IpcResponse>;

  // List Files
  listDirectory: (path: string) => Promise<IpcResponse<string[]>>;

  // Holding Directory
  getHoldingDirectory: () => Promise<IpcResponse<{ path: string; isOverride: boolean }>>;
  openHoldingDirectory: () => Promise<IpcResponse>;
  listHoldingFiles: () => Promise<
    IpcResponse<Array<{ name: string; path: string; sizeBytes: number; mtimeMs: number }>>
  >;
  deleteHoldingFiles: (
    filePaths: string[]
  ) => Promise<IpcResponse<{ deleted: string[]; skipped: Array<{ path: string; reason: string }> }>>;
  deleteHoldingFilesOlderThanDays: (
    days: number
  ) => Promise<IpcResponse<{ deleted: string[]; skipped: Array<{ path: string; reason: string }> }>>;
  cleanupOrphanedEntries: () => Promise<
    IpcResponse<{ releaseQueueDeleted: number; jobsDeleted: number }>
  >;

  // Engine Control
  getEngineStatus: () => Promise<IpcResponse<{
    running: boolean;
    paused: boolean;
    activeWatchers: number;
    activePollers: number;
    pollingCount: number;
    queueLength: number;
    processingCount: number;
  }>>;
  pauseEngine: () => Promise<IpcResponse>;
  resumeEngine: () => Promise<IpcResponse>;
  reloadProfile: (profileId: number) => Promise<IpcResponse>;
  triggerScan: (profileId: number) => Promise<IpcResponse>;
  triggerPromoScan: (profileId: number) => Promise<IpcResponse>;
  triggerPoll: (profileId: number) => Promise<IpcResponse>;
  forceRedownload: (profileId: number) => Promise<IpcResponse>;
  forceRedownloadPromos: (profileId: number) => Promise<IpcResponse>;
  retryDownload: (profileId: number, filename: string, releaseQueueId?: number) => Promise<IpcResponse>;
  /** Auto-update status, manual check/install, and install-window settings */
  getUpdateStatus: () => Promise<IpcResponse<{
    state: "disabled" | "idle" | "checking" | "downloading" | "ready" | "error";
    currentVersion: string;
    availableVersion: string | null;
    lastCheckedAt: string | null;
    lastError: string | null;
    lastDecision: string | null;
    /** 0-100 while downloading, null otherwise. */
    downloadPercent: number | null;
    /** Megabytes of the new installer assembled so far; null when unknown. */
    downloadedMb: number | null;
    /** Full size of the new installer in megabytes; null when unknown. */
    totalMb: number | null;
    settings: { enabled: boolean; quietStartHour: number; quietEndHour: number };
  }>>;
  checkForUpdatesNow: () => Promise<IpcResponse<unknown>>;
  installUpdateNow: () => Promise<IpcResponse<null>>;
  setUpdateSettings: (patch: {
    enabled?: boolean;
    quietStartHour?: number;
    quietEndHour?: number;
  }) => Promise<IpcResponse<{ enabled: boolean; quietStartHour: number; quietEndHour: number }>>;

  /** Unattended-operation settings: launch at login + keep the host awake */
  getStartupSettings: () => Promise<IpcResponse<{
    openAtLogin: boolean;
    preventSleep: boolean;
    /** What the OS actually reports, which can differ from the stored setting. */
    openAtLoginActive: boolean;
  }>>;
  setStartupSetting: (
    key: "openAtLogin" | "preventSleep",
    enabled: boolean
  ) => Promise<IpcResponse<{
    openAtLogin: boolean;
    preventSleep: boolean;
    openAtLoginActive: boolean;
  }>>;
  diagnoseDayProfile: (
    profileId: number,
    dateStr: string
  ) => Promise<IpcResponse<{
    profileName: string;
    sourceType: string;
    selectedDate: string;
    folder: {
      path: string | null;
      exists: boolean;
      pattern: string;
      matchingFiles: Array<{
        filename: string;
        parsedAirdate: string | null;
        matchesDate: boolean;
        mtime: string;
      }>;
    };
    downloadHistoryCount: number;
    downloadHistorySample: Array<{
      remote_filename: string;
      remote_mtime: string;
      source_type: string;
      downloaded_at: string;
    }>;
    /** Downloads whose filename airdate is the selected day (not their download date). */
    downloadHistoryForDay: Array<{
      remote_filename: string;
      remote_mtime: string;
      source_type: string;
      downloaded_at: string;
    }>;
    releaseQueueCount: number;
    releaseQueueSample: Array<{
      id: number;
      file_path: string;
      parsed_airdate: string | null;
      release_time: string;
      status: string;
      created_at: string;
      released_at: string | null;
      is_promo: number;
    }>;
    releaseQueueForDay: Array<{
      id: number;
      file_path: string;
      parsed_airdate: string | null;
      release_time: string;
      status: string;
      created_at: string;
      released_at: string | null;
      is_promo: number;
    }>;
    jobsCount: number;
    jobsSample: Array<{
      id: number;
      filename: string;
      duration_seconds: number | null;
      status: string;
      error_message: string | null;
      timestamp: string;
    }>;
    correlation: Array<{
      filename: string;
      parsedAirdate: string | null;
      matchesSelectedDate: boolean;
      inDownloadHistory: boolean;
      releaseQueueRowCount: number;
      releaseQueueStatuses: string[];
      releaseQueueMatchedByAirdate?: boolean;
      jobRowCount: number;
      jobStatuses: string[];
      lastJobError: string | null;
    }>;
  }>>;

  // Mission Control: activity ticker and per-profile activity grid
  getRecentActivity: () => Promise<IpcResponse<ActivityEvent[]>>;
  getProfileActivityStatus: () => Promise<IpcResponse<ProfileActivityStatus[]>>;

  // Calendar
  // NOTE: Calendar handlers are optional in some dev contexts (older builds), so we keep
  // these optional to avoid hard crashes in the renderer.
  getCalendarData?: (
    profileId?: number,
    startDate?: string,
    endDate?: string
  ) => Promise<IpcResponse<CalendarDay[]>>;
  getCalendarSummary?: (
    profileId?: number,
    startDate?: string,
    endDate?: string
  ) => Promise<
    IpcResponse<{
      expected: number;
      processed: number;
      missing: number;
      upcoming: number;
    }>
  >;
  confirmProgram?: (programId: number) => Promise<IpcResponse<{ success: boolean }>>;
  getProgramsForDate?: (date: string, profileId?: number) => Promise<IpcResponse<CalendarProgram[]>>;

  // Reports & Log Parsing
  importLogs: (logDir: string, parserType: string) => Promise<IpcResponse<ImportResult>>;
  getImportStatus: () => Promise<IpcResponse<ImportStatus>>;
  queryByProfile: (
    profileId: number,
    startDate: string,
    endDate: string
  ) => Promise<IpcResponse<AirLogEntry[]>>;
  generateReportPreview: (
    reportType: string,
    profileId: number | null,
    startDate: string,
    endDate: string,
    billing?: BillingConfig
  ) => Promise<IpcResponse<ReportSummary>>;
  generateReport: (
    reportType: string,
    profileId: number | null,
    startDate: string,
    endDate: string,
    billing?: BillingConfig
  ) => Promise<IpcResponse<ReportResult>>;
  getReportHistory: () => Promise<IpcResponse<IReport[]>>;

  // FTP/SFTP Browser Operations
  ftpTestConnection: (config: FtpConnectionConfig) => Promise<FtpTestResult>;
  ftpList: (config: FtpConnectionConfig, remotePath: string) => Promise<FtpBrowseResult>;
  ftpDownload: (
    config: FtpConnectionConfig,
    remotePath: string,
    localPath: string
  ) => Promise<{ success: boolean; error?: string }>;
  ftpDisconnect: (config: FtpConnectionConfig) => Promise<{ success: boolean; error?: string }>;

  // Pattern Recognition Operations
  patternGetTokens: () => Promise<DateToken[]>;
  patternGetPresets: () => Promise<PatternTemplate[]>;
  patternTest: (pattern: string, filename: string) => Promise<PatternMatch>;
  patternTestBatch: (pattern: string, filenames: string[]) => Promise<PatternMatch[]>;
  patternDetect: (filenames: string[]) => Promise<PatternDetectionResult>;
  patternDetectIntelligent: (filenames: string[]) => Promise<IpcResponse<PatternDetectionResult>>;
  patternValidate: (pattern: string) => Promise<{ valid: boolean; error?: string }>;

  // Metadata Operations
  metadataGetPresets: () => Promise<MetadataPreset[]>;
  metadataApplyPreset: (
    preset: MetadataPreset,
    filename: string
  ) => Promise<Record<string, string> | null>;
  metadataTestParser: (
    parserRegex: string,
    filename: string,
    map: { title: string; artist: string; cutId: string },
    cart: { categoryId: string; outcue: string; startDate?: string; endDate?: string }
  ) => Promise<Record<string, string> | null>;

  // Email Notification Operations
  getEmailConfig: () => Promise<IpcResponse<EmailConfig>>;
  saveEmailConfig: (config: EmailConfig) => Promise<IpcResponse>;
  testEmailConnection: (smtpConfig?: SmtpConfig) => Promise<EmailTestResult>;
  sendTestEmail: (recipient: string) => Promise<EmailTestResult>;

  // To-Do / Action Items
  getPromoWorkItems: () => Promise<IpcResponse<Array<{
    releaseQueueId: number;
    profileId: number;
    profileName: string;
    section: "manual" | "verification";
    filename: string;
    filePath: string;
    taggedFilePath: string | null;
    originalFilePath: string | null;
    airdate: string | null;
    releaseTime: string;
    taggingState: string;
    verifiedStreak?: number;
    recommendAutoApprove?: boolean;
    reviewFlags?: string[];
  }>>>;
  approvePromo: (releaseQueueId: number) => Promise<IpcResponse>;
  /** On failure, originalMissing says the untagged copy is gone (offer Remove). */
  rejectPromo: (releaseQueueId: number) => Promise<IpcResponse<{ originalMissing?: boolean }>>;
  /** Take one unreleased promo out of the process and delete its held copies. */
  removePromo: (releaseQueueId: number) => Promise<IpcResponse<{ filename: string; filesLeft: string[] }>>;
  /** Run one waiting promo again from its source file. */
  restartPromo: (
    releaseQueueId: number
  ) => Promise<IpcResponse<{ from: "folder" | "server"; filename: string }>>;
  /** Approve a show's waiting promos that the automatic check did not flag. */
  approveWaitingPromos: (
    profileId: number
  ) => Promise<IpcResponse<{ approved: number; leftFlagged: number }>>;
  dismissAutoApproveRecommendation: (profileId: number) => Promise<IpcResponse>;
  getHoldingOrphans: () => Promise<IpcResponse<Array<{
    filename: string;
    filePath: string;
    sizeBytes: number;
    mtimeMs: number;
    matchedProfileId: number | null;
    matchedProfileName: string | null;
    parsedAirdate: string | null;
    isPromoFile: boolean;
  }>>>;
  requeueOrphan: (filePath: string) => Promise<
    IpcResponse<{ rowId: number; profileName: string; airdate: string | null }>
  >;
  markManualReady: (releaseQueueId: number) => Promise<IpcResponse>;
  applyManualTagAndApprove: (
    releaseQueueId: number,
    cueSec: number
  ) => Promise<IpcResponse<{ mixedPath: string }>>;

  /** Get today's lineup for MissionControl's TodayHalf card. */
  getTodayLineup: () => Promise<IpcResponse<TodayLineupResponse>>;

  // Music Library (PRO compliance metadata)
  musicLibraryListTracks: (
    limit?: number,
    offset?: number
  ) => Promise<IpcResponse<MusicTrack[]>>;
  musicLibraryCountTracks: () => Promise<IpcResponse<number>>;
  musicLibraryGetTrack: (cartId: string) => Promise<IpcResponse<MusicTrack | null>>;
  musicLibraryDeleteAllTracks: () => Promise<IpcResponse<number>>;
  musicLibraryInspectCsv: (filePath: string) => Promise<IpcResponse<MusicCsvInspection>>;
  musicLibraryImportCsv: (
    request: MusicImportRequest
  ) => Promise<IpcResponse<MusicImportResult>>;
  musicLibraryListMappings: () => Promise<IpcResponse<MusicImportMapping[]>>;
  musicLibraryDeleteMapping: (id: number) => Promise<IpcResponse<boolean>>;

  // Weather (Weather Forecast Recorder)
  weatherGetPage: (daypartKey?: WeatherDaypartKey, date?: string) => Promise<IpcResponse<WeatherPageData>>;
  weatherGetStatus: () => Promise<IpcResponse<WeatherDaypartStatus>>;
  weatherRefreshForecast: () => Promise<IpcResponse<{ fetchedAt: string }>>;
  weatherSaveTake: (base64: string, mimeType: string) => Promise<IpcResponse<{ takePath: string }>>;
  weatherPreviewProcess: (
    wavBase64: string,
    preset: WeatherSettings["preset"]
  ) => Promise<IpcResponse<{ wavBase64: string; durationSeconds: number }>>;
  weatherFinalize: (request: WeatherFinalizeRequest) => Promise<IpcResponse<WeatherFinalizeResult>>;
  weatherGetSettings: () => Promise<IpcResponse<WeatherSettings>>;
  weatherSaveSettings: (settings: WeatherSettings) => Promise<IpcResponse>;
  weatherResolveGridpoint: (lat: number, lon: number) => Promise<IpcResponse<string>>;
  weatherResolveCounty: (lat: number, lon: number) => Promise<IpcResponse<AlertCounty>>;
  weatherCountyGeometry: (
    zoneId: string
  ) => Promise<IpcResponse<{ type: string; coordinates: unknown }>>;
}

declare global {
  interface Window {
    bridgeApi: BridgeApi;
  }
}

export { };
