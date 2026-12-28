/**
 * Toast Notification System — branded in-app notifications.
 *
 * WHY replace native Electron dialogs:
 *   - Native `dialog.showMessageBox` interrupts workflow (modal, blocks UI)
 *   - Doesn't match the app's visual branding (theme-unaware)
 *   - Can't auto-dismiss informational messages
 *   - Stacks poorly when multiple events fire in sequence (e.g. batch promo processing)
 *
 * Architecture:
 *   ToastProvider wraps the app and holds the toast queue in state.
 *   useToast() hook exposes a `toast()` function to any component.
 *   Toasts render as a fixed overlay in the bottom-right corner, auto-dismiss
 *   after a configurable duration, and can be manually dismissed.
 *
 * Usage:
 *   const { toast } = useToast();
 *   toast({ type: "success", title: "Saved", message: "Profile saved successfully" });
 */
import React, { createContext, useContext, useState, useCallback, useRef, useEffect } from "react";
import { useTheme } from "../../theme";

// ── Types ──────────────────────────────────────────────────────────────────

export type ToastType = "info" | "success" | "warning" | "error";

export interface ToastOptions {
  type?: ToastType;
  title: string;
  message?: string;
  /** Auto-dismiss duration in milliseconds. Default: 5000. Set 0 to disable. */
  duration?: number;
}

interface ToastEntry extends Required<Pick<ToastOptions, "type" | "title">> {
  id: number;
  message?: string;
  duration: number;
  /** Timestamp when the toast was created — used for stagger animation */
  createdAt: number;
}

interface ToastContextValue {
  toast: (options: ToastOptions) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

// ── Provider ───────────────────────────────────────────────────────────────

/** Maximum toasts visible at once — oldest are removed when exceeded */
const MAX_VISIBLE = 5;
let nextId = 1;

export const ToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [toasts, setToasts] = useState<ToastEntry[]>([]);
  const timersRef = useRef<Map<number, ReturnType<typeof setTimeout>>>(new Map());

  const removeToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
    const timer = timersRef.current.get(id);
    if (timer) {
      clearTimeout(timer);
      timersRef.current.delete(id);
    }
  }, []);

  const toast = useCallback((options: ToastOptions) => {
    const id = nextId++;
    const duration = options.duration ?? (options.type === "error" ? 8000 : 5000);

    const entry: ToastEntry = {
      id,
      type: options.type ?? "info",
      title: options.title,
      message: options.message,
      duration,
      createdAt: Date.now(),
    };

    setToasts((prev) => {
      // Drop oldest if we exceed MAX_VISIBLE
      const next = [...prev, entry];
      if (next.length > MAX_VISIBLE) {
        const removed = next.shift()!;
        const timer = timersRef.current.get(removed.id);
        if (timer) {
          clearTimeout(timer);
          timersRef.current.delete(removed.id);
        }
      }
      return next;
    });

    // Auto-dismiss (0 = stay until manually dismissed)
    if (duration > 0) {
      const timer = setTimeout(() => removeToast(id), duration);
      timersRef.current.set(id, timer);
    }
  }, [removeToast]);

  // Cleanup all timers on unmount
  useEffect(() => {
    return () => {
      timersRef.current.forEach((timer) => clearTimeout(timer));
      timersRef.current.clear();
    };
  }, []);

  return (
    <ToastContext.Provider value={{ toast }}>
      {children}
      <ToastContainer toasts={toasts} onDismiss={removeToast} />
    </ToastContext.Provider>
  );
};

// ── Hook ───────────────────────────────────────────────────────────────────

export const useToast = (): ToastContextValue => {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error("useToast must be used within a ToastProvider");
  }
  return ctx;
};

// ── Toast Container (positioned overlay) ───────────────────────────────────

const ToastContainer: React.FC<{
  toasts: ToastEntry[];
  onDismiss: (id: number) => void;
}> = ({ toasts, onDismiss }) => {
  if (toasts.length === 0) return null;

  const containerStyle: React.CSSProperties = {
    position: "fixed",
    bottom: 16,
    right: 16,
    zIndex: 9999,
    display: "flex",
    flexDirection: "column",
    gap: 8,
    // Don't capture pointer events on the container gaps
    pointerEvents: "none",
    maxWidth: 420,
    width: "100%",
  };

  return (
    <div style={containerStyle}>
      {toasts.map((t) => (
        <ToastItem key={t.id} entry={t} onDismiss={() => onDismiss(t.id)} />
      ))}
    </div>
  );
};

// ── Individual Toast ───────────────────────────────────────────────────────


const ToastItem: React.FC<{
  entry: ToastEntry;
  onDismiss: () => void;
}> = ({ entry, onDismiss }) => {
  const { colors, tokens } = useTheme();

  // Console rule: colour means state. A toast saying "saved" is not a file
  // going to air, so info and success are plain ink; only a warning or an
  // error takes a colour, because those are the ones to notice.
  const typeColorMap: Record<ToastType, string> = {
    info: colors.ink.darkest,
    success: colors.ink.darkest,
    warning: colors.semantic.warning,
    error: colors.semantic.error,
  };

  const accentColor = typeColorMap[entry.type];

  const toastStyle: React.CSSProperties = {
    pointerEvents: "auto",
    display: "flex",
    alignItems: "flex-start",
    gap: tokens.spacing.sm,
    padding: `${tokens.spacing.sm} ${tokens.spacing.md}`,
    backgroundColor: colors.background.elevated,
    borderRadius: tokens.borderRadius.lg,
    borderLeft: `3px solid ${accentColor}`,
    boxShadow: `0 4px 12px ${colors.shadow}`,
    // Slide-in animation via CSS
    animation: "toast-slide-in 250ms ease-out",
    maxWidth: 420,
    cursor: "pointer",
  };

  const titleStyle: React.CSSProperties = {
    fontSize: tokens.fontSize.sm,
    fontWeight: tokens.fontWeight.semibold,
    color: colors.ink.darkest,
    lineHeight: 1.3,
  };

  const messageStyle: React.CSSProperties = {
    fontSize: tokens.fontSize.xs,
    color: colors.ink.light,
    lineHeight: 1.4,
    marginTop: 2,
  };

  const iconStyle: React.CSSProperties = {
    fontSize: tokens.fontSize.md,
    lineHeight: 1,
    flexShrink: 0,
    marginTop: 1,
  };

  const closeStyle: React.CSSProperties = {
    marginLeft: "auto",
    background: "none",
    border: "none",
    color: colors.ink.light,
    cursor: "pointer",
    fontSize: tokens.fontSize.sm,
    padding: "0 0 0 8px",
    lineHeight: 1,
    flexShrink: 0,
    fontFamily: "inherit",
  };

  return (
    <div style={toastStyle} onClick={onDismiss} role="alert">
      {/* A small lamp in the toast's colour, in place of an emoji. */}
      <span
        aria-hidden="true"
        style={{ ...iconStyle, width: 9, height: 9, marginTop: 4, borderRadius: "50%", backgroundColor: accentColor }}
      />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={titleStyle}>{entry.title}</div>
        {entry.message && <div style={messageStyle}>{entry.message}</div>}
      </div>
      <button style={closeStyle} onClick={onDismiss} aria-label="Dismiss">
        ✕
      </button>
    </div>
  );
};
