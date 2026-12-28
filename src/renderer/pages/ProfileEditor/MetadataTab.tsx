/**
 * MetadataTab - Configure metadata injection and file renaming.
 *
 * Key UX improvements over the original plain-Input design:
 *
 *  TokenTemplateInput  - Renders {token} placeholders as removable chip pills
 *                        with literal text spans inline.  Accepts dragged tokens
 *                        from the "Available Data Blocks" panel.  Has a ✎ Edit
 *                        toggle for raw-string power editing.
 *  FieldPreview        - Shows the resolved value for each metadata field inline,
 *                        just below the input, so users don't have to scroll to
 *                        the bottom preview card to verify a token substitution.
 *  PreviewValue        - Rich renderer used in the bottom Live Preview card that
 *                        highlights unresolved {tokens} differently from resolved values.
 */
import React, { useState, useEffect, useCallback, useMemo } from "react";
import { Card, Input, Button, TimePicker12h } from "../../components";
import { useTheme } from "../../theme";
import { substituteTokens } from "../../../main/services/metadataTokens";
import { CustomFieldsEditor } from "../../components/metadata";
import type { MetadataConfig } from "../../../shared/types";

// ─── Types ────────────────────────────────────────────────────────────────────

interface MetadataTabProps {
  value: MetadataConfig;
  onChange: (config: MetadataConfig) => void;
  sourcePattern?: string;
  sampleFilename?: string;
  hasSchedule?: boolean;
  /** Profile-level values for {showName} and {showPrefix} in the live preview. */
  showName?: string;
  showPrefix?: string;
}

// ─── Template segment utilities ───────────────────────────────────────────────

interface TokenSegment   { type: "token";   name: string; }
interface LiteralSegment { type: "literal"; text: string; }
type TemplateSegment = TokenSegment | LiteralSegment;

/**
 * Parse a template string like "{showPrefix}_{year}{month}{day}.wav" into an
 * ordered array of typed segments.
 *
 * WHY: Separating token segments from literal text segments lets
 * TokenTemplateInput render tokens as chips and literals as plain spans,
 * without any special-casing in the render logic.
 *
 * Supports date-math syntax: {day+3}, {month-1}, etc.
 */
function parseTemplateSegments(template: string): TemplateSegment[] {
  const segments: TemplateSegment[] = [];
  // Match {token} or {token+N} / {token-N} forms
  const regex = /\{(\w+(?:[+\-]\d+)?)\}/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(template)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ type: "literal", text: template.slice(lastIndex, match.index) });
    }
    segments.push({ type: "token", name: match[1] });
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < template.length) {
    segments.push({ type: "literal", text: template.slice(lastIndex) });
  }

  return segments;
}

/** Reconstruct a template string from an array of segments. */
function segmentsToTemplate(segments: TemplateSegment[]): string {
  return segments.map((s) => (s.type === "token" ? `{${s.name}}` : s.text)).join("");
}

// ─── TokenTemplateInput ───────────────────────────────────────────────────────

/**
 * A rich template field that renders {token} placeholders as removable chip
 * pills and literal text as inline monospace spans.
 *
 * WHY: Plain text inputs showing "{showPrefix}_{year}{month}{day}.wav" are
 * visually noisy and easy to mis-edit.  Chips make the semantic structure
 * immediately obvious and let users remove tokens with one click.
 *
 * Editing flows:
 *   1. Drag a chip from "Available Data Blocks" → appended at the end of the
 *      template.  (For precise positioning, use ✎ Edit mode.)
 *   2. Click ✕ on a chip → removes that token from the template.
 *   3. Click "✎ Edit" → reveals a raw text input; any changes sync back to
 *      the visual display.  Auto-returns to visual mode on blur.
 *
 * previewValue (optional): shows the resolved result inline beneath the field
 * when a sample filename is available.
 */
interface TokenTemplateInputProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  helperText?: string;
  /** Resolved preview string (from the parent's previewResult). */
  previewValue?: string;
}

