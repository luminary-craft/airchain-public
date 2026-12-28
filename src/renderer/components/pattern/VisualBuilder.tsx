/**
 * Visual Pattern Builder Component
 * 
 * Allows users to build filename patterns visually using component blocks
 * instead of writing complex regex patterns.
 */

import React, { useState } from "react";
import { useTheme } from "../../theme";
import { Button } from "../ui/Button";

export type PatternComponent = {
    id: string;
    type: "show" | "date" | "text" | "extension" | "number";
    label: string;
    format?: string; // For date: YYMMDD, MMDDYY, etc.
    value?: string; // For text components
    regex?: string; // Generated regex
};

interface VisualBuilderProps {
    components: PatternComponent[];
    onChange: (components: PatternComponent[]) => void;
    onGenerate: () => void;
}

const COMPONENT_TYPES = [
    { type: "show" as const, label: "Show Name", icon: "", description: "Letters/numbers (e.g., ABC, NET)" },
    { type: "date" as const, label: "Date", icon: "", description: "Date in various formats" },
    { type: "number" as const, label: "Episode #", icon: "#️⃣", description: "Numbers only" },
    { type: "text" as const, label: "Custom Text", icon: "", description: "Literal text (e.g., _PROMO)" },
    { type: "extension" as const, label: "Extension", icon: "", description: "File extension (.mp3, .wav)" },
];

const DATE_FORMATS = [
    { value: "YYMMDD", label: "YYMMDD (250125)", regex: "(\\d{6})" },
    { value: "YYYYMMDD", label: "YYYYMMDD (20250125)", regex: "(\\d{8})" },
    { value: "MMDDYY", label: "MMDDYY (012525)", regex: "(\\d{6})" },
    { value: "YYYY-MM-DD", label: "YYYY-MM-DD (2025-01-25)", regex: "(\\d{4}-\\d{2}-\\d{2})" },
    { value: "MM-DD-YY", label: "MM-DD-YY (01-25-25)", regex: "(\\d{2}-\\d{2}-\\d{2})" },
];

