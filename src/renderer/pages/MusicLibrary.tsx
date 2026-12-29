/**
 * Music Library Page — per-cart catalog metadata for PRO compliance reports.
 *
 * Three sections:
 *  1. Catalog summary    — track count, recent imports
 *  2. CSV import         — two-phase flow (inspect → confirm mapping → import)
 *  3. Saved mappings     — built-in presets + user-saved mappings
 *
 * The importer is modular: any CSV shape can be mapped to the canonical
 * MusicTrack fields. NaturalLog is the current source; Radiologik / Apple
 * Music are planned and will plug into the same flow without code changes.
 */
import React, { useState, useEffect, useCallback } from "react";
import type {
  MusicTrack,
  MusicImportMapping,
  MusicCsvInspection,
  MusicLibrarySchemaField,
  MusicImportRequest,
} from "../../shared/musicLibraryTypes";
import { Button, Card, ExperimentalNotice, Input, Select, useToast, useConfirm } from "../components/ui";
import { useTheme } from "../theme";

interface MusicLibraryProps {
  onNavigate: (path: string) => void;
}

/**
 * Schema fields the user can map source columns to. Order here drives the
 * dropdown order in the mapping editor — keep cartId at the top because
 * it's the only required field.
 */
const SCHEMA_FIELDS: Array<{ value: MusicLibrarySchemaField | ""; label: string }> = [
  { value: "", label: "— Ignore —" },
  { value: "cartId", label: "Cart ID (required)" },
  { value: "title", label: "Title" },
  { value: "artist", label: "Artist" },
  { value: "composer", label: "Composer" },
  { value: "publisher", label: "Publisher" },
  { value: "isrc", label: "ISRC" },
  { value: "iswc", label: "ISWC" },
  { value: "album", label: "Album" },
  { value: "label", label: "Label" },
  { value: "durationSeconds", label: "Duration (seconds)" },
  { value: "licenseSource", label: "License / PRO" },
];

