/**
 * BlockBuilder - Visual drag-and-drop filename pattern builder
 * 
 * Allows users to build filename patterns using blocks instead of raw regex:
 * - Show Code (prefix like "ITR") 
 * - Show Name (full name like "In Tune Radio")
 * - Date components (YYYY, MM, DD, YY)
 * - Separators (-, _)
 * - Extensions (.mp3, .wav, .mp2)
 * 
 * Generates regex pattern with named capture groups automatically.
 * Provides live preview showing what filenames would look like.
 * Tests pattern against sample files to show match results.
 * 
 * @example
 * // Pattern: [Show Code] - [YYYY] [MM] [DD] .mp3
 * // Preview: ITR-20260122.mp3
 * // Regex: ^(?<showPrefix>[A-Z]+)-(?<year>\d{4})(?<month>\d{2})(?<day>\d{2})\.mp3$
 */
import React, { useMemo } from "react";
import { useTheme } from "../../theme";
import { Button } from "../ui/Button";
import type { PatternBlock } from "../../../shared/types";

interface BlockBuilderProps {
    blocks: PatternBlock[];
    onChange: (blocks: PatternBlock[]) => void;
    onGenerate: () => void;
    sampleFilename?: string;
    sampleFiles?: string[];
    showName?: string;
    showPrefix?: string;
}

