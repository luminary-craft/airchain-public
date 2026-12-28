/**
 * FTP Browser Modal - Modal dialog for browsing FTP/SFTP servers.
 */
import React, { useState, useCallback, useEffect } from "react";
import { useTheme } from "../../theme";
import { Button } from "../ui/Button";
import { FtpConnectionForm } from "./FtpConnectionForm";
import { PathBreadcrumb } from "./PathBreadcrumb";
import { FileList } from "./FileList";
import { useBackdropClose } from "../../hooks/useBackdropClose";
import type { FtpConnectionConfig, RemoteFileEntry } from "../../../shared/types";

interface FtpBrowserModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectPath: (path: string, files: string[], selectedFilename?: string) => void;
  onSelectFile?: (filename: string, directoryFiles: string[]) => void;
  initialConfig?: Partial<FtpConnectionConfig>;
  /**
   * When provided, the connection form is hidden and the modal auto-connects
   * using this config. Used by PromoTab to browse with inherited credentials.
   */
  lockedConfig?: FtpConnectionConfig;
  /** Initial directory to navigate to after connecting (used with lockedConfig) */
  initialPath?: string;
}

type BrowserState = "disconnected" | "connecting" | "connected" | "error";

export const FtpBrowserModal: React.FC<FtpBrowserModalProps> = ({
  isOpen,
  onClose,
  onSelectPath,
  onSelectFile,
  initialConfig,
  lockedConfig,
  initialPath,
}) => {
  const { colors, tokens } = useTheme();
  // Selecting a remote path and releasing outside must not close the browser.
  const backdrop = useBackdropClose(onClose);

  // Connection state
  const [config, setConfig] = useState<Partial<FtpConnectionConfig>>(
    initialConfig || { type: "sftp", port: 22 }
  );
  const [state, setState] = useState<BrowserState>("disconnected");
  const [error, setError] = useState<string | null>(null);

  // Test connection state
  const [isTesting, setIsTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ success: boolean; message: string } | null>(null);

  // Browser state
  const [currentPath, setCurrentPath] = useState("/");
  const [files, setFiles] = useState<RemoteFileEntry[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [selectedFile, setSelectedFile] = useState<RemoteFileEntry | null>(null);

  // Auto-connect on modal open (locked mode) or populate config (normal mode).
  // WHY we track wasOpen: lockedConfig and initialPath are new object references
  // on every parent render. Without this guard, selecting a file in the browser
  // triggers onChange → parent re-render → new lockedConfig ref → useEffect fires
  // → modal reconnects to root, losing the user's current directory.
  const wasOpen = React.useRef(false);
  useEffect(() => {
    if (isOpen && !wasOpen.current) {
      wasOpen.current = true;
      if (lockedConfig) {
        setConfig(lockedConfig);
        setState("connecting");
        setError(null);
        const startPath = initialPath || "/";
        window.bridgeApi
          .ftpList(lockedConfig, startPath)
          .then((result) => {
            if (result.success) {
              setState("connected");
              setCurrentPath(startPath);
              setFiles(result.files);
            } else {
              setState("error");
              setError(result.error || "Failed to connect");
            }
          })
          .catch((err) => {
            setState("error");
            setError(err instanceof Error ? err.message : "Connection failed");
          });
      } else if (initialConfig) {
        setConfig({ type: "sftp", port: 22, ...initialConfig });
      }
    } else if (!isOpen) {
      wasOpen.current = false;
    }
  }, [isOpen, initialConfig, lockedConfig, initialPath]);

  // Test connection
  const handleTest = async () => {
    // WHY host only: a public FTP needs no login, and a blank username means
    // anonymous (see shared/anonymousCredentials). Requiring one made those
    // hosts impossible to configure even though the transport supported them.
    if (!config.host) {
      setTestResult({ success: false, message: "Host is required" });
      return;
    }

    setIsTesting(true);
    setTestResult(null);

    try {
      const result = await window.bridgeApi.ftpTestConnection(config as FtpConnectionConfig);
      setTestResult({
        success: result.success,
        message: result.success ? result.serverInfo || "Connection successful" : result.message,
      });
    } catch (err) {
      setTestResult({
        success: false,
        message: err instanceof Error ? err.message : "Connection failed",
      });
    } finally {
      setIsTesting(false);
    }
  };

  // Connect and list root directory
  const handleConnect = async () => {
    if (!config.host) {
      setError("Host is required");
      return;
    }

    setState("connecting");
    setError(null);

    try {
      const result = await window.bridgeApi.ftpList(config as FtpConnectionConfig, "/");
      if (result.success) {
        setState("connected");
        setCurrentPath("/");
        setFiles(result.files);
      } else {
        setState("error");
        setError(result.error || "Failed to connect");
      }
    } catch (err) {
      setState("error");
      setError(err instanceof Error ? err.message : "Connection failed");
    }
  };

  // Navigate to directory
  const handleNavigate = useCallback(
    async (path: string) => {
      setIsLoading(true);
      setSelectedFile(null);

      try {
        const result = await window.bridgeApi.ftpList(config as FtpConnectionConfig, path);
        if (result.success) {
          setCurrentPath(path);
          setFiles(result.files);
        } else {
          setError(result.error || "Failed to list directory");
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to list directory");
      } finally {
        setIsLoading(false);
      }
    },
    [config]
  );

  // Handle file/folder navigation (double-click)
  const handleFileNavigate = (file: RemoteFileEntry) => {
    if (file.isDirectory) {
      if (file.name === "..") {
        // Go up one level
        const parentPath = currentPath.split("/").slice(0, -1).join("/") || "/";
        handleNavigate(parentPath);
      } else {
        handleNavigate(file.path);
      }
    }
  };

  // Handle file selection (single click)
  const handleFileSelect = (file: RemoteFileEntry) => {
    setSelectedFile(file);
    // If it's a file (not directory) and we have a callback, notify parent
    // WHY we pass the full directory listing: the pattern detector needs multiple
    // filenames to distinguish constant parts (e.g. "MTYX_MTP5_") from variable
    // parts (dates). With a single file it has to guess and often gets it wrong.
    if (!file.isDirectory && onSelectFile) {
      const filenames = files.filter((f) => !f.isDirectory).map((f) => f.name);
      onSelectFile(file.name, filenames);
    }
  };

  // Select path and close
  const handleSelectPath = () => {
    const fullPath = `${config.type}://${config.host}:${config.port}${currentPath}`;
    // Get list of filenames in current directory
    const filenames = files.filter((f) => !f.isDirectory).map((f) => f.name);

    // Pass the currently selected file if it's not a directory
    const selectedFilename =
      selectedFile && !selectedFile.isDirectory ? selectedFile.name : undefined;

    onSelectPath(fullPath, filenames, selectedFilename);
    onClose();
  };

  // Disconnect
  const handleDisconnect = async () => {
    try {
      await window.bridgeApi.ftpDisconnect(config as FtpConnectionConfig);
    } catch {
      // Ignore disconnect errors
    }
    setState("disconnected");
    setFiles([]);
    setCurrentPath("/");
    setSelectedFile(null);
  };

  if (!isOpen) return null;

  // Styles
  const overlayStyle: React.CSSProperties = {
    position: "fixed",
    inset: 0,
    backgroundColor: "rgba(0, 0, 0, 0.6)",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    zIndex: tokens.zIndex.modal,
  };

  const modalStyle: React.CSSProperties = {
    backgroundColor: colors.background.elevated,
    borderRadius: tokens.borderRadius.lg,
    border: `${tokens.brushStroke.thin} solid ${colors.ink.faint}`,
    boxShadow: colors.shadow.strong,
    width: "90%",
    maxWidth: "800px",
    maxHeight: "80vh",
    display: "flex",
    flexDirection: "column",
    overflow: "hidden",
  };

  const headerStyle: React.CSSProperties = {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    padding: tokens.spacing.md,
    borderBottom: `${tokens.brushStroke.thin} solid ${colors.ink.faint}`,
  };

  const titleStyle: React.CSSProperties = {
    fontSize: tokens.fontSize.lg,
    fontWeight: tokens.fontWeight.semibold,
    color: colors.ink.darkest,
    margin: 0,
  };

  const closeButtonStyle: React.CSSProperties = {
    background: "none",
    border: "none",
    color: colors.ink.medium,
    fontSize: tokens.fontSize.lg,
    cursor: "pointer",
    padding: tokens.spacing.xs,
    lineHeight: 1,
  };

  const contentStyle: React.CSSProperties = {
    flex: 1,
    overflow: "auto",
    padding: tokens.spacing.md,
    display: "flex",
    flexDirection: "column",
    gap: tokens.spacing.md,
  };

  const browserStyle: React.CSSProperties = {
    display: "flex",
    flexDirection: "column",
    gap: tokens.spacing.md,
    flex: 1,
    minHeight: 0,
  };

  const toolbarStyle: React.CSSProperties = {
    display: "flex",
    gap: tokens.spacing.sm,
    alignItems: "center",
  };

  const footerStyle: React.CSSProperties = {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    padding: tokens.spacing.md,
    borderTop: `${tokens.brushStroke.thin} solid ${colors.ink.faint}`,
  };

  const selectedPathStyle: React.CSSProperties = {
    fontSize: tokens.fontSize.sm,
    color: colors.ink.medium,
    fontFamily: "monospace",
    flex: 1,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  };

  const selectedFileStyle: React.CSSProperties = {
    fontSize: tokens.fontSize.xs,
    color: colors.accent.primary,
    backgroundColor: `${colors.accent.primary}15`,
    padding: `${tokens.spacing.xs} ${tokens.spacing.sm}`,
    borderRadius: tokens.borderRadius.sm,
    marginLeft: tokens.spacing.sm,
  };

  const hintStyle: React.CSSProperties = {
    fontSize: tokens.fontSize.xs,
    color: colors.ink.light,
    padding: `${tokens.spacing.sm} ${tokens.spacing.md}`,
    backgroundColor: colors.background.tertiary,
    borderRadius: tokens.borderRadius.md,
    textAlign: "center",
  };

  // Add parent directory entry if not at root
  const filesWithParent: RemoteFileEntry[] =
    currentPath !== "/" && state === "connected"
      ? [
          {
            name: "..",
            path: currentPath.split("/").slice(0, -1).join("/") || "/",
            size: 0,
            modifyTime: new Date(),
            isDirectory: true,
          },
          ...files,
        ]
      : files;

  return (
    <div style={overlayStyle} {...backdrop}>
      <div style={modalStyle}>
        <div style={headerStyle}>
          <h2 style={titleStyle}>
            {state === "connected" ? "Browse Remote Files" : "Connect to Server"}
          </h2>
          <button style={closeButtonStyle} onClick={onClose}>
            ✕
          </button>
        </div>

        <div style={contentStyle}>
          {(state === "disconnected" || state === "error") && !lockedConfig ? (
            <>
              <FtpConnectionForm
                config={config}
                onChange={setConfig}
                onConnect={handleConnect}
                onTest={handleTest}
                isConnecting={state === "connecting"}
                isTesting={isTesting}
                testResult={testResult}
              />
              {error && (
                <div
                  style={{
                    padding: tokens.spacing.sm,
                    backgroundColor: `${colors.semantic.error}20`,
                    color: colors.semantic.error,
                    borderRadius: tokens.borderRadius.md,
                    fontSize: tokens.fontSize.sm,
                  }}
                >
                  {error}
                </div>
              )}
            </>
          ) : (state === "disconnected" || state === "error") && lockedConfig ? (
            /* Locked mode error state: show error + retry button without exposing the connection form */
            <div style={{ textAlign: "center", padding: tokens.spacing.xl }}>
              {error && (
                <div
                  style={{
                    padding: tokens.spacing.sm,
                    backgroundColor: `${colors.semantic.error}20`,
                    color: colors.semantic.error,
                    borderRadius: tokens.borderRadius.md,
                    fontSize: tokens.fontSize.sm,
                    marginBottom: tokens.spacing.md,
                  }}
                >
                  {error}
                </div>
              )}
              <Button
                onClick={() => {
                  setState("connecting");
                  setError(null);
                  const startPath = initialPath || "/";
                  window.bridgeApi
                    .ftpList(lockedConfig, startPath)
                    .then((result) => {
                      if (result.success) {
                        setState("connected");
                        setCurrentPath(startPath);
                        setFiles(result.files);
                      } else {
                        setState("error");
                        setError(result.error || "Failed to connect");
                      }
                    })
                    .catch((err) => {
                      setState("error");
                      setError(err instanceof Error ? err.message : "Connection failed");
                    });
                }}
              >
                Retry Connection
              </Button>
            </div>
          ) : state === "connecting" ? (
            <div
              style={{
                textAlign: "center",
                padding: tokens.spacing.xl,
                color: colors.ink.medium,
              }}
            >
              <span
                style={{
                  animation: "spin 1s linear infinite",
                  display: "inline-block",
                  marginRight: tokens.spacing.sm,
                }}
              >
                ⟳
              </span>
              Connecting...
            </div>
          ) : (
            <div style={browserStyle}>
              <div style={toolbarStyle}>
                <PathBreadcrumb path={currentPath} onNavigate={handleNavigate} />
                <Button variant="ghost" size="sm" onClick={() => handleNavigate(currentPath)}>
                  ↻ Refresh
                </Button>
                <Button variant="ghost" size="sm" onClick={handleDisconnect}>
                  Disconnect
                </Button>
              </div>

              <FileList
                files={filesWithParent}
                selectedPath={selectedFile?.path || null}
                onSelect={handleFileSelect}
                onNavigate={handleFileNavigate}
                isLoading={isLoading}
              />

              <div style={hintStyle}>
                Click a file to use it as a template for pattern detection. Double-click folders to
                navigate. Click "Select This Path" when done.
              </div>
            </div>
          )}
        </div>

        {state === "connected" && (
          <div style={footerStyle}>
            <div style={{ display: "flex", alignItems: "center", flex: 1, minWidth: 0 }}>
              <span style={selectedPathStyle}>
                {config.type}://{config.host}:{config.port}
                {currentPath}
              </span>
              {selectedFile && !selectedFile.isDirectory && (
                <span style={selectedFileStyle}>Template: {selectedFile.name}</span>
              )}
            </div>
            <div style={{ display: "flex", gap: tokens.spacing.sm }}>
              <Button variant="ghost" onClick={onClose}>
                Cancel
              </Button>
              <Button onClick={handleSelectPath}>Select This Path</Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
