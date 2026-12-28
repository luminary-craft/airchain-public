/**
 * Tabs Component - Tabbed navigation with content panels and theme support.
 */
import React, { useState } from "react";
import { useTheme } from "../../theme";

interface Tab {
  id: string;
  label: string;
  icon?: React.ReactNode;
  content: React.ReactNode;
}

interface TabsProps {
  tabs: Tab[];
  defaultTab?: string;
  onChange?: (tabId: string) => void;
}

export const Tabs: React.FC<TabsProps> = ({ tabs, defaultTab, onChange }) => {
  const [activeTab, setActiveTab] = useState(defaultTab || tabs[0]?.id);
  const { colors, tokens } = useTheme();

  const containerStyle: React.CSSProperties = {
    display: "flex",
    flexDirection: "column",
  };

  const tabListStyle: React.CSSProperties = {
    display: "flex",
    gap: tokens.spacing.xs,
    borderBottom: `${tokens.brushStroke.thin} solid ${colors.ink.faint}`,
    paddingBottom: "0",
    // Sticky: tabs stay visible at the top of the scroll container so the user
    // doesn't have to scroll back up to switch tabs. The background color hides
    // content scrolling behind the tab bar.
    position: "sticky",
    top: 0,
    zIndex: 10,
    backgroundColor: colors.background.primary,
    // Small padding above so the tab bar doesn't touch the top edge when stuck
    paddingTop: tokens.spacing.xs,
  };

  const getTabStyle = (isActive: boolean): React.CSSProperties => ({
    display: "flex",
    alignItems: "center",
    gap: tokens.spacing.sm,
    padding: `${tokens.spacing.sm} ${tokens.spacing.md}`,
    // Tabs are legends in the label face. The selected one is marked by ink
    // weight and an ink rule, never a colour.
    fontFamily: tokens.fontFamily.label,
    fontSize: "13px",
    fontWeight: tokens.fontWeight.semibold,
    letterSpacing: tokens.letterSpacing.label,
    textTransform: "uppercase",
    color: isActive ? colors.ink.darkest : colors.ink.medium,
    backgroundColor: "transparent",
    border: "none",
    borderBottom: `${tokens.brushStroke.medium} solid ${isActive ? colors.ink.darkest : "transparent"}`,
    marginBottom: "-1px",
    cursor: "pointer",
    transition: `all ${tokens.transition.fast}`,
  });

  const contentStyle: React.CSSProperties = {
    padding: `${tokens.spacing.md} 0`,
  };

  const handleTabClick = (tabId: string) => {
    setActiveTab(tabId);
    onChange?.(tabId);
  };

  const activeContent = tabs.find((tab) => tab.id === activeTab)?.content;

  return (
    <div style={containerStyle}>
      <div style={tabListStyle} role="tablist">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            role="tab"
            aria-selected={tab.id === activeTab}
            style={getTabStyle(tab.id === activeTab)}
            onClick={() => handleTabClick(tab.id)}
          >
            {/* Icons are optional and mostly gone; render nothing for an empty one
                so it does not leave a gap before the label. */}
            {tab.icon ? tab.icon : null}
            {tab.label}
          </button>
        ))}
      </div>
      <div style={contentStyle} role="tabpanel">
        {activeContent}
      </div>
    </div>
  );
};
