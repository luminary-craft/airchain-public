/**
 * TokenPicker - Dropdown for inserting tokens into field values
 * 
 * Shows available tokens from filename pattern with quick insert functionality.
 */

import React from "react";
import { Select } from "../ui/Select";

interface TokenPickerProps {
    tokens: string[];
    onSelect: (token: string) => void;
}

export const TokenPicker: React.FC<TokenPickerProps> = ({ tokens, onSelect }) => {
    const handleChange = (value: string) => {
        if (value) {
            onSelect(value);
        }
    };

    const options = [
        { value: "", label: "Insert token..." },
        ...tokens.map((token) => ({
            value: token,
            label: `{${token}}`,
        })),
    ];

    return (
        <Select
            label="Tokens"
            options={options}
            value=""
            onChange={handleChange}
        />
    );
};
