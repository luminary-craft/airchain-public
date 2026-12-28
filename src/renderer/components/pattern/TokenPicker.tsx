/**
 * TokenPicker - Clickable date tokens for pattern building.
 */
import React, { useState, useEffect } from "react";
import { useTheme } from "../../theme";
import type { DateToken } from "../../../shared/types";

interface TokenPickerProps {
  onInsert: (token: string) => void;
}

export const TokenPicker: React.FC<TokenPickerProps> = ({ onInsert }) => {
  const { colors, tokens } = useTheme();
  const [dateTokens, setDateTokens] = useState<DateToken[]>([]);

  // Load tokens on mount
  useEffect(() => {
    const loadTokens = async () => {
      const result = await window.bridgeApi.patternGetTokens();
      setDateTokens(result);
    };
    loadTokens();
  }, []);

  const containerStyle: React.CSSProperties = {
    display: "flex",
    flexDirection: "column",
    gap: tokens.spacing.sm,
  };

  const labelStyle: React.CSSProperties = {
    fontSize: tokens.fontSize.xs,
    fontWeight: tokens.fontWeight.medium,
    color: colors.ink.medium,
    textTransform: "uppercase",
    letterSpacing: "0.5px",
  };

  const tokensStyle: React.CSSProperties = {
    display: "flex",
    flexWrap: "wrap",
    gap: tokens.spacing.xs,
  };

  const tokenButtonStyle: React.CSSProperties = {
    padding: `${tokens.spacing.xs} ${tokens.spacing.sm}`,
    backgroundColor: colors.background.tertiary,
    border: `${tokens.brushStroke.thin} solid ${colors.ink.faint}`,
    borderRadius: tokens.borderRadius.sm,
    color: colors.ink.darkest,
    fontSize: tokens.fontSize.xs,
    fontFamily: "monospace",
    cursor: "pointer",
    transition: `all ${tokens.transition.fast}`,
  };

  // Group tokens by type
  const dateGroup = dateTokens.filter((t) =>
    ["YYYY", "YY", "MM", "M", "DD", "D"].includes(t.token)
  );
  const timeGroup = dateTokens.filter((t) => ["HH", "hh", "mm", "ss"].includes(t.token));
  const nameGroup = dateTokens.filter((t) => ["MMM", "MMMM", "ddd", "dddd"].includes(t.token));

  const renderGroup = (group: DateToken[], label: string) => (
    <div style={{ display: "flex", flexDirection: "column", gap: tokens.spacing.xs }}>
      <span style={{ ...labelStyle, fontSize: "10px" }}>{label}</span>
      <div style={tokensStyle}>
        {group.map((token) => (
          <button
            key={token.token}
            style={tokenButtonStyle}
            onClick={() => onInsert(`{${token.token}}`)}
            title={`${token.description} (e.g., ${token.example})`}
          >
            {token.token}
          </button>
        ))}
      </div>
    </div>
  );

  return (
    <div style={containerStyle}>
      <span style={labelStyle}>Insert Date Token</span>
      <div style={{ display: "flex", gap: tokens.spacing.md, flexWrap: "wrap" }}>
        {dateGroup.length > 0 && renderGroup(dateGroup, "Date")}
        {timeGroup.length > 0 && renderGroup(timeGroup, "Time")}
        {nameGroup.length > 0 && renderGroup(nameGroup, "Names")}
      </div>
    </div>
  );
};
