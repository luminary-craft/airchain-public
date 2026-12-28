/**
 * CustomFieldRow - Single custom field editor
 * 
 * Editable row for one custom metadata field with name, value template,
 * token picker, and remove button.
 */

import React from "react";
import { useTheme } from "../../theme";
import { Input } from "../ui/Input";
import { Button } from "../ui/Button";
import { TokenPicker } from "./TokenPicker";
import type { CustomField } from "../../../shared/types";

interface CustomFieldRowProps {
    field: CustomField;
    onUpdate: (updates: Partial<CustomField>) => void;
    onRemove: () => void;
    availableTokens: string[];
}

export const CustomFieldRow: React.FC<CustomFieldRowProps> = ({
    field,
    onUpdate,
    onRemove,
    availableTokens,
}) => {
    const { colors, tokens } = useTheme();

    const rowStyle: React.CSSProperties = {
        display: "flex",
        gap: "8px",
        alignItems: "flex-end",
        padding: "12px",
        backgroundColor: colors.background.tertiary,
        borderRadius: tokens.borderRadius.md,
        border: `${tokens.brushStroke.thin} solid ${colors.ink.faint}`,
    };

    const handleInsertToken = (token: string) => {
        // Insert token at the end of current value
        // In a more advanced version, we'd insert at cursor position
        onUpdate({ value: field.value + `{${token}}` });
    };

    return (
        <div style={rowStyle}>
            <div style={{ flex: 1, minWidth: "150px" }}>
                <Input
                    label="Field Name"
                    value={field.name}
                    onChange={(e) => onUpdate({ name: e.target.value })}
                    placeholder="Sponsor"
                />
            </div>

            <div style={{ flex: 2, minWidth: "200px" }}>
                <Input
                    label="Value Template"
                    value={field.value}
                    onChange={(e) => onUpdate({ value: e.target.value })}
                    placeholder="{showPrefix} Radio Network"
                    helperText="Use {tokens} from filename pattern"
                />
            </div>

            <div style={{ minWidth: "120px" }}>
                <TokenPicker
                    tokens={availableTokens}
                    onSelect={handleInsertToken}
                />
            </div>

            <Button
                variant="ghost"
                size="sm"
                onClick={onRemove}
                style={{ marginBottom: "4px" }}
            >
                Remove
            </Button>
        </div>
    );
};