export const BlockBuilder: React.FC<BlockBuilderProps> = ({
    blocks,
    onChange,
    onGenerate,
    sampleFilename,
    sampleFiles = [],
    showName,
    showPrefix,
}) => {
    const { colors, tokens } = useTheme();

    // WHY useMemo (was useState + useEffect): both values are pure derivations
    // of props; deriving during render avoids an extra cascading render and the
    // react-hooks/immutability violation of calling not-yet-declared closures.
    const previewFilename = useMemo(() => generatePreview(), [blocks, showName, showPrefix]);
    const generatedPattern = useMemo(() => generatePatternString(), [blocks]);

    function generatePreview(): string {
        const today = new Date();
        const year = today.getFullYear();
        const month = String(today.getMonth() + 1).padStart(2, "0");
        const day = String(today.getDate()).padStart(2, "0");

        let preview = "";
        blocks.forEach((block) => {
            switch (block.type) {
                case "showPrefix":
                    preview += block.value === "CODE" && showPrefix ? showPrefix : (block.value || "CODE");
                    break;
                case "showName":
                    preview += block.value === "ShowName" && showName ? showName : (block.value || "ShowName");
                    break;
                case "date":
                    switch (block.format) {
                        case "YYYY":
                            preview += year;
                            break;
                        case "YY":
                            preview += String(year).slice(-2);
                            break;
                        case "MM":
                            preview += month;
                            break;
                        case "DD":
                            preview += day;
                            break;
                        case "YYYY-MM-DD":
                            preview += `${year}-${month}-${day}`;
                            break;
                        case "MM-DD-YY":
                            preview += `${month}-${day}-${String(year).slice(-2)}`;
                            break;
                        case "YYMMDD":
                            preview += `${String(year).slice(-2)}${month}${day}`;
                            break;
                        case "YYYYMMDD":
                            preview += `${year}${month}${day}`;
                            break;
                        case "MMDDYY":
                            preview += `${month}${day}${String(year).slice(-2)}`;
                            break;
                        default:
                            preview += year;
                    }
                    break;
                case "separator":
                    preview += block.value || "";
                    break;
                case "text":
                    preview += block.value || "";
                    break;
                case "extension":
                    preview += `.${block.value || "mp3"}`;
                    break;
            }
        });

        return preview;
    }

    function generatePatternString(): string {
        let pattern = "^";
        blocks.forEach((block) => {
            switch (block.type) {
                case "showPrefix":
                    pattern += "(?<showPrefix>[A-Za-z]+)";
                    break;
                case "showName":
                    pattern += "(?<showName>[A-Za-z0-9\\s_-]+)";
                    break;
                case "date":
                    switch (block.format) {
                        case "YYYY":
                            pattern += "(?<year>\\d{4})";
                            break;
                        case "YY":
                            pattern += "(?<year>\\d{2})";
                            break;
                        case "MM":
                            pattern += "(?<month>\\d{2})";
                            break;
                        case "DD":
                            pattern += "(?<day>\\d{2})";
                            break;
                        case "YYYY-MM-DD":
                            pattern += "(?<date>\\d{4}-\\d{2}-\\d{2})";
                            break;
                        case "MM-DD-YY":
                            pattern += "(?<date>\\d{2}-\\d{2}-\\d{2})";
                            break;
                        case "YYMMDD":
                            pattern += "(?<date>\\d{6})";
                            break;
                        case "YYYYMMDD":
                            pattern += "(?<date>\\d{8})";
                            break;
                        default:
                            pattern += "(?<year>\\d{4})";
                    }
                    break;
                case "text":
                    pattern += block.value?.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") || "";
                    break;
                case "separator":
                    pattern += block.value?.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") || "";
                    break;
                case "extension":
                    pattern += `\\.${block.value?.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") || "mp3"}`;
                    break;
            }
        });
        pattern += "$";
        return pattern;
    }

    const testFilenameMatch = (filename: string): boolean => {
        if (!generatedPattern) return false;
        try {
            const regex = new RegExp(generatedPattern);
            return regex.test(filename);
        } catch {
            return false;
        }
    };

    const availableBlocks: Array<{ type: PatternBlock["type"]; label: string; icon: string; format?: string; value?: string }> = [
        { type: "showPrefix", label: "Show Code", icon: "" },
        { type: "showName", label: "Show Name", icon: "" },
        { type: "date", label: "YYYY", icon: "", format: "YYYY" },
        { type: "date", label: "YY", icon: "", format: "YY" },
        { type: "date", label: "MM", icon: "", format: "MM" },
        { type: "date", label: "DD", icon: "", format: "DD" },
        { type: "separator", label: "-", icon: "-", value: "-" },
        { type: "separator", label: "_", icon: "_", value: "_" },
        { type: "extension", label: ".mp3", icon: "", value: "mp3" },
        { type: "extension", label: ".wav", icon: "", value: "wav" },
        { type: "extension", label: ".mp2", icon: "", value: "mp2" },
    ];

    const addBlock = (type: PatternBlock["type"], value?: string, format?: string) => {
        const newBlock: PatternBlock = {
            // eslint-disable-next-line react-hooks/purity -- click handler, not render: each click must mint a fresh unique id
            id: `block-${Date.now()}-${Math.random()}`,
            type,
            position: blocks.length,
        };

        switch (type) {
            case "showPrefix":
                newBlock.value = value || "CODE";
                break;
            case "showName":
                newBlock.value = value || "ShowName";
                break;
            case "date":
                newBlock.format = format || "YYYY";
                break;
            case "separator":
                newBlock.value = value || "-";
                break;
            case "extension":
                newBlock.value = value || "mp3";
                break;
        }

        onChange([...blocks, newBlock]);
    };

    const removeBlock = (id: string) => {
        onChange(blocks.filter((b) => b.id !== id));
    };

    const containerStyle: React.CSSProperties = {
        display: "flex",
        flexDirection: "column",
        gap: tokens.spacing.md,
    };

    const paletteStyle: React.CSSProperties = {
        display: "flex",
        gap: tokens.spacing.sm,
        flexWrap: "wrap",
        padding: tokens.spacing.md,
        backgroundColor: colors.background.secondary,
        borderRadius: tokens.borderRadius.md,
        border: `${tokens.brushStroke.thin} solid ${colors.ink.faint}`,
    };

    const paletteBlockStyle: React.CSSProperties = {
        padding: `${tokens.spacing.sm} ${tokens.spacing.md}`,
        backgroundColor: colors.background.elevated,
        border: `${tokens.brushStroke.thin} solid ${colors.ink.faint}`,
        borderRadius: tokens.borderRadius.sm,
        cursor: "pointer",
        fontSize: tokens.fontSize.sm,
        fontWeight: tokens.fontWeight.medium,
        color: colors.ink.darkest,
        transition: `all ${tokens.transition.fast}`,
        userSelect: "none",
    };

    const dropZoneStyle: React.CSSProperties = {
        minHeight: "60px",
        padding: tokens.spacing.md,
        backgroundColor: colors.background.secondary,
        borderRadius: tokens.borderRadius.md,
        border: `2px dashed ${colors.ink.faint}`,
        display: "flex",
        alignItems: "center",
        gap: tokens.spacing.sm,
        flexWrap: "wrap",
    };

    const blockChipStyle: React.CSSProperties = {
        padding: `${tokens.spacing.xs} ${tokens.spacing.sm}`,
        backgroundColor: colors.accent.primary,
        color: colors.background.primary,
        borderRadius: tokens.borderRadius.sm,
        fontSize: tokens.fontSize.sm,
        fontWeight: tokens.fontWeight.medium,
        display: "inline-flex",
        alignItems: "center",
        gap: tokens.spacing.xs,
    };

    const previewBoxStyle: React.CSSProperties = {
        padding: tokens.spacing.md,
        backgroundColor: colors.background.tertiary,
        borderRadius: tokens.borderRadius.md,
        border: `${tokens.brushStroke.thin} solid ${colors.ink.faint}`,
    };

    const fileListStyle: React.CSSProperties = {
        marginTop: tokens.spacing.md,
        maxHeight: "200px",
        overflowY: "auto",
        backgroundColor: colors.background.secondary,
        borderRadius: tokens.borderRadius.md,
        border: `${tokens.brushStroke.thin} solid ${colors.ink.faint}`,
    };

    const fileItemStyle = (matches: boolean): React.CSSProperties => ({
        padding: `${tokens.spacing.xs} ${tokens.spacing.sm}`,
        display: "flex",
        alignItems: "center",
        gap: tokens.spacing.sm,
        borderBottom: `${tokens.brushStroke.thin} solid ${colors.ink.faint}`,
        fontSize: tokens.fontSize.xs,
        color: matches ? colors.semantic.success : colors.ink.light,
    });

    return (
        <div style={containerStyle}>
            <div>
                <div style={{ fontSize: tokens.fontSize.sm, fontWeight: tokens.fontWeight.semibold, color: colors.ink.darkest, marginBottom: tokens.spacing.sm }}>
                    Available Blocks (click to add):
                </div>
                <div style={paletteStyle}>
                    {availableBlocks.map((blockType, idx) => (
                        <button
                            key={`palette-${idx}`}
                            style={paletteBlockStyle}
                            onClick={() => addBlock(blockType.type, blockType.value, blockType.format)}
                            onMouseEnter={(e) => {
                                e.currentTarget.style.backgroundColor = colors.accent.primary + "20";
                                e.currentTarget.style.borderColor = colors.accent.primary;
                            }}
                            onMouseLeave={(e) => {
                                e.currentTarget.style.backgroundColor = colors.background.elevated;
                                e.currentTarget.style.borderColor = colors.ink.faint;
                            }}
                        >
                            {blockType.icon} {blockType.label}
                        </button>
                    ))}
                </div>
            </div>

            <div>
                <div style={{ fontSize: tokens.fontSize.sm, fontWeight: tokens.fontWeight.semibold, color: colors.ink.darkest, marginBottom: tokens.spacing.sm }}>
                    Your Pattern:
                </div>
                <div style={dropZoneStyle}>
                    {blocks.length === 0 ? (
                        <div style={{ color: colors.ink.light, fontSize: tokens.fontSize.sm, fontStyle: "italic" }}>
                            Click blocks above to build your pattern
                        </div>
                    ) : (
                        blocks.map((block) => (
                            <div key={block.id} style={blockChipStyle}>
                                <span>
                                    {block.type === "showPrefix" && (block.value === "CODE" && showPrefix ? showPrefix : (block.value || "CODE"))}
                                    {block.type === "showName" && (block.value === "ShowName" && showName ? showName : (block.value || "ShowName"))}
                                    {block.type === "date" && (block.format || "YYYY")}
                                    {block.type === "separator" && block.value}
                                    {block.type === "extension" && `.${block.value}`}
                                    {block.type === "text" && (block.value || "text")}
                                </span>
                                <button
                                    onClick={() => removeBlock(block.id)}
                                    style={{ background: "none", border: "none", color: colors.background.primary, cursor: "pointer", padding: 0, fontSize: "16px", lineHeight: "1" }}
                                >
                                    ×
                                </button>
                            </div>
                        ))
                    )}
                </div>
            </div>

            {blocks.length > 0 && (
                <div style={previewBoxStyle}>
                    <div style={{ fontSize: tokens.fontSize.xs, fontWeight: tokens.fontWeight.semibold, color: colors.ink.medium, marginBottom: tokens.spacing.xs, textTransform: "uppercase" }}>
                        Live Preview (using today: {new Date().toLocaleDateString()}):
                    </div>
                    <div style={{ fontSize: tokens.fontSize.md, fontWeight: tokens.fontWeight.medium, color: colors.accent.primary, fontFamily: "monospace" }}>
                        {previewFilename || "(empty)"}
                    </div>
                </div>
            )}

            {blocks.length > 0 && (
                <Button onClick={onGenerate} variant="primary">
                    Generate Pattern
                </Button>
            )}
        </div>
    );
};
