/**
 * PathBreadcrumb - Navigation breadcrumb for remote paths.
 */
import React from "react";
import { useTheme } from "../../theme";

interface PathBreadcrumbProps {
  path: string;
  onNavigate: (path: string) => void;
}

export const PathBreadcrumb: React.FC<PathBreadcrumbProps> = ({ path, onNavigate }) => {
  const { colors, tokens } = useTheme();

  // Split path into segments
  const segments = path.split("/").filter(Boolean);

  const containerStyle: React.CSSProperties = {
    display: "flex",
    alignItems: "center",
    gap: tokens.spacing.xs,
    padding: `${tokens.spacing.sm} ${tokens.spacing.md}`,
    backgroundColor: colors.background.secondary,
    borderRadius: tokens.borderRadius.md,
    border: `${tokens.brushStroke.thin} solid ${colors.ink.faint}`,
    overflow: "auto",
    whiteSpace: "nowrap",
  };

  const segmentStyle = (isLast: boolean): React.CSSProperties => ({
    padding: `${tokens.spacing.xs} ${tokens.spacing.sm}`,
    backgroundColor: isLast ? colors.interactive.active : "transparent",
    borderRadius: tokens.borderRadius.sm,
    color: isLast ? colors.accent.primary : colors.ink.medium,
    fontSize: tokens.fontSize.sm,
    cursor: isLast ? "default" : "pointer",
    border: "none",
    fontFamily: "inherit",
    transition: `all ${tokens.transition.fast}`,
  });

  const separatorStyle: React.CSSProperties = {
    color: colors.ink.light,
    fontSize: tokens.fontSize.sm,
  };

  const handleClick = (index: number) => {
    // Build path up to this segment
    const newPath = "/" + segments.slice(0, index + 1).join("/");
    onNavigate(newPath);
  };

  return (
    <div style={containerStyle}>
      {/* Root */}
      <button style={segmentStyle(segments.length === 0)} onClick={() => onNavigate("/")}>
        /
      </button>

      {segments.map((segment, index) => (
        <React.Fragment key={index}>
          <span style={separatorStyle}>/</span>
          <button
            style={segmentStyle(index === segments.length - 1)}
            onClick={() => handleClick(index)}
            disabled={index === segments.length - 1}
          >
            {segment}
          </button>
        </React.Fragment>
      ))}
    </div>
  );
};
