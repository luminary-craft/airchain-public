/**
 * Editor for a weather script variant pool (intros / sign-offs).
 *
 * WHY not a textarea: the pool used to be one textarea joined and split on
 * newlines, which made every stray Enter a new variant. A two-sentence
 * sign-off could become two entries, the orphaned half then airing on its own as
 * a complete sign-off. One entry per row, each visibly its own object,
 * removes the ambiguity entirely — a line break inside a variant is now just a
 * line break.
 */
import React from "react";
import { useTheme } from "../../theme";
import {
  addVariant,
  findSuspiciousVariants,
  moveVariant,
  removeVariant,
  updateVariant,
} from "../../utils/variantPool";

interface VariantPoolEditorProps {
  value: string[];
  onChange: (next: string[]) => void;
  /** Shown in the empty row placeholder, e.g. "sign-off". */
  itemNoun: string;
}

export const VariantPoolEditor: React.FC<VariantPoolEditorProps> = ({
  value,
  onChange,
  itemNoun,
}) => {
  const { colors, tokens } = useTheme();
  const suspicious = new Set(findSuspiciousVariants(value));

  const rowStyle = (isSuspicious: boolean): React.CSSProperties => ({
    display: "flex",
    alignItems: "flex-start",
    gap: tokens.spacing.sm,
    padding: tokens.spacing.sm,
    marginBottom: tokens.spacing.sm,
    backgroundColor: colors.background.secondary,
    // The left rule is the main visual separator between entries — cheaper to
    // scan than a full border, and it doubles as the warning indicator.
    borderLeft: `3px solid ${isSuspicious ? colors.semantic.warning : colors.ink.faint}`,
    borderRadius: tokens.borderRadius.sm,
  });

  const indexStyle: React.CSSProperties = {
    minWidth: "1.6em",
    paddingTop: "8px",
    fontSize: tokens.fontSize.xs,
    fontFamily: tokens.fontFamily.mono,
    color: colors.ink.light,
    textAlign: "right",
    flexShrink: 0,
  };

  const textareaStyle: React.CSSProperties = {
    flex: 1,
    minWidth: 0,
    padding: "8px 10px",
    fontSize: tokens.fontSize.sm,
    fontFamily: "inherit",
    lineHeight: 1.5,
    color: colors.ink.darkest,
    backgroundColor: colors.background.primary,
    border: `1px solid ${colors.ink.faint}`,
    borderRadius: tokens.borderRadius.sm,
    resize: "vertical",
    boxSizing: "border-box",
  };

  const iconButtonStyle: React.CSSProperties = {
    background: "none",
    border: "none",
    cursor: "pointer",
    color: colors.ink.medium,
    fontSize: tokens.fontSize.sm,
    lineHeight: 1,
    padding: "4px 6px",
    borderRadius: tokens.borderRadius.sm,
  };

  const addButtonStyle: React.CSSProperties = {
    ...iconButtonStyle,
    color: colors.ink.darkest,
    fontSize: tokens.fontSize.xs,
    border: `1px dashed ${colors.ink.faint}`,
    padding: "6px 12px",
    width: "100%",
  };

  return (
    <div>
      {value.map((entry, i) => (
        <div key={i} style={rowStyle(suspicious.has(i))}>
          <span style={indexStyle}>{i + 1}</span>

          <textarea
            style={textareaStyle}
            rows={2}
            value={entry}
            placeholder={`Complete ${itemNoun}…`}
            onChange={(e) => onChange(updateVariant(value, i, e.target.value))}
          />

          <div style={{ display: "flex", flexDirection: "column", gap: "2px", flexShrink: 0 }}>
            <button
              type="button"
              style={{ ...iconButtonStyle, opacity: i === 0 ? 0.3 : 1 }}
              disabled={i === 0}
              title="Move up"
              onClick={() => onChange(moveVariant(value, i, -1))}
            >
              ▲
            </button>
            <button
              type="button"
              style={{ ...iconButtonStyle, opacity: i === value.length - 1 ? 0.3 : 1 }}
              disabled={i === value.length - 1}
              title="Move down"
              onClick={() => onChange(moveVariant(value, i, 1))}
            >
              ▼
            </button>
            <button
              type="button"
              style={{ ...iconButtonStyle, color: colors.semantic.error }}
              title={`Delete this ${itemNoun}`}
              onClick={() => onChange(removeVariant(value, i))}
            >
              ✕
            </button>
          </div>
        </div>
      ))}

      {/* Advisory only — a fragment is still saveable, because the heuristic
          cannot know the user's intent. */}
      {suspicious.size > 0 && (
        <p
          style={{
            fontSize: tokens.fontSize.xs,
            color: colors.semantic.warning,
            marginBottom: tokens.spacing.sm,
          }}
        >
          Highlighted {suspicious.size === 1 ? "entry looks" : "entries look"} like part of a
          sentence rather than a complete {itemNoun}. Each one airs on its own.
        </p>
      )}

      <button type="button" style={addButtonStyle} onClick={() => onChange(addVariant(value))}>
        + Add {itemNoun}
      </button>
    </div>
  );
};
