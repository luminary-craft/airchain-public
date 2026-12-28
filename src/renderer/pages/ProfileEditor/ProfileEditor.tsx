/**
 * ProfileEditor Page - Create/edit show profiles with tabbed interface.
 */
import React, { useEffect, useState } from "react";
import { Button, Tabs, Card, useToast, useConfirm } from "../../components";
import { Header } from "../../components/layout/Header";
import { useTheme } from "../../theme";
import { SourceTab } from "./SourceTab";
import { AudioTab } from "./AudioTab";
import { MetadataTab } from "./MetadataTab";
import { ExportTab } from "./ExportTab";
import { PromoTab } from "./PromoTab";
import { ScheduleReleaseTab } from "./ScheduleReleaseTab";
import type { IShowProfile } from "../../../shared/types";

interface ProfileEditorProps {
  profileId?: number;
  onNavigate: (path: string) => void;
}

/**
 * Creates a default empty profile configuration.
 */
const createDefaultProfile = (): Omit<IShowProfile, "id"> => ({
  name: "",
  active: true,
  showName: "",
  showPrefix: "",
  source: {
    type: "ftp",
    path: "",
    filePattern: ".*\\.(wav|mp3)$",
    // WHY: Default to "dumb overwrite" behavior for feeds like news.
    // Users can enable Smart Strategy if they want date-window filtering and download-history dedupe.
    useDownloadStrategy: false,
    // WHY: If Smart Strategy is enabled, this provides a safe default to prevent accidental backfills.
    downloadStrategy: "today_and_future",
  },
  audio: {
    trim: { enabled: false, start: 0, end: 0 },
    normalization: {
      enabled: true,
      targetLufs: -16,
      type: "ebu",
      truePeak: -1.5,
      lra: 11,
    },
    compression: {
      enabled: false,
      threshold: -20,
      ratio: 4,
      attack: 20,
      release: 250,
    },
    eq: {
      enabled: false,
      settings: { frequency: 1000, q: 1, gain: 0 },
    },
    chainOrder: ["trim", "eq", "comp", "norm"],
  },
  metadata: {
    map: { title: "", artist: "", cutId: "" },
    cart: { categoryId: "", outcue: "" },
    additional: {
      album: "",
      year: "{year}",
      genre: "Podcast",
      comment: "",
    },
    renaming: {
      holdingTemplate: "{showPrefix}_{year}{month}{day}.wav",
      // No extension: the right one is added on release. The show name keeps two shows from sharing a file name.
      releaseTemplate: "{showName} {year}-{month}-{day}",
    },
  },
  export: {
    path: "",
    format: "wav",
  },
  promo: {
    enabled: false,
    suffix: "_PROMO",
    releaseStrategy: "smart" as const,
    // tagMix defaults to disabled — user must explicitly enable and configure a tag file.
    // WHY we include the full default object: if we omit tagMix here, existing profiles
    // that load without a tagMix key will get DEFAULT_TAG_MIX filled in by PromoTab at
    // render time. For new profiles we set the full default so the shape is consistent
    // from creation and the UI never has to handle a missing-key state.
    tagMix: {
      enabled: false,
      tagFile: "",
      detection: {
        method: "auto" as const,
        silenceThresholdDb: -35,
        silenceMinDurationSec: 0.5,
        insertionDelaySec: 0.3,
      },
      mixing: {
        duckLevelDb: -14,
        duckAttackMs: 600,
        duckReleaseMs: 1200,
        tagGainDb: 0,
      },
    },
  },
});

