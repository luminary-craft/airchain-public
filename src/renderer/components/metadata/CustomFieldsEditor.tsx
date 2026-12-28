/**
 * CustomFieldsEditor - Manage user-defined metadata fields
 * 
 * Allows users to add/remove custom metadata fields with token support.
 * Fields can use {token} placeholders that get replaced with extracted values.
 * 
 * @example
 * ```tsx
 * <CustomFieldsEditor
 *   fields={profile.metadata.customFields}
 *   onChange={(fields) => updateMetadata({ customFields: fields })}
 *   availableTokens={['showPrefix', 'year', 'month', 'day']}
 * />
 * ```
 */

import React from "react";
import { Button } from "../ui/Button";
import type { CustomField } from "../../shared/types";
import { CustomFieldRow } from "./CustomFieldRow";

interface CustomFieldsEditorProps {
    fields: CustomField[];
    onChange: (fields: CustomField[]) => void;
    availableTokens: string[];
}

/**
 * Generate unique ID for custom field
 */
const generateId = (): string => {
    return `field-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
};

export const CustomFieldsEditor: React.FC<CustomFieldsEditorProps> = ({
    fields,
    onChange,
    availableTokens,
}) => {
    const containerStyle: React.CSSProperties = {
        display: "flex",
        flexDirection: "column",
        gap: "12px",
    };

    const emptyStateStyle: React.CSSProperties = {
        textAlign: "center",
        padding: "24px",
        color: "var(--ink-light)",
        fontSize: "14px",
    };

    const addField = () => {
        const newField: CustomField = {
            id: generateId(),
            name: "",
            value: "",
        };
        onChange([...fields, newField]);
    };

    const removeField = (id: string) => {
        onChange(fields.filter((f) => f.id !== id));
    };

    const updateField = (id: string, updates: Partial<CustomField>) => {
        onChange(
            fields.map((f) => (f.id === id ? { ...f, ...updates } : f))
        );
    };

    return (
        <div style={containerStyle}>
            {fields.length === 0 ? (
                <div style={emptyStateStyle}>
                    <p>No custom fields defined.</p>
                    <p style={{ fontSize: "12px", marginTop: "8px" }}>
                        Add custom metadata fields like "Sponsor", "Episode Number", or "Series Name"
                    </p>
                </div>
            ) : (
                fields.map((field) => (
                    <CustomFieldRow
                        key={field.id}
                        field={field}
                        onUpdate={(updates) => updateField(field.id, updates)}
                        onRemove={() => removeField(field.id)}
                        availableTokens={availableTokens}
                    />
                ))
            )}

            <Button variant="secondary" onClick={addField}>
                + Add Custom Field
            </Button>
        </div>
    );
};
