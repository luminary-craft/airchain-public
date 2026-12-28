/**
 * FileList - Displays remote files in a list view.
 */
import React from "react";
import { useTheme } from "../../theme";
import type { RemoteFileEntry } from "../../../shared/types";

interface FileListProps {
  files: RemoteFileEntry[];
  selectedPath: string | null;
  onSelect: (file: RemoteFileEntry) => void;
  onNavigate: (file: RemoteFileEntry) => void;
  isLoading?: boolean;
}

/**
 * Formats file size in human-readable format.
 */
const formatSize = (bytes: number): string => {
  if (bytes === 0) return "—";
  const units = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return `${(bytes / Math.pow(1024, i)).toFixed(1)} ${units[i]}`;
};

/**
 * Formats date for display.
 */
const formatDate = (date: Date): string => {
  const d = new Date(date);
  return d.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: d.getFullYear() !== new Date().getFullYear() ? "numeric" : undefined,
  });
};

export const FileList: React.FC<FileListProps> = ({
  files,
  selectedPath,
  onSelect,
  onNavigate,
  isLoading = false,
}) => {
  const { colors, tokens } = useTheme();

  const containerStyle: React.CSSProperties = {
    flex: 1,
    overflow: "auto",
    backgroundColor: colors.background.secondary,
    borderRadius: tokens.borderRadius.md,
    border: `${tokens.brushStroke.thin} solid ${colors.ink.faint}`,
  };

  const headerStyle: React.CSSProperties = {
    display: "grid",
    gridTemplateColumns: "1fr 100px 120px",
    gap: tokens.spacing.sm,
    padding: `${tokens.spacing.sm} ${tokens.spacing.md}`,
    borderBottom: `${tokens.brushStroke.thin} solid ${colors.ink.faint}`,
    backgroundColor: colors.background.tertiary,
    fontSize: tokens.fontSize.xs,
    fontWeight: tokens.fontWeight.medium,
    color: colors.ink.medium,
    textTransform: "uppercase",
    letterSpacing: "0.5px",
  };

  const rowStyle = (isSelected: boolean): React.CSSProperties => ({
    display: "grid",
    gridTemplateColumns: "1fr 100px 120px",
    gap: tokens.spacing.sm,
    padding: `${tokens.spacing.sm} ${tokens.spacing.md}`,
    borderBottom: `${tokens.brushStroke.thin} solid ${colors.ink.faint}`,
    backgroundColor: isSelected ? colors.interactive.active : "transparent",
    cursor: "pointer",
    transition: `background-color ${tokens.transition.fast}`,
    fontSize: tokens.fontSize.sm,
  });

  const nameStyle: React.CSSProperties = {
    display: "flex",
    alignItems: "center",
    gap: tokens.spacing.sm,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  };

  const iconStyle: React.CSSProperties = {
    fontSize: tokens.fontSize.md,
    flexShrink: 0,
  };

  const sizeStyle: React.CSSProperties = {
    color: colors.ink.medium,
    textAlign: "right",
  };

  const dateStyle: React.CSSProperties = {
    color: colors.ink.medium,
    textAlign: "right",
  };

  const emptyStyle: React.CSSProperties = {
    padding: tokens.spacing.xl,
    textAlign: "center",
    color: colors.ink.light,
  };

  const loadingStyle: React.CSSProperties = {
    padding: tokens.spacing.xl,
    textAlign: "center",
    color: colors.ink.medium,
  };

  const handleRowClick = (file: RemoteFileEntry) => {
    onSelect(file);
  };

  const handleRowDoubleClick = (file: RemoteFileEntry) => {
    if (file.isDirectory) {
      onNavigate(file);
    }
  };

  if (isLoading) {
    return (
      <div style={containerStyle}>
        <div style={loadingStyle}>
          <span style={{ animation: "spin 1s linear infinite", display: "inline-block" }}>⟳</span>{" "}
          Loading...
        </div>
      </div>
    );
  }

  return (
    <div style={containerStyle}>
      <div style={headerStyle}>
        <span>Name</span>
        <span style={{ textAlign: "right" }}>Size</span>
        <span style={{ textAlign: "right" }}>Modified</span>
      </div>

      {files.length === 0 ? (
        <div style={emptyStyle}>No files found</div>
      ) : (
        files.map((file) => (
          <div
            key={file.path}
            style={rowStyle(selectedPath === file.path)}
            onClick={() => handleRowClick(file)}
            onDoubleClick={() => handleRowDoubleClick(file)}
          >
            <div style={nameStyle}>
              <span style={iconStyle}>
                {file.isDirectory
                  ? ""
                  : file.name.match(/\.(wav|mp3|flac|aac|ogg|m4a)$/i)
                    ? ""
                    : ""}
              </span>
              <span style={{ color: colors.ink.darkest }}>{file.name}</span>
            </div>
            <div style={sizeStyle}>{file.isDirectory ? "—" : formatSize(file.size)}</div>
            <div style={dateStyle}>{formatDate(file.modifyTime)}</div>
          </div>
        ))
      )}
    </div>
  );
};
