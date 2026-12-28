/**
 * WeatherSettingsModal — location, delivery, metadata defaults, editable
 * script text pools (greetings / intro variants / sign-off variants, v2),
 * the DST toggle, and the broadcast processing preset.
 *
 * Modal chrome mirrors DayDetailsModal (overlay + centered card, backdrop
 * click to close) so the app has one consistent modal idiom.
 */
import React, { useEffect, useState } from "react";
import { Button, Card, Input, Toggle, useToast } from "../";
import { PathSelector } from "../forms";
import { useTheme } from "../../theme";
import { LocationPicker } from "./LocationPicker";
import { VariantPoolEditor } from "./VariantPoolEditor";
import { useBackdropClose } from "../../hooks/useBackdropClose";
import { cleanPool } from "../../utils/variantPool";
import type { WeatherSettings } from "../../../shared/weatherTypes";

interface WeatherSettingsModalProps {
  open: boolean;
  settings: WeatherSettings;
  onClose: () => void;
  onSaved: (s: WeatherSettings) => void;
}

export const WeatherSettingsModal: React.FC<WeatherSettingsModalProps> = ({
  open,
  settings,
  onClose,
  onSaved,
}) => {
  const { colors, tokens } = useTheme();
  const { toast } = useToast();

  const [form, setForm] = useState<WeatherSettings>(settings);
  const [saving, setSaving] = useState(false);

  // Closes only when the gesture both started AND ended on the backdrop, so
  // selecting text and releasing outside no longer dismisses the dialog.
  const backdrop = useBackdropClose(onClose);

  // Reseed the form whenever the modal (re)opens with the latest settings —
  // otherwise a second open after external changes would show stale values.
  useEffect(() => {
    if (open) setForm(settings);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, settings]);

  if (!open) return null;

  const handleSave = async () => {
    setSaving(true);
    try {
      // An empty row is an in-progress edit, not a variant — drop blanks so the
      // stored pools contain only things that can actually go to air.
      const cleaned: WeatherSettings = {
        ...form,
        intros: cleanPool(form.intros),
        signoffs: cleanPool(form.signoffs),
      };
      const res = await window.bridgeApi.weatherSaveSettings(cleaned);
      if (res.success) {
        toast({ type: "success", title: "Weather settings saved" });
        onSaved(cleaned);
        onClose();
      } else {
        toast({ type: "error", title: "Save failed", message: res.error });
      }
    } catch (err) {
      toast({ type: "error", title: "Save failed", message: err instanceof Error ? err.message : String(err) });
    } finally {
      setSaving(false);
    }
  };

  // ── Styles ────────────────────────────────────────────────────────────────
  const overlayStyle: React.CSSProperties = {
    position: "fixed",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: "rgba(0, 0, 0, 0.7)",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    zIndex: 1000,
  };

  const modalStyle: React.CSSProperties = {
    backgroundColor: colors.background.primary,
    borderRadius: tokens.borderRadius.lg,
    border: `${tokens.brushStroke.medium} solid ${colors.ink.faint}`,
    boxShadow: colors.shadow.strong,
    width: "90%",
    maxWidth: "720px",
    maxHeight: "85vh",
    display: "flex",
    flexDirection: "column",
    overflow: "hidden",
  };

  const headerStyle: React.CSSProperties = {
    padding: tokens.spacing.lg,
    borderBottom: `${tokens.brushStroke.thin} solid ${colors.ink.faint}`,
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
  };

  const titleStyle: React.CSSProperties = {
    fontSize: tokens.fontSize.xl,
    fontWeight: tokens.fontWeight.semibold,
    color: colors.ink.darkest,
    margin: 0,
  };

  const contentStyle: React.CSSProperties = {
    padding: tokens.spacing.lg,
    overflowY: "auto",
    flex: 1,
    display: "flex",
    flexDirection: "column",
    gap: tokens.spacing.lg,
  };

  const sectionTitleStyle: React.CSSProperties = {
    fontSize: tokens.fontSize.md,
    fontWeight: tokens.fontWeight.semibold,
    color: colors.ink.darkest,
    marginBottom: tokens.spacing.sm,
  };

  const helpTextStyle: React.CSSProperties = {
    fontSize: tokens.fontSize.xs,
    color: colors.ink.light,
    marginBottom: tokens.spacing.sm,
  };

  const poolTextareaStyle: React.CSSProperties = {
    width: "100%",
    padding: "8px 10px",
    fontSize: tokens.fontSize.sm,
    fontFamily: "inherit",
    lineHeight: 1.5,
    color: colors.ink.darkest,
    backgroundColor: colors.background.secondary,
    border: `1px solid ${colors.ink.faint}`,
    borderRadius: tokens.borderRadius.md,
    resize: "vertical",
    boxSizing: "border-box",
  };

  const gridStyle: React.CSSProperties = {
    display: "grid",
    gridTemplateColumns: "repeat(2, 1fr)",
    gap: tokens.spacing.md,
  };

  const footerStyle: React.CSSProperties = {
    padding: tokens.spacing.lg,
    borderTop: `${tokens.brushStroke.thin} solid ${colors.ink.faint}`,
    display: "flex",
    justifyContent: "flex-end",
    gap: tokens.spacing.sm,
  };

  const errorStyle: React.CSSProperties = {
    fontSize: tokens.fontSize.xs,
    color: colors.semantic.error,
    marginTop: tokens.spacing.xs,
  };

  return (
    <div style={overlayStyle} {...backdrop}>
      <div style={modalStyle}>
        <div style={headerStyle}>
          <h2 style={titleStyle}>Weather Settings</h2>
          <Button variant="ghost" size="sm" onClick={onClose}>
            ✕
          </Button>
        </div>

        <div style={contentStyle}>
          {/* ── Location ─────────────────────────────────────────────────── */}
          <div>
            <h3 style={sectionTitleStyle}>Location</h3>
            {/* Map + county coverage. Gridpoint resolution, the coordinate
                fields, and their error state all live inside the picker so
                there is exactly one owner of that logic. */}
            <LocationPicker
              latitude={form.latitude}
              longitude={form.longitude}
              forecastUrl={form.forecastUrl}
              alertCounties={form.alertCounties}
              areaNoun={form.areaNoun}
              onChange={(patch) => setForm((p) => ({ ...p, ...patch }))}
            />
            <div style={{ marginTop: tokens.spacing.md }}>
              <Input
                label="Contact Email"
                type="email"
                value={form.contactEmail}
                onChange={(e) => setForm((p) => ({ ...p, contactEmail: e.target.value }))}
                helperText="Required by NWS for the API's User-Agent header."
              />
            </div>
          </div>

          {/* ── Delivery ─────────────────────────────────────────────────── */}
          <div>
            <h3 style={sectionTitleStyle}>Delivery</h3>
            <PathSelector
              label="Destination Folder"
              type="folder"
              value={form.destinationPath}
              onChange={(p) => setForm((prev) => ({ ...prev, destinationPath: p }))}
            />
            <div style={{ marginTop: tokens.spacing.sm }}>
              <Input
                label="Filename Template"
                value={form.filenameTemplate}
                onChange={(e) => setForm((p) => ({ ...p, filenameTemplate: e.target.value }))}
                helperText="Tokens: {YYYYMMDD} {daypart} {DOTW} (weekday of the covered date, e.g. Saturday)"
              />
            </div>
          </div>

          {/* ── Metadata defaults ───────────────────────────────────────── */}
          <div>
            <h3 style={sectionTitleStyle}>Metadata Defaults</h3>
            <div style={gridStyle}>
              <Input
                label="Title Template"
                value={form.metadataDefaults.titleTemplate}
                onChange={(e) =>
                  setForm((p) => ({ ...p, metadataDefaults: { ...p.metadataDefaults, titleTemplate: e.target.value } }))
                }
                helperText="Tokens: {MM} {DD} {daypartLabel}"
              />
              <Input
                label="Artist"
                value={form.metadataDefaults.artist}
                onChange={(e) =>
                  setForm((p) => ({ ...p, metadataDefaults: { ...p.metadataDefaults, artist: e.target.value } }))
                }
              />
              <Input
                label="Cut ID"
                value={form.metadataDefaults.cutId}
                onChange={(e) =>
                  setForm((p) => ({ ...p, metadataDefaults: { ...p.metadataDefaults, cutId: e.target.value } }))
                }
              />
              <Input
                label="Category"
                value={form.metadataDefaults.category}
                onChange={(e) =>
                  setForm((p) => ({ ...p, metadataDefaults: { ...p.metadataDefaults, category: e.target.value } }))
                }
              />
            </div>
          </div>

          {/* ── Script text (v2: editable pools; variants ROTATE, one per
                 script — they never stack) ─────────────────────────────── */}
          <div>
            <h3 style={sectionTitleStyle}>Greetings</h3>
            <p style={helpTextStyle}>
              Opens the script for that block. Weekend midnight–5 PM cuts skip the greeting
              (one cut airs across morning and afternoon).
            </p>
            <div style={{ display: "flex", flexDirection: "column", gap: tokens.spacing.sm }}>
              <Input
                label="Morning"
                value={form.greetings.morning}
                onChange={(e) => setForm((p) => ({ ...p, greetings: { ...p.greetings, morning: e.target.value } }))}
              />
              <Input
                label="Afternoon"
                value={form.greetings.afternoon}
                onChange={(e) => setForm((p) => ({ ...p, greetings: { ...p.greetings, afternoon: e.target.value } }))}
              />
              <Input
                label="Evening"
                value={form.greetings.evening}
                onChange={(e) => setForm((p) => ({ ...p, greetings: { ...p.greetings, evening: e.target.value } }))}
              />
            </div>
          </div>

          <div>
            <h3 style={sectionTitleStyle}>Intro variants</h3>
            <p style={helpTextStyle}>
              Each delivered script uses the next variant in rotation. The rotation advances
              only when a recording is delivered, so the preview stays put between takes.
            </p>
            <VariantPoolEditor
              value={form.intros}
              onChange={(intros) => setForm((p) => ({ ...p, intros }))}
              itemNoun="intro"
            />
          </div>

          <div>
            <h3 style={sectionTitleStyle}>Sign-off variants</h3>
            <p style={helpTextStyle}>
              Each entry must be a <strong>complete</strong> sign-off, including the streaming
              mention — one airs on its own at the end of every script. Add seasonal lines
              (Christmas stream, etc.) here when relevant and remove them after.
            </p>
            <VariantPoolEditor
              value={form.signoffs}
              onChange={(signoffs) => setForm((p) => ({ ...p, signoffs }))}
              itemNoun="sign-off"
            />
            <div style={{ marginTop: tokens.spacing.sm }}>
              <Toggle
                label="Daylight-saving reminder (appended to every script while on)"
                checked={form.dstReminder}
                onChange={(v) => setForm((p) => ({ ...p, dstReminder: v }))}
              />
            </div>
          </div>

          {/* ── Broadcast preset ─────────────────────────────────────────
              Collapsed by default: most sessions never touch
              the processing chain; keeping it folded keeps the modal short.
              Same numeric-Input grid layout as AudioTab, no waveform preview
              (YAGNI per plan). */}
          <Card title="Broadcast Preset" collapsible defaultExpanded={false}>
            <div style={gridStyle}>
              <Input
                label="Compression Threshold (dB)"
                type="number"
                value={form.preset.compression.threshold}
                onChange={(e) =>
                  setForm((p) => ({
                    ...p,
                    preset: { ...p.preset, compression: { ...p.preset.compression, threshold: parseFloat(e.target.value) || 0 } },
                  }))
                }
              />
              <Input
                label="Compression Ratio"
                type="number"
                step="0.5"
                value={form.preset.compression.ratio}
                onChange={(e) =>
                  setForm((p) => ({
                    ...p,
                    preset: { ...p.preset, compression: { ...p.preset.compression, ratio: parseFloat(e.target.value) || 1 } },
                  }))
                }
              />
              <Input
                label="Attack (ms)"
                type="number"
                step="0.5"
                value={form.preset.compression.attack}
                onChange={(e) =>
                  setForm((p) => ({
                    ...p,
                    preset: { ...p.preset, compression: { ...p.preset.compression, attack: parseFloat(e.target.value) || 1 } },
                  }))
                }
              />
              <Input
                label="Release (ms)"
                type="number"
                value={form.preset.compression.release}
                onChange={(e) =>
                  setForm((p) => ({
                    ...p,
                    preset: { ...p.preset, compression: { ...p.preset.compression, release: parseFloat(e.target.value) || 100 } },
                  }))
                }
              />
              <Input
                label="Target LUFS"
                type="number"
                value={form.preset.normalization.targetLufs}
                onChange={(e) =>
                  setForm((p) => ({
                    ...p,
                    preset: { ...p.preset, normalization: { ...p.preset.normalization, targetLufs: parseFloat(e.target.value) || 0 } },
                  }))
                }
              />
              <Input
                label="True Peak (dBTP)"
                type="number"
                step="0.1"
                value={form.preset.normalization.truePeak}
                onChange={(e) =>
                  setForm((p) => ({
                    ...p,
                    preset: { ...p.preset, normalization: { ...p.preset.normalization, truePeak: parseFloat(e.target.value) || 0 } },
                  }))
                }
              />
              <Input
                label="LRA Target (LU)"
                type="number"
                value={form.preset.normalization.lra}
                onChange={(e) =>
                  setForm((p) => ({
                    ...p,
                    preset: { ...p.preset, normalization: { ...p.preset.normalization, lra: parseFloat(e.target.value) || 7 } },
                  }))
                }
              />
            </div>
          </Card>
        </div>

        <div style={footerStyle}>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={saving} onClick={handleSave}>
            Save
          </Button>
        </div>
      </div>
    </div>
  );
};