const TokenTemplateInput: React.FC<TokenTemplateInputProps> = ({
  label,
  value,
  onChange,
  placeholder,
  helperText,
  previewValue,
}) => {
  const { colors, tokens } = useTheme();
  const [editMode, setEditMode] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);

  // Reparse whenever the template string changes
  const segments = useMemo(() => parseTemplateSegments(value), [value]);

  /** Remove the segment at `index`, merging any adjacent literal segments. */
  const removeSegment = (index: number) => {
    const next = segments.filter((_, i) => i !== index);
    // Merge adjacent literals to avoid string fragmentation
    const merged: TemplateSegment[] = [];
    for (const seg of next) {
      const last = merged[merged.length - 1];
      if (seg.type === "literal" && last?.type === "literal") {
        (last as LiteralSegment).text += seg.text;
      } else {
        merged.push({ ...seg });
      }
    }
    onChange(segmentsToTemplate(merged));
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault(); // required to allow drop
    setIsDragOver(true);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    const raw = e.dataTransfer.getData("text/plain");
    // WHY validate format: only accept {token} strings from the Data Blocks panel,
    // not arbitrary text that may have been dragged from elsewhere.
    if (/^\{\w+(?:[+\-]\d+)?\}$/.test(raw)) {
      onChange(value + raw);
    }
  };

  // ── Shared styles ────────────────────────────────────────────────────────

  const chipStyle: React.CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    gap: "4px",
    padding: "2px 8px",
    backgroundColor: colors.accent.primary,
    color: colors.background.primary,
    borderRadius: tokens.borderRadius.full,
    fontSize: tokens.fontSize.sm,
    fontWeight: tokens.fontWeight.medium,
    userSelect: "none",
  };

  const removeButtonStyle: React.CSSProperties = {
    background: "none",
    border: "none",
    cursor: "pointer",
    color: "inherit",
    opacity: 0.75,
    padding: 0,
    fontSize: "10px",
    lineHeight: 1,
    display: "flex",
    alignItems: "center",
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: tokens.spacing.xs }}>
      {/* Label */}
      <label
        style={{
          fontSize: tokens.fontSize.sm,
          fontWeight: tokens.fontWeight.medium,
          color: colors.ink.dark,
        }}
      >
        {label}
      </label>

      {editMode ? (
        // ── Raw text edit mode ──────────────────────────────────────────────
        <>
          <input
            autoFocus
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onBlur={() => setEditMode(false)}
            placeholder={placeholder}
            style={{
              width: "100%",
              padding: "8px 12px",
              backgroundColor: colors.background.secondary,
              border: `1px solid ${colors.accent.primary}`,
              borderRadius: tokens.borderRadius.md,
              color: colors.ink.darkest,
              fontSize: tokens.fontSize.sm,
              fontFamily: "monospace",
              outline: "none",
              boxSizing: "border-box",
            }}
          />
          <button
            type="button"
            // WHY mouseDown+preventDefault: keeps the input focused while clicking
            // "Done", preventing the onBlur from firing before the button handler.
            onMouseDown={(e) => { e.preventDefault(); setEditMode(false); }}
            style={{
              alignSelf: "flex-start",
              background: "none",
              border: "none",
              cursor: "pointer",
              color: colors.accent.primary,
              fontSize: tokens.fontSize.xs,
              padding: 0,
            }}
          >
            ✓ Done
          </button>
        </>
      ) : (
        // ── Visual chip display mode ────────────────────────────────────────
        <>
          {/* Drop-zone / chip display */}
          <div
            role="textbox"
            aria-label={label}
            onDragOver={handleDragOver}
            onDragLeave={() => setIsDragOver(false)}
            onDrop={handleDrop}
            style={{
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              gap: "4px",
              padding: "8px 12px",
              minHeight: "42px",
              border: `1px solid ${isDragOver ? colors.accent.primary : colors.ink.faint}`,
              borderRadius: tokens.borderRadius.md,
              backgroundColor: isDragOver
                ? `${colors.accent.primary}0d`
                : colors.background.secondary,
              transition: "border-color 0.15s, background-color 0.15s",
              cursor: "default",
            }}
          >
            {segments.length === 0 ? (
              // Empty-state placeholder
              <span
                style={{
                  color: colors.ink.light,
                  fontSize: tokens.fontSize.sm,
                  fontStyle: "italic",
                }}
              >
                {placeholder || "Drop a block from above, or click ✎ Edit to type…"}
              </span>
            ) : (
              segments.map((seg, i) =>
                seg.type === "token" ? (
                  // Token chip with ✕ remove button
                  <span key={i} style={chipStyle}>
                    {seg.name}
                    <button
                      type="button"
                      onClick={() => removeSegment(i)}
                      title={`Remove {${seg.name}}`}
                      style={removeButtonStyle}
                    >
                      ✕
                    </button>
                  </span>
                ) : (
                  // Literal text span — monospace so it aligns visually with chips
                  <span
                    key={i}
                    style={{
                      fontFamily: "monospace",
                      fontSize: tokens.fontSize.sm,
                      color: colors.ink.darkest,
                    }}
                  >
                    {seg.text}
                  </span>
                )
              )
            )}
          </div>

          {/* Footer row: helper text + resolved preview + Edit toggle */}
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "flex-start",
              gap: tokens.spacing.sm,
            }}
          >
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "2px",
                minWidth: 0, // allow text to shrink
              }}
            >
              {helperText && (
                <span style={{ fontSize: tokens.fontSize.xs, color: colors.ink.light }}>
                  {helperText}
                </span>
              )}
              {/* Inline resolved preview — only shown when a sample filename is available */}
              {previewValue && (
                <span
                  style={{
                    fontSize: tokens.fontSize.xs,
                    fontFamily: "monospace",
                    color: colors.accent.primary,
                    opacity: 0.9,
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  → {previewValue}
                </span>
              )}
            </div>

            {/* Edit toggle */}
            <button
              type="button"
              onClick={() => setEditMode(true)}
              style={{
                background: "none",
                border: "none",
                cursor: "pointer",
                color: colors.ink.medium,
                fontSize: tokens.fontSize.xs,
                padding: 0,
                whiteSpace: "nowrap",
                flexShrink: 0,
              }}
            >
              ✎ Edit
            </button>
          </div>
        </>
      )}
    </div>
  );
};

