/**
 * Preload Script - Exposes secure IPC methods to the renderer process.
 *
 * This file defines the bridgeApi that React components use to communicate
 * with the Main process. All methods return Promises.
 *
 * Security: Only specific channels are exposed. The renderer cannot
 * access arbitrary IPC channels or Node.js APIs.
 */
import { contextBridge, ipcRenderer } from "electron";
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
} from "../shared/types";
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

// Response type from IPC handlers
interface IpcResponse<T = unknown> {
  success: boolean;
  data?: T;
  error?: string;
}

/**
 * Airchain API exposed to the renderer process via window.bridgeApi
 */
const bridgeApi = {
  // ============================================
  // Profile Operations
  // ============================================

  /** Get all profiles */
  getProfiles: (): Promise<IpcResponse<IShowProfile[]>> => ipcRenderer.invoke("profiles:getAll"),

  /** Get only active profiles */
  getActiveProfiles: (): Promise<IpcResponse<IShowProfile[]>> =>
    ipcRenderer.invoke("profiles:getActive"),

  /** Get a single profile by ID */
  getProfileById: (id: number): Promise<IpcResponse<IShowProfile>> =>
    ipcRenderer.invoke("profiles:getById", id),

  /** Save (create or update) a profile */
  saveProfile: (profile: IShowProfile): Promise<IpcResponse<{ profileId: number }>> =>
    ipcRenderer.invoke("profiles:save", profile),

  /** Delete a profile */
  deleteProfile: (id: number): Promise<IpcResponse> => ipcRenderer.invoke("profiles:delete", id),

  /** Toggle profile active status */
  toggleProfileActive: (id: number): Promise<IpcResponse> =>
    ipcRenderer.invoke("profiles:toggleActive", id),

  /** Export all profiles to a JSON bundle (save dialog in main process) */
  exportProfiles: (): Promise<
    IpcResponse<{ cancelled: boolean; count: number; filePath: string | null }>
  > => ipcRenderer.invoke("profiles:exportAll"),

  /** Import profiles from a JSON bundle (open dialog in main process) */
  importProfiles: (): Promise<
    IpcResponse<{ cancelled: boolean; imported: number; skipped: string[]; errors: string[] }>
  > => ipcRenderer.invoke("profiles:importFromFile"),

  // ============================================
  // Job Operations
  // ============================================

  /** Get recent jobs across all profiles */
  getRecentJobs: (limit?: number): Promise<IpcResponse<IJob[]>> =>
    ipcRenderer.invoke("jobs:getRecent", limit),

  /** Get jobs for a specific profile */
  getJobsByProfile: (profileId: number): Promise<IpcResponse<IJob[]>> =>
    ipcRenderer.invoke("jobs:getByProfile", profileId),

  /** Get a single job by ID */
  getJobById: (id: number): Promise<IpcResponse<IJob>> => ipcRenderer.invoke("jobs:getById", id),

  /** Get jobs by status */
  getJobsByStatus: (status: JobStatus): Promise<IpcResponse<IJob[]>> =>
    ipcRenderer.invoke("jobs:getByStatus", status),

  /** Get jobs within a date range */
  getJobsByDateRange: (
    profileId: number,
    startDate: string,
    endDate: string
  ): Promise<IpcResponse<IJob[]>> =>
    ipcRenderer.invoke("jobs:getByDateRange", profileId, startDate, endDate),

  /** Get job statistics for invoicing */
  getJobStats: (
    profileId: number,
    startDate: string,
    endDate: string
  ): Promise<
    IpcResponse<{
      totalJobs: number;
      totalDuration: number;
      completed: number;
      failed: number;
    }>
  > => ipcRenderer.invoke("jobs:getStats", profileId, startDate, endDate),

  /** Prune jobs older than N days */
  pruneJobsOlderThanDays: (days: number): Promise<IpcResponse<{ deleted: number }>> =>
    ipcRenderer.invoke("jobs:pruneOlderThanDays", days),

  /** Export jobs to CSV */
  exportJobsCsv: (options: {
    filePath: string;
    lastNDays?: number;
    limit?: number;
  }): Promise<IpcResponse<{ rows: number }>> => ipcRenderer.invoke("jobs:exportCsv", options),

  /** Get timeline events for a job */
  getJobTimeline: (jobId: number): Promise<IpcResponse<{ job: IJob; events: Array<{ type: string; at: string; message: string; details?: Record<string, unknown> }> }>> =>
    ipcRenderer.invoke("jobs:getTimeline", jobId),

  // ── History page (read-only) ──────────────────────────────────────────
  /** Jobs from the last N days (default 30), newest first, with show names. */
  getHistoryJobs: (days?: number): Promise<IpcResponse<import("../shared/history").HistoryJob[]>> =>
    ipcRenderer.invoke("history:getJobs", days),
  /** Recent automated tag checks, newest first. */
  getHistoryTagReviews: (
    limit?: number
  ): Promise<IpcResponse<import("./database/repositories/tagReviewRepo").TagReviewListItem[]>> =>
    ipcRenderer.invoke("history:getTagReviews", limit),

  // ============================================
  // Dialog Operations
  // ============================================

  /** Open file picker (single file) */
  openFile: (options?: {
    title?: string;
    filters?: { name: string; extensions: string[] }[];
  }): Promise<IpcResponse<string | null>> => ipcRenderer.invoke("dialog:openFile", options),

  /** Open file picker (multiple files) */
  openFiles: (options?: {
    title?: string;
    filters?: { name: string; extensions: string[] }[];
  }): Promise<IpcResponse<string[]>> => ipcRenderer.invoke("dialog:openFiles", options),

  /** Open folder picker */
  openFolder: (options?: { title?: string }): Promise<IpcResponse<string | null>> =>
    ipcRenderer.invoke("dialog:openFolder", options),

  /** Open save dialog */
  saveFile: (options?: {
    title?: string;
    defaultPath?: string;
    filters?: { name: string; extensions: string[] }[];
  }): Promise<IpcResponse<string | null>> => ipcRenderer.invoke("dialog:saveFile", options),

  /** Show message box */
  showMessage: (options: {
    type?: "none" | "info" | "error" | "question" | "warning";
    title?: string;
    message: string;
    detail?: string;
    buttons?: string[];
  }): Promise<IpcResponse<number>> => ipcRenderer.invoke("dialog:showMessage", options),

  /** Read local audio file as base64 (bypassing Fetch API restrictions) */
  readAudioFile: (path: string): Promise<IpcResponse<{ data: string; mimeType: string }>> =>
    ipcRenderer.invoke("fs:readAudioFile", path),

  /**
   * Render a non-destructive FFmpeg preview mix of promo + tag at insertionSec.
   * Returns the mixed WAV as base64 (same shape as readAudioFile). The temp file
   * is created and deleted in main — nothing is written to the user's disk.
   */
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
  ): Promise<IpcResponse<{ data: string; mimeType: string }>> =>
    ipcRenderer.invoke("promo:previewMix", promoPath, tagPath, insertionSec, mixingConfig),

  /** Get a persistent setting value */
  getSetting: (key: string): Promise<IpcResponse<unknown>> =>
    ipcRenderer.invoke("settings:get", key),

  /** Set a persistent setting value */
  setSetting: (key: string, value: unknown): Promise<IpcResponse<void>> =>
    ipcRenderer.invoke("settings:set", key, value),

  /** List files in a local directory */
  listDirectory: (path: string): Promise<IpcResponse<string[]>> =>
    ipcRenderer.invoke("fs:listDirectory", path),

  // ============================================
  // Holding Directory
  // ============================================

  /** Get effective holding directory path and whether it is overridden */
  getHoldingDirectory: (): Promise<IpcResponse<{ path: string; isOverride: boolean }>> =>
    ipcRenderer.invoke("holding:getDirectory"),

  /** Open holding directory in system file explorer */
  openHoldingDirectory: (): Promise<IpcResponse> =>
    ipcRenderer.invoke("holding:openDirectory"),

  /** List holding directory files */
  listHoldingFiles: (): Promise<
    IpcResponse<Array<{ name: string; path: string; sizeBytes: number; mtimeMs: number }>>
  > => ipcRenderer.invoke("holding:listFiles"),

  /** Delete specific files from the holding directory (absolute paths) */
  deleteHoldingFiles: (
    filePaths: string[]
  ): Promise<IpcResponse<{ deleted: string[]; skipped: Array<{ path: string; reason: string }> }>> =>
    ipcRenderer.invoke("holding:deleteFiles", filePaths),

  /** Delete holding files older than N days */
  deleteHoldingFilesOlderThanDays: (
    days: number
  ): Promise<IpcResponse<{ deleted: string[]; skipped: Array<{ path: string; reason: string }> }>> =>
    ipcRenderer.invoke("holding:deleteOlderThanDays", days),

  /** Clean up orphaned database entries (calendar/jobs without corresponding holding files) */
  cleanupOrphanedEntries: (): Promise<
    IpcResponse<{ releaseQueueDeleted: number; jobsDeleted: number }>
  > => ipcRenderer.invoke("holding:cleanupOrphans"),

  // ============================================
  // Shell Operations
  // ============================================

  /** Show file/folder in system file explorer */
  showInFolder: (path: string): Promise<IpcResponse> =>
    ipcRenderer.invoke("shell:showInFolder", path),

  /** Open URL in default browser */
  openExternal: (url: string): Promise<IpcResponse> =>
    ipcRenderer.invoke("shell:openExternal", url),

  // ============================================
  // Engine Control
  // ============================================

  /** Get engine status */
  getEngineStatus: (): Promise<
    IpcResponse<{
      running: boolean;
      paused: boolean;
      activeWatchers: number;
      activePollers: number;
      pollingCount: number;
      queueLength: number;
      processingCount: number;
    }>
  > => ipcRenderer.invoke("engine:getStatus"),

  /** Pause the processing engine */
  pauseEngine: (): Promise<IpcResponse> => ipcRenderer.invoke("engine:pause"),

  /** Resume the processing engine */
  resumeEngine: (): Promise<IpcResponse> => ipcRenderer.invoke("engine:resume"),

  /** Reload a profile's watchers/pollers */
  reloadProfile: (profileId: number): Promise<IpcResponse> =>
    ipcRenderer.invoke("engine:reloadProfile", profileId),

  /** Manually trigger a folder scan */
  triggerScan: (profileId: number): Promise<IpcResponse> =>
    ipcRenderer.invoke("engine:triggerScan", profileId),

  /** Manually re-process the local promo folder for a profile */
  triggerPromoScan: (profileId: number): Promise<IpcResponse> =>
    ipcRenderer.invoke("engine:triggerPromoScan", profileId),

  /** Retry a failed/corrupted download: clears history + queue entry, then re-polls */
  retryDownload: (profileId: number, filename: string, releaseQueueId?: number): Promise<IpcResponse> =>
    ipcRenderer.invoke("engine:retryDownload", profileId, filename, releaseQueueId),

  /** Force re-download: clears download history then re-polls */
  forceRedownload: (profileId: number): Promise<IpcResponse> =>
    ipcRenderer.invoke("engine:forceRedownload", profileId),

  /** Clear promo download history only and re-poll */
  forceRedownloadPromos: (profileId: number): Promise<IpcResponse> =>
    ipcRenderer.invoke("engine:forceRedownloadPromos", profileId),

  /** Manually trigger an FTP poll */
  triggerPoll: (profileId: number): Promise<IpcResponse> =>
    ipcRenderer.invoke("engine:triggerPoll", profileId),

  /** Get recent engine activity events for the MissionControl activity ticker */
  getRecentActivity: (): Promise<IpcResponse<import("../shared/types").ActivityEvent[]>> =>
    ipcRenderer.invoke("engine:getRecentActivity"),

  /** Get per-profile activity snapshots for the MissionControl activity grid */
  getProfileActivityStatus: (): Promise<IpcResponse<import("../shared/types").ProfileActivityStatus[]>> =>
    ipcRenderer.invoke("engine:getProfileActivityStatus"),

  /** Auto-update status, manual check/install, and install-window settings */
  getUpdateStatus: (): Promise<IpcResponse<{
    state: "disabled" | "idle" | "checking" | "downloading" | "ready" | "error";
    currentVersion: string;
    availableVersion: string | null;
    lastCheckedAt: string | null;
    lastError: string | null;
    lastDecision: string | null;
    /** 0-100 while downloading, null otherwise. */
    downloadPercent: number | null;
    settings: { enabled: boolean; quietStartHour: number; quietEndHour: number };
  }>> => ipcRenderer.invoke("updates:getStatus"),

  checkForUpdatesNow: (): Promise<IpcResponse<unknown>> =>
    ipcRenderer.invoke("updates:checkNow"),

  installUpdateNow: (): Promise<IpcResponse<null>> =>
    ipcRenderer.invoke("updates:installNow"),

  setUpdateSettings: (patch: {
    enabled?: boolean;
    quietStartHour?: number;
    quietEndHour?: number;
  }): Promise<IpcResponse<{ enabled: boolean; quietStartHour: number; quietEndHour: number }>> =>
    ipcRenderer.invoke("updates:setSettings", patch),

  /** Unattended-operation settings: launch at login + keep the host awake */
  getStartupSettings: (): Promise<IpcResponse<{
    openAtLogin: boolean;
    preventSleep: boolean;
    /** What the OS actually reports, which can differ from the stored setting. */
    openAtLoginActive: boolean;
  }>> => ipcRenderer.invoke("startup:get"),

  setStartupSetting: (
    key: "openAtLogin" | "preventSleep",
    enabled: boolean
  ): Promise<IpcResponse<{
    openAtLogin: boolean;
    preventSleep: boolean;
    openAtLoginActive: boolean;
  }>> => ipcRenderer.invoke("startup:set", key, enabled),

  /** Diagnose calendar/day mismatch for a profile (folder contents vs history vs release_queue) */
  diagnoseDayProfile: (
    profileId: number,
    dateStr: string
  ): Promise<IpcResponse<{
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
      jobRowCount: number;
      jobStatuses: string[];
      lastJobError: string | null;
    }>;
  }>> => ipcRenderer.invoke("engine:diagnoseDayProfile", profileId, dateStr),

  // ============================================
  // Reports & Log Parsing
  // ============================================

  /** Import automation system logs from a directory */
  importLogs: (logDir: string, parserType: string): Promise<IpcResponse<ImportResult>> =>
    ipcRenderer.invoke("reports:importLogs", logDir, parserType),

  /** Get current log import status */
  getImportStatus: (): Promise<IpcResponse<ImportStatus>> =>
    ipcRenderer.invoke("reports:getImportStatus"),

  /** Query air log entries for a profile and date range */
  queryByProfile: (
    profileId: number,
    startDate: string,
    endDate: string
  ): Promise<IpcResponse<AirLogEntry[]>> =>
    ipcRenderer.invoke("reports:queryByProfile", profileId, startDate, endDate),

  /** Generate report preview (summary stats, no file created) */
  generateReportPreview: (
    reportType: string,
    profileId: number | null,
    startDate: string,
    endDate: string,
    billing?: BillingConfig
  ): Promise<IpcResponse<ReportSummary>> =>
    ipcRenderer.invoke("reports:generatePreview", reportType, profileId, startDate, endDate, billing),

  /** Generate a report (creates file on disk) */
  generateReport: (
    reportType: string,
    profileId: number | null,
    startDate: string,
    endDate: string,
    billing?: BillingConfig
  ): Promise<IpcResponse<ReportResult>> =>
    ipcRenderer.invoke("reports:generate", reportType, profileId, startDate, endDate, billing),

  /** Get report generation history */
  getReportHistory: (): Promise<IpcResponse<IReport[]>> =>
    ipcRenderer.invoke("reports:getHistory"),

  // ============================================
  // FTP/SFTP Browser Operations
  // ============================================

  /** Test FTP/SFTP connection */
  ftpTestConnection: (config: FtpConnectionConfig): Promise<FtpTestResult> =>
    ipcRenderer.invoke("ftp:testConnection", config),

  /** List files in remote directory */
  ftpList: (config: FtpConnectionConfig, remotePath: string): Promise<FtpBrowseResult> =>
    ipcRenderer.invoke("ftp:list", config, remotePath),

  /** Download file from remote server */
  ftpDownload: (
    config: FtpConnectionConfig,
    remotePath: string,
    localPath: string
  ): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke("ftp:download", config, remotePath, localPath),

  /** Disconnect from server */
  ftpDisconnect: (config: FtpConnectionConfig): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke("ftp:disconnect", config),

  // ============================================
  // Pattern Recognition Operations
  // ============================================

  /** Get available date tokens */
  patternGetTokens: (): Promise<DateToken[]> => ipcRenderer.invoke("pattern:getTokens"),

  /** Get preset patterns */
  patternGetPresets: (): Promise<PatternTemplate[]> => ipcRenderer.invoke("pattern:getPresets"),

  /** Test pattern against single filename */
  patternTest: (pattern: string, filename: string): Promise<PatternMatch> =>
    ipcRenderer.invoke("pattern:test", pattern, filename),

  /** Test pattern against multiple filenames */
  patternTestBatch: (pattern: string, filenames: string[]): Promise<PatternMatch[]> =>
    ipcRenderer.invoke("pattern:testBatch", pattern, filenames),

  /** Auto-detect pattern from filenames */
  patternDetect: (filenames: string[]): Promise<PatternDetectionResult> =>
    ipcRenderer.invoke("pattern:detect", filenames),

  /** Auto-detect pattern from filenames using intelligent analyzer */
  patternDetectIntelligent: (filenames: string[]): Promise<IpcResponse<PatternDetectionResult>> =>
    ipcRenderer.invoke("pattern:detectIntelligent", filenames),

  /** Validate regex pattern */
  patternValidate: (pattern: string): Promise<{ valid: boolean; error?: string }> =>
    ipcRenderer.invoke("pattern:validate", pattern),

  // ============================================
  // Metadata Operations
  // ============================================

  /** Get metadata presets */
  metadataGetPresets: (): Promise<MetadataPreset[]> => ipcRenderer.invoke("metadata:getPresets"),

  /** Apply metadata preset to filename */
  metadataApplyPreset: (
    preset: MetadataPreset,
    filename: string
  ): Promise<Record<string, string> | null> =>
    ipcRenderer.invoke("metadata:applyPreset", preset, filename),

  /** Test metadata parser with custom config */
  metadataTestParser: (
    parserRegex: string,
    filename: string,
    map: { title: string; artist: string; cutId: string },
    cart: { categoryId: string; outcue: string; startDate?: string; endDate?: string }
  ): Promise<Record<string, string> | null> =>
    ipcRenderer.invoke("metadata:testParser", parserRegex, filename, map, cart),

  // ============================================
  // Calendar Operations
  // ============================================

  /** Get calendar data for date range */
  getCalendarData: (
    profileId?: number,
    startDate?: string,
    endDate?: string
  ): Promise<IpcResponse<any[]>> =>
    ipcRenderer.invoke("calendar:getData", profileId, startDate, endDate),

  /** Get calendar summary statistics */
  getCalendarSummary: (
    profileId?: number,
    startDate?: string,
    endDate?: string
  ): Promise<IpcResponse<any>> =>
    ipcRenderer.invoke("calendar:getSummary", profileId, startDate, endDate),

  /** Confirm a program */
  confirmProgram: (programId: number): Promise<IpcResponse<void>> =>
    ipcRenderer.invoke("calendar:confirmProgram", programId),

  /** Get programs for specific date */
  getProgramsForDate: (
    date: string,
    profileId?: number
  ): Promise<IpcResponse<any[]>> =>
    ipcRenderer.invoke("calendar:getProgramsForDate", date, profileId),

  // ============================================
  // Email Notification Operations
  // ============================================

  /** Get email configuration */
  getEmailConfig: (): Promise<IpcResponse<EmailConfig>> =>
    ipcRenderer.invoke("email:getConfig"),

  /** Save email configuration */
  saveEmailConfig: (config: EmailConfig): Promise<IpcResponse> =>
    ipcRenderer.invoke("email:saveConfig", config),

  /** Test SMTP connection */
  testEmailConnection: (smtpConfig?: SmtpConfig): Promise<EmailTestResult> =>
    ipcRenderer.invoke("email:testConnection", smtpConfig),

  /** Send test email */
  sendTestEmail: (recipient: string): Promise<EmailTestResult> =>
    ipcRenderer.invoke("email:sendTestEmail", recipient),

  // ============================================
  // To-Do / Action Items
  // ============================================

  /** Get all promo items needing user action (both verification + manual sections). */
  getPromoWorkItems: (): Promise<IpcResponse<any[]>> =>
    ipcRenderer.invoke("todo:getPromoWorkItems"),

  /** Approve an auto-tagged promo awaiting verification. */
  approvePromo: (releaseQueueId: number): Promise<IpcResponse> =>
    ipcRenderer.invoke("todo:approvePromo", releaseQueueId),

  /** Reject an auto-tagged promo — reverts to original and sends to manual section. */
  rejectPromo: (releaseQueueId: number): Promise<IpcResponse<{ originalMissing?: boolean }>> =>
    ipcRenderer.invoke("todo:rejectPromo", releaseQueueId),

  /** Take one unreleased promo out of the process and delete its held copies. */
  removePromo: (
    releaseQueueId: number
  ): Promise<IpcResponse<{ filename: string; filesLeft: string[] }>> =>
    ipcRenderer.invoke("todo:removePromo", releaseQueueId),

  /** Run one waiting promo again from its source file. */
  restartPromo: (
    releaseQueueId: number
  ): Promise<IpcResponse<{ from: "folder" | "server"; filename: string }>> =>
    ipcRenderer.invoke("engine:restartPromo", releaseQueueId),

  /** Hide the auto-approve recommendation for a profile until its streak grows */
  /** Approve a show's waiting promos that the automatic check did not flag. */
  approveWaitingPromos: (
    profileId: number
  ): Promise<IpcResponse<{ approved: number; leftFlagged: number }>> =>
    ipcRenderer.invoke("todo:approveWaitingPromos", profileId),
  dismissAutoApproveRecommendation: (profileId: number): Promise<IpcResponse> =>
    ipcRenderer.invoke("todo:dismissAutoApproveRecommendation", profileId),

  /** List stranded holding files (no active queue row), with profile attribution */
  getHoldingOrphans: (): Promise<
    IpcResponse<
      Array<{
        filename: string;
        filePath: string;
        sizeBytes: number;
        mtimeMs: number;
        matchedProfileId: number | null;
        matchedProfileName: string | null;
        parsedAirdate: string | null;
        isPromoFile: boolean;
      }>
    >
  > => ipcRenderer.invoke("todo:getHoldingOrphans"),

  /** Re-queue a stranded holding file under its matching profile */
  requeueOrphan: (
    filePath: string
  ): Promise<IpcResponse<{ rowId: number; profileName: string; airdate: string | null }>> =>
    ipcRenderer.invoke("todo:requeueOrphan", filePath),

  /** Mark a manual-pending promo as ready to release (scheduler will pick up). */
  markManualReady: (releaseQueueId: number): Promise<IpcResponse> =>
    ipcRenderer.invoke("todo:markManualReady", releaseQueueId),

  /** Mix the profile's tag into this row's file at cueSec, then approve. */
  applyManualTagAndApprove: (
    releaseQueueId: number,
    cueSec: number
  ): Promise<IpcResponse<{ mixedPath: string }>> =>
    ipcRenderer.invoke("todo:applyManualTagAndApprove", releaseQueueId, cueSec),

  /** Get today's lineup for MissionControl's TodayHalf card. */
  getTodayLineup: (): Promise<IpcResponse<import("../shared/types").TodayLineupResponse>> =>
    ipcRenderer.invoke("todo:getTodayLineup"),

  // ============================================
  // Music Library (PRO compliance metadata)
  // ============================================

  /** List music tracks (paged). */
  musicLibraryListTracks: (
    limit?: number,
    offset?: number
  ): Promise<IpcResponse<MusicTrack[]>> =>
    ipcRenderer.invoke("musicLibrary:listTracks", limit, offset),

  /** Total number of cataloged tracks. */
  musicLibraryCountTracks: (): Promise<IpcResponse<number>> =>
    ipcRenderer.invoke("musicLibrary:countTracks"),

  /** Look up a single track by cart ID. */
  musicLibraryGetTrack: (cartId: string): Promise<IpcResponse<MusicTrack | null>> =>
    ipcRenderer.invoke("musicLibrary:getTrack", cartId),

  /** Wipe the entire track catalog (used by "re-import from scratch"). */
  musicLibraryDeleteAllTracks: (): Promise<IpcResponse<number>> =>
    ipcRenderer.invoke("musicLibrary:deleteAllTracks"),

  /** Phase 1: parse a CSV and return headers + suggested column mapping. */
  musicLibraryInspectCsv: (filePath: string): Promise<IpcResponse<MusicCsvInspection>> =>
    ipcRenderer.invoke("musicLibrary:inspectCsv", filePath),

  /** Phase 2: apply the confirmed mapping and bulk-upsert tracks. */
  musicLibraryImportCsv: (
    request: MusicImportRequest
  ): Promise<IpcResponse<MusicImportResult>> =>
    ipcRenderer.invoke("musicLibrary:importCsv", request),

  /** List saved import mappings (built-in presets + user-saved). */
  musicLibraryListMappings: (): Promise<IpcResponse<MusicImportMapping[]>> =>
    ipcRenderer.invoke("musicLibrary:listMappings"),

  /** Delete a saved import mapping. */
  musicLibraryDeleteMapping: (id: number): Promise<IpcResponse<boolean>> =>
    ipcRenderer.invoke("musicLibrary:deleteMapping", id),

  // ============================================
  // Weather (Weather Forecast Recorder)
  // ============================================

  /** Page bootstrap: days, blocks, script, statuses, settings in one call.
   *  `date` (YYYY-MM-DD) selects a day in the strip; today by default. */
  weatherGetPage: (daypartKey?: WeatherDaypartKey, date?: string): Promise<IpcResponse<WeatherPageData>> =>
    ipcRenderer.invoke("weather:getPage", daypartKey, date),

  /** Current-daypart delivery status ONLY — no forecast fetch (To-Do card) */
  weatherGetStatus: (): Promise<IpcResponse<WeatherDaypartStatus>> =>
    ipcRenderer.invoke("weather:getStatus"),

  /** Force re-fetch of the NWS forecast */
  weatherRefreshForecast: (): Promise<IpcResponse<{ fetchedAt: string }>> =>
    ipcRenderer.invoke("weather:refreshForecast"),

  /** Persist a raw recording take; returns { takePath } */
  weatherSaveTake: (base64: string, mimeType: string): Promise<IpcResponse<{ takePath: string }>> =>
    ipcRenderer.invoke("weather:saveTake", base64, mimeType),

  /** Render a take through the real FFmpeg chain for in-editor preview */
  weatherPreviewProcess: (
    wavBase64: string,
    preset: WeatherSettings["preset"]
  ): Promise<IpcResponse<{ wavBase64: string; durationSeconds: number }>> =>
    ipcRenderer.invoke("weather:previewProcess", wavBase64, preset),

  /** Process + tag + deliver + log */
  weatherFinalize: (request: WeatherFinalizeRequest): Promise<IpcResponse<WeatherFinalizeResult>> =>
    ipcRenderer.invoke("weather:finalize", request),

  weatherGetSettings: (): Promise<IpcResponse<WeatherSettings>> =>
    ipcRenderer.invoke("weather:getSettings"),
  weatherSaveSettings: (settings: WeatherSettings): Promise<IpcResponse> =>
    ipcRenderer.invoke("weather:saveSettings", settings),
  weatherResolveGridpoint: (lat: number, lon: number): Promise<IpcResponse<string>> =>
    ipcRenderer.invoke("weather:resolveGridpoint", lat, lon),
  weatherResolveCounty: (lat: number, lon: number): Promise<IpcResponse<AlertCounty>> =>
    ipcRenderer.invoke("weather:resolveCounty", lat, lon),
  weatherCountyGeometry: (
    zoneId: string
  ): Promise<IpcResponse<{ type: string; coordinates: unknown }>> =>
    ipcRenderer.invoke("weather:countyGeometry", zoneId),
};

// Expose the API to the renderer
contextBridge.exposeInMainWorld("bridgeApi", bridgeApi);

// Export type for renderer TypeScript
export type BridgeApi = typeof bridgeApi;
