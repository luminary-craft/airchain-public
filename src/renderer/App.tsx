/**
 * App - Root component with routing and layout.
 */
import React, { useState, useEffect } from "react";
import { MainLayout } from "./components/layout/MainLayout";
import { History, ToDo, ProfileList, ProfileEditor, Calendar, Weather, Reports, MusicLibrary, Settings } from "./pages";
import { ThemeProvider } from "./theme";
import { useThemeStore } from "./store/themeStore";
import { ToastProvider, ConfirmDialogProvider } from "./components";

/**
 * Global styles that use CSS variables from ThemeProvider.
 * Colors reference var(--xxx) which are set by the active theme.
 */
const globalStyles = `
  * {
    margin: 0;
    padding: 0;
    box-sizing: border-box;
  }

  body {
    font-family: 'IBM Plex Sans', 'Segoe UI', system-ui, sans-serif;
    font-size: 13px;
    background-color: var(--bg-primary);
    color: var(--ink-darkest);
    line-height: 1.5;
    transition: background-color 250ms ease, color 250ms ease;
  }

  ::-webkit-scrollbar {
    width: 8px;
    height: 8px;
  }

  ::-webkit-scrollbar-track {
    background: var(--bg-secondary);
  }

  ::-webkit-scrollbar-thumb {
    background: var(--ink-faint);
    border-radius: 4px;
  }

  ::-webkit-scrollbar-thumb:hover {
    background: var(--ink-light);
  }

  @keyframes spin {
    from { transform: rotate(0deg); }
    to { transform: rotate(360deg); }
  }

  @keyframes confirm-fade-in {
    from { opacity: 0; }
    to { opacity: 1; }
  }

  @keyframes confirm-scale-in {
    from {
      opacity: 0;
      transform: scale(0.95);
    }
    to {
      opacity: 1;
      transform: scale(1);
    }
  }

  @keyframes toast-slide-in {
    from {
      opacity: 0;
      transform: translateX(80px);
    }
    to {
      opacity: 1;
      transform: translateX(0);
    }
  }

  /* Focus outline using theme colors */
  :focus-visible {
    outline: 2px solid var(--accent-primary);
    outline-offset: 2px;
  }

  /* Selection colors */
  ::selection {
    background-color: var(--focus);
    color: var(--ink-darkest);
  }
`;

/**
 * Inner app component that has access to theme context.
 */
const AppContent: React.FC = () => {
  const [currentPath, setCurrentPath] = useState("/");
  // WHY lazy init (was setState in the mount effect): the preload script runs
  // before the renderer, so bridgeApi availability is already known at first
  // render — no extra post-mount render pass needed.
  const [bridgeApiAvailable] = useState(() => Boolean(window.bridgeApi));

  useEffect(() => {
    // Inject global styles
    const styleTag = document.createElement("style");
    styleTag.textContent = globalStyles;
    document.head.appendChild(styleTag);

    if (window.bridgeApi) {
      // Hydrate theme from file storage via IPC
      useThemeStore.getState().hydrate();
    } else {
      console.error("bridgeApi not available");
    }

    return () => {
      document.head.removeChild(styleTag);
    };
  }, []);

  const handleNavigate = (path: string) => {
    setCurrentPath(path);
  };

  // Simple router
  const renderPage = () => {
    // Handle profile editing routes
    if (currentPath === "/profiles/new") {
      return <ProfileEditor onNavigate={handleNavigate} />;
    }
    if (currentPath.startsWith("/profiles/")) {
      const id = parseInt(currentPath.split("/")[2], 10);
      if (!isNaN(id)) {
        return <ProfileEditor profileId={id} onNavigate={handleNavigate} />;
      }
    }

    // Main routes
    switch (currentPath) {
      case "/":
        return <ToDo onNavigate={handleNavigate} />;
      // "/activity" is the old address of this page; links inside the app
      // (and anything remembered from before) still land in the right place.
      case "/history":
      case "/activity":
        return <History onNavigate={handleNavigate} />;
      case "/profiles":
        return <ProfileList onNavigate={handleNavigate} />;
      case "/calendar":
        return <Calendar onNavigate={handleNavigate} />;
      case "/weather":
        return <Weather onNavigate={handleNavigate} />;
      case "/reports":
        return <Reports onNavigate={handleNavigate} />;
      case "/music-library":
        return <MusicLibrary onNavigate={handleNavigate} />;
      case "/settings":
        return <Settings onNavigate={handleNavigate} />;
      default:
        return <ToDo onNavigate={handleNavigate} />;
    }
  };

  if (!bridgeApiAvailable) {
    return (
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          height: "100vh",
          backgroundColor: "var(--bg-primary)",
          color: "var(--color-error)",
          flexDirection: "column",
          gap: "16px",
        }}
      >
        <h1 style={{ fontSize: "24px" }}>Connection Error</h1>
        <p>Unable to connect to the main process.</p>
        <p style={{ color: "var(--ink-light)", fontSize: "14px" }}>
          Please restart the application.
        </p>
      </div>
    );
  }

  return (
    <MainLayout currentPath={currentPath} onNavigate={handleNavigate}>
      {renderPage()}
    </MainLayout>
  );
};

/**
 * Root App component with ThemeProvider wrapper.
 */
export const App: React.FC = () => {
  const themeName = useThemeStore((state) => state.themeName);

  return (
    <ThemeProvider themeName={themeName}>
      <ToastProvider>
        <ConfirmDialogProvider>
          <AppContent />
        </ConfirmDialogProvider>
      </ToastProvider>
    </ThemeProvider>
  );
};
