/**
 * Button Component - Reusable button with variants and theme support.
 *
 * Console design: buttons are legends in the label face. None of them uses a
 * hue except `danger`, because colour is reserved for state:
 *   primary   filled ink     the one thing to do here
 *   secondary outlined ink   an alternative
 *   ghost     quiet outline  housekeeping
 *   danger    red outline    destroys something (outline, not a red slab, so
 *                            a page of rows is not a wall of red)
 */
import React from "react";
import { useTheme } from "../../theme";

export type ButtonVariant = "primary" | "secondary" | "danger" | "ghost";
export type ButtonSize = "sm" | "md" | "lg";

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  icon?: React.ReactNode;
  children: React.ReactNode;
}

export const Button: React.FC<ButtonProps> = ({
  variant = "primary",
  size = "md",
  loading = false,
  icon,
  children,
  disabled,
  style,
  ...props
}) => {
  const { colors, tokens } = useTheme();

  const variantStyles: Record<ButtonVariant, React.CSSProperties> = {
    primary: {
      backgroundColor: colors.ink.darkest,
      color: colors.background.secondary,
      border: `${tokens.brushStroke.thin} solid ${colors.ink.darkest}`,
    },
    secondary: {
      backgroundColor: "transparent",
      color: colors.ink.darkest,
      border: `${tokens.brushStroke.thin} solid ${colors.ink.darkest}`,
    },
    danger: {
      backgroundColor: "transparent",
      color: colors.semantic.error,
      border: `${tokens.brushStroke.thin} solid ${colors.semantic.error}`,
    },
    ghost: {
      backgroundColor: "transparent",
      color: colors.ink.medium,
      border: `${tokens.brushStroke.thin} solid ${colors.ink.faint}`,
    },
  };

  const sizeStyles: Record<ButtonSize, React.CSSProperties> = {
    sm: { padding: "5px 12px", fontSize: "12px" },
    md: { padding: "8px 16px", fontSize: "13px" },
    lg: { padding: "11px 22px", fontSize: "14px" },
  };

  const baseStyle: React.CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: tokens.spacing.sm,
    borderRadius: tokens.borderRadius.md,
    fontWeight: tokens.fontWeight.semibold,
    fontFamily: tokens.fontFamily.label,
    letterSpacing: "0.12em",
    // CSS uppercase: the DOM text keeps its normal case for tests and
    // screen readers.
    textTransform: "uppercase",
    whiteSpace: "nowrap",
    lineHeight: 1.2,
    cursor: disabled || loading ? "not-allowed" : "pointer",
    opacity: disabled || loading ? 0.5 : 1,
    transition: `all ${tokens.transition.fast}`,
    ...variantStyles[variant],
    ...sizeStyles[size],
    ...style,
  };

  return (
    <button style={baseStyle} disabled={disabled || loading} {...props}>
      {loading ? (
        <span style={{ animation: "spin 1s linear infinite" }}>⟳</span>
      ) : icon ? (
        icon
      ) : null}
      {children}
    </button>
  );
};