export const ProfileEditor: React.FC<ProfileEditorProps> = ({ profileId, onNavigate }) => {
  const { colors, tokens } = useTheme();
  const { toast } = useToast();
  const { confirm } = useConfirm();
  const [profile, setProfile] = useState<Omit<IShowProfile, "id"> & { id?: number }>(
    createDefaultProfile()
  );
  const [loading, setLoading] = useState(!!profileId);
  const [saving, setSaving] = useState(false);
  const [hasChanges, setHasChanges] = useState(false);
  // Local sampleFilename state for immediate UI updates before profile saves
  // Falls back to persisted profile.source.sampleFilename
  const [localSampleFilename, setLocalSampleFilename] = useState<string>("");

  const isNew = !profileId;

  useEffect(() => {
    if (profileId) {
      loadProfile(profileId);
    }
  }, [profileId]);

  const loadProfile = async (id: number) => {
    try {
      const result = await window.bridgeApi.getProfileById(id);
      if (result.success && result.data) {
        setProfile(result.data);
      } else {
        console.error("Profile not found");
        onNavigate("/profiles");
      }
    } catch (err) {
      console.error("Failed to load profile:", err);
    } finally {
      setLoading(false);
    }
  };

  const handleSave = async () => {
    if (!profile.name.trim()) {
      toast({ type: "warning", title: "Profile name is required" });
      return;
    }

    setSaving(true);
    try {
      const result = await window.bridgeApi.saveProfile(profile as IShowProfile);
      if (result.success) {
        setHasChanges(false);
        toast({ type: "success", title: `Profile "${profile.name}" saved` });
        onNavigate("/profiles");
      } else {
        toast({
          type: "error",
          title: "Failed to save profile",
          message: result.error || "Unknown error",
        });
      }
    } catch (err) {
      console.error("Failed to save profile:", err);
      toast({ type: "error", title: "Failed to save profile", message: String(err) });
    } finally {
      setSaving(false);
    }
  };

  const handleCancel = async () => {
    if (hasChanges) {
      const ok = await confirm({
        type: "warning",
        title: "Unsaved Changes",
        message: "You have unsaved changes. Are you sure you want to leave?",
        confirmLabel: "Leave",
      });
      if (!ok) return;
    }
    onNavigate("/profiles");
  };

  const updateProfile = <K extends keyof IShowProfile>(key: K, value: IShowProfile[K]) => {
    setProfile((prev) => ({ ...prev, [key]: value }));
    setHasChanges(true);
  };

  const containerStyle: React.CSSProperties = {
    display: "flex",
    flexDirection: "column",
    gap: "24px",
  };

  const nameInputStyle: React.CSSProperties = {
    padding: "12px 16px",
    fontSize: tokens.fontSize.lg,
    fontWeight: tokens.fontWeight.semibold,
    backgroundColor: colors.background.secondary,
    border: `${tokens.brushStroke.thin} solid ${colors.ink.faint}`,
    borderRadius: tokens.borderRadius.md,
    color: colors.ink.darkest,
    outline: "none",
    width: "100%",
    maxWidth: "400px",
    fontFamily: "inherit",
    transition: `border-color ${tokens.transition.fast}`,
  };

  if (loading) {
    return (
      <div style={containerStyle}>
        <Header title="Loading..." />
        <Card>
          <p style={{ color: colors.ink.light, textAlign: "center" }}>Loading profile...</p>
        </Card>
      </div>
    );
  }

  const tabs = [
    {
      id: "source",
      label: "Source",
      icon: "",
      content: (
        <SourceTab
          value={profile.source}
          onChange={(source) => updateProfile("source", source)}
          showName={profile.showName}
          showPrefix={profile.showPrefix}
          onSampleFileChange={setLocalSampleFilename}
        />
      ),
    },
    {
      id: "audio",
      label: "Audio",
      icon: "",
      content: (
        <AudioTab value={profile.audio} onChange={(audio) => updateProfile("audio", audio)} />
      ),
    },
    {
      id: "schedule-release",
      label: "Sched & Release",
      icon: "",
      content: (
        <ScheduleReleaseTab
          scheduleValue={profile.schedule}
          onScheduleChange={(schedule) => updateProfile("schedule", schedule)}
          releaseValue={profile.source.release}
          onReleaseChange={(release) =>
            updateProfile("source", { ...profile.source, release })
          }
        />
      ),
    },
    {
      id: "metadata",
      label: "Metadata",
      icon: "",
      content: (
        <MetadataTab
          value={profile.metadata}
          onChange={(metadata) => updateProfile("metadata", metadata)}
          sourcePattern={profile.source.filePattern}
          sampleFilename={profile.source.sampleFilename || localSampleFilename}
          hasSchedule={!!profile.schedule?.enabled}
          showName={profile.showName || profile.name}
          showPrefix={profile.showPrefix}
        />
      ),
    },
    {
      id: "export",
      label: "Export",
      icon: "",
      content: (
        <ExportTab
          value={profile.export}
          onChange={(exportConfig) => updateProfile("export", exportConfig)}
        />
      ),
    },
    {
      id: "promo",
      label: "Promo",
      icon: "",
      content: (
        <PromoTab
          value={profile.promo}
          onChange={(promo) => updateProfile("promo", promo)}
          mainAudio={profile.audio}
          mainExport={profile.export}
          source={profile.source}
        />
      ),
    },
  ];

  return (
    <div style={containerStyle}>
      <Header
        title={isNew ? "New Profile" : "Edit Profile"}
        subtitle={isNew ? "Create a new show profile" : `Editing: ${profile.name}`}
        actions={
          <div style={{ display: "flex", gap: "12px" }}>
            <Button variant="ghost" onClick={handleCancel}>
              Cancel
            </Button>
            <Button onClick={handleSave} loading={saving}>
              {isNew ? "Create Profile" : "Save Changes"}
            </Button>
          </div>
        }
      />

      {/* Profile Name */}
      <Card>
        <label
          style={{
            display: "block",
            marginBottom: tokens.spacing.sm,
            color: colors.ink.medium,
            fontSize: tokens.fontSize.sm,
            fontWeight: tokens.fontWeight.medium,
          }}
        >
          Profile Name
        </label>
        <input
          type="text"
          style={nameInputStyle}
          value={profile.name}
          onChange={(e) => updateProfile("name", e.target.value)}
          placeholder="Enter profile name..."
        />
      </Card>

      {/* Show Information */}
      <Card
        title="Show Information"
        subtitle="Full show name and code prefix for identification and invoicing"
      >
        <div style={{ display: "flex", flexDirection: "column", gap: tokens.spacing.md }}>
          <div>
            <label
              style={{
                display: "block",
                marginBottom: tokens.spacing.sm,
                color: colors.ink.medium,
                fontSize: tokens.fontSize.sm,
                fontWeight: tokens.fontWeight.medium,
              }}
            >
              Show Name (Full)
            </label>
            <input
              type="text"
              style={{
                padding: "8px 12px",
                fontSize: tokens.fontSize.md,
                backgroundColor: colors.background.secondary,
                border: `${tokens.brushStroke.thin} solid ${colors.ink.faint}`,
                borderRadius: tokens.borderRadius.md,
                color: colors.ink.darkest,
                outline: "none",
                width: "100%",
                maxWidth: "400px",
                fontFamily: "inherit",
              }}
              value={profile.showName || ""}
              onChange={(e) => updateProfile("showName", e.target.value)}
              placeholder="e.g., In Tune Radio"
            />
            <div
              style={{
                marginTop: tokens.spacing.xs,
                fontSize: tokens.fontSize.xs,
                color: colors.ink.light,
              }}
            >
              Full name used for invoicing and display (e.g., "In Tune Radio")
            </div>
          </div>

          <div>
            <label
              style={{
                display: "block",
                marginBottom: tokens.spacing.sm,
                color: colors.ink.medium,
                fontSize: tokens.fontSize.sm,
                fontWeight: tokens.fontWeight.medium,
              }}
            >
              Show Prefix/Code
            </label>
            <input
              type="text"
              style={{
                padding: "8px 12px",
                fontSize: tokens.fontSize.md,
                backgroundColor: colors.background.secondary,
                border: `${tokens.brushStroke.thin} solid ${colors.ink.faint}`,
                borderRadius: tokens.borderRadius.md,
                color: colors.ink.darkest,
                outline: "none",
                width: "100%",
                maxWidth: "200px",
                fontFamily: "monospace",
                fontWeight: tokens.fontWeight.medium,
              }}
              value={profile.showPrefix || ""}
              onChange={(e) => updateProfile("showPrefix", e.target.value.toUpperCase())}
              placeholder="e.g., ITR"
              maxLength={10}
            />
            <div
              style={{
                marginTop: tokens.spacing.xs,
                fontSize: tokens.fontSize.xs,
                color: colors.ink.light,
              }}
            >
              Short code extracted from filename pattern (e.g., "ITR", "ABCMS")
            </div>
          </div>
        </div>
      </Card>

      {/* Tabbed Configuration */}
      <Tabs tabs={tabs} defaultTab="source" />
    </div>
  );
};