export const VisualBuilder: React.FC<VisualBuilderProps> = ({ components, onChange, onGenerate }) => {
    const { colors, tokens } = useTheme();
    const [editingId, setEditingId] = useState<string | null>(null);

    const addComponent = (type: PatternComponent["type"]) => {
        const newComponent: PatternComponent = {
            // eslint-disable-next-line react-hooks/purity -- click handler, not render: each click must mint a fresh unique id
            id: `${type}_${Date.now()}`,
            type,
            label: COMPONENT_TYPES.find(t => t.type === type)?.label || type,
            format: type === "date" ? "YYMMDD" : undefined,
            value: type === "text" ? "" : undefined,
        };

        onChange([...components, newComponent]);
        if (type === "text" || type === "date") {
            setEditingId(newComponent.id);
        }
    };

    const removeComponent = (id: string) => {
        onChange(components.filter(c => c.id !== id));
    };

    const updateComponent = (id: string, updates: Partial<PatternComponent>) => {
        onChange(components.map(c => c.id === id ? { ...c, ...updates } : c));
    };

    const moveComponent = (id: string, direction: "up" | "down") => {
        const index = components.findIndex(c => c.id === id);
        if (index === -1) return;

        const newComponents = [...components];
        const targetIndex = direction === "up" ? index - 1 : index + 1;

        if (targetIndex < 0 || targetIndex >= components.length) return;

        [newComponents[index], newComponents[targetIndex]] = [newComponents[targetIndex], newComponents[index]];
        onChange(newComponents);
    };

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: tokens.spacing.md }}>
            {/* Component Palette */}
            <div>
                <label style={{ display: "block", marginBottom: tokens.spacing.sm, fontWeight: 600, color: colors.ink.darkest }}>
                    Add Component
                </label>
                <div style={{ display: "flex", gap: tokens.spacing.sm, flexWrap: "wrap" }}>
                    {COMPONENT_TYPES.map(({ type, label, icon, description }) => (
                        <button
                            key={type}
                            onClick={() => addComponent(type)}
                            title={description}
                            style={{
                                padding: `${tokens.spacing.xs} ${tokens.spacing.sm}`,
                                border: `2px solid ${colors.ink.faint}`,
                                borderRadius: tokens.borderRadius.md,
                                backgroundColor: colors.background.secondary,
                                color: colors.ink.darkest,
                                cursor: "pointer",
                                fontSize: tokens.fontSize.sm,
                                display: "flex",
                                alignItems: "center",
                                gap: tokens.spacing.xs,
                                transition: `all ${tokens.transition.fast}`,
                            }}
                            onMouseEnter={(e) => {
                                e.currentTarget.style.borderColor = colors.accent.primary;
                                e.currentTarget.style.backgroundColor = colors.accent.primary + "15";
                            }}
                            onMouseLeave={(e) => {
                                e.currentTarget.style.borderColor = colors.ink.faint;
                                e.currentTarget.style.backgroundColor = colors.background.secondary;
                            }}
                        >
                            <span>{icon}</span>
                            <span>{label}</span>
                        </button>
                    ))}
                </div>
            </div>

            {/* Pattern Components */}
            {components.length > 0 && (
                <div>
                    <label style={{ display: "block", marginBottom: tokens.spacing.sm, fontWeight: 600, color: colors.ink.darkest }}>
                        Your Pattern ({components.length} components)
                    </label>
                    <div style={{ display: "flex", flexDirection: "column", gap: tokens.spacing.sm }}>
                        {components.map((component, index) => (
                            <div
                                key={component.id}
                                style={{
                                    padding: tokens.spacing.sm,
                                    border: `2px solid ${editingId === component.id ? colors.accent.primary : colors.ink.faint}`,
                                    borderRadius: tokens.borderRadius.md,
                                    backgroundColor: colors.background.secondary,
                                    display: "flex",
                                    alignItems: "center",
                                    gap: tokens.spacing.sm,
                                }}
                            >
                                {/* Component Type Icon */}
                                <span style={{ fontSize: "1.5rem" }}>
                                    {COMPONENT_TYPES.find(t => t.type === component.type)?.icon}
                                </span>

                                {/* Component Details */}
                                <div style={{ flex: 1 }}>
                                    <div style={{ fontWeight: 600, fontSize: tokens.fontSize.sm, marginBottom: "4px" }}>
                                        {component.label}
                                    </div>

                                    {/* Date Format Selector */}
                                    {component.type === "date" && (
                                        <select
                                            value={component.format || "YYMMDD"}
                                            onChange={(e) => updateComponent(component.id, { format: e.target.value })}
                                            style={{
                                                padding: "4px 8px",
                                                borderRadius: tokens.borderRadius.sm,
                                                border: `1px solid ${colors.ink.faint}`,
                                                backgroundColor: colors.background.primary,
                                                color: colors.ink.darkest,
                                                fontSize: tokens.fontSize.xs,
                                            }}
                                        >
                                            {DATE_FORMATS.map(({ value, label }) => (
                                                <option key={value} value={value}>{label}</option>
                                            ))}
                                        </select>
                                    )}

                                    {/* Text Input */}
                                    {component.type === "text" && (
                                        <input
                                            type="text"
                                            value={component.value || ""}
                                            onChange={(e) => updateComponent(component.id, { value: e.target.value })}
                                            placeholder="Enter text (e.g., _PROMO, -)"
                                            style={{
                                                padding: "4px 8px",
                                                borderRadius: tokens.borderRadius.sm,
                                                border: `1px solid ${colors.ink.faint}`,
                                                backgroundColor: colors.background.primary,
                                                color: colors.ink.darkest,
                                                fontSize: tokens.fontSize.xs,
                                                width: "200px",
                                            }}
                                        />
                                    )}

                                    {/* Show/Number/Extension info */}
                                    {(component.type === "show" || component.type === "number" || component.type === "extension") && (
                                        <div style={{ fontSize: tokens.fontSize.xs, color: colors.ink.light }}>
                                            {component.type === "show" && "Matches letters and numbers"}
                                            {component.type === "number" && "Matches digits only"}
                                            {component.type === "extension" && "Matches .mp3, .wav, etc."}
                                        </div>
                                    )}
                                </div>

                                {/* Move Buttons */}
                                <div style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
                                    <button
                                        onClick={() => moveComponent(component.id, "up")}
                                        disabled={index === 0}
                                        style={{
                                            padding: "2px 6px",
                                            border: "none",
                                            background: "none",
                                            cursor: index === 0 ? "not-allowed" : "pointer",
                                            opacity: index === 0 ? 0.3 : 1,
                                            fontSize: "12px",
                                        }}
                                        title="Move up"
                                    >
                                        ▲
                                    </button>
                                    <button
                                        onClick={() => moveComponent(component.id, "down")}
                                        disabled={index === components.length - 1}
                                        style={{
                                            padding: "2px 6px",
                                            border: "none",
                                            background: "none",
                                            cursor: index === components.length - 1 ? "not-allowed" : "pointer",
                                            opacity: index === components.length - 1 ? 0.3 : 1,
                                            fontSize: "12px",
                                        }}
                                        title="Move down"
                                    >
                                        ▼
                                    </button>
                                </div>

                                {/* Remove Button */}
                                <button
                                    onClick={() => removeComponent(component.id)}
                                    style={{
                                        padding: "4px 8px",
                                        border: "none",
                                        borderRadius: tokens.borderRadius.sm,
                                        backgroundColor: colors.semantic.error + "15",
                                        color: colors.semantic.error,
                                        cursor: "pointer",
                                        fontSize: tokens.fontSize.sm,
                                    }}
                                    title="Remove component"
                                >
                                    ✕
                                </button>
                            </div>
                        ))}
                    </div>

                    {/* Generate Button */}
                    <Button
                        onClick={onGenerate}
                        style={{ marginTop: tokens.spacing.sm }}
                    >
                        Generate Pattern
                    </Button>
                </div>
            )}

            {components.length === 0 && (
                <div
                    style={{
                        padding: tokens.spacing.lg,
                        border: `2px dashed ${colors.ink.faint}`,
                        borderRadius: tokens.borderRadius.md,
                        textAlign: "center",
                        color: colors.ink.light,
                    }}
                >
                    Click the buttons above to add components and build your pattern
                </div>
            )}
        </div>
    );
};
