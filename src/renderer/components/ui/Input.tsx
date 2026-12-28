/**
 * Input Component - Styled text input with label, error state, and theme support.
 */
import React from "react";
import { useTheme } from "../../theme";

interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  error?: string;
  helperText?: string;
}

export const Input: React.FC<InputProps> = ({ label, error, helperText, style, ...props }) => {
  const { colors, tokens } = useTheme();

  const containerStyle: React.CSSProperties = {
    display: "flex",
    flexDirection: "column",
    gap: "6px",
  };

  const labelStyle: React.CSSProperties = {
    fontSize: tokens.fontSize.sm,
    fontWeight: tokens.fontWeight.medium,
    color: colors.ink.medium,
  };

  const inputStyle: React.CSSProperties = {
    padding: "10px 14px",
    fontSize: tokens.fontSize.sm,
    backgroundColor: colors.background.secondary,
    border: `${tokens.brushStroke.thin} solid ${error ? colors.semantic.error : colors.ink.faint}`,
    borderRadius: tokens.borderRadius.md,
    color: colors.ink.darkest,
    outline: "none",
    transition: `border-color ${tokens.transition.fast}`,
    fontFamily: "inherit",
    ...style,
  };

  const helperStyle: React.CSSProperties = {
    fontSize: tokens.fontSize.xs,
    color: error ? colors.semantic.error : colors.ink.light,
  };

  return (
    <div style={containerStyle}>
      {label && <label style={labelStyle}>{label}</label>}
      <input style={inputStyle} {...props} />
      {(error || helperText) && <span style={helperStyle}>{error || helperText}</span>}
    </div>
  );
};
