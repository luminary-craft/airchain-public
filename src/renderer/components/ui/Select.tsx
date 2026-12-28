/**
 * Select Component - Styled dropdown select with label and theme support.
 */
import React from "react";
import { useTheme } from "../../theme";

interface SelectOption {
  value: string;
  label: string;
}

interface SelectProps extends Omit<React.SelectHTMLAttributes<HTMLSelectElement>, "onChange"> {
  label?: string;
  options: SelectOption[];
  error?: string;
  onChange?: (value: string) => void;
}

export const Select: React.FC<SelectProps> = ({
  label,
  options,
  error,
  onChange,
  style,
  value,
  ...props
}) => {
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

  const selectStyle: React.CSSProperties = {
    padding: "10px 14px",
    fontSize: tokens.fontSize.sm,
    backgroundColor: colors.background.secondary,
    border: `${tokens.brushStroke.thin} solid ${error ? colors.semantic.error : colors.ink.faint}`,
    borderRadius: tokens.borderRadius.md,
    color: colors.ink.darkest,
    outline: "none",
    cursor: "pointer",
    fontFamily: "inherit",
    transition: `border-color ${tokens.transition.fast}`,
    ...style,
  };

  const errorStyle: React.CSSProperties = {
    fontSize: tokens.fontSize.xs,
    color: colors.semantic.error,
  };

  const handleChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    onChange?.(e.target.value);
  };

  return (
    <div style={containerStyle}>
      {label && <label style={labelStyle}>{label}</label>}
      <select style={selectStyle} value={value} onChange={handleChange} {...props}>
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
      {error && <span style={errorStyle}>{error}</span>}
    </div>
  );
};