// ─── FieldPreview ─────────────────────────────────────────────────────────────

/**
 * Tiny inline resolved-value hint shown just below a metadata Input field.
 *
 * WHY: Users set templates like "Episode {year}-{month}-{day}" but must
 * scroll to the bottom Live Preview card to verify the result.  This
 * component removes that cognitive round-trip by surfacing the resolved
 * value exactly where the user's eye already is.
 *
 * Only renders when `resolved` is a non-empty string.
 */
const FieldPreview: React.FC<{ resolved: string | undefined }> = ({ resolved }) => {
  const { colors, tokens } = useTheme();
  if (!resolved) return null;
  return (
    <div
      style={{
        fontSize: tokens.fontSize.xs,
        fontFamily: "monospace",
        color: colors.accent.primary,
        opacity: 0.85,
        marginTop: "2px",
        overflow: "hidden",
        textOverflow: "ellipsis",
        whiteSpace: "nowrap",
      }}
    >
      → {resolved}
    </div>
  );
};

// ─── PreviewValue (used in the bottom Live Preview card) ──────────────────────

/**
 * Renders a resolved preview value, distinguishing resolved text from still-
 * unresolved {tokens} via different colours.
 */
const PreviewValue: React.FC<{ value: string; colors: any }> = ({ value, colors }) => {
  if (!value) {
    return <span style={{ color: colors.ink.light, fontStyle: "italic" }}>(empty)</span>;
  }

  const tokenRegex = /\{(\w+)\}/g;
  const parts: React.ReactNode[] = [];
  let lastIndex = 0;
  let match;

  while ((match = tokenRegex.exec(value)) !== null) {
    if (match.index > lastIndex) {
      parts.push(
        <span key={lastIndex} style={{ color: colors.accent.primary }}>
          {value.slice(lastIndex, match.index)}
        </span>
      );
    }
    parts.push(
      <span
        key={match.index}
        style={{
          color: colors.ink.light,
          backgroundColor: colors.background.tertiary,
          padding: "1px 4px",
          borderRadius: "2px",
          fontStyle: "italic",
        }}
      >
        {match[0]}
      </span>
    );
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < value.length) {
    parts.push(
      <span key={lastIndex} style={{ color: colors.accent.primary }}>
        {value.slice(lastIndex)}
      </span>
    );
  }

  if (parts.length === 0) {
    return <span style={{ color: colors.accent.primary }}>{value}</span>;
  }

  return <span>{parts}</span>;
};

// ─── MetadataTab ──────────────────────────────────────────────────────────────

