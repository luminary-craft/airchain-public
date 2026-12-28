/**
 * FinalizePanel — metadata review + Process & Deliver.
 *
 * Metadata is pre-filled from settings.metadataDefaults and the daypart (title
 * template tokens, CART start/end from daypart.cart) but every field stays
 * editable — the announcer might need a one-off correction (e.g. a special
 * segment title) without opening Settings.
 */
import React, { useEffect, useState } from "react";
import { Card, Button, Input, useToast } from "../";
import { useTheme } from "../../theme";
import type { WeatherDaypart, WeatherSettings } from "../../../shared/weatherTypes";
import type { AudioProcessingConfig } from "../../../shared/types";

interface FinalizePanelProps {
  daypart: WeatherDaypart;
  takePath: string | null;
  /** Per-take processing chain from the editor; delivered as presetOverride. */
  takePreset: AudioProcessingConfig | null;
  scriptText: string;
  settings: WeatherSettings;
  onDelivered: () => void;
}

interface MetadataFormState {
  title: string;
  artist: string;
  cutId: string;
  category: string;
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
}

/** Applies the title template tokens: {MM} {DD} from daypart.date, {daypartLabel}. */
const buildTitle = (template: string, daypart: WeatherDaypart): string => {
  const [, mm, dd] = daypart.date.match(/^\d{4}-(\d{2})-(\d{2})$/) ?? [null, "??", "??"];
  return template
    .replace("{MM}", mm)
    .replace("{DD}", dd)
    .replace("{daypartLabel}", daypart.label);
};

const buildMetadata = (settings: WeatherSettings, daypart: WeatherDaypart): MetadataFormState => ({
  title: buildTitle(settings.metadataDefaults.titleTemplate, daypart),
  artist: settings.metadataDefaults.artist,
  cutId: settings.metadataDefaults.cutId,
  category: settings.metadataDefaults.category,
  startDate: daypart.cart.startDate,
  startTime: daypart.cart.startTime,
  endDate: daypart.cart.endDate,
  endTime: daypart.cart.endTime,
});

export const FinalizePanel: React.FC<FinalizePanelProps> = ({
  daypart,
  takePath,
  takePreset,
  scriptText,
  settings,
  onDelivered,
}) => {
  const { colors, tokens } = useTheme();
  const { toast } = useToast();

  const [metadata, setMetadata] = useState<MetadataFormState>(() => buildMetadata(settings, daypart));
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loggedWarning, setLoggedWarning] = useState(false);

  // Re-derive prefill only when the SELECTED DAYPART actually changes
  // (chip switch). WHY primitive deps (key/date), not the settings object:
  // every loadPage() returns a fresh settings reference, so depending on it
  // would (a) clobber in-flight metadata edits on any page refresh and
  // (b) wipe the persistent "delivered but not logged" warning right after
  // onDelivered() triggers a reload — exactly when it must stay visible.
  useEffect(() => {
    setMetadata(buildMetadata(settings, daypart));
    setError(null);
    setLoggedWarning(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [daypart.key, daypart.date]);

  const update = (field: keyof MetadataFormState) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setMetadata((prev) => ({ ...prev, [field]: e.target.value }));

  const handleDeliver = async () => {
    if (!takePath) return;
    setProcessing(true);
    setError(null);
    setLoggedWarning(false);
    try {
      const res = await window.bridgeApi.weatherFinalize({
        takePath,
        script: scriptText,
        daypart,
        // Deliver with the exact chain previewed in the editor; falls back to
        // the saved preset main-side when null (announcer never opened it).
        presetOverride: takePreset ?? undefined,
        metadata,
      });
      if (!res.success || !res.data) {
        // Retry path: the take is preserved main-side (temp file untouched
        // on failure), so the button simply re-enables for another attempt.
        setError(res.error || "Delivery failed.");
        return;
      }
      const filename = res.data.deliveredPath.split(/[\\/]/).pop() ?? res.data.deliveredPath;
      toast({ type: "success", title: `Delivered ${filename}` });
      if (!res.data.loggedOk) {
        setLoggedWarning(true);
      }
      onDelivered();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Delivery failed.");
    } finally {
      setProcessing(false);
    }
  };

  // ── Styles ────────────────────────────────────────────────────────────────
  const gridStyle: React.CSSProperties = {
    display: "grid",
    gridTemplateColumns: "repeat(2, 1fr)",
    gap: tokens.spacing.md,
  };

  const destRowStyle: React.CSSProperties = {
    marginTop: tokens.spacing.md,
    padding: "10px 12px",
    borderRadius: tokens.borderRadius.md,
    border: `${tokens.brushStroke.thin} solid ${colors.ink.faint}`,
    backgroundColor: colors.background.secondary,
    fontSize: tokens.fontSize.sm,
    color: colors.ink.medium,
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    gap: tokens.spacing.sm,
  };

  const errorStyle: React.CSSProperties = {
    marginTop: tokens.spacing.sm,
    padding: "10px 12px",
    borderRadius: tokens.borderRadius.md,
    border: `1px solid ${colors.semantic.error}`,
    backgroundColor: `${colors.semantic.error}15`,
    color: colors.semantic.error,
    fontSize: tokens.fontSize.sm,
  };

  const warningStyle: React.CSSProperties = {
    marginTop: tokens.spacing.sm,
    padding: "10px 12px",
    borderRadius: tokens.borderRadius.md,
    border: `1px solid ${colors.semantic.warning}`,
    backgroundColor: `${colors.semantic.warning}15`,
    color: colors.semantic.warning,
    fontSize: tokens.fontSize.sm,
  };

  return (
    <Card title="Finalize">
      <div style={gridStyle}>
        <Input label="Title" value={metadata.title} onChange={update("title")} />
        <Input label="Artist" value={metadata.artist} onChange={update("artist")} />
        <Input label="Cut ID" value={metadata.cutId} onChange={update("cutId")} />
        <Input label="Category" value={metadata.category} onChange={update("category")} />
        <Input label="Start Date" value={metadata.startDate} onChange={update("startDate")} />
        <Input label="Start Time" value={metadata.startTime} onChange={update("startTime")} />
        <Input label="End Date" value={metadata.endDate} onChange={update("endDate")} />
        <Input label="End Time" value={metadata.endTime} onChange={update("endTime")} />
      </div>

      <div style={destRowStyle}>
        <span>
          Destination: <strong>{settings.destinationPath || "(not set)"}</strong>
        </span>
        <span style={{ fontSize: tokens.fontSize.xs, color: colors.ink.light }}>
          change in Weather settings
        </span>
      </div>

      {error && <div style={errorStyle}>{error}</div>}
      {loggedWarning && (
        <div style={warningStyle}>
          Delivered, but logging failed — the status banner may not update. Another announcer
          could see this daypart as not recorded.
        </div>
      )}

      <div style={{ marginTop: tokens.spacing.md }}>
        <Button variant="primary" disabled={!takePath} loading={processing} onClick={handleDeliver}>
          Process &amp; Deliver
        </Button>
      </div>
    </Card>
  );
};
