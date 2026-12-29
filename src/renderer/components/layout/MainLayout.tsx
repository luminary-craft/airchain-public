/**
 * MainLayout Component - App shell with sidebar and content area.
 */
import React from "react";
import { Sidebar } from "./Sidebar";
import { ThemeSwitcher } from "../ui/ThemeSwitcher";
import { HeartbeatIndicator } from "../ui/HeartbeatIndicator";
import { useTheme } from "../../theme";

interface MainLayoutProps {
  children: React.ReactNode;
  currentPath: string;
  onNavigate: (path: string) => void;
}

// Words only: the Console design has no emoji (see Sidebar.tsx).
const navItems = [
  { id: "todo", label: "To Do", path: "/" },
  { id: "history", label: "History", path: "/history" },
  { id: "profiles", label: "Profiles", path: "/profiles" },
  { id: "calendar", label: "Calendar", path: "/calendar" },
  { id: "weather", label: "Weather", path: "/weather" },
  { id: "reports", label: "Reports", path: "/reports", experimental: true },
  { id: "music-library", label: "Music Library", path: "/music-library", experimental: true },
  { id: "settings", label: "Settings", path: "/settings" },
];

export const MainLayout: React.FC<MainLayoutProps> = ({ children, currentPath, onNavigate }) => {
  const { colors, tokens } = useTheme();

  const layoutStyle: React.CSSProperties = {
    display: "flex",
    height: "100vh",
    // The page is the darker surface; panels (Card) sit on it one step
    // lighter. It used to be the other way round, which made every page one
    // flat sheet with outlined boxes on it.
    backgroundColor: colors.background.primary,
  };

  const mainStyle: React.CSSProperties = {
    flex: 1,
    display: "flex",
    flexDirection: "column",
    overflow: "hidden",
  };

  const contentStyle: React.CSSProperties = {
    flex: 1,
    overflow: "auto",
    padding: tokens.spacing.lg,
  };

  // Determine active nav item from path
  const getActiveItem = () => {
    const match = navItems.find((item) => {
      if (item.path === "/") {
        return currentPath === "/";
      }
      return currentPath.startsWith(item.path);
    });
    return match?.id || "todo";
  };

  return (
    <div style={layoutStyle}>
      <Sidebar
        items={navItems}
        activeItem={getActiveItem()}
        onNavigate={onNavigate}
        footer={
          <div style={{ display: "flex", flexDirection: "column", gap: tokens.spacing.sm }}>
            <HeartbeatIndicator />
            <ThemeSwitcher />
          </div>
        }
      />
      <main style={mainStyle}>
        <div style={contentStyle}>{children}</div>
      </main>
    </div>
  );
};
