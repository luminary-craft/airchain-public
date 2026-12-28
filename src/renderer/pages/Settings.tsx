/**
 * Settings Page - Application settings for holding directory, auto-export, and email notifications.
 */
import React, { useEffect, useMemo, useState } from "react";
import { Card, Button, Input, Checkbox, Toggle } from "../components";
import { Header } from "../components/layout/Header";
import { getStatusPollInterval } from "../utils/updatePolling";
import type { EmailConfig } from "../../shared/types";

interface SettingsProps {
  onNavigate: (path: string) => void;
}

export const Settings: React.FC<SettingsProps> = ({ onNavigate }) => {
  // Holding Directory State
  const [holdingDir, setHoldingDir] = useState<string>("");
  const [holdingDirIsOverride, setHoldingDirIsOverride] = useState<boolean>(false);
  const [holdingFiles, setHoldingFiles] = useState<
    Array<{ name: string; path: string; sizeBytes: number; mtimeMs: number }>
  >([]);
  const [holdingSelected, setHoldingSelected] = useState<Record<string, boolean>>({});
  const [holdingLoading, setHoldingLoading] = useState(false);
  const [holdingDeleteOlderDays, setHoldingDeleteOlderDays] = useState<string>("30");

  // Job Retention State
  const [retentionDaysInput, setRetentionDaysInput] = useState<string>("30");
  const [savingRetention, setSavingRetention] = useState(false);
  const [pruning, setPruning] = useState(false);

  // Auto-Export State
  const [autoExportEnabled, setAutoExportEnabled] = useState(false);
  const [autoExportDir, setAutoExportDir] = useState<string>("");
  const [autoExportTime, setAutoExportTime] = useState<string>("02:00");
  const [autoExportLastDays, setAutoExportLastDays] = useState<string>("1");
  const [savingAutoExport, setSavingAutoExport] = useState(false);

  // Backup & Migration State
  const [exportingProfiles, setExportingProfiles] = useState(false);
  const [importingProfiles, setImportingProfiles] = useState(false);

  // Unattended Operation State.
  // openAtLoginActive is what the OS reports; it can disagree with the stored
  // setting if the registry entry was removed by policy or another tool.
  const [openAtLogin, setOpenAtLogin] = useState(false);
  const [preventSleep, setPreventSleep] = useState(false);
  const [openAtLoginActive, setOpenAtLoginActive] = useState(false);
  const [savingStartup, setSavingStartup] = useState<null | "openAtLogin" | "preventSleep">(null);

  // Auto-Update State
  type UpdateStatus = Awaited<
    ReturnType<typeof window.bridgeApi.getUpdateStatus>
  >["data"];
  const [updateStatus, setUpdateStatus] = useState<UpdateStatus | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);

  // Email Notifications State
  const [emailEnabled, setEmailEnabled] = useState(false);
  const [emailSmtpHost, setEmailSmtpHost] = useState("");
  const [emailSmtpPort, setEmailSmtpPort] = useState("587");
  const [emailSmtpSecure, setEmailSmtpSecure] = useState(false);
  const [emailSmtpUser, setEmailSmtpUser] = useState("");
  const [emailSmtpPassword, setEmailSmtpPassword] = useState("");
  const [emailRecipients, setEmailRecipients] = useState("");
  const [emailMissedDeadline, setEmailMissedDeadline] = useState(true);
  const [emailProcessingErrors, setEmailProcessingErrors] = useState(true);
  const [savingEmail, setSavingEmail] = useState(false);
  const [testingEmail, setTestingEmail] = useState(false);

  useEffect(() => {
    // Load auto-update status
    (async () => {
      try {
        const res = await window.bridgeApi.getUpdateStatus();
        if (res.success && res.data) setUpdateStatus(res.data);
      } catch {
        // Updater problems must not blank the Settings page.
      }
    })();


    // Load unattended-operation settings
    (async () => {
      try {
        const res = await window.bridgeApi.getStartupSettings();
        if (res.success && res.data) {
          setOpenAtLogin(res.data.openAtLogin);
          setPreventSleep(res.data.preventSleep);
          setOpenAtLoginActive(res.data.openAtLoginActive);
        }
      } catch {
        // WHY swallow: startup flags failing to load must not blank the whole
        // Settings page. The toggles simply show their default (off) state.
      }
    })();

    // Load job retention setting
    (async () => {
      try {
        const res = await window.bridgeApi.getSetting("jobs.retentionDays");
        const val = Number(res.success ? res.data : null);
        const safe = Number.isFinite(val) && val > 0 ? Math.floor(val) : 30;
        setRetentionDaysInput(String(safe));
      } catch {
        setRetentionDaysInput("30");
      }
    })();

    // Load auto-export settings
    (async () => {
      try {
        const [enabledRes, dirRes, timeRes, lastDaysRes] = await Promise.all([
          window.bridgeApi.getSetting("jobs.autoExport.enabled"),
          window.bridgeApi.getSetting("jobs.autoExport.dir"),
          window.bridgeApi.getSetting("jobs.autoExport.time"),
          window.bridgeApi.getSetting("jobs.autoExport.lastNDays"),
        ]);

        setAutoExportEnabled(Boolean(enabledRes.success ? enabledRes.data : false));
        setAutoExportDir(typeof dirRes.data === "string" ? dirRes.data : "");
        setAutoExportTime(typeof timeRes.data === "string" ? timeRes.data : "02:00");

        const last = Number(lastDaysRes.success ? lastDaysRes.data : 1);
        setAutoExportLastDays(String(Number.isFinite(last) && last > 0 ? Math.floor(last) : 1));
      } catch {
        setAutoExportEnabled(false);
        setAutoExportDir("");
        setAutoExportTime("02:00");
        setAutoExportLastDays("1");
      }
    })();

    // Load holding directory info + files
    refreshHolding();

    // Load email settings
    (async () => {
      try {
        const res = await window.bridgeApi.getEmailConfig();
        if (res.success && res.data) {
          const cfg = res.data;
          setEmailEnabled(cfg.enabled);
          setEmailSmtpHost(cfg.smtp.host);
          setEmailSmtpPort(String(cfg.smtp.port));
          setEmailSmtpSecure(cfg.smtp.secure);
          setEmailSmtpUser(cfg.smtp.user);
          // Don't show actual password if it's masked
          setEmailSmtpPassword(cfg.smtp.password === "********" ? "" : cfg.smtp.password);
          setEmailRecipients(cfg.notifications.recipients.join(", "));
          setEmailMissedDeadline(cfg.notifications.missedDeadline);
          setEmailProcessingErrors(cfg.notifications.processingErrors);
        }
      } catch (error) {
        console.error("Failed to load email config:", error);
      }
    })();
  }, []);

  const refreshHolding = async (): Promise<void> => {
    setHoldingLoading(true);
    try {
      const dirRes = await window.bridgeApi.getHoldingDirectory();
      if (dirRes.success && dirRes.data) {
        setHoldingDir(dirRes.data.path);
        setHoldingDirIsOverride(Boolean(dirRes.data.isOverride));
      }

      const filesRes = await window.bridgeApi.listHoldingFiles();
      if (!filesRes.success || !filesRes.data) {
        setHoldingFiles([]);
        return;
      }

      const sorted = [...filesRes.data].sort((a, b) => b.mtimeMs - a.mtimeMs);
      setHoldingFiles(sorted);

      setHoldingSelected((prev) => {
        const next: Record<string, boolean> = {};
        for (const f of sorted) {
          if (prev[f.path]) next[f.path] = true;
        }
        return next;
      });
    } catch (error) {
      console.error("Failed to refresh holding directory:", error);
      setHoldingFiles([]);
    } finally {
      setHoldingLoading(false);
    }
  };

  // Utility functions
  const parseTimeHHMM = (raw: string): { hours: number; minutes: number } | null => {
    const m = raw.trim().match(/^(\d{1,2}):(\d{2})$/);
    if (!m) return null;
    const hours = Number(m[1]);
    const minutes = Number(m[2]);
    if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return null;
    if (hours < 0 || hours > 23) return null;
    if (minutes < 0 || minutes > 59) return null;
    return { hours, minutes };
  };

  const parsePositiveInt = (raw: string): number | null => {
    const n = Number(raw);
    if (!Number.isFinite(n)) return null;
    const int = Math.floor(n);
    if (int < 1) return null;
    if (int > 3650) return null;
    return int;
  };

  const parseNonNegativeInt = (raw: string): number | null => {
    const n = Number(raw);
    if (!Number.isFinite(n)) return null;
    const int = Math.floor(n);
    if (int < 0) return null;
    if (int > 3650) return null;
    return int;
  };

  const formatBytes = (bytes: number): string => {
    try {
      if (!Number.isFinite(bytes) || bytes < 0) return "?";
      if (bytes < 1024) return `${bytes} B`;
      const kb = bytes / 1024;
      if (kb < 1024) return `${kb.toFixed(1)} KB`;
      const mb = kb / 1024;
      if (mb < 1024) return `${mb.toFixed(1)} MB`;
      const gb = mb / 1024;
      return `${gb.toFixed(1)} GB`;
    } catch {
      return "?";
    }
  };

  const formatHoldingMtime = (mtimeMs: number): string => {
    try {
      const d = new Date(mtimeMs);
      if (Number.isNaN(d.getTime())) return "Unknown";
      return d.toLocaleString();
    } catch {
      return "Unknown";
    }
  };

  const selectedHoldingPaths = useMemo(() => {
    return Object.entries(holdingSelected)
      .filter(([, checked]) => checked)
      .map(([p]) => p);
  }, [holdingSelected]);

  // Holding Directory Handlers
  const handleOpenHolding = async (): Promise<void> => {
    try {
      const res = await window.bridgeApi.openHoldingDirectory();
      if (!res.success) {
        await window.bridgeApi.showMessage({
          type: "error",
          title: "Failed to open holding",
          message: res.error || "Could not open holding directory",
        });
      }
    } catch (error) {
      await window.bridgeApi.showMessage({
        type: "error",
        title: "Failed to open holding",
        message: String(error),
      });
    }
  };

  const handleSetHoldingOverride = async (): Promise<void> => {
    try {
      const pick = await window.bridgeApi.openFolder({ title: "Select Holding Directory" });
      if (!pick.success) {
        await window.bridgeApi.showMessage({
          type: "error",
          title: "Failed to select folder",
          message: pick.error || "Could not open folder picker",
        });
        return;
      }
      if (!pick.data) return;

      const save = await window.bridgeApi.setSetting("holding.dirOverride", pick.data);
      if (!save.success) {
        await window.bridgeApi.showMessage({
          type: "error",
          title: "Failed to save",
          message: save.error || "Could not save holding override",
        });
        return;
      }

      await refreshHolding();
    } catch (error) {
      await window.bridgeApi.showMessage({
        type: "error",
        title: "Failed to set override",
        message: String(error),
      });
    }
  };

  const handleClearHoldingOverride = async (): Promise<void> => {
    try {
      const confirm = await window.bridgeApi.showMessage({
        type: "question",
        title: "Reset holding directory",
        message: "Reset holding directory to the default app folder?",
        buttons: ["Cancel", "Reset"],
      });
      if (!confirm.success || confirm.data !== 1) return;

      const save = await window.bridgeApi.setSetting("holding.dirOverride", "");
      if (!save.success) {
        await window.bridgeApi.showMessage({
          type: "error",
          title: "Failed to reset",
          message: save.error || "Could not reset holding override",
        });
        return;
      }

      await refreshHolding();
    } catch (error) {
      await window.bridgeApi.showMessage({
        type: "error",
        title: "Failed to reset",
        message: String(error),
      });
    }
  };

  const handleDeleteSelectedHoldingFiles = async (): Promise<void> => {
    if (selectedHoldingPaths.length === 0) {
      await window.bridgeApi.showMessage({
        type: "info",
        title: "No selection",
        message: "Select one or more holding files to delete.",
      });
      return;
    }

    const confirm = await window.bridgeApi.showMessage({
      type: "warning",
      title: "Delete holding files",
      message: `Delete ${selectedHoldingPaths.length} selected file(s) from holding? This cannot be undone.`,
      buttons: ["Cancel", "Delete"],
    });
    if (!confirm.success || confirm.data !== 1) return;

    try {
      const res = await window.bridgeApi.deleteHoldingFiles(selectedHoldingPaths);
      if (!res.success) {
        await window.bridgeApi.showMessage({
          type: "error",
          title: "Delete failed",
          message: res.error || "Could not delete holding files",
        });
        return;
      }

      const skippedCount = res.data?.skipped?.length ?? 0;
      await window.bridgeApi.showMessage({
        type: "info",
        title: "Delete complete",
        message: `Deleted ${res.data?.deleted?.length ?? 0} file(s).${skippedCount > 0 ? ` Skipped ${skippedCount}.` : ""}`,
      });

      setHoldingSelected({});
      await refreshHolding();
    } catch (error) {
      await window.bridgeApi.showMessage({
        type: "error",
        title: "Delete failed",
        message: String(error),
      });
    }
  };

  const handleDeleteHoldingOlderThan = async (): Promise<void> => {
    const days = parseNonNegativeInt(holdingDeleteOlderDays);
    if (days === null) {
      await window.bridgeApi.showMessage({
        type: "warning",
        title: "Invalid days",
        message: "Enter a number of days between 0 and 3650.",
      });
      return;
    }

    const confirm = await window.bridgeApi.showMessage({
      type: "warning",
      title: "Delete older files",
      message: `Delete holding files older than ${days} day(s)? This cannot be undone.`,
      buttons: ["Cancel", "Delete"],
    });
    if (!confirm.success || confirm.data !== 1) return;

    try {
      const res = await window.bridgeApi.deleteHoldingFilesOlderThanDays(days);
      if (!res.success) {
        await window.bridgeApi.showMessage({
          type: "error",
          title: "Delete failed",
          message: res.error || "Could not delete old holding files",
        });
        return;
      }

      const skippedCount = res.data?.skipped?.length ?? 0;
      await window.bridgeApi.showMessage({
        type: "info",
        title: "Cleanup complete",
        message: `Deleted ${res.data?.deleted?.length ?? 0} file(s).${skippedCount > 0 ? ` Skipped ${skippedCount}.` : ""}`,
      });

      setHoldingSelected({});
      await refreshHolding();
    } catch (error) {
      await window.bridgeApi.showMessage({
        type: "error",
        title: "Delete failed",
        message: String(error),
      });
    }
  };

  // Job Retention Handlers
  const parseRetentionDays = (raw: string): number | null => {
    const n = Number(raw);
    if (!Number.isFinite(n)) return null;
    const int = Math.floor(n);
    if (int < 1) return null;
    if (int > 3650) return null;
    return int;
  };

  /**
   * Keeps the update card live.
   *
   * WHY polling: the updater advances on its own — checkForUpdatesNow() resolves
   * as soon as the CHECK completes, minutes before a ~180 MB download finishes,
   * and background checks fire every 6 hours. Reading status only on mount left
   * the card stuck on "Checking…" until the page was remounted.
   *
   * The interval is keyed on state (see updatePolling.ts): fast while something
   * is in flight, slow when settled, off entirely when the updater is disabled.
   */
  useEffect(() => {
    const intervalMs = getStatusPollInterval(updateStatus?.state ?? "idle");
    if (intervalMs === null) return;

    const id = setInterval(async () => {
      try {
        const res = await window.bridgeApi.getUpdateStatus();
        if (res.success && res.data) setUpdateStatus(res.data);
      } catch {
        // A transient IPC failure must not tear down the page; the next tick retries.
      }
    }, intervalMs);

    return () => clearInterval(id);
    // Re-keyed only when the state string changes, not on every status object.
  }, [updateStatus?.state]);

  /** Manual update check from the Settings panel. */
  const handleCheckUpdates = async () => {
    setCheckingUpdate(true);
    try {
      await window.bridgeApi.checkForUpdatesNow();
      // Re-read the full status: checkNow returns a snapshot taken before the
      // download finishes, so the authoritative state comes from getStatus.
      const res = await window.bridgeApi.getUpdateStatus();
      if (res.success && res.data) setUpdateStatus(res.data);
    } catch (error) {
      await window.bridgeApi.showMessage({
        type: "error",
        title: "Update check failed",
        message: String(error),
      });
    } finally {
      setCheckingUpdate(false);
    }
  };

  /** Operator-initiated install, bypassing the overnight window. */
  const handleInstallUpdate = async () => {
    const confirm = await window.bridgeApi.showMessage({
      type: "question",
      title: "Install update and restart?",
      message:
        "Airchain will close and reopen. Any release scheduled in the next few minutes could be delayed.",
      buttons: ["Cancel", "Install and Restart"],
    });
    if (!confirm.success || confirm.data !== 1) return;

    const res = await window.bridgeApi.installUpdateNow();
    // On success the app quits, so reaching here with success means it didn't.
    if (!res.success) {
      await window.bridgeApi.showMessage({
        type: "error",
        title: "Install failed",
        message: res.error || "Unknown error",
      });
    }
  };

  /** Enable/disable automatic updates. Takes effect on next restart. */
  const handleToggleAutoUpdate = async (enabled: boolean) => {
    const res = await window.bridgeApi.setUpdateSettings({ enabled });
    if (res.success && res.data && updateStatus) {
      setUpdateStatus({ ...updateStatus, settings: res.data });
    }
  };

  /**
   * Persists and applies one unattended-operation flag.
   *
   * WHY re-sync from the response instead of trusting the optimistic value: the
   * main process reports back what the OS actually accepted, so a login-item
   * write blocked by policy shows as still-off rather than a checkbox that
   * looks on and does nothing.
   */
  const handleSetStartup = async (key: "openAtLogin" | "preventSleep", enabled: boolean) => {
    setSavingStartup(key);
    try {
      const res = await window.bridgeApi.setStartupSetting(key, enabled);
      if (!res.success || !res.data) {
        await window.bridgeApi.showMessage({
          type: "error",
          title: "Could not save setting",
          message: res.error || "Unknown error",
        });
        return;
      }
      setOpenAtLogin(res.data.openAtLogin);
      setPreventSleep(res.data.preventSleep);
      setOpenAtLoginActive(res.data.openAtLoginActive);
    } catch (error) {
      await window.bridgeApi.showMessage({
        type: "error",
        title: "Could not save setting",
        message: String(error),
      });
    } finally {
      setSavingStartup(null);
    }
  };

  const handleSaveRetention = async () => {
    const days = parseRetentionDays(retentionDaysInput);
    if (!days) {
      await window.bridgeApi.showMessage({
        type: "warning",
        title: "Invalid retention",
        message: "Retention days must be between 1 and 3650.",
      });
      return;
    }

    setSavingRetention(true);
    try {
      const res = await window.bridgeApi.setSetting("jobs.retentionDays", days);
      if (!res.success) {
        await window.bridgeApi.showMessage({
          type: "error",
          title: "Failed to save",
          message: res.error || "Could not save retention setting",
        });
        return;
      }

      await window.bridgeApi.showMessage({
        type: "info",
        title: "Saved",
        message: `Job retention set to ${days} days.`,
      });
    } catch (error) {
      await window.bridgeApi.showMessage({
        type: "error",
        title: "Failed to save",
        message: String(error),
      });
    } finally {
      setSavingRetention(false);
    }
  };

  const handlePruneNow = async () => {
    const days = parseRetentionDays(retentionDaysInput);
    if (!days) {
      await window.bridgeApi.showMessage({
        type: "warning",
        title: "Invalid retention",
        message: "Set a valid retention days value before pruning.",
      });
      return;
    }

    setPruning(true);
    try {
      const res = await window.bridgeApi.pruneJobsOlderThanDays(days);
      if (!res.success) {
        await window.bridgeApi.showMessage({
          type: "error",
          title: "Prune failed",
          message: res.error || "Could not prune jobs",
        });
        return;
      }

      await window.bridgeApi.showMessage({
        type: "info",
        title: "Prune complete",
        message: `Deleted ${res.data?.deleted ?? 0} job(s) older than ${days} days.`,
      });
    } catch (error) {
      await window.bridgeApi.showMessage({
        type: "error",
        title: "Prune failed",
        message: String(error),
      });
    } finally {
      setPruning(false);
    }
  };

  // Auto-Export Handlers
  const handlePickAutoExportDir = async () => {
    try {
      const res = await window.bridgeApi.openFolder({ title: "Select Auto Export Folder" });
      if (!res.success) {
        await window.bridgeApi.showMessage({
          type: "error",
          title: "Folder picker failed",
          message: res.error || "Could not open folder picker",
        });
        return;
      }
      if (!res.data) return;
      setAutoExportDir(res.data);
    } catch (error) {
      await window.bridgeApi.showMessage({
        type: "error",
        title: "Folder picker failed",
        message: String(error),
      });
    }
  };

  const handleSaveAutoExport = async () => {
    const parsedTime = parseTimeHHMM(autoExportTime);
    if (!parsedTime) {
      await window.bridgeApi.showMessage({
        type: "warning",
        title: "Invalid time",
        message: "Time must be in HH:MM (24-hour) format.",
      });
      return;
    }

    const lastDays = parsePositiveInt(autoExportLastDays);
    if (!lastDays) {
      await window.bridgeApi.showMessage({
        type: "warning",
        title: "Invalid range",
        message: "Last N days must be between 1 and 3650.",
      });
      return;
    }

    setSavingAutoExport(true);
    try {
      const ops = [
        window.bridgeApi.setSetting("jobs.autoExport.enabled", autoExportEnabled),
        window.bridgeApi.setSetting("jobs.autoExport.dir", autoExportDir),
        window.bridgeApi.setSetting("jobs.autoExport.time", autoExportTime),
        window.bridgeApi.setSetting("jobs.autoExport.lastNDays", lastDays),
      ];

      const results = await Promise.all(ops);
      const failed = results.find((r) => !r.success);
      if (failed && !failed.success) {
        await window.bridgeApi.showMessage({
          type: "error",
          title: "Failed to save",
          message: failed.error || "Could not save auto-export settings",
        });
        return;
      }

      await window.bridgeApi.showMessage({
        type: "info",
        title: "Saved",
        message: "Auto-export settings saved. The scheduler will pick up changes shortly.",
      });
    } catch (error) {
      await window.bridgeApi.showMessage({
        type: "error",
        title: "Failed to save",
        message: String(error),
      });
    } finally {
      setSavingAutoExport(false);
    }
  };

  // Email Handlers
  const handleSaveEmail = async () => {
    const port = parseInt(emailSmtpPort, 10);
    if (!Number.isFinite(port) || port < 1 || port > 65535) {
      await window.bridgeApi.showMessage({
        type: "warning",
        title: "Invalid port",
        message: "SMTP port must be between 1 and 65535.",
      });
      return;
    }

    const recipients = emailRecipients
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.includes("@"));

    if (emailEnabled && recipients.length === 0) {
      await window.bridgeApi.showMessage({
        type: "warning",
        title: "No recipients",
        message: "Enter at least one email recipient when notifications are enabled.",
      });
      return;
    }

    setSavingEmail(true);
    try {
      const config: EmailConfig = {
        enabled: emailEnabled,
        smtp: {
          host: emailSmtpHost,
          port,
          secure: emailSmtpSecure,
          user: emailSmtpUser,
          password: emailSmtpPassword,
        },
        notifications: {
          recipients,
          missedDeadline: emailMissedDeadline,
          processingErrors: emailProcessingErrors,
        },
      };

      const res = await window.bridgeApi.saveEmailConfig(config);
      if (!res.success) {
        await window.bridgeApi.showMessage({
          type: "error",
          title: "Failed to save",
          message: res.error || "Could not save email settings",
        });
        return;
      }

      await window.bridgeApi.showMessage({
        type: "info",
        title: "Saved",
        message: "Email notification settings saved.",
      });
    } catch (error) {
      await window.bridgeApi.showMessage({
        type: "error",
        title: "Failed to save",
        message: String(error),
      });
    } finally {
      setSavingEmail(false);
    }
  };

  const handleTestEmailConnection = async () => {
    const port = parseInt(emailSmtpPort, 10);
    if (!Number.isFinite(port) || port < 1 || port > 65535) {
      await window.bridgeApi.showMessage({
        type: "warning",
        title: "Invalid port",
        message: "SMTP port must be between 1 and 65535.",
      });
      return;
    }

    if (!emailSmtpHost) {
      await window.bridgeApi.showMessage({
        type: "warning",
        title: "Missing host",
        message: "Enter an SMTP server hostname.",
      });
      return;
    }

    setTestingEmail(true);
    try {
      const res = await window.bridgeApi.testEmailConnection({
        host: emailSmtpHost,
        port,
        secure: emailSmtpSecure,
        user: emailSmtpUser,
        password: emailSmtpPassword,
      });

      await window.bridgeApi.showMessage({
        type: res.success ? "info" : "error",
        title: res.success ? "Connection Successful" : "Connection Failed",
        message: res.message,
      });
    } catch (error) {
      await window.bridgeApi.showMessage({
        type: "error",
        title: "Test failed",
        message: String(error),
      });
    } finally {
      setTestingEmail(false);
    }
  };

  const handleSendTestEmail = async () => {
    const recipients = emailRecipients
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.includes("@"));

    if (recipients.length === 0) {
      await window.bridgeApi.showMessage({
        type: "warning",
        title: "No recipients",
        message: "Enter at least one email recipient to send a test email.",
      });
      return;
    }

    setTestingEmail(true);
    try {
      // Save config first so the service has the latest settings
      await handleSaveEmail();

      const res = await window.bridgeApi.sendTestEmail(recipients[0]);
      await window.bridgeApi.showMessage({
        type: res.success ? "info" : "error",
        title: res.success ? "Test Email Sent" : "Failed to Send",
        message: res.message,
      });
    } catch (error) {
      await window.bridgeApi.showMessage({
        type: "error",
        title: "Test failed",
        message: String(error),
      });
    } finally {
      setTestingEmail(false);
    }
  };

  const containerStyle: React.CSSProperties = {
    display: "flex",
    flexDirection: "column",
    gap: "24px",
  };

  return (
    <div style={containerStyle}>
      <Header
        title="Settings"
        subtitle="Configure holding directory and auto-export options"
      />

      {/* Holding Directory */}
      <Card
        title="Holding Directory"
        subtitle="Files waiting for automation release (or queued replacements)"
      >
        <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
          <div style={{ display: "flex", gap: "12px", flexWrap: "wrap", alignItems: "flex-end" }}>
            <Button variant="secondary" onClick={handleOpenHolding}>
              Open Holding Folder
            </Button>
            <Button variant="secondary" onClick={handleSetHoldingOverride}>
              Set Custom Holding Folder
            </Button>
            <Button variant="ghost" onClick={handleClearHoldingOverride} disabled={!holdingDirIsOverride}>
              Reset to Default
            </Button>
            <Button variant="ghost" onClick={refreshHolding} disabled={holdingLoading}>
              Refresh
            </Button>
          </div>

          <div style={{ fontSize: "12px", color: "var(--ink-light)" }}>
            <div>
              <strong>Path:</strong> {holdingDir || "(loading...)"}
            </div>
            <div>
              <strong>Mode:</strong> {holdingDirIsOverride ? "Custom" : "Default"}
            </div>
          </div>

          <div style={{ display: "flex", gap: "12px", flexWrap: "wrap", alignItems: "flex-end" }}>
            <div style={{ width: "180px" }}>
              <Input
                label="Delete older than (days)"
                value={holdingDeleteOlderDays}
                onChange={(e) => setHoldingDeleteOlderDays(e.target.value)}
                placeholder="30"
              />
            </div>
            <Button variant="secondary" onClick={handleDeleteHoldingOlderThan}>
              Delete Older Files
            </Button>
            <Button
              variant="secondary"
              onClick={handleDeleteSelectedHoldingFiles}
              disabled={selectedHoldingPaths.length === 0}
            >
              Delete Selected ({selectedHoldingPaths.length})
            </Button>
          </div>

          <div
            style={{
              border: "1px solid var(--ink-faint)",
              borderRadius: "2px",
              padding: "8px",
              maxHeight: "320px",
              overflow: "auto",
            }}
          >
            {holdingFiles.length === 0 ? (
              <div style={{ fontSize: "12px", color: "var(--ink-light)" }}>
                {holdingLoading ? "Loading holding files..." : "No files found in holding."}
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                {holdingFiles.map((f) => (
                  <div
                    key={f.path}
                    style={{
                      display: "grid",
                      gridTemplateColumns: "24px 1fr 90px 180px",
                      alignItems: "center",
                      gap: "8px",
                      padding: "6px 4px",
                      borderBottom: "1px solid var(--ink-faint)",
                    }}
                  >
                    <Checkbox
                      label=""
                      checked={Boolean(holdingSelected[f.path])}
                      onChange={(checked) =>
                        setHoldingSelected((prev) => ({
                          ...prev,
                          [f.path]: checked,
                        }))
                      }
                    />
                    <div style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {f.name}
                    </div>
                    <div style={{ fontSize: "12px", color: "var(--ink-light)", textAlign: "right" }}>
                      {formatBytes(f.sizeBytes)}
                    </div>
                    <div style={{ fontSize: "12px", color: "var(--ink-light)", textAlign: "right" }}>
                      {formatHoldingMtime(f.mtimeMs)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </Card>

      {/* Job Retention */}
      <Card
        title="Job Retention"
        subtitle="Configure how long job history is kept"
      >
        <div style={{ display: "flex", gap: "12px", flexWrap: "wrap", alignItems: "flex-end" }}>
          <div style={{ width: "220px" }}>
            <Input
              label="Retention (days)"
              value={retentionDaysInput}
              onChange={(e) => setRetentionDaysInput(e.target.value)}
              placeholder="30"
              helperText="Older jobs are automatically pruned daily on app startup."
            />
          </div>
          <Button variant="secondary" loading={savingRetention} onClick={handleSaveRetention}>
            Save Retention
          </Button>
          <Button variant="secondary" loading={pruning} onClick={handlePruneNow}>
            Prune Now
          </Button>
        </div>
      </Card>

      {/* Database Maintenance */}
      <Card
        title="Database Maintenance"
        subtitle="Clean up stale data from previous development or manual file management"
      >
        <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
          <div style={{ fontSize: "13px", color: "var(--ink-medium)" }}>
            If the Calendar or Recent Jobs show entries that no longer have corresponding files in the Holding directory,
            use this to clean up orphaned database entries.
          </div>
          <div style={{ display: "flex", gap: "12px" }}>
            <Button
              variant="secondary"
              onClick={async () => {
                const confirm = await window.bridgeApi.showMessage({
                  type: "question",
                  title: "Clean up orphaned entries",
                  message: "This will remove Calendar and Recent Jobs entries that no longer have corresponding files in the Holding directory. Continue?",
                  buttons: ["Cancel", "Clean Up"],
                });
                if (!confirm.success || confirm.data !== 1) return;

                try {
                  const res = await window.bridgeApi.cleanupOrphanedEntries();
                  if (!res.success) {
                    await window.bridgeApi.showMessage({
                      type: "error",
                      title: "Cleanup failed",
                      message: res.error || "Could not clean up orphaned entries",
                    });
                    return;
                  }

                  await window.bridgeApi.showMessage({
                    type: "info",
                    title: "Cleanup complete",
                    message: `Removed ${res.data?.releaseQueueDeleted ?? 0} calendar entries and ${res.data?.jobsDeleted ?? 0} job entries.`,
                  });
                } catch (error) {
                  await window.bridgeApi.showMessage({
                    type: "error",
                    title: "Cleanup failed",
                    message: String(error),
                  });
                }
              }}
            >
              Clean Up Orphaned Entries
            </Button>
          </div>
        </div>
      </Card>

      {/* Software Updates */}
      <Card
        title="Software Updates"
        subtitle={
          updateStatus
            ? `Version ${updateStatus.currentVersion}`
            : "Checking current version…"
        }
      >
        <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
          {updateStatus?.state === "disabled" ? (
            <div style={{ fontSize: "13px", color: "var(--ink-medium)" }}>
              Automatic updates are off. They are also always disabled outside a packaged
              build, so this is expected when running from source.
            </div>
          ) : (
            <>
              <Toggle
                checked={updateStatus?.settings.enabled ?? true}
                onChange={handleToggleAutoUpdate}
                label="Check for updates automatically"
              />
              <div style={{ fontSize: "13px", color: "var(--ink-medium)", marginTop: "-6px" }}>
                Updates download quietly in the background and install between{" "}
                {updateStatus?.settings.quietStartHour ?? 3}:00 and{" "}
                {updateStatus?.settings.quietEndHour ?? 4}:00, and only when nothing is
                queued to release within 30 minutes. Changing this takes effect on next
                restart.
              </div>
            </>
          )}

          {/* Current state, in plain language. */}
          <div style={{ fontSize: "13px" }}>
            {updateStatus?.state === "checking" && <span>Checking for updates…</span>}
            {updateStatus?.state === "downloading" && (
              <span>
                Downloading {updateStatus.availableVersion}
                {/* WHY megabytes as well as a percentage: a number that moves
                    in MB shows a slow download is still alive, where a
                    percentage alone can sit still for minutes. */}
                {updateStatus.downloadedMb !== null && updateStatus.totalMb !== null
                  ? ` — ${updateStatus.downloadedMb} of ${updateStatus.totalMb} MB`
                  : ""}
                {updateStatus.downloadPercent !== null
                  ? ` (${updateStatus.downloadPercent}%)`
                  : "…"}
                . This continues in the background; you can leave this page.
              </span>
            )}
            {updateStatus?.state === "ready" && (
              <span style={{ color: "var(--color-success)" }}>
                Version {updateStatus.availableVersion} is downloaded and will install
                overnight.
              </span>
            )}
            {updateStatus?.state === "idle" && <span>Up to date.</span>}
            {updateStatus?.state === "error" && (
              <span style={{ color: "var(--color-error)" }}>
                Last check failed: {updateStatus.lastError}
              </span>
            )}
          </div>

          {/* Why a downloaded update has not installed yet. */}
          {updateStatus?.state === "ready" && updateStatus.lastDecision && (
            <div style={{ fontSize: "12px", color: "var(--ink-light)" }}>
              Waiting because: {updateStatus.lastDecision}
            </div>
          )}

          <div style={{ display: "flex", gap: "12px", flexWrap: "wrap" }}>
            <Button
              variant="secondary"
              loading={checkingUpdate}
              onClick={handleCheckUpdates}
              disabled={updateStatus?.state === "disabled"}
            >
              Check Now
            </Button>
            {updateStatus?.state === "ready" && (
              <Button variant="primary" onClick={handleInstallUpdate}>
                Install and Restart
              </Button>
            )}
          </div>

          {updateStatus?.lastCheckedAt && (
            <div style={{ fontSize: "12px", color: "var(--ink-light)" }}>
              Last checked {new Date(updateStatus.lastCheckedAt).toLocaleString()}
            </div>
          )}
        </div>
      </Card>

      {/* Unattended Operation */}
      <Card
        title="Unattended Operation"
        subtitle="Required on a dedicated air machine that nobody is sitting at"
      >
        <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
          <Toggle
            checked={openAtLogin}
            disabled={savingStartup === "openAtLogin"}
            onChange={(checked) => handleSetStartup("openAtLogin", checked)}
            label="Start Airchain when Windows starts"
          />
          <div style={{ fontSize: "13px", color: "var(--ink-medium)", marginTop: "-6px" }}>
            Without this, the app does not come back after a reboot (Windows Update, power
            loss) and ingest stops silently. Launches minimised to the tray.
          </div>

          {/* Surface OS/stored disagreement rather than quietly showing the stored value. */}
          {openAtLogin !== openAtLoginActive && (
            <div style={{ fontSize: "13px", color: "var(--color-warning)" }}>
              Windows reports launch-at-login is {openAtLoginActive ? "ON" : "OFF"}, which
              does not match this setting. Toggle it off and on again to reapply.
            </div>
          )}

          <Toggle
            checked={preventSleep}
            disabled={savingStartup === "preventSleep"}
            onChange={(checked) => handleSetStartup("preventSleep", checked)}
            label="Keep this computer awake"
          />
          <div style={{ fontSize: "13px", color: "var(--ink-medium)", marginTop: "-6px" }}>
            Stops the host suspending, which would pause FTP polling and scheduled releases.
            The display is still allowed to switch off.
          </div>
        </div>
      </Card>

      {/* Backup & Migration */}
      <Card
        title="Backup & Migration"
        subtitle="Export profiles to a file, or import them on a new machine"
      >
        <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
          <div style={{ fontSize: "13px", color: "var(--ink-medium)" }}>
            Exports every profile (source, audio, metadata, and delivery settings) to a single JSON
            file. FTP/SFTP passwords are never written to the file. Importing is create-only:
            profiles whose names already exist here are skipped, so re-importing never overwrites
            anything.
          </div>
          <div style={{ display: "flex", gap: "12px" }}>
            <Button
              variant="secondary"
              loading={exportingProfiles}
              onClick={async () => {
                setExportingProfiles(true);
                try {
                  const res = await window.bridgeApi.exportProfiles();
                  if (!res.success) {
                    await window.bridgeApi.showMessage({
                      type: "error",
                      title: "Export failed",
                      message: res.error || "Could not export profiles",
                    });
                    return;
                  }
                  if (res.data?.cancelled) return;
                  await window.bridgeApi.showMessage({
                    type: "info",
                    title: "Export complete",
                    message:
                      `Exported ${res.data?.count ?? 0} profile(s) to:\n${res.data?.filePath ?? ""}\n\n` +
                      `FTP/SFTP passwords are NOT included in the file — you'll re-enter them after importing.`,
                  });
                } catch (error) {
                  await window.bridgeApi.showMessage({
                    type: "error",
                    title: "Export failed",
                    message: String(error),
                  });
                } finally {
                  setExportingProfiles(false);
                }
              }}
            >
              Export Profiles…
            </Button>
            <Button
              variant="secondary"
              loading={importingProfiles}
              onClick={async () => {
                setImportingProfiles(true);
                try {
                  const res = await window.bridgeApi.importProfiles();
                  if (!res.success) {
                    await window.bridgeApi.showMessage({
                      type: "error",
                      title: "Import failed",
                      message: res.error || "Could not import profiles",
                    });
                    return;
                  }
                  if (res.data?.cancelled) return;

                  const imported = res.data?.imported ?? 0;
                  const skipped = res.data?.skipped ?? [];
                  const errors = res.data?.errors ?? [];

                  // WHY the path warning: bundles carry absolute watch/output
                  // folders from the exporting machine; on a new computer those
                  // usually need re-pointing before the profile can run.
                  const lines = [`Imported ${imported} profile(s).`];
                  if (skipped.length > 0) {
                    lines.push(`Skipped (name already exists): ${skipped.join(", ")}`);
                  }
                  if (errors.length > 0) {
                    lines.push(`Problems: ${errors.join(" ")}`);
                  }
                  if (imported > 0) {
                    lines.push(
                      "Review each imported profile's source and output folder paths — they were exported from another machine. " +
                        "FTP/SFTP passwords are never included in bundles, so re-enter those too."
                    );
                  }

                  await window.bridgeApi.showMessage({
                    type: imported > 0 ? "info" : "warning",
                    title: "Import complete",
                    message: lines.join("\n\n"),
                  });
                } catch (error) {
                  await window.bridgeApi.showMessage({
                    type: "error",
                    title: "Import failed",
                    message: String(error),
                  });
                } finally {
                  setImportingProfiles(false);
                }
              }}
            >
              Import Profiles…
            </Button>
          </div>
        </div>
      </Card>

      {/* Auto-Export */}
      <Card
        title="Auto-Export"
        subtitle="Automatically export job history to CSV daily"
      >
        <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
          <div style={{ minWidth: "240px" }}>
            <Toggle
              checked={autoExportEnabled}
              onChange={(checked) => setAutoExportEnabled(checked)}
              label="Enable daily auto-export (CSV)"
            />
          </div>

          <div style={{ display: "flex", gap: "12px", flexWrap: "wrap", alignItems: "flex-end" }}>
            <div style={{ width: "320px" }}>
              <Input
                label="Export folder"
                value={autoExportDir}
                onChange={(e) => setAutoExportDir(e.target.value)}
                placeholder="(defaults to app exports folder)"
              />
            </div>
            <Button variant="secondary" onClick={handlePickAutoExportDir}>
              Browse
            </Button>
          </div>

          <div style={{ display: "flex", gap: "12px", flexWrap: "wrap", alignItems: "flex-end" }}>
            <div style={{ width: "140px" }}>
              <Input
                label="Time (HH:MM)"
                value={autoExportTime}
                onChange={(e) => setAutoExportTime(e.target.value)}
                placeholder="02:00"
              />
            </div>

            <div style={{ width: "160px" }}>
              <Input
                label="Last N days"
                value={autoExportLastDays}
                onChange={(e) => setAutoExportLastDays(e.target.value)}
                placeholder="1"
              />
            </div>

            <Button variant="secondary" loading={savingAutoExport} onClick={handleSaveAutoExport}>
              Save Auto Export
            </Button>
          </div>
        </div>
      </Card>

      {/* Email Notifications */}
      <Card
        title="Email Notifications"
        subtitle="Get notified about missed deadlines and processing errors"
      >
        <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
          <div style={{ minWidth: "240px" }}>
            <Toggle
              checked={emailEnabled}
              onChange={(checked) => setEmailEnabled(checked)}
              label="Enable email notifications"
            />
          </div>

          <div style={{ fontSize: "14px", fontWeight: 500, marginTop: "8px" }}>SMTP Server</div>

          <div style={{ display: "flex", gap: "12px", flexWrap: "wrap", alignItems: "flex-end" }}>
            <div style={{ width: "260px" }}>
              <Input
                label="SMTP Host"
                value={emailSmtpHost}
                onChange={(e) => setEmailSmtpHost(e.target.value)}
                placeholder="smtp.example.com"
              />
            </div>
            <div style={{ width: "100px" }}>
              <Input
                label="Port"
                value={emailSmtpPort}
                onChange={(e) => setEmailSmtpPort(e.target.value)}
                placeholder="587"
              />
            </div>
            <div style={{ minWidth: "140px", paddingBottom: "4px" }}>
              <Checkbox
                label="Use SSL/TLS"
                checked={emailSmtpSecure}
                onChange={(checked) => setEmailSmtpSecure(checked)}
              />
            </div>
          </div>

          <div style={{ display: "flex", gap: "12px", flexWrap: "wrap", alignItems: "flex-end" }}>
            <div style={{ width: "220px" }}>
              <Input
                label="Username"
                value={emailSmtpUser}
                onChange={(e) => setEmailSmtpUser(e.target.value)}
                placeholder="user@example.com"
              />
            </div>
            <div style={{ width: "220px" }}>
              <Input
                label="Password"
                type="password"
                value={emailSmtpPassword}
                onChange={(e) => setEmailSmtpPassword(e.target.value)}
                placeholder="••••••••"
              />
            </div>
            <Button
              variant="ghost"
              loading={testingEmail}
              onClick={handleTestEmailConnection}
            >
              Test Connection
            </Button>
          </div>

          <div style={{ fontSize: "14px", fontWeight: 500, marginTop: "8px" }}>Notification Settings</div>

          <div style={{ width: "100%" }}>
            <Input
              label="Recipients (comma-separated)"
              value={emailRecipients}
              onChange={(e) => setEmailRecipients(e.target.value)}
              placeholder="alerts@example.com, tech@example.com"
            />
          </div>

          <div style={{ display: "flex", gap: "24px", flexWrap: "wrap" }}>
            <Checkbox
              label="Missed delivery deadlines"
              checked={emailMissedDeadline}
              onChange={(checked) => setEmailMissedDeadline(checked)}
            />
            <Checkbox
              label="Processing errors"
              checked={emailProcessingErrors}
              onChange={(checked) => setEmailProcessingErrors(checked)}
            />
          </div>

          <div style={{ display: "flex", gap: "12px", marginTop: "8px" }}>
            <Button variant="secondary" loading={savingEmail} onClick={handleSaveEmail}>
              Save Email Settings
            </Button>
            <Button
              variant="ghost"
              loading={testingEmail}
              onClick={handleSendTestEmail}
              disabled={!emailEnabled}
            >
              Send Test Email
            </Button>
          </div>
        </div>
      </Card>
    </div>
  );
};