export const MetadataTab: React.FC<MetadataTabProps> = ({
  value,
  onChange,
  sourcePattern = "",
  sampleFilename: propSampleFilename,
  hasSchedule = false,
  showName = "",
  showPrefix = "",
}) => {
  const { colors, tokens } = useTheme();
  const [sampleFilename, setSampleFilename] = useState<string>(propSampleFilename || "");

  // Keep local sample filename in sync with the Source tab's selection.
  // WHY adjust-during-render (was a useEffect with a sync setState): this is
  // the documented React pattern for deriving state from a changed prop.
  // https://react.dev/learn/you-might-not-need-an-effect#adjusting-some-state-when-a-prop-changes
  const [prevPropSampleFilename, setPrevPropSampleFilename] = useState(propSampleFilename);
  if (propSampleFilename !== prevPropSampleFilename) {
    setPrevPropSampleFilename(propSampleFilename);
    setSampleFilename(propSampleFilename || "");
  }
  const [previewResult, setPreviewResult] = useState<Record<string, string> | null>(null);

  // Initialize defaults if missing (migration for profiles created before this feature)
  useEffect(() => {
    if (!value.renaming) {
      onChange({
        ...value,
        renaming: {
          holdingTemplate: "{filename}.wav",
          // No extension: the right one is added on release. The show name keeps two shows from sharing a file name.
          releaseTemplate: "{showName} {year}-{month}-{day}",
        },
        additional: {
          album: "",
          year: "{year}",
          genre: "Podcast",
          comment: "",
        },
      });
    } else if (!value.additional) {
      onChange({
        ...value,
        additional: {
          album: "",
          year: "{year}",
          genre: "Podcast",
          comment: "",
        },
      });
    }
  }, [value.renaming]);

  // Extract tokens from the source pattern for the Available Data Blocks panel.
  // WHY the dayOfWeek tokens are conditional: they are derived from year/month/day
  // named groups by the engine's buildTokenMap(). If the user's regex doesn't
  // capture a full date, weekday can't be computed, so we don't offer the block.
  const availableTokens = useMemo(() => {
    const patternTokens = extractAvailableTokens(sourcePattern);
    const hasFullDate =
      patternTokens.includes("year") &&
      patternTokens.includes("month") &&
      patternTokens.includes("day");
    const weekdayTokens = hasFullDate ? ["dayOfWeek", "dayOfWeekShort"] : [];
    return ["filename", ...patternTokens, ...weekdayTokens];
  }, [sourcePattern]);

  // Drag handler — sets the data payload the Input/TokenTemplateInput drop zones read
  const handleDragStart = (e: React.DragEvent, token: string) => {
    e.dataTransfer.setData("text/plain", `{${token}}`);
    e.dataTransfer.effectAllowed = "copy";
  };

  // Live preview calculation — debounced by 300 ms to avoid recomputing on every keystroke
  const updatePreview = useCallback(() => {
    try {
      // Same order as the engine's buildTokenMap(): a captured group wins over the profile value.
      let groups: Record<string, string> = { showName, showPrefix };

      if (sourcePattern && sampleFilename) {
        try {
          const regex = new RegExp(sourcePattern);
          const match = regex.exec(sampleFilename);
          if (match?.groups) {
            groups = { ...groups, ...match.groups };
          }
        } catch {
          // Invalid regex — continue with empty groups
        }
      }

      const filenameWithoutExt = sampleFilename
        ? sampleFilename.replace(/\.[^/.]+$/, "")
        : "";
      groups.filename = filenameWithoutExt || "(filename)";

      // Mirror the engine's buildTokenMap(): derive dayOfWeek / dayOfWeekShort
      // from year/month/day groups so the live preview matches what the pipeline
      // will actually produce. Kept local to preview — the engine is still the
      // source of truth at processing time.
      if (groups.year && groups.month && groups.day) {
        // Expand 2-digit year to 4-digit (matches expandYear() in fileTokenUtils).
        const rawYear = groups.year;
        const yyyy = rawYear.length <= 2 ? 2000 + Number(rawYear) : Number(rawYear);
        groups.year = String(yyyy);
        const date = new Date(yyyy, Number(groups.month) - 1, Number(groups.day));
        if (!Number.isNaN(date.getTime())) {
          groups.dayOfWeek = date.toLocaleDateString("en-US", { weekday: "long" });
          groups.dayOfWeekShort = date.toLocaleDateString("en-US", { weekday: "short" });
        }
      }

      const substitute = (template: string): string => {
        if (!template) return "";
        return template.replace(/\{(\w+)\}/g, (_full, token) => {
          const val = groups[token];
          return typeof val === "string" && val.length > 0 ? val : `{${token}}`;
        });
      };

      const renaming = value.renaming || { holdingTemplate: "", releaseTemplate: "" };

      setPreviewResult({
        holding:    substitute(renaming.holdingTemplate),
        release:    substitute(renaming.releaseTemplate),
        title:      substitute(value.map.title),
        artist:     substitute(value.map.artist),
        cutId:      substitute(value.map.cutId),
        categoryId: substitute(value.cart.categoryId),
        outcue:     substitute(value.cart.outcue),
        startDate:  substitute(value.cart.startDate || ""),
        endDate:    substitute(value.cart.endDate || ""),
        album:      substitute(value.additional?.album || ""),
        year:       substitute(value.additional?.year || ""),
        genre:      substitute(value.additional?.genre || ""),
        comment:    substitute(value.additional?.comment || ""),
      });
    } catch (err) {
      console.error("Preview error:", err);
      setPreviewResult({
        holding: "", release: "", title: "", artist: "", cutId: "",
        categoryId: "", outcue: "", startDate: "", endDate: "",
        album: "", year: "", genre: "", comment: "",
      });
    }
  }, [value, sourcePattern, sampleFilename, showName, showPrefix]);

  useEffect(() => {
    const timer = setTimeout(updatePreview, 300);
    return () => clearTimeout(timer);
  }, [updatePreview]);

  // ── State updaters ────────────────────────────────────────────────────────

  const updateRenaming = (key: keyof MetadataConfig["renaming"], val: string) => {
    onChange({
      ...value,
      renaming: { ...(value.renaming || {}), [key]: val } as any,
    });
  };

  const updateMap = (key: keyof MetadataConfig["map"], val: string) => {
    onChange({ ...value, map: { ...value.map, [key]: val } });
  };

  const updateCart = (key: keyof MetadataConfig["cart"], val: string) => {
    onChange({ ...value, cart: { ...value.cart, [key]: val } });
  };

  const updateAdditional = (key: keyof MetadataConfig["additional"], val: string) => {
    onChange({ ...value, additional: { ...(value.additional || {}), [key]: val } as any });
  };

  // ── Shared layout styles ──────────────────────────────────────────────────

  const sectionStyle: React.CSSProperties = {
    display: "flex",
    flexDirection: "column",
    gap: tokens.spacing.lg,
  };

  const gridStyle: React.CSSProperties = {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
    gap: tokens.spacing.md,
  };

  const tokenStyle: React.CSSProperties = {
    padding: "6px 12px",
    backgroundColor: colors.accent.primary,
    color: colors.background.primary,
    borderRadius: tokens.borderRadius.full,
    fontSize: tokens.fontSize.sm,
    fontWeight: tokens.fontWeight.medium,
    cursor: "grab",
    userSelect: "none",
    boxShadow: colors.shadow.subtle,
  };

  const tokenContainerStyle: React.CSSProperties = {
    display: "flex",
    flexWrap: "wrap",
    gap: tokens.spacing.sm,
    padding: tokens.spacing.md,
    backgroundColor: colors.background.secondary,
    borderRadius: tokens.borderRadius.md,
    border: `${tokens.brushStroke.thin} solid ${colors.ink.faint}`,
  };

  const dateButtonStyle: React.CSSProperties = {
    padding: "2px 8px",
    fontSize: tokens.fontSize.xs,
    backgroundColor: colors.background.tertiary,
    border: `1px solid ${colors.ink.faint}`,
    borderRadius: tokens.borderRadius.sm,
    color: colors.ink.medium,
    cursor: "pointer",
  };

  return (
    <div style={sectionStyle}>

      {/* ── 1. Available Data Blocks ─────────────────────────────────────── */}
      <Card
        title="Available Data Blocks"
        subtitle="Drag these blocks into any field below to use extracted data from the source file."
      >
        <div style={tokenContainerStyle}>
          {availableTokens.length > 0 ? (
            availableTokens.map((token) => (
              <div
                key={token}
                draggable
                onDragStart={(e) => handleDragStart(e, token)}
                style={tokenStyle}
                title={`Drag to insert {${token}}`}
              >
                {token}
              </div>
            ))
          ) : (
            <div style={{ color: colors.ink.light, fontSize: tokens.fontSize.sm }}>
              No named blocks found in Source Pattern. Go to Source tab to define pattern blocks.
            </div>
          )}
        </div>
      </Card>

      {/* ── 2. File Renaming ─────────────────────────────────────────────── */}
      {/* WHY TokenTemplateInput: plain text showing "{showPrefix}_{year}.wav" is
          visually noisy. Chips make the template structure immediately obvious. */}
      <Card
        title="File Renaming"
        subtitle={
          hasSchedule
            ? "Define how files should be named while in holding and upon release."
            : "Define the output filename for processed files."
        }
      >
        <div style={{ display: "flex", flexDirection: "column", gap: tokens.spacing.md }}>
          <div style={gridStyle}>
            {hasSchedule ? (
              <>
                <TokenTemplateInput
                  label="Holding Filename (Internal)"
                  value={value.renaming?.holdingTemplate || ""}
                  onChange={(v) => updateRenaming("holdingTemplate", v)}
                  placeholder="{filename}"
                  helperText="Used while the file is waiting in the system"
                  previewValue={previewResult?.holding}
                />
                <TokenTemplateInput
                  label="Release Filename (Automation)"
                  value={value.renaming?.releaseTemplate || ""}
                  onChange={(v) => updateRenaming("releaseTemplate", v)}
                  placeholder="SHOW_FINAL.mp3"
                  helperText="Final filename sent to your automation folder"
                  previewValue={previewResult?.release}
                />
              </>
            ) : (
              <TokenTemplateInput
                label="Filename Template"
                value={value.renaming?.releaseTemplate || ""}
                onChange={(v) => updateRenaming("releaseTemplate", v)}
                placeholder="{filename}_processed.mp3"
                helperText="Template for the final output filename"
                previewValue={previewResult?.release}
              />
            )}
          </div>
        </div>
      </Card>

      {/* ── 3. Standard Metadata (BWF & CART) ───────────────────────────── */}
      <Card title="Standard Metadata" subtitle="Combined BWF and CART fields">
        <div style={gridStyle}>
          {/* Each field is wrapped in a div so the FieldPreview sits outside the
              grid cell's own flow but stays visually attached to its Input. */}
          <div>
            <Input
              label="Title"
              value={value.map.title}
              onChange={(e) => updateMap("title", e.target.value)}
              placeholder="Episode {year}-{month}-{day}"
            />
            <FieldPreview resolved={previewResult?.title} />
          </div>
          <div>
            <Input
              label="Artist/Station"
              value={value.map.artist}
              onChange={(e) => updateMap("artist", e.target.value)}
              placeholder="Station Name"
            />
            <FieldPreview resolved={previewResult?.artist} />
          </div>
          <div>
            <Input
              label="Cut ID (Ref)"
              value={value.map.cutId}
              onChange={(e) => updateMap("cutId", e.target.value)}
              placeholder="ID-{showPrefix}"
            />
            <FieldPreview resolved={previewResult?.cutId} />
          </div>
          <div>
            <Input
              label="Category"
              value={value.cart.categoryId}
              onChange={(e) => updateCart("categoryId", e.target.value)}
              placeholder="NEWS"
            />
            <FieldPreview resolved={previewResult?.categoryId} />
          </div>
          <div>
            <Input
              label="Out Cue"
              value={value.cart.outcue}
              onChange={(e) => updateCart("outcue", e.target.value)}
              placeholder="...end of show"
            />
            <FieldPreview resolved={previewResult?.outcue} />
          </div>
        </div>

        {/* ── Start / End Date fields with preset buttons ──────────────── */}
        <div style={{ ...gridStyle, marginTop: tokens.spacing.md }}>
          <div>
            <Input
              label="Start Date"
              value={value.cart.startDate || ""}
              onChange={(e) => updateCart("startDate", e.target.value)}
              placeholder="{year}-{month}-{day}"
            />
            <FieldPreview resolved={previewResult?.startDate} />
            <div style={{ display: "flex", gap: tokens.spacing.xs, marginTop: tokens.spacing.xs, flexWrap: "wrap" }}>
              {[
                { label: "-3 Days", val: "{year}-{month}-{day-3}" },
                { label: "-1 Day",  val: "{year}-{month}-{day-1}" },
                { label: "File Date", val: "{year}-{month}-{day}" },
                { label: "Compact",   val: "{year}{month}{day}" },
              ].map(({ label, val }) => (
                <button key={label} type="button" onClick={() => updateCart("startDate", val)} style={dateButtonStyle}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div>
            <Input
              label="End Date"
              value={value.cart.endDate || ""}
              onChange={(e) => updateCart("endDate", e.target.value)}
              placeholder="{year}-{month}-{day+7}"
            />
            <FieldPreview resolved={previewResult?.endDate} />
            <div style={{ display: "flex", gap: tokens.spacing.xs, marginTop: tokens.spacing.xs, flexWrap: "wrap" }}>
              {[
                { label: "-1 Day",  val: "{year}-{month}-{day-1}" },
                { label: "Same Day", val: "{year}-{month}-{day}" },
                { label: "+1 Day",  val: "{year}-{month}-{day+1}" },
                { label: "+3 Days", val: "{year}-{month}-{day+3}" },
                { label: "+7 Days", val: "{year}-{month}-{day+7}" },
                { label: "No Expiry", val: "" },
              ].map(({ label, val }) => (
                <button key={label} type="button" onClick={() => updateCart("endDate", val)} style={dateButtonStyle}>
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div
          style={{
            marginTop: tokens.spacing.sm,
            padding: tokens.spacing.sm,
            backgroundColor: colors.background.tertiary,
            borderRadius: tokens.borderRadius.sm,
            fontSize: tokens.fontSize.xs,
            color: colors.ink.light,
          }}
        >
          Use tokens like <code style={{ color: colors.ink.medium }}>{"{year}-{month}-{day}"}</code> to
          set dates dynamically. Use <code style={{ color: colors.ink.medium }}>{"{day+3}"}</code> to add
          days or <code style={{ color: colors.ink.medium }}>{"{day-1}"}</code> to subtract days
          (handles month/year rollover automatically).
        </div>

        {/* ── Start / End Time fields ──────────────────────────────────────── */}
        <div style={{ ...gridStyle, marginTop: tokens.spacing.md }}>
          <div>
            <TimePicker12h
              label="Active Time"
              value={value.cart.startTime || ""}
              onChange={(v) => updateCart("startTime", v)}
            />
            <div style={{ display: "flex", gap: tokens.spacing.xs, marginTop: tokens.spacing.xs, flexWrap: "wrap" }}>
              {[
                { label: "Midnight", val: "00:00:00" },
                { label: "6 AM",    val: "06:00:00" },
              ].map(({ label, val }) => (
                <button key={label} type="button" onClick={() => updateCart("startTime", val)} style={dateButtonStyle}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div>
            <TimePicker12h
              label="Expire Time"
              value={value.cart.endTime || ""}
              onChange={(v) => updateCart("endTime", v)}
            />
            <div style={{ display: "flex", gap: tokens.spacing.xs, marginTop: tokens.spacing.xs, flexWrap: "wrap" }}>
              {[
                { label: "11:59 PM", val: "23:59:00" },
                { label: "Midnight", val: "00:00:00" },
                { label: "6 PM",     val: "18:00:00" },
              ].map(({ label, val }) => (
                <button key={label} type="button" onClick={() => updateCart("endTime", val)} style={dateButtonStyle}>
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div
          style={{
            marginTop: tokens.spacing.sm,
            padding: tokens.spacing.sm,
            backgroundColor: colors.background.tertiary,
            borderRadius: tokens.borderRadius.sm,
            fontSize: tokens.fontSize.xs,
            color: colors.ink.light,
          }}
        >
          Leave the time at defaults (active at 12:00 AM, expire at 11:59 PM) unless a show needs a specific window.
        </div>
      </Card>

      {/* ── 4. Additional Metadata ────────────────────────────────────────── */}
      <Card title="Additional Metadata" subtitle="Common audio fields">
        <div style={gridStyle}>
          <div>
            <Input
              label="Album"
              value={value.additional?.album || ""}
              onChange={(e) => updateAdditional("album", e.target.value)}
              placeholder="Show Name Season {year}"
            />
            <FieldPreview resolved={previewResult?.album} />
          </div>
          <div>
            <Input
              label="Year"
              value={value.additional?.year || ""}
              onChange={(e) => updateAdditional("year", e.target.value)}
              placeholder="{year}"
            />
            <FieldPreview resolved={previewResult?.year} />
          </div>
          <div>
            <Input
              label="Genre"
              value={value.additional?.genre || ""}
              onChange={(e) => updateAdditional("genre", e.target.value)}
              placeholder="Podcast"
            />
            <FieldPreview resolved={previewResult?.genre} />
          </div>
          <div>
            <Input
              label="Comment"
              value={value.additional?.comment || ""}
              onChange={(e) => updateAdditional("comment", e.target.value)}
              placeholder="Produced by ..."
            />
            <FieldPreview resolved={previewResult?.comment} />
          </div>
        </div>
      </Card>

      {/* ── 5. Custom Metadata Fields ─────────────────────────────────────── */}
      <Card title="Custom Fields" subtitle="Additional metadata fields">
        <CustomFieldsEditor
          fields={value.customFields || []}
          onChange={(fields) => onChange({ ...value, customFields: fields })}
          availableTokens={availableTokens}
        />
      </Card>

      {/* ── 6. Live Preview (bottom summary) ─────────────────────────────── */}
      <Card
        title="Live Metadata Preview"
        subtitle={
          sampleFilename
            ? `Previewing with: ${sampleFilename}`
            : "Enter a sample filename to see resolved values"
        }
      >
        <div style={{ display: "flex", gap: tokens.spacing.sm, marginBottom: tokens.spacing.md }}>
          <div style={{ flex: 1 }}>
            <Input
              value={sampleFilename}
              onChange={(e) => setSampleFilename(e.target.value)}
              placeholder="Enter sample filename (e.g., SHOW_2026_01_24.mp3)"
            />
          </div>
          <Button variant="secondary" onClick={updatePreview}>
            Refresh Preview
          </Button>
        </div>

        {!sampleFilename && (
          <div
            style={{
              padding: tokens.spacing.sm,
              marginBottom: tokens.spacing.md,
              backgroundColor: colors.background.tertiary,
              borderRadius: tokens.borderRadius.sm,
              fontSize: tokens.fontSize.xs,
              color: colors.ink.light,
            }}
          >
            Tokens like {"{year}"} will show as placeholders until you provide a sample
            filename that matches your Source Pattern.
          </div>
        )}

        {previewResult && (
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "auto 1fr",
              gap: "8px 16px",
              fontFamily: "monospace",
              fontSize: tokens.fontSize.sm,
            }}
          >
            {hasSchedule && (
              <>
                <div style={{ fontWeight: "bold", color: colors.ink.medium }}>Holding File:</div>
                <PreviewValue value={previewResult.holding} colors={colors} />
              </>
            )}

            <div style={{ fontWeight: "bold", color: colors.ink.medium }}>
              {hasSchedule ? "Release File:" : "Output Filename:"}
            </div>
            <PreviewValue value={previewResult.release} colors={colors} />

            <div
              style={{
                height: "1px",
                backgroundColor: colors.ink.faint,
                gridColumn: "1 / -1",
                margin: "8px 0",
              }}
            />

            <div style={{ fontWeight: "bold", color: colors.ink.medium }}>Title:</div>
            <PreviewValue value={previewResult.title} colors={colors} />

            <div style={{ fontWeight: "bold", color: colors.ink.medium }}>Artist:</div>
            <PreviewValue value={previewResult.artist} colors={colors} />

            <div style={{ fontWeight: "bold", color: colors.ink.medium }}>Cut ID:</div>
            <PreviewValue value={previewResult.cutId} colors={colors} />

            <div style={{ fontWeight: "bold", color: colors.ink.medium }}>Start Date:</div>
            <PreviewValue value={previewResult.startDate} colors={colors} />

            <div style={{ fontWeight: "bold", color: colors.ink.medium }}>Album:</div>
            <PreviewValue value={previewResult.album} colors={colors} />

            <div style={{ fontWeight: "bold", color: colors.ink.medium }}>Genre:</div>
            <PreviewValue value={previewResult.genre} colors={colors} />
          </div>
        )}
      </Card>
    </div>
  );
};

// ─── Utilities ────────────────────────────────────────────────────────────────

/**
 * Extract named capture group names from a regex source pattern.
 * E.g. "(?<year>\\d{4})(?<month>\\d{2})" → ["year", "month"]
 */
function extractAvailableTokens(pattern: string): string[] {
  if (!pattern) return [];
  const namedGroupRegex = /\(\?<(\w+)>/g;
  const tokens: string[] = [];
  let match;
  while ((match = namedGroupRegex.exec(pattern)) !== null) {
    tokens.push(match[1]);
  }
  return tokens;
}
