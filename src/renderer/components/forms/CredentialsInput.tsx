/**
 * CredentialsInput Component - Username/password fields with visibility toggle.
 */
import React, { useState } from "react";
import { Input } from "../ui/Input";

interface Credentials {
  user: string;
  pass: string;
}

interface CredentialsInputProps {
  value: Credentials;
  onChange: (credentials: Credentials) => void;
  usernameLabel?: string;
  passwordLabel?: string;
  disabled?: boolean;
}

export const CredentialsInput: React.FC<CredentialsInputProps> = ({
  value,
  onChange,
  usernameLabel = "Username",
  passwordLabel = "Password",
  disabled = false,
}) => {
  const [showPassword, setShowPassword] = useState(false);

  const containerStyle: React.CSSProperties = {
    display: "flex",
    flexDirection: "column",
    gap: "12px",
  };

  const passwordRowStyle: React.CSSProperties = {
    display: "flex",
    gap: "8px",
    alignItems: "flex-end",
  };

  const toggleStyle: React.CSSProperties = {
    padding: "10px 14px",
    fontSize: "14px",
    backgroundColor: "var(--bg-tertiary)",
    border: "1px solid var(--ink-faint)",
    borderRadius: "2px",
    color: "var(--ink-medium)",
    cursor: "pointer",
    minWidth: "80px",
    textAlign: "center",
  };

  return (
    <div style={containerStyle}>
      <Input
        label={usernameLabel}
        value={value.user}
        onChange={(e) => onChange({ ...value, user: e.target.value })}
        // WHY this placeholder: a blank username is legitimate — public FTP
        // hosts take anonymous. Saying so here stops it reading as "unfilled".
        placeholder="Leave blank for anonymous"
        disabled={disabled}
        autoComplete="username"
      />
      <div style={passwordRowStyle}>
        <div style={{ flex: 1 }}>
          <Input
            label={passwordLabel}
            type={showPassword ? "text" : "password"}
            value={value.pass}
            onChange={(e) => onChange({ ...value, pass: e.target.value })}
            placeholder="Enter password"
            disabled={disabled}
            autoComplete="current-password"
          />
        </div>
        <button type="button" style={toggleStyle} onClick={() => setShowPassword(!showPassword)}>
          {showPassword ? "Hide" : "Show"}
        </button>
      </div>
    </div>
  );
};
