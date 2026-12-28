/**
 * ChainReorder Component - Drag-and-drop DSP module ordering.
 */
import React, { useState } from "react";
import { useTheme } from "../../theme";
import type { ChainModule } from "../../../shared/types";
import { Toggle } from "../ui/Toggle";

interface ModuleConfig {
  id: ChainModule;
  label: string;
  description: string;
  enabled: boolean;
}

interface ChainReorderProps {
  chainOrder: ChainModule[];
  moduleStates: Record<ChainModule, boolean>;
  onOrderChange: (newOrder: ChainModule[]) => void;
  onToggleModule: (moduleId: ChainModule, enabled: boolean) => void;
}

const moduleInfo: Record<ChainModule, { label: string; description: string }> = {
  trim: { label: "Trim", description: "Remove silence from start/end" },
  eq: { label: "EQ", description: "Equalization & tone shaping" },
  comp: { label: "Compressor", description: "Dynamic range compression" },
  norm: { label: "Normalize", description: "Loudness normalization (LUFS)" },
};

export const ChainReorder: React.FC<ChainReorderProps> = ({
  chainOrder,
  moduleStates,
  onOrderChange,
  onToggleModule,
}) => {
  const { colors, tokens } = useTheme();
  const [draggedItem, setDraggedItem] = useState<ChainModule | null>(null);

  const containerStyle: React.CSSProperties = {
    display: "flex",
    flexDirection: "column",
    gap: "8px",
  };

  const headerStyle: React.CSSProperties = {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: "8px",
  };

  const labelStyle: React.CSSProperties = {
    fontSize: tokens.fontSize.sm,
    fontWeight: tokens.fontWeight.medium,
    color: colors.ink.medium,
  };

  const getItemStyle = (isDragging: boolean, enabled: boolean): React.CSSProperties => ({
    display: "flex",
    alignItems: "center",
    gap: "12px",
    padding: "12px 16px",
    backgroundColor: isDragging ? colors.background.tertiary : colors.background.secondary,
    border: `${tokens.brushStroke.thin} solid ${colors.ink.faint}`,
    borderRadius: tokens.borderRadius.md,
    cursor: "grab",
    opacity: enabled ? 1 : 0.5,
    transition: tokens.transition.fast,
  });

  const dragHandleStyle: React.CSSProperties = {
    color: colors.ink.light,
    fontSize: tokens.fontSize.lg,
    cursor: "grab",
  };

  const infoStyle: React.CSSProperties = {
    flex: 1,
  };

  const moduleLabelStyle: React.CSSProperties = {
    fontSize: tokens.fontSize.md,
    fontWeight: tokens.fontWeight.medium,
    color: colors.ink.darkest,
  };

  const descriptionStyle: React.CSSProperties = {
    fontSize: tokens.fontSize.xs,
    color: colors.ink.medium,
    marginTop: "2px",
  };

  const handleDragStart = (e: React.DragEvent, module: ChainModule) => {
    setDraggedItem(module);
    e.dataTransfer.effectAllowed = "move";
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
  };

  const handleDrop = (e: React.DragEvent, targetModule: ChainModule) => {
    e.preventDefault();
    if (!draggedItem || draggedItem === targetModule) return;

    const newOrder = [...chainOrder];
    const draggedIndex = newOrder.indexOf(draggedItem);
    const targetIndex = newOrder.indexOf(targetModule);

    newOrder.splice(draggedIndex, 1);
    newOrder.splice(targetIndex, 0, draggedItem);

    onOrderChange(newOrder);
    setDraggedItem(null);
  };

  const handleDragEnd = () => {
    setDraggedItem(null);
  };

  return (
    <div style={containerStyle}>
      <div style={headerStyle}>
        <span style={labelStyle}>Processing Chain Order</span>
        <span style={{ fontSize: "12px", color: "var(--ink-light)" }}>Drag to reorder</span>
      </div>

      {chainOrder.map((moduleId, index) => {
        const info = moduleInfo[moduleId];
        const enabled = moduleStates[moduleId];
        const isDragging = draggedItem === moduleId;

        return (
          <div
            key={moduleId}
            draggable
            onDragStart={(e) => handleDragStart(e, moduleId)}
            onDragOver={handleDragOver}
            onDrop={(e) => handleDrop(e, moduleId)}
            onDragEnd={handleDragEnd}
            style={getItemStyle(isDragging, enabled)}
          >
            <span style={dragHandleStyle}>⋮⋮</span>
            <span style={{ color: "var(--ink-light)", fontSize: "12px", width: "20px" }}>{index + 1}.</span>
            <div style={infoStyle}>
              <div style={moduleLabelStyle}>{info.label}</div>
              <div style={descriptionStyle}>{info.description}</div>
            </div>
            <Toggle checked={enabled} onChange={(checked) => onToggleModule(moduleId, checked)} />
          </div>
        );
      })}
    </div>
  );
};
