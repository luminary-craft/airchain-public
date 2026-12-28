/**
 * ProfileList Page - List all profiles with edit/delete actions.
 */
import React, { useEffect, useState } from "react";
import { Card, Button, Toggle, useToast, useConfirm } from "../components";
import { Header } from "../components/layout/Header";
import { useTheme } from "../theme";
import type { IShowProfile } from "../../shared/types";

interface ProfileListProps {
  onNavigate: (path: string) => void;
}

export const ProfileList: React.FC<ProfileListProps> = ({ onNavigate }) => {
  const { colors, tokens } = useTheme();
  const { toast } = useToast();
  const { confirm } = useConfirm();
  const [profiles, setProfiles] = useState<IShowProfile[]>([]);
  const [loading, setLoading] = useState(true);
  /** Profiles with an active/inactive toggle in flight — blocks double-clicks. */
  const [togglingIds, setTogglingIds] = useState<Set<number>>(new Set());

  useEffect(() => {
    loadProfiles();
  }, []);

  const loadProfiles = async () => {
    try {
      const result = await window.bridgeApi.getProfiles();
      if (result.success && result.data) {
        setProfiles(result.data);
      }
    } catch (err) {
      console.error("Failed to load profiles:", err);
    } finally {
      setLoading(false);
    }
  };

  /**
   * Toggle a profile between active and inactive.
   *
   * WHY the toast and the in-flight guard: this used to await silently and
   * swallow failures to console, so a click that did nothing looked identical
   * to one that worked. The toggle also drives whether the engine watches the
   * source at all, which is not a change to leave unconfirmed.
   */
  const handleToggleActive = async (profile: IShowProfile) => {
    if (togglingIds.has(profile.id)) return;
    setTogglingIds((prev) => new Set(prev).add(profile.id));

    const goingInactive = profile.active;
    try {
      const result = await window.bridgeApi.toggleProfileActive(profile.id);
      if (result && result.success === false) {
        toast({
          type: "error",
          title: `Could not change "${profile.name}"`,
          message: result.error || "Unknown error",
        });
        return;
      }
      await loadProfiles();
      toast({
        type: goingInactive ? "info" : "success",
        title: `"${profile.name}" is now ${goingInactive ? "inactive" : "active"}`,
        // WHY spell this out: deactivating stops the engine watching the source,
        // but it does NOT cancel files already processed and waiting in holding
        // — those still release on schedule. Operators reasonably expect "off"
        // to mean "nothing more goes out".
        message: goingInactive
          ? "The engine will stop checking this source. Files already held will still release on schedule."
          : "The engine will resume checking this source.",
      });
    } catch (err) {
      toast({
        type: "error",
        title: `Could not change "${profile.name}"`,
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setTogglingIds((prev) => {
        const next = new Set(prev);
        next.delete(profile.id);
        return next;
      });
    }
  };

  const handleDelete = async (id: number, name: string) => {
    const ok = await confirm({
      type: "danger",
      title: "Delete Profile",
      message: `Are you sure you want to delete "${name}"?`,
      detail: "This action cannot be undone.",
      confirmLabel: "Delete",
    });

    if (ok) {
      try {
        const result = await window.bridgeApi.deleteProfile(id);
        if (!result.success) {
          toast({
            type: "error",
            title: `Failed to delete "${name}"`,
            message: result.error || "Unknown error",
          });
          return;
        }
        toast({ type: "success", title: `Deleted "${name}"` });
        await loadProfiles();
      } catch (err) {
        console.error("Failed to delete profile:", err);
        toast({ type: "error", title: "Delete failed", message: String(err) });
      }
    }
  };

  /**
   * Force a clean re-process: clears ALL download history AND non-released
   * release_queue entries for a profile, then triggers the source-appropriate
   * re-discovery (folder scan or FTP poll). Use when state has gotten wedged
   * — e.g. a file was processed but the output is missing/corrupted, or a
   * dedupe-class bug left an entry that's blocking re-processing.
   */
  const handleForceRedownload = async (profile: IShowProfile) => {
    const isFolder = profile.source.type === "folder";
    const verb = isFolder ? "Reset & Re-scan" : "Force Re-download";
    const detail = isFolder
      ? "Clears download history and pending calendar entries for this profile, then re-walks the source folder. Released items are preserved. Use this when files are missing or stuck."
      : "Clears download history and pending calendar entries for this profile, then re-polls the server. Released items are preserved. Use this when files are missing or corrupted.";

    const ok = await confirm({
      type: "warning",
      title: verb,
      message: `${verb} for "${profile.name}"?`,
      detail,
      confirmLabel: verb,
    });

    if (ok) {
      try {
        const result = await window.bridgeApi.forceRedownload(profile.id);
        if (result.success) {
          toast({
            type: "success",
            title: `${verb} started for "${profile.name}"`,
            message: isFolder
              ? "History cleared. Folder re-scan triggered — watch it on the To Do page."
              : "History cleared. Re-download triggered — watch it on the To Do page.",
          });
        } else {
          toast({
            type: "error",
            title: `${verb} failed for "${profile.name}"`,
            message: result.error || "Unknown error",
          });
        }
      } catch (err) {
        console.error("Failed to force re-download:", err);
        toast({ type: "error", title: `${verb} failed`, message: String(err) });
      }
    }
  };

  /**
   * Force re-download promos only: clears promo download history without
   * touching main file history, then triggers a poll.
   * WHY separate: main show files can be very large — re-downloading them
   * strains the remote server. Promos are small and safe to re-pull.
   */
  const handleForceRedownloadPromos = async (profile: IShowProfile) => {
    const ok = await confirm({
      type: "warning",
      title: "Re-download Promos",
      message: `Re-download promo files for "${profile.name}"?`,
      detail:
        "This clears the promo download history only — main show files will NOT be re-downloaded. The next poll will re-download all matching promo files.",
      confirmLabel: "Re-download Promos",
    });

    if (ok) {
      try {
        const result = await window.bridgeApi.forceRedownloadPromos(profile.id);
        if (result.success) {
          toast({
            type: "success",
            title: `Promo re-download started for "${profile.name}"`,
            message: "Promo download history cleared. A new poll has been started.",
          });
        } else {
          toast({
            type: "error",
            title: `Promo re-download failed for "${profile.name}"`,
            message: result.error || "Unknown error",
          });
        }
      } catch (err) {
        console.error("Failed to force promo re-download:", err);
        toast({ type: "error", title: "Promo re-download failed", message: String(err) });
      }
    }
  };

  /**
   * Re-process promos from a local promo folder.
   *
   * WHY separate from the FTP "Re-download Promos" button: local-folder promo
   * profiles don't have a download history to clear — the files are already on
   * disk. What the user wants is for the engine to walk the promo folder again
   * and run each matching file through the promo pipeline so any changes to
   * promo.releaseFilename / processingOverride / tagMix get applied.
   *
   * The engine method honors the date filter (today_future / all) so the
   * "current and future days only" preference is respected.
   */
  const handleReprocessLocalPromos = async (profile: IShowProfile) => {
    const ok = await confirm({
      type: "warning",
      title: "Re-process Promos",
      message: `Re-process promo files for "${profile.name}"?`,
      detail:
        "This walks the local promo folder and re-runs every matching file through the promo pipeline. " +
        "The date filter from your Source settings is honored — files outside the configured date scope are skipped. " +
        "Existing calendar entries for the same airdate may be updated or duplicated depending on your source mode.",
      confirmLabel: "Re-process Promos",
    });

    if (ok) {
      try {
        const result = await window.bridgeApi.triggerPromoScan(profile.id);
        if (result.success) {
          const filesFound = result.data?.filesFound ?? 0;
          toast({
            type: filesFound > 0 ? "success" : "info",
            title:
              filesFound > 0
                ? `Queued ${filesFound} promo file${filesFound === 1 ? "" : "s"} for "${profile.name}"`
                : `No matching promo files for "${profile.name}"`,
            message:
              filesFound === 0
                ? "No promo files matched the pattern within the configured date scope."
                : "Watch progress on the To Do page.",
          });
        } else {
          toast({
            type: "error",
            title: `Promo re-process failed for "${profile.name}"`,
            message: result.error || "Unknown error",
          });
        }
      } catch (err) {
        console.error("Failed to re-process promos:", err);
        toast({ type: "error", title: "Promo re-process failed", message: String(err) });
      }
    }
  };

  const handleManualRun = async (profile: IShowProfile) => {
    try {
      const isFolder = profile.source.type === "folder";
      const result = isFolder
        ? await window.bridgeApi.triggerScan(profile.id)
        : await window.bridgeApi.triggerPoll(profile.id);

      if (result.success) {
        toast({
          type: "success",
          title: `${isFolder ? "Scan" : "Poll"} started for "${profile.name}"`,
          message: "Watch progress on the To Do page.",
        });
      } else {
        toast({
          type: "error",
          title: `${isFolder ? "Scan" : "Poll"} failed for "${profile.name}"`,
          message: result.error || "Unknown error",
        });
      }
    } catch (err) {
      console.error("Failed to trigger manual run:", err);
      toast({ type: "error", title: "Manual run failed", message: String(err) });
    }
  };

  const containerStyle: React.CSSProperties = {
    display: "flex",
    flexDirection: "column",
    gap: "24px",
  };

  const profileCardStyle: React.CSSProperties = {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    // A ruled row, not a box inside the panel: the group panel is the frame.
    padding: `10px 2px`,
    gap: tokens.spacing.md,
    borderBottom: `${tokens.brushStroke.thin} solid ${colors.ink.faint}`,
  };

  const profileInfoStyle: React.CSSProperties = {
    flex: 1,
  };

  const nameStyle: React.CSSProperties = {
    fontSize: tokens.fontSize.md,
    fontWeight: tokens.fontWeight.semibold,
    color: colors.ink.darkest,
  };

  const detailStyle: React.CSSProperties = {
    fontSize: tokens.fontSize.sm,
    color: colors.ink.light,
    marginTop: tokens.spacing.xs,
  };

  const actionsStyle: React.CSSProperties = {
    display: "flex",
    gap: tokens.spacing.md,
    alignItems: "center",
  };

  // The source type used to be an emoji in front of the name. The list is
  // already grouped by source under a labelled heading, so it adds nothing.
  const getSourceIcon = (_type: string) => "";

  // Group profiles by ingestion method so the list is scannable when there are
  // many shows. Order of groups is fixed (folder → ftp → sftp) for stability;
  // within a group profiles are sorted alphabetically by name (case-insensitive).
  const SOURCE_GROUP_ORDER: Array<{ type: "folder" | "ftp" | "sftp"; label: string }> = [
    { type: "folder", label: "Local Folder" },
    { type: "ftp", label: "FTP" },
    { type: "sftp", label: "SFTP" },
  ];

  const groupedProfiles = SOURCE_GROUP_ORDER.map((group) => ({
    ...group,
    items: profiles
      .filter((p) => p.source.type === group.type)
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" })),
  })).filter((g) => g.items.length > 0);

  const renderProfileRow = (profile: IShowProfile) => (
    <div key={profile.id} style={profileCardStyle}>
      <div style={profileInfoStyle}>
        <div style={nameStyle}>
          {profile.name}
        </div>
        <div style={detailStyle}>
          Source: {profile.source.path || "Not configured"}
          {" · "}
          Export: {profile.export.format.toUpperCase()} → {profile.export.path || "Not set"}
        </div>
      </div>
      <div style={actionsStyle}>
        <Toggle
          checked={profile.active}
          onChange={() => handleToggleActive(profile)}
          disabled={togglingIds.has(profile.id)}
          label={togglingIds.has(profile.id) ? "Saving…" : profile.active ? "Active" : "Inactive"}
        />
        <Button
          variant="secondary"
          size="sm"
          onClick={() => handleManualRun(profile)}
          title="Manually trigger this profile to scan/poll now"
        >
          Run Now
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => handleForceRedownload(profile)}
          title={
            profile.source.type === "folder"
              ? "Clear download history and pending calendar entries, then re-scan the source folder"
              : "Clear download history and pending calendar entries, then re-download all files from the server"
          }
        >
          {profile.source.type === "folder" ? "Reset & Re-scan" : "Re-download"}
        </Button>
        {(profile.source.type === "ftp" || profile.source.type === "sftp") &&
          profile.promo?.enabled &&
          profile.promo?.remotePath && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => handleForceRedownloadPromos(profile)}
              title="Clear promo download history only and re-download promo files"
            >
              Re-download Promos
            </Button>
          )}
        {profile.source.type === "folder" && profile.promo?.enabled && profile.promo?.localPath && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => handleReprocessLocalPromos(profile)}
            title="Re-walk the local promo folder and re-process matching files (honors date filter)"
          >
            Re-process Promos
          </Button>
        )}
        <Button variant="secondary" size="sm" onClick={() => onNavigate(`/profiles/${profile.id}`)}>
          Edit
        </Button>
        <Button variant="danger" size="sm" onClick={() => handleDelete(profile.id, profile.name)}>
          Delete
        </Button>
      </div>
    </div>
  );

  return (
    <div style={containerStyle}>
      <Header
        title="Profiles"
        subtitle={`${profiles.length} show profile${profiles.length !== 1 ? "s" : ""}`}
        actions={<Button onClick={() => onNavigate("/profiles/new")}>+ New Profile</Button>}
      />

      {loading ? (
        <Card>
          <p style={{ color: colors.ink.light, textAlign: "center" }}>Loading profiles...</p>
        </Card>
      ) : profiles.length === 0 ? (
        <Card>
          <div style={{ textAlign: "center", padding: "40px" }}>
            <p style={{ color: colors.ink.light, marginBottom: tokens.spacing.md }}>
              No profiles yet. Create your first show profile to start automating.
            </p>
            <Button onClick={() => onNavigate("/profiles/new")}>Create First Profile</Button>
          </div>
        </Card>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
          {groupedProfiles.map((group) => (
            <Card
              key={group.type}
              title={`${group.label} (${group.items.length})`}
              collapsible
              defaultExpanded
            >
              <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
                {group.items.map(renderProfileRow)}
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
};