export const MusicLibrary: React.FC<MusicLibraryProps> = ({ onNavigate: _onNavigate }) => {
  const { colors, tokens } = useTheme();
  const { toast } = useToast();
  const { confirm } = useConfirm();

  // ─── Catalog state ─────────────────────────────────────────────────────────
  const [trackCount, setTrackCount] = useState<number>(0);
  const [recentTracks, setRecentTracks] = useState<MusicTrack[]>([]);
  const [mappings, setMappings] = useState<MusicImportMapping[]>([]);

  // ─── Import-flow state ─────────────────────────────────────────────────────
  // null = no import in progress; once set, we render the mapping editor.
  const [inspection, setInspection] = useState<MusicCsvInspection | null>(null);
  const [editedMap, setEditedMap] = useState<Record<string, MusicLibrarySchemaField | "">>({});
  const [savePresetName, setSavePresetName] = useState("");
  const [savePresetSystem, setSavePresetSystem] = useState("");
  const [importing, setImporting] = useState(false);

  // ─── Data loading ──────────────────────────────────────────────────────────
  const loadAll = useCallback(async () => {
    try {
      const [countRes, tracksRes, mapsRes] = await Promise.all([
        window.bridgeApi.musicLibraryCountTracks(),
        window.bridgeApi.musicLibraryListTracks(25, 0),
        window.bridgeApi.musicLibraryListMappings(),
      ]);
      if (countRes.success && typeof countRes.data === "number") setTrackCount(countRes.data);
      if (tracksRes.success && tracksRes.data) setRecentTracks(tracksRes.data);
      if (mapsRes.success && mapsRes.data) setMappings(mapsRes.data);
    } catch (err) {
      console.error("[MusicLibrary] loadAll failed:", err);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  // ─── Import handlers ───────────────────────────────────────────────────────

  const handlePickAndInspect = async () => {
    try {
      const fileRes = await window.bridgeApi.openFile({
        title: "Select music library export (CSV)",
        filters: [{ name: "CSV", extensions: ["csv", "tsv", "txt"] }],
      });
      if (!fileRes.success || !fileRes.data) return;

      const inspRes = await window.bridgeApi.musicLibraryInspectCsv(fileRes.data);
      if (!inspRes.success || !inspRes.data) {
        toast({ type: "error", title: "Failed to read CSV", message: inspRes.error });
        return;
      }
      const insp = inspRes.data;
      setInspection(insp);
      // Seed the editable map from the matched preset (if any) or from the
      // heuristic suggestion. The editor falls back to "" (ignore) for any
      // header neither source recognized.
      const seed: Record<string, MusicLibrarySchemaField | ""> = {};
      const source = insp.matchedMapping?.columnMap ?? insp.suggestedColumnMap;
      for (const h of insp.header) seed[h] = source[h] ?? "";
      setEditedMap(seed);
      // Pre-fill the "save as preset" fields if this is an unrecognized shape.
      if (!insp.matchedMapping) {
        setSavePresetName(insp.filename.replace(/\.[^.]+$/, ""));
        setSavePresetSystem("");
      }
    } catch (err) {
      console.error("[MusicLibrary] inspect failed:", err);
      toast({ type: "error", title: "Import error", message: String(err) });
    }
  };

  const handleConfirmImport = async () => {
    if (!inspection) return;
    if (!Object.values(editedMap).includes("cartId")) {
      toast({
        type: "error",
        title: "Cart ID required",
        message: 'You must map at least one column to "Cart ID" before importing.',
      });
      return;
    }

    setImporting(true);
    try {
      const req: MusicImportRequest = {
        filePath: inspection.filePath,
        columnMap: editedMap,
        // Only save the mapping when this is a new shape AND the user gave it
        // a name. Re-imports of a known shape skip the save step.
        saveMapping:
          !inspection.matchedMapping && savePresetName.trim()
            ? {
                name: savePresetName.trim(),
                sourceSystem: savePresetSystem.trim() || null,
              }
            : undefined,
      };
      const res = await window.bridgeApi.musicLibraryImportCsv(req);
      if (!res.success || !res.data) {
        toast({ type: "error", title: "Import failed", message: res.error });
        return;
      }
      const { rowsImported, rowsSkipped, warnings } = res.data;
      toast({
        type: "success",
        title: `Imported ${rowsImported} track${rowsImported === 1 ? "" : "s"}`,
        message: rowsSkipped > 0 ? `${rowsSkipped} row(s) skipped — see console for details.` : undefined,
      });
      if (warnings.length > 0) {
        console.warn("[MusicLibrary] import warnings:", warnings);
      }
      setInspection(null);
      setEditedMap({});
      setSavePresetName("");
      setSavePresetSystem("");
      loadAll();
    } catch (err) {
      console.error("[MusicLibrary] import failed:", err);
      toast({ type: "error", title: "Import error", message: String(err) });
    } finally {
      setImporting(false);
    }
  };

  const handleCancelImport = () => {
    setInspection(null);
    setEditedMap({});
    setSavePresetName("");
    setSavePresetSystem("");
  };

  const handleDeleteMapping = async (m: MusicImportMapping) => {
    const ok = await confirm({
      type: "warning",
      title: "Delete mapping?",
      message: `"${m.name}" will be removed.`,
      detail: "Future imports of this CSV shape will fall back to a fresh suggestion.",
      confirmLabel: "Delete",
    });
    if (!ok) return;
    const res = await window.bridgeApi.musicLibraryDeleteMapping(m.id);
    if (res.success) {
      toast({ type: "success", title: "Mapping deleted" });
      loadAll();
    } else {
      toast({ type: "error", title: "Delete failed", message: res.error });
    }
  };

  const handleClearCatalog = async () => {
    const ok = await confirm({
      type: "danger",
      title: "Wipe music library?",
      message: `This deletes all ${trackCount} cataloged tracks.`,
      detail: "To get them back, you would need to import your CSV files again.",
      confirmLabel: "Delete all",
    });
    if (!ok) return;
    const res = await window.bridgeApi.musicLibraryDeleteAllTracks();
    if (res.success) {
      toast({ type: "success", title: `Removed ${res.data ?? 0} tracks` });
      loadAll();
    } else {
      toast({ type: "error", title: "Clear failed", message: res.error });
    }
  };

  // ─── Styles ────────────────────────────────────────────────────────────────
  const pageStyle: React.CSSProperties = {
    display: "flex",
    flexDirection: "column",
    gap: tokens.spacing.lg,
  };
  const sectionTitleStyle: React.CSSProperties = {
    fontSize: tokens.fontSize.lg,
    fontWeight: tokens.fontWeight.semibold,
    color: colors.ink.darkest,
    marginBottom: tokens.spacing.sm,
  };
  const subTextStyle: React.CSSProperties = {
    fontSize: tokens.fontSize.sm,
    color: colors.ink.medium,
  };
  const tableStyle: React.CSSProperties = {
    width: "100%",
    borderCollapse: "collapse",
    fontSize: tokens.fontSize.sm,
  };
  const thStyle: React.CSSProperties = {
    textAlign: "left",
    padding: tokens.spacing.sm,
    borderBottom: `${tokens.brushStroke.thin} solid ${colors.ink.faint}`,
    color: colors.ink.medium,
    fontWeight: tokens.fontWeight.medium,
  };
  const tdStyle: React.CSSProperties = {
    padding: tokens.spacing.sm,
    borderBottom: `${tokens.brushStroke.thin} solid ${colors.ink.faint}`,
    color: colors.ink.darkest,
  };

  return (
    <div style={pageStyle}>
      <header>
        <h1 style={{ fontSize: tokens.fontSize.xl, fontWeight: tokens.fontWeight.bold, color: colors.ink.darkest, marginBottom: tokens.spacing.xs }}>
          Music Library
        </h1>
        <p style={subTextStyle}>
          Per-cart details of your music, such as title, artist, composer and publisher.
        </p>
      </header>

      <ExperimentalNotice>
        Importing and mapping your music hasn&apos;t been fully tested, and Airchain doesn&apos;t
        make licensing reports from it yet.
      </ExperimentalNotice>

      {/* ─── Catalog summary ─────────────────────────────────────────────── */}
      <Card>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: tokens.spacing.md }}>
          <div>
            <div style={sectionTitleStyle}>Catalog</div>
            <div style={subTextStyle}>
              {trackCount.toLocaleString()} track{trackCount === 1 ? "" : "s"} cataloged
            </div>
          </div>
          <div style={{ display: "flex", gap: tokens.spacing.sm }}>
            <Button onClick={handlePickAndInspect} variant="primary" disabled={!!inspection}>
              Import CSV…
            </Button>
            <Button onClick={handleClearCatalog} variant="ghost" disabled={trackCount === 0}>
              Clear All
            </Button>
          </div>
        </div>
      </Card>

      {/* ─── Active import (mapping editor) ──────────────────────────────── */}
      {inspection && (
        <Card>
          <div style={sectionTitleStyle}>
            Map columns — {inspection.filename}
          </div>
          <div style={{ ...subTextStyle, marginBottom: tokens.spacing.md }}>
            {inspection.matchedMapping ? (
              <>Matched saved mapping: <strong>{inspection.matchedMapping.name}</strong></>
            ) : (
              <>Unrecognized CSV shape — review the suggested mapping below. Cart&nbsp;ID is required.</>
            )}
            {" · "}
            {inspection.totalRows.toLocaleString()} data row{inspection.totalRows === 1 ? "" : "s"}
          </div>

          <table style={tableStyle}>
            <thead>
              <tr>
                <th style={thStyle}>Source column</th>
                <th style={thStyle}>Maps to</th>
                <th style={thStyle}>Sample value</th>
              </tr>
            </thead>
            <tbody>
              {inspection.header.map((h) => (
                <tr key={h}>
                  <td style={{ ...tdStyle, fontFamily: "monospace" }}>{h}</td>
                  <td style={tdStyle}>
                    <Select
                      value={editedMap[h] ?? ""}
                      onChange={(v) =>
                        setEditedMap((prev) => ({ ...prev, [h]: v as MusicLibrarySchemaField | "" }))
                      }
                      options={SCHEMA_FIELDS.map((f) => ({ value: f.value, label: f.label }))}
                    />
                  </td>
                  <td style={{ ...tdStyle, color: colors.ink.medium }}>
                    {inspection.sampleRows[0]?.[h] ?? <em style={{ color: colors.ink.light }}>—</em>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          {!inspection.matchedMapping && (
            <div
              style={{
                marginTop: tokens.spacing.md,
                padding: tokens.spacing.md,
                backgroundColor: colors.background.secondary,
                borderRadius: tokens.borderRadius.md,
              }}
            >
              <div style={{ ...subTextStyle, marginBottom: tokens.spacing.sm }}>
                Save this mapping so future imports of the same shape skip this step.
              </div>
              <div style={{ display: "flex", gap: tokens.spacing.sm }}>
                <Input
                  value={savePresetName}
                  onChange={(e) => setSavePresetName(e.target.value)}
                  placeholder="Mapping name (e.g., NaturalLog Library Export)"
                  style={{ flex: 2 }}
                />
                <Input
                  value={savePresetSystem}
                  onChange={(e) => setSavePresetSystem(e.target.value)}
                  placeholder="Source system (optional)"
                  style={{ flex: 1 }}
                />
              </div>
            </div>
          )}

          {inspection.parserWarnings.length > 0 && (
            <div
              style={{
                marginTop: tokens.spacing.md,
                color: colors.semantic.warning,
                fontSize: tokens.fontSize.xs,
              }}
            >
              Parser warnings: {inspection.parserWarnings.slice(0, 3).join(" · ")}
              {inspection.parserWarnings.length > 3 ? ` (+${inspection.parserWarnings.length - 3} more)` : ""}
            </div>
          )}

          <div style={{ display: "flex", gap: tokens.spacing.sm, marginTop: tokens.spacing.md, justifyContent: "flex-end" }}>
            <Button onClick={handleCancelImport} variant="ghost" disabled={importing}>Cancel</Button>
            <Button onClick={handleConfirmImport} variant="primary" disabled={importing}>
              {importing ? "Importing…" : `Import ${inspection.totalRows.toLocaleString()} rows`}
            </Button>
          </div>
        </Card>
      )}

      {/* ─── Saved mappings ──────────────────────────────────────────────── */}
      <Card>
        <div style={sectionTitleStyle}>Saved Mappings</div>
        {mappings.length === 0 ? (
          <div style={subTextStyle}>No mappings saved yet.</div>
        ) : (
          <table style={tableStyle}>
            <thead>
              <tr>
                <th style={thStyle}>Name</th>
                <th style={thStyle}>Source</th>
                <th style={thStyle}>Last used</th>
                <th style={thStyle}></th>
              </tr>
            </thead>
            <tbody>
              {mappings.map((m) => (
                <tr key={m.id}>
                  <td style={tdStyle}>
                    {m.name}
                    {m.isDefault && (
                      <span style={{ marginLeft: tokens.spacing.xs, fontSize: tokens.fontSize.xs, color: colors.ink.light }}>
                        (built-in)
                      </span>
                    )}
                  </td>
                  <td style={tdStyle}>{m.sourceSystem ?? "—"}</td>
                  <td style={tdStyle}>
                    {m.lastUsedAt ? new Date(m.lastUsedAt).toLocaleString() : "Never"}
                  </td>
                  <td style={{ ...tdStyle, textAlign: "right" }}>
                    <Button onClick={() => handleDeleteMapping(m)} variant="ghost" size="sm">
                      Delete
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      {/* ─── Recent tracks ───────────────────────────────────────────────── */}
      <Card>
        <div style={sectionTitleStyle}>Recent Tracks</div>
        {recentTracks.length === 0 ? (
          <div style={subTextStyle}>No tracks cataloged yet — import a CSV to get started.</div>
        ) : (
          <table style={tableStyle}>
            <thead>
              <tr>
                <th style={thStyle}>Cart</th>
                <th style={thStyle}>Title</th>
                <th style={thStyle}>Artist</th>
                <th style={thStyle}>ISRC</th>
                <th style={thStyle}>Duration</th>
                <th style={thStyle}>License</th>
              </tr>
            </thead>
            <tbody>
              {recentTracks.map((t) => (
                <tr key={t.cartId}>
                  <td style={{ ...tdStyle, fontFamily: "monospace" }}>{t.cartId}</td>
                  <td style={tdStyle}>{t.title ?? <em style={{ color: colors.ink.light }}>—</em>}</td>
                  <td style={tdStyle}>{t.artist ?? <em style={{ color: colors.ink.light }}>—</em>}</td>
                  <td style={{ ...tdStyle, fontFamily: "monospace", fontSize: tokens.fontSize.xs }}>
                    {t.isrc ?? <em style={{ color: colors.ink.light }}>—</em>}
                  </td>
                  <td style={tdStyle}>
                    {t.durationSeconds != null
                      ? `${Math.floor(t.durationSeconds / 60)}:${String(t.durationSeconds % 60).padStart(2, "0")}`
                      : "—"}
                  </td>
                  <td style={tdStyle}>{t.licenseSource ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
};
