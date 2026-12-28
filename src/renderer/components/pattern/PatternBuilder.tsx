/**
 * PatternBuilder - Visual pattern builder with presets and live preview.
 */
import React, { useState, useEffect } from "react";
import { useTheme } from "../../theme";
import { Input } from "../ui/Input";
import { Select } from "../ui/Select";
import { Button } from "../ui/Button";
import { TokenPicker } from "./TokenPicker";
import { PatternPreview } from "./PatternPreview";
import { VisualBuilder, PatternComponent } from "./VisualBuilder";
import type { PatternTemplate } from "../../../shared/types";

interface PatternBuilderProps {
  value: string;
  onChange: (pattern: string) => void;
  sampleFiles?: string[];
  onAutoDetect?: () => void;
}

export const PatternBuilder: React.FC<PatternBuilderProps> = ({
  value,
  onChange,
  sampleFiles = [],
  onAutoDetect,
}) => {
  const { colors, tokens } = useTheme();
  const [presets, setPresets] = useState<PatternTemplate[]>([]);
  const [asyncValid, setAsyncValid] = useState(true);
  const [asyncError, setAsyncError] = useState<string | null>(null);
  const [mode, setMode] = useState<"visual" | "preset" | "manual">("visual");
  const [components, setComponents] = useState<PatternComponent[]>([]);

  // WHY derived (was sync setState in the validation effect): an empty pattern
  // is statically known to be valid — no state update or IPC round-trip needed.
  // The async pair only ever reflects the latest non-empty validation result.
  const isValid = !value || asyncValid;
  const validationError = value ? asyncError : null;

  // Load presets on mount
  useEffect(() => {
    const loadPresets = async () => {
      const result = await window.bridgeApi.patternGetPresets();
      setPresets(result);
    };
    loadPresets();
  }, []);

  // Validate pattern (async, main process) when it changes
  useEffect(() => {
    if (!value) return;

    const validate = async () => {
      const result = await window.bridgeApi.patternValidate(value);
      setAsyncValid(result.valid);
      setAsyncError(result.error || null);
    };
    validate();
  }, [value]);

  /**
   * Generate regex from visual components
   */
  const generateRegexFromComponents = (comps: PatternComponent[]): string => {
    if (comps.length === 0) return "";

    let pattern = "^";

    for (const component of comps) {
      switch (component.type) {
        case "show":
          pattern += "([A-Z]+)"; // Capture uppercase letters
          break;
        case "date":
          // Different regex based on date format
          switch (component.format) {
            case "YYMMDD":
              pattern += "(\\d{6})";
              break;
            case "YYYYMMDD":
              pattern += "(\\d{8})";
              break;
            case "MMDDYY":
              pattern += "(\\d{6})";
              break;
            case "YYYY-MM-DD":
              pattern += "(\\d{4}-\\d{2}-\\d{2})";
              break;
            case "MM-DD-YY":
              pattern += "(\\d{2}-\\d{2}-\\d{2})";
              break;
            default:
              pattern += "(\\d{6})"; // Default YYMMDD
          }
          break;
        case "number":
          pattern += "(\\d+)"; // Capture one or more digits
          break;
        case "text":
          // Escape special regex characters in literal text
          const escaped = (component.value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          pattern += escaped;
          break;
        case "extension":
          pattern += "\\.(mp3|wav|flac|aac)"; // Common audio extensions
          break;
      }
    }

    pattern += "$";
    return pattern;
  };

  const handleGenerate = () => {
    const regex = generateRegexFromComponents(components);
    onChange(regex);
  };

  const containerStyle: React.CSSProperties = {
    display: "flex",
    flexDirection: "column",
    gap: tokens.spacing.md,
  };

  const modeToggleStyle: React.CSSProperties = {
    display: "flex",
    gap: tokens.spacing.sm,
  };

  const modeButtonStyle = (active: boolean): React.CSSProperties => ({
    padding: `${tokens.spacing.xs} ${tokens.spacing.md}`,
    backgroundColor: active ? colors.accent.primary : "transparent",
    color: active ? colors.background.primary : colors.ink.medium,
    border: `${tokens.brushStroke.thin} solid ${active ? colors.accent.primary : colors.ink.faint}`,
    borderRadius: tokens.borderRadius.md,
    cursor: "pointer",
    fontSize: tokens.fontSize.sm,
    fontFamily: "inherit",
    transition: `all ${tokens.transition.fast}`,
  });

  const presetSelectContainerStyle: React.CSSProperties = {
    display: "flex",
    gap: tokens.spacing.sm,
    alignItems: "flex-end",
  };

  const patternInputStyle: React.CSSProperties = {
    fontFamily: "monospace",
    fontSize: tokens.fontSize.sm,
  };

  const handlePresetChange = (presetId: string) => {
    const preset = presets.find((p) => p.id === presetId);
    if (preset) {
      onChange(preset.pattern);
    }
  };

  const handleTokenInsert = (token: string) => {
    // Insert token at cursor position or end
    onChange(value + token);
  };

  const handleAutoDetect = async () => {
    if (sampleFiles.length === 0) return;

    try {
      const result = await window.bridgeApi.patternDetect(sampleFiles);
      if (result.pattern) {
        onChange(result.pattern);

        // If blocks were returned available, populate the visual builder (mapping types)
        if (result.blocks && result.blocks.length > 0) {
          const mappedComponents: PatternComponent[] = result.blocks.map(block => {
            // Map detected block types to visual component types
            let type: PatternComponent['type'] = "text";
            if (block.type === "showPrefix" || block.type === "showName") type = "show";
            else if (block.type === "date") type = "date";
            else if (block.type === "extension") type = "extension";
            else if (block.type === "text" || block.type === "separator") type = "text";

            return {
              id: block.id,
              type,
              label: block.type === "showPrefix" ? "Show Code" : block.type,
              value: block.value,
              format: block.format,
            };
          });

          setComponents(mappedComponents);
          setMode("visual"); // Auto-switch to visual mode so user sees the blocks
        }
      }
    } catch (err) {
      console.error("Auto-detect failed:", err);
    }
  };

  // Find current preset if any matches
  const currentPreset = presets.find((p) => p.pattern === value);

  return (
    <div style={containerStyle}>
      {/* Mode Toggle */}
      <div style={modeToggleStyle}>
        <button style={modeButtonStyle(mode === "visual")} onClick={() => setMode("visual")}>
          Visual Builder
        </button>
        <button style={modeButtonStyle(mode === "preset")} onClick={() => setMode("preset")}>
          Use Preset
        </button>
        <button style={modeButtonStyle(mode === "manual")} onClick={() => setMode("manual")}>
          Custom Pattern
        </button>
      </div>

      {mode === "visual" && (
        /* Visual Builder Mode */
        <VisualBuilder
          components={components}
          onChange={setComponents}
          onGenerate={handleGenerate}
        />
      )}

      {mode === "preset" && (
        /* Preset Mode */
        <div style={presetSelectContainerStyle}>
          <div style={{ flex: 1 }}>
            <Select
              label="Pattern Preset"
              value={currentPreset?.id || ""}
              options={[
                { value: "", label: "Select a preset..." },
                ...presets.map((p) => ({
                  value: p.id,
                  label: `${p.name} — ${p.example}`,
                })),
              ]}
              onChange={handlePresetChange}
            />
          </div>
          {sampleFiles.length > 0 && (
            <Button variant="ghost" size="sm" onClick={handleAutoDetect}>
              Auto-Detect
            </Button>
          )}
        </div>
      )}

      {mode === "manual" && (
        /* Manual Mode */
        <>
          <TokenPicker onInsert={handleTokenInsert} />
          <Input
            label="Regex Pattern"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder="^(?<year>\\d{2})(?<month>\\d{2})(?<day>\\d{2}).*\\.wav$"
            style={patternInputStyle}
            error={validationError || undefined}
          />
        </>
      )}

      {/* Current Pattern Display */}
      {value && (
        <div
          style={{
            padding: tokens.spacing.sm,
            backgroundColor: colors.background.secondary,
            borderRadius: tokens.borderRadius.md,
            border: `${tokens.brushStroke.thin} solid ${isValid ? colors.ink.faint : colors.semantic.error}`,
            fontFamily: "monospace",
            fontSize: tokens.fontSize.sm,
            color: isValid ? colors.ink.darkest : colors.semantic.error,
            wordBreak: "break-all",
          }}
        >
          <div style={{ fontSize: "10px", color: colors.ink.light, marginBottom: "4px", textTransform: "uppercase" }}>
            Generated Pattern
          </div>
          {value}
        </div>
      )}

      {/* Live Preview */}
      <PatternPreview pattern={value} sampleFiles={sampleFiles} />
    </div>
  );
};
