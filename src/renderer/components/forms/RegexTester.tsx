/**
 * RegexTester Component - Live regex testing with capture group preview.
 */
import React, { useState, useMemo } from "react";
import { Input } from "../ui/Input";
import { useTheme } from "../../theme";

interface RegexTesterProps {
  pattern: string;
  onPatternChange: (pattern: string) => void;
  label?: string;
}

export const RegexTester: React.FC<RegexTesterProps> = ({
  pattern,
  onPatternChange,
  label = "Regex Pattern",
}) => {
  const { colors, tokens } = useTheme();
  const [testString, setTestString] = useState("");

  const containerStyle: React.CSSProperties = {
    display: "flex",
    flexDirection: "column",
    gap: tokens.spacing.md,
  };

  const resultStyle: React.CSSProperties = {
    padding: tokens.spacing.md,
    backgroundColor: colors.background.tertiary,
    borderRadius: tokens.borderRadius.md,
    fontSize: tokens.fontSize.sm,
  };

  const matchStyle: React.CSSProperties = {
    backgroundColor: `${colors.accent.primary}22`,
    color: colors.accent.primary,
    padding: `${tokens.spacing.xs} ${tokens.spacing.xs}`,
    borderRadius: tokens.borderRadius.sm,
    fontFamily: "monospace",
  };

  const groupStyle: React.CSSProperties = {
    display: "flex",
    gap: tokens.spacing.sm,
    flexWrap: "wrap",
    marginTop: tokens.spacing.sm,
  };

  const groupItemStyle: React.CSSProperties = {
    padding: `${tokens.spacing.xs} ${tokens.spacing.sm}`,
    backgroundColor: colors.background.secondary,
    borderRadius: tokens.borderRadius.sm,
    fontSize: tokens.fontSize.xs,
    fontFamily: "monospace",
    border: `${tokens.brushStroke.thin} solid ${colors.ink.faint}`,
  };

  // Test the regex against the test string
  const result = useMemo(() => {
    if (!pattern || !testString) {
      return null;
    }

    try {
      const regex = new RegExp(pattern);
      const match = testString.match(regex);

      if (!match) {
        return { valid: true, matched: false, groups: [] };
      }

      return {
        valid: true,
        matched: true,
        fullMatch: match[0],
        groups: match.slice(1),
        index: match.index,
      };
    } catch (e) {
      return { valid: false, error: String(e) };
    }
  }, [pattern, testString]);

  return (
    <div style={containerStyle}>
      <Input
        label={label}
        value={pattern}
        onChange={(e) => onPatternChange(e.target.value)}
        placeholder="([A-Z]{3})(\d{2})(\d{2})(\d{2})"
        style={{ fontFamily: "monospace" }}
        error={result && !result.valid ? "Invalid regex" : undefined}
      />

      <Input
        label="Test String"
        value={testString}
        onChange={(e) => setTestString(e.target.value)}
        placeholder="ABC250911"
        style={{ fontFamily: "monospace" }}
      />

      {result && (
        <div style={resultStyle}>
          {!result.valid ? (
            <span style={{ color: colors.semantic.error }}>Invalid regex pattern</span>
          ) : !result.matched ? (
            <span style={{ color: colors.ink.light }}>No match found</span>
          ) : (
            <>
              <div>
                <span style={{ color: colors.ink.medium }}>Match: </span>
                <span style={matchStyle}>{result.fullMatch}</span>
              </div>
              {result.groups && result.groups.length > 0 && (
                <div style={groupStyle}>
                  {result.groups.map((group, i) => (
                    <div key={i} style={groupItemStyle}>
                      <span style={{ color: colors.ink.medium }}>${i + 1}: </span>
                      <span style={{ color: colors.accent.primary }}>{group}</span>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
};
