/**
 * PatternPreview - Shows live pattern matching against sample files.
 */
import React, { useState, useEffect } from "react";
import { useTheme } from "../../theme";
import type { PatternMatch } from "../../../shared/types";

interface PatternPreviewProps {
  pattern: string;
  sampleFiles: string[];
}

export const PatternPreview: React.FC<PatternPreviewProps> = ({ pattern, sampleFiles }) => {
  const { colors, tokens } = useTheme();
  const [matches, setMatches] = useState<PatternMatch[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  // Test pattern whenever it or files change
  useEffect(() => {
    if (!pattern || sampleFiles.length === 0) {
      setMatches([]);
      return;
    }

    const testPattern = async () => {
      setIsLoading(true);
      try {
        const results = await window.bridgeApi.patternTestBatch(pattern, sampleFiles);
        setMatches(results);
      } catch {
        setMatches([]);
      } finally {
        setIsLoading(false);
      }
    };

    // Debounce pattern testing
    const timer = setTimeout(testPattern, 300);
    return () => clearTimeout(timer);
  }, [pattern, sampleFiles]);

  const matchCount = matches.filter((m) => m.matched).length;

  const containerStyle: React.CSSProperties = {
    display: "flex",
    flexDirection: "column",
    gap: tokens.spacing.sm,
  };

  const headerStyle: React.CSSProperties = {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
  };

  const labelStyle: React.CSSProperties = {
    fontSize: tokens.fontSize.xs,
    fontWeight: tokens.fontWeight.medium,
    color: colors.ink.medium,
    textTransform: "uppercase",
    letterSpacing: "0.5px",
  };

  const countStyle: React.CSSProperties = {
    fontSize: tokens.fontSize.sm,
    color: matchCount > 0 ? colors.semantic.success : colors.ink.light,
  };

  const listStyle: React.CSSProperties = {
    backgroundColor: colors.background.secondary,
    borderRadius: tokens.borderRadius.md,
    border: `${tokens.brushStroke.thin} solid ${colors.ink.faint}`,
    maxHeight: "200px",
    overflow: "auto",
  };

  const itemStyle = (matched: boolean): React.CSSProperties => ({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    padding: `${tokens.spacing.sm} ${tokens.spacing.md}`,
    borderBottom: `${tokens.brushStroke.thin} solid ${colors.ink.faint}`,
    fontSize: tokens.fontSize.sm,
  });

  const filenameStyle = (matched: boolean): React.CSSProperties => ({
    display: "flex",
    alignItems: "center",
    gap: tokens.spacing.sm,
    fontFamily: "monospace",
    color: matched ? colors.ink.darkest : colors.ink.light,
  });

  const iconStyle: React.CSSProperties = {
    fontSize: tokens.fontSize.md,
  };

  const dateStyle: React.CSSProperties = {
    fontSize: tokens.fontSize.xs,
    color: colors.accent.primary,
    backgroundColor: `${colors.accent.primary}15`,
    padding: `${tokens.spacing.xs} ${tokens.spacing.sm}`,
    borderRadius: tokens.borderRadius.sm,
  };

  const emptyStyle: React.CSSProperties = {
    padding: tokens.spacing.md,
    textAlign: "center",
    color: colors.ink.light,
    fontSize: tokens.fontSize.sm,
  };

  const formatDate = (date?: Date): string => {
    if (!date) return "";
    const d = new Date(date);
    return d.toLocaleDateString(undefined, {
      weekday: "short",
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  };

  if (sampleFiles.length === 0) {
    return (
      <div style={containerStyle}>
        <span style={labelStyle}>Live Preview</span>
        <div style={listStyle}>
          <div style={emptyStyle}>Connect to a server to see sample files</div>
        </div>
      </div>
    );
  }

  return (
    <div style={containerStyle}>
      <div style={headerStyle}>
        <span style={labelStyle}>Live Preview</span>
        <span style={countStyle}>
          {isLoading
            ? "Testing..."
            : pattern
              ? `${matchCount}/${sampleFiles.length} match`
              : "Enter a pattern"}
        </span>
      </div>

      <div style={listStyle}>
        {matches.length === 0 && !isLoading ? (
          <div style={emptyStyle}>{pattern ? "No matches" : "Enter a pattern to see matches"}</div>
        ) : (
          matches.slice(0, 10).map((match, index) => (
            <div key={index} style={itemStyle(match.matched)}>
              <div style={filenameStyle(match.matched)}>
                <span style={iconStyle}>{match.matched ? "✓" : "✗"}</span>
                <span>{match.filename}</span>
              </div>
              {match.matched && match.extractedDate && (
                <span style={dateStyle}>{formatDate(match.extractedDate)}</span>
              )}
            </div>
          ))
        )}
        {matches.length > 10 && (
          <div style={emptyStyle}>...and {matches.length - 10} more files</div>
        )}
      </div>
    </div>
  );
};
