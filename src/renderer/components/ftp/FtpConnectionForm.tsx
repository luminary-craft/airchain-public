/**
 * FTP Connection Form - Input fields for FTP/SFTP connection settings.
 */
import React, { useState } from "react";
import { Input } from "../ui/Input";
import { Select } from "../ui/Select";
import { Checkbox } from "../ui/Checkbox";
import { Button } from "../ui/Button";
import { useTheme } from "../../theme";
import type { FtpConnectionConfig } from "../../../shared/types";

interface FtpConnectionFormProps {
  config: Partial<FtpConnectionConfig>;
  onChange: (config: Partial<FtpConnectionConfig>) => void;
  onConnect: () => void;
  onTest: () => void;
  isConnecting?: boolean;
  isTesting?: boolean;
  testResult?: { success: boolean; message: string } | null;
}

export const FtpConnectionForm: React.FC<FtpConnectionFormProps> = ({
  config,
  onChange,
  onConnect,
  onTest,
  isConnecting = false,
  isTesting = false,
  testResult,
}) => {
  const { colors, tokens } = useTheme();
  const [showPrivateKey, setShowPrivateKey] = useState(false);

  const containerStyle: React.CSSProperties = {
    display: "flex",
    flexDirection: "column",
    gap: tokens.spacing.md,
  };

  const rowStyle: React.CSSProperties = {
    display: "grid",
    gridTemplateColumns: "1fr 1fr",
    gap: tokens.spacing.md,
  };

  const testResultStyle: React.CSSProperties = {
    padding: tokens.spacing.sm,
    borderRadius: tokens.borderRadius.md,
    fontSize: tokens.fontSize.sm,
    backgroundColor: testResult?.success
      ? `${colors.semantic.success}20`
      : `${colors.semantic.error}20`,
    color: testResult?.success ? colors.semantic.success : colors.semantic.error,
    border: `${tokens.brushStroke.thin} solid ${testResult?.success ? colors.semantic.success : colors.semantic.error
      }`,
  };

  const authToggleStyle: React.CSSProperties = {
    display: "flex",
    gap: tokens.spacing.sm,
    marginBottom: tokens.spacing.sm,
  };

  const authButtonStyle = (active: boolean): React.CSSProperties => ({
    padding: `${tokens.spacing.xs} ${tokens.spacing.md}`,
    backgroundColor: active ? colors.accent.primary : "transparent",
    color: active ? colors.background.primary : colors.ink.medium,
    border: `${tokens.brushStroke.thin} solid ${active ? colors.accent.primary : colors.ink.faint}`,
    borderRadius: tokens.borderRadius.md,
    cursor: "pointer",
    fontSize: tokens.fontSize.sm,
    fontFamily: "inherit",
    transition: `all ${tokens.transition.fast}`,
  });

  return (
    <div style={containerStyle}>
      <div style={rowStyle}>
        <Select
          label="Protocol"
          value={config.type || "sftp"}
          options={[
            { value: "sftp", label: "SFTP (SSH)" },
            { value: "ftp", label: "FTP" },
          ]}
          onChange={(value) => onChange({ ...config, type: value as "ftp" | "sftp" })}
        />
        <Input
          label="Port"
          type="number"
          value={config.port?.toString() || (config.type === "ftp" ? "21" : "22")}
          onChange={(e) => onChange({ ...config, port: parseInt(e.target.value, 10) || 22 })}
        />
      </div>

      {config.type === "ftp" && (
        <Select
          label="Security"
          value={
            config.secure === true
              ? "explicit"
              : config.secure === "implicit"
                ? "implicit"
                : "false"
          }
          options={[
            { value: "false", label: "Plain FTP (Insecure)" },
            { value: "explicit", label: "Explicit TLS (FTPS) - Recommended" },
            { value: "implicit", label: "Implicit TLS (FTPS)" },
          ]}
          onChange={(value) => {
            let secure: boolean | "implicit" = false;
            let port = config.port;

            if (value === "explicit") secure = true;
            if (value === "implicit") {
              secure = "implicit";
              if (!port || port === 21) port = 990; // Auto-switch to 990 for implicit
            } else {
              // Switch back to 21 if moving away from implicit and still on 990
              if (port === 990) port = 21;
            }

            onChange({ ...config, secure, port });
          }}
        />
      )}

      {config.type === "ftp" && config.secure !== "false" && (
        <Checkbox
          label="Verify Server Certificate"
          checked={config.rejectUnauthorized !== false}
          onChange={(checked) => onChange({ ...config, rejectUnauthorized: checked })}
        />
      )}

      <Input
        label="Host"
        placeholder="ftp.example.com"
        value={config.host || ""}
        onChange={(e) => onChange({ ...config, host: e.target.value })}
      />

      <Input
        label="Username"
        placeholder="username"
        value={config.username || ""}
        onChange={(e) => onChange({ ...config, username: e.target.value })}
      />

      {config.type === "sftp" && (
        <div>
          <div style={authToggleStyle}>
            <button
              style={authButtonStyle(!showPrivateKey)}
              onClick={() => setShowPrivateKey(false)}
            >
              Password
            </button>
            <button style={authButtonStyle(showPrivateKey)} onClick={() => setShowPrivateKey(true)}>
              SSH Key
            </button>
          </div>
        </div>
      )}

      {showPrivateKey && config.type === "sftp" ? (
        <div style={{ display: "flex", flexDirection: "column", gap: tokens.spacing.xs }}>
          <label style={{ fontSize: tokens.fontSize.sm, color: colors.ink.medium }}>
            Private Key (paste contents)
          </label>
          <textarea
            placeholder="-----BEGIN OPENSSH PRIVATE KEY-----&#10;..."
            value={config.privateKey || ""}
            onChange={(e) =>
              onChange({ ...config, privateKey: e.target.value, password: undefined })
            }
            style={{
              padding: tokens.spacing.sm,
              backgroundColor: colors.background.secondary,
              border: `${tokens.brushStroke.thin} solid ${colors.ink.faint}`,
              borderRadius: tokens.borderRadius.md,
              color: colors.ink.darkest,
              fontSize: tokens.fontSize.sm,
              fontFamily: "monospace",
              minHeight: "80px",
              resize: "vertical",
            }}
          />
        </div>
      ) : (
        <Input
          label="Password"
          type="password"
          placeholder="••••••••"
          value={config.password || ""}
          onChange={(e) => onChange({ ...config, password: e.target.value, privateKey: undefined })}
        />
      )}

      {testResult && <div style={testResultStyle}>{testResult.message}</div>}

      <div style={{ display: "flex", gap: tokens.spacing.sm, justifyContent: "flex-end" }}>
        <Button variant="ghost" onClick={onTest} loading={isTesting}>
          Test Connection
        </Button>
        <Button onClick={onConnect} loading={isConnecting}>
          Connect
        </Button>
      </div>
    </div>
  );
};
