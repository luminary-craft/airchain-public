/**
 * Toggle Component - On/off switch with optional label and theme support.
 */
import React from "react";
import { useTheme } from "../../theme";

interface ToggleProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: string;
  disabled?: boolean;
}

export const Toggle: React.FC<ToggleProps> = ({ checked, onChange, label, disabled = false }) => {
  const { colors, tokens } = useTheme();

  const containerStyle: React.CSSProperties = {
    display: "flex",
    alignItems: "center",
    gap: tokens.spacing.sm,
    cursor: disabled ? "not-allowed" : "pointer",
    opacity: disabled ? 0.5 : 1,
  };

  const trackStyle: React.CSSProperties = {
    width: "44px",
    height: "24px",
    backgroundColor: checked ? colors.accent.primary : colors.ink.faint,
    borderRadius: tokens.borderRadius.full,
    position: "relative",
    transition: `background-color ${tokens.transition.fast}`,
  };

  const thumbStyle: React.CSSProperties = {
    width: "20px",
    height: "20px",
    backgroundColor: colors.background.elevated,
    borderRadius: tokens.borderRadius.full,
    position: "absolute",
    top: "2px",
    left: checked ? "22px" : "2px",
    transition: `left ${tokens.transition.fast}`,
    boxShadow: colors.shadow.medium,
  };

  const labelStyle: React.CSSProperties = {
    fontSize: tokens.fontSize.sm,
    color: colors.ink.darkest,
  };

  const handleClick = () => {
    if (!disabled) {
      onChange(!checked);
    }
  };

  return (
    <div style={containerStyle} onClick={handleClick}>
      <div style={trackStyle}>
        <div style={thumbStyle} />
      </div>
      {label && <span style={labelStyle}>{label}</span>}
    </div>
  );
};
