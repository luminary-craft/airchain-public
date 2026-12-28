/**
 * ConfirmDialog — branded in-app confirmation modal.
 *
 * WHY replace native Electron dialogs for confirmations:
 *   - `dialog.showMessageBox` is a system-chrome window that doesn't match the
 *     app's visual branding (theme-unaware, wrong fonts, jarring appearance)
 *   - Native dialogs interrupt flow more aggressively than an inline overlay
 *   - Consistent UX: toasts handle notifications, ConfirmDialog handles questions
 *
 * Architecture:
 *   ConfirmDialogProvider wraps the app and manages a single pending confirmation.
 *   useConfirm() hook returns a `confirm()` function that returns a Promise<boolean>.
 *   The caller awaits the result — true = confirmed, false = cancelled.
 *
 * Usage:
 *   const { confirm } = useConfirm();
 *   const ok = await confirm({
 *     type: "warning",
 *     title: "Delete Profile",
 *     message: 'Are you sure you want to delete "My Profile"?',
 *     detail: "This action cannot be undone.",
 *     confirmLabel: "Delete",
 *   });
 *   if (ok) { ... }
 */
import React, { createContext, useContext, useState, useCallback, useRef } from "react";
import { useTheme } from "../../theme";
import { Button } from "./Button";

// ── Types ──────────────────────────────────────────────────────────────────

export type ConfirmType = "info" | "warning" | "danger";

export interface ConfirmOptions {
  type?: ConfirmType;
  title: string;
  message: string;
  /** Additional detail text shown below the message */
  detail?: string;
  /** Label for the confirm button. Default: "Confirm" */
  confirmLabel?: string;
  /** Label for the cancel button. Default: "Cancel" */
  cancelLabel?: string;
}

interface ConfirmContextValue {
  confirm: (options: ConfirmOptions) => Promise<boolean>;
}

const ConfirmContext = createContext<ConfirmContextValue | null>(null);

// ── Provider ───────────────────────────────────────────────────────────────

export const ConfirmDialogProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { colors, tokens } = useTheme();
  const [pending, setPending] = useState<ConfirmOptions | null>(null);
  // Resolver ref: resolves the caller's await when the user clicks a button.
  // WHY ref (not state): we need the same function reference across renders,
  // and setting state would trigger an extra re-render.
  const resolverRef = useRef<((value: boolean) => void) | null>(null);

  const confirm = useCallback((options: ConfirmOptions): Promise<boolean> => {
    return new Promise<boolean>((resolve) => {
      resolverRef.current = resolve;
      setPending(options);
    });
  }, []);

  const handleResolve = useCallback((value: boolean) => {
    resolverRef.current?.(value);
    resolverRef.current = null;
    setPending(null);
  }, []);

  // ── Color mapping per type ────────────────────────────────────────────
  // No emoji: the bar across the top of the dialog carries the type.
  // A plain question is ink; a warning is amber; destroying something is red.
  const typeColors: Record<ConfirmType, { accent: string }> = {
    info: { accent: colors.ink.darkest },
    warning: { accent: colors.semantic.warning },
    danger: { accent: colors.semantic.error },
  };

  const type = pending?.type ?? "info";
  const { accent } = typeColors[type];

  // ── Styles ────────────────────────────────────────────────────────────

  const overlayStyle: React.CSSProperties = {
    position: "fixed",
    inset: 0,
    backgroundColor: "rgba(0, 0, 0, 0.5)",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    zIndex: 9999,
    animation: "confirm-fade-in 150ms ease-out",
  };

  const dialogStyle: React.CSSProperties = {
    backgroundColor: colors.background.elevated,
    borderRadius: tokens.borderRadius.lg,
    border: `${tokens.brushStroke.thin} solid ${colors.ink.faint}`,
    boxShadow: colors.shadow.strong,
    padding: tokens.spacing.xl,
    maxWidth: "440px",
    width: "90%",
    animation: "confirm-scale-in 150ms ease-out",
  };

  const headerStyle: React.CSSProperties = {
    display: "flex",
    alignItems: "center",
    gap: tokens.spacing.sm,
    marginBottom: tokens.spacing.md,
  };

  const titleStyle: React.CSSProperties = {
    fontSize: tokens.fontSize.lg,
    fontWeight: tokens.fontWeight.semibold,
    color: colors.ink.darkest,
    margin: 0,
  };

  const messageStyle: React.CSSProperties = {
    fontSize: tokens.fontSize.md,
    color: colors.ink.medium,
    lineHeight: 1.5,
    marginBottom: pending?.detail ? tokens.spacing.sm : tokens.spacing.lg,
  };

  const detailStyle: React.CSSProperties = {
    fontSize: tokens.fontSize.sm,
    color: colors.ink.light,
    lineHeight: 1.5,
    marginBottom: tokens.spacing.lg,
  };

  const actionsStyle: React.CSSProperties = {
    display: "flex",
    justifyContent: "flex-end",
    gap: tokens.spacing.sm,
  };

  const accentBarStyle: React.CSSProperties = {
    height: "3px",
    backgroundColor: accent,
    borderRadius: `${tokens.borderRadius.lg} ${tokens.borderRadius.lg} 0 0`,
    marginTop: `-${tokens.spacing.xl}`,
    marginLeft: `-${tokens.spacing.xl}`,
    marginRight: `-${tokens.spacing.xl}`,
    marginBottom: tokens.spacing.lg,
  };

  return (
    <ConfirmContext.Provider value={{ confirm }}>
      {children}
      {pending && (
        <div
          style={overlayStyle}
          onClick={(e) => {
            // Dismiss on backdrop click (same as Cancel)
            if (e.target === e.currentTarget) handleResolve(false);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") handleResolve(false);
          }}
        >
          <div style={dialogStyle} role="alertdialog" aria-modal="true">
            <div style={accentBarStyle} />
            <div style={headerStyle}>
              <h3 style={titleStyle}>{pending.title}</h3>
            </div>
            <p style={messageStyle}>{pending.message}</p>
            {pending.detail && <p style={detailStyle}>{pending.detail}</p>}
            <div style={actionsStyle}>
              <Button variant="ghost" onClick={() => handleResolve(false)}>
                {pending.cancelLabel ?? "Cancel"}
              </Button>
              <Button
                variant={type === "danger" ? "danger" : "primary"}
                onClick={() => handleResolve(true)}
              >
                {pending.confirmLabel ?? "Confirm"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </ConfirmContext.Provider>
  );
};

// ── Hook ──────────────────────────────────────────────────────────────────

export const useConfirm = (): ConfirmContextValue => {
  const ctx = useContext(ConfirmContext);
  if (!ctx) {
    throw new Error("useConfirm must be used within a ConfirmDialogProvider");
  }
  return ctx;
};
