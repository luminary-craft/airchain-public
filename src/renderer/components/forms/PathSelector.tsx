/**
 * PathSelector Component - Folder/file picker using native dialogs.
 */
import React from "react";
import { Button } from "../ui/Button";
import { Input } from "../ui/Input";

interface PathSelectorProps {
  value: string;
  onChange: (path: string) => void;
  /** Optional separate callback for the Browse button. When provided, the Browse
   *  button calls onBrowse instead of onChange — useful when the browse dialog
   *  returns a different kind of value (e.g. a file path) than what the text
   *  input accepts (e.g. a folder path). */
  onBrowse?: (path: string) => void;
  label?: string;
  type?: "folder" | "file";
  placeholder?: string;
  error?: string;
  filters?: { name: string; extensions: string[] }[];
}

export const PathSelector: React.FC<PathSelectorProps> = ({
  value,
  onChange,
  onBrowse,
  label,
  type = "folder",
  placeholder,
  error,
  filters,
}) => {
  const containerStyle: React.CSSProperties = {
    display: "flex",
    flexDirection: "column",
    gap: "6px",
  };

  const inputRowStyle: React.CSSProperties = {
    display: "flex",
    gap: "8px",
  };

  const handleBrowse = async () => {
    try {
      let result;
      if (type === "folder") {
        result = await window.bridgeApi.openFolder({ title: label });
      } else {
        result = await window.bridgeApi.openFile({ title: label, filters });
      }

      if (result.success && result.data) {
        (onBrowse || onChange)(result.data);
      }
    } catch (err) {
      console.error("Failed to open dialog:", err);
    }
  };

  return (
    <div style={containerStyle}>
      {label && (
        <label style={{ fontSize: "13px", fontWeight: 500, color: "var(--ink-medium)" }}>{label}</label>
      )}
      <div style={inputRowStyle}>
        <div style={{ flex: 1 }}>
          <Input
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder={placeholder || `Select ${type}...`}
            error={error}
            style={{ width: "100%" }}
          />
        </div>
        <Button variant="secondary" onClick={handleBrowse}>
          Browse
        </Button>
      </div>
    </div>
  );
};
