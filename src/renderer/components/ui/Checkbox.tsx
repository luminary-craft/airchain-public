import React from "react";
import { useTheme } from "../../theme";

interface CheckboxProps {
    label: string;
    checked: boolean;
    onChange: (checked: boolean) => void;
    disabled?: boolean;
}

export const Checkbox: React.FC<CheckboxProps> = ({
    label,
    checked,
    onChange,
    disabled = false,
}) => {
    const { colors, tokens } = useTheme();

    return (
        <label
            style={{
                display: "flex",
                alignItems: "center",
                gap: tokens.spacing.sm,
                cursor: disabled ? "not-allowed" : "pointer",
                opacity: disabled ? 0.6 : 1,
                fontSize: tokens.fontSize.sm,
                color: colors.ink.darkest,
                userSelect: "none",
            }}
        >
            <input
                type="checkbox"
                checked={checked}
                onChange={(e) => onChange(e.target.checked)}
                disabled={disabled}
                style={{
                    width: "16px",
                    height: "16px",
                    cursor: disabled ? "not-allowed" : "pointer",
                    accentColor: colors.accent.primary,
                }}
            />
            {label}
        </label>
    );
};
