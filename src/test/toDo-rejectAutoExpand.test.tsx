/**
 * ToDo page — Reject auto-expand test.
 *
 * Verifies the "auto-open Place Cue after Reject" behavior: when an operator
 * clicks Reject on a verification row, the backend transitions the promo to
 * `manual_pending`. After the next loadAll() refresh, the corresponding row
 * appears in the "Promos Needing Tags" section AND should be auto-expanded
 * (i.e. the row's button reads "Hide" instead of "Place Cue").
 *
 * The test exercises the full pendingExpand round-trip:
 *   1. Render with one verification row.
 *   2. Click Reject → fires rejectPromo + setPendingExpand + loadAll.
 *   3. Stub getPromoWorkItems toggles its return value so the second call
 *      returns the same row in the manual section.
 *   4. The effect on manualItems sees pendingExpand matches, sets
 *      expandedRowId, and the row's CTA flips from "Place Cue" to "Hide".
 */
import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

// Mock the theme hook (matches the pattern used in components.test.tsx).
// WHY: ToDo pulls in Card, Button, Header, DayDetailsModal — all of which
// call useTheme(). A minimal stub covers everything they need.
vi.mock("../renderer/theme", () => ({
  useTheme: () => ({
    colors: {
      accent: { primary: "#0066cc" },
      background: { primary: "#ffffff", secondary: "#f5f5f5", tertiary: "#eeeeee", elevated: "#f5f5f5" },
      ink: { darkest: "#000000", dark: "#222222", medium: "#666666", light: "#999999", faint: "#cccccc" },
      semantic: { error: "#cc0000", warning: "#ffaa00", success: "#00aa00" },
      shadow: { medium: "0 2px 4px rgba(0,0,0,0.1)", large: "0 4px 8px rgba(0,0,0,0.2)" },
    },
    tokens: {
      fontSize: { xs: "12px", sm: "14px", md: "16px", lg: "18px", xl: "24px" },
      spacing: { xs: "4px", sm: "8px", md: "12px", lg: "16px", xl: "24px" },
      borderRadius: { sm: "2px", md: "4px", lg: "8px", full: "9999px" },
      brushStroke: { thin: "1px", medium: "2px", thick: "3px" },
      fontWeight: { normal: 400, medium: 500, semibold: 600, bold: 700 },
      // The label face and its tracking: Button, Card and Header read both.
      fontFamily: { label: "sans-serif", body: "sans-serif", mono: "monospace" },
      letterSpacing: { label: "0.16em", wide: "0.2em" },
      transition: { fast: "0.2s", medium: "0.3s" },
    },
  }),
  ThemeProvider: ({ children }: { children: React.ReactNode }) => children,
}));

// We never expand a manual row in this test (we let it auto-expand into the
// `!tagMix?.tagFile` branch which renders a static message instead of the
// WaveSurfer-driven visualizer). So this mock just keeps the import cheap.
vi.mock("../renderer/components/visualizer/PromoWaveformVisualizer", () => ({
  PromoWaveformVisualizer: () => null,
}));

// MissionControl is mounted by ToDo (Task 11) and runs its own polling
// intervals against bridgeApi. We stub it out so this test stays focused on
// the reject-auto-expand flow rather than wiring a full bridgeApi for the
// engine pulse / today lineup / activity ticker IPCs.
vi.mock("../renderer/components/missionControl", () => ({
  MissionControl: () => null,
}));

import { ToDo, autoApproveSwitchedToast } from "../renderer/pages/ToDo";
import { ToastProvider } from "../renderer/components/ui/Toast";
import { ConfirmDialogProvider } from "../renderer/components/ui/ConfirmDialog";

/** ToDo reports through toasts and asks through the confirm dialog, so it needs both providers. */
const renderToDo = () =>
  render(
    <ToastProvider>
      <ConfirmDialogProvider>
        <ToDo onNavigate={vi.fn()} />
      </ConfirmDialogProvider>
    </ToastProvider>
  );

const verificationRow = {
  releaseQueueId: 42,
  profileId: 1,
  profileName: "Test Show",
  section: "verification" as const,
  filename: "promo.wav",
  filePath: "/tmp/promo.wav",
  taggedFilePath: "/tmp/promo.tagged.wav",
  originalFilePath: "/tmp/promo.wav",
  airdate: "2026-05-01",
  releaseTime: "2026-05-01T12:00:00.000Z",
  taggingState: "auto_tagged",
};

const manualRow = {
  ...verificationRow,
  section: "manual" as const,
};

describe("ToDo — Reject auto-expand", () => {
  beforeEach(() => {
    // Reset bridge API mocks. The setup file installs vi.fn() defaults, but
    // we need this page's specific endpoints with controlled return values.
    let promoCallCount = 0;
    (window as any).bridgeApi = {
      ...(window as any).bridgeApi,
      getActiveProfiles: vi.fn().mockResolvedValue({ success: true, data: [] }),
      getCalendarData: vi.fn().mockResolvedValue({ success: true, data: [] }),
      getReportHistory: vi.fn().mockResolvedValue({ success: true, data: [] }),
      readAudioFile: vi.fn().mockResolvedValue({ success: false, error: "test stub" }),
      // First call → verification row. Subsequent calls → manual row.
      // WHY: the Reject click fires rejectPromo then loadAll(); we want the
      // second loadAll to return the row in its post-reject state.
      getPromoWorkItems: vi.fn().mockImplementation(async () => {
        promoCallCount += 1;
        return {
          success: true,
          data: promoCallCount === 1 ? [verificationRow] : [manualRow],
        };
      }),
      rejectPromo: vi.fn().mockResolvedValue({ success: true }),
    };
  });

  it("auto-expands the matching manual row after Reject succeeds", async () => {
    const user = userEvent.setup();
    renderToDo();

    // Verification row appears with a Reject button.
    const rejectBtn = await screen.findByRole("button", { name: /Reject/i });
    await user.click(rejectBtn);

    // After the loadAll round-trip, the row reappears in the manual section
    // and is auto-expanded (Place Cue button text becomes "Hide").
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /^Hide$/ })).toBeDefined();
    });
  });
});

/**
 * Automated tag review flags on the verification card.
 *
 * Lives in this file to reuse its ToDo mocks. A promo the automated review
 * held must say WHY, so the operator knows what to listen for; a promo that
 * passed must look like ordinary verification.
 */
describe("ToDo — automated review flags", () => {
  const stubBridge = (row: Record<string, unknown>) => {
    (window as any).bridgeApi = {
      ...(window as any).bridgeApi,
      getActiveProfiles: vi.fn().mockResolvedValue({ success: true, data: [] }),
      getCalendarData: vi.fn().mockResolvedValue({ success: true, data: [] }),
      getReportHistory: vi.fn().mockResolvedValue({ success: true, data: [] }),
      readAudioFile: vi.fn().mockResolvedValue({ success: false, error: "test stub" }),
      getPromoWorkItems: vi.fn().mockResolvedValue({ success: true, data: [row] }),
    };
  };

  it("shows the reasons and a held pill for a flagged promo", async () => {
    stubBridge({
      ...verificationRow,
      reviewFlags: [
        "Tag runs 3.0s past the end of the promo.",
        "The mix peaks at full scale (0.0 dB) — the tag is likely clipping.",
      ],
    });
    renderToDo();

    expect(await screen.findByText("Held by auto-check")).toBeDefined();
    expect(screen.getByText(/3\.0s past the end/)).toBeDefined();
    expect(screen.getByText(/likely clipping/)).toBeDefined();
    expect(screen.queryByText("Auto-tagged")).toBeNull();
  });

  it("shows the ordinary pill and no reasons for a promo that passed", async () => {
    stubBridge({ ...verificationRow, reviewFlags: [] });
    renderToDo();

    expect(await screen.findByText("Auto-tagged")).toBeDefined();
    expect(screen.queryByText("Held by auto-check")).toBeNull();
    expect(screen.queryByTestId("review-flags-42")).toBeNull();
  });
});

/**
 * "Switch to auto-approve" on the To Do page.
 *
 * WHY: clicking it used to save the setting and then show no sign of having
 * done anything. The suggestion stayed on screen and the promos already
 * waiting stayed in the list, so it looked broken.
 */
describe("ToDo — switch to auto-approve", () => {
  const show = {
    id: 1,
    name: "Test Show",
    active: true,
    promo: { enabled: true, tagMix: { enabled: true, autoApprove: false, detection: {}, mixing: {} } },
  };
  const suggestedRow = { ...verificationRow, verifiedStreak: 11, recommendAutoApprove: true, reviewFlags: [] };

  const stub = (approveResult: unknown, saveResult: unknown = { success: true }) => {
    const saveProfile = vi.fn().mockResolvedValue(saveResult);
    const approveWaitingPromos = vi.fn().mockResolvedValue(approveResult);
    (window as any).bridgeApi = {
      ...(window as any).bridgeApi,
      getActiveProfiles: vi.fn().mockResolvedValue({ success: true, data: [show] }),
      getCalendarData: vi.fn().mockResolvedValue({ success: true, data: [] }),
      getReportHistory: vi.fn().mockResolvedValue({ success: true, data: [] }),
      readAudioFile: vi.fn().mockResolvedValue({ success: false, error: "test stub" }),
      getPromoWorkItems: vi.fn().mockResolvedValue({ success: true, data: [suggestedRow] }),
      saveProfile,
      approveWaitingPromos,
    };
    return { saveProfile, approveWaitingPromos };
  };

  it("saves the setting, approves the waiting promos, and says what it did", async () => {
    const { saveProfile, approveWaitingPromos } = stub({ success: true, data: { approved: 2, leftFlagged: 0 } });
    const user = userEvent.setup();
    renderToDo();

    await user.click(await screen.findByRole("button", { name: /Switch to auto-approve/i }));

    await waitFor(() => expect(approveWaitingPromos).toHaveBeenCalledWith(1));
    // The profile is saved with auto-approve on, and saved BEFORE the waiting
    // promos are approved: approving first would release them even if the
    // switch itself then failed.
    expect(saveProfile.mock.calls[0][0].promo.tagMix.autoApprove).toBe(true);
    expect(saveProfile.mock.invocationCallOrder[0]).toBeLessThan(approveWaitingPromos.mock.invocationCallOrder[0]);
    expect(await screen.findByText("Test Show now auto-approves")).toBeDefined();
    expect(screen.getByText(/2 waiting promos approved/)).toBeDefined();
  });

  it("does not approve anything when the setting could not be saved", async () => {
    const { approveWaitingPromos } = stub(
      { success: true, data: { approved: 2, leftFlagged: 0 } },
      { success: false, error: "disk full" }
    );
    const user = userEvent.setup();
    renderToDo();

    await user.click(await screen.findByRole("button", { name: /Switch to auto-approve/i }));

    expect(await screen.findByText("Could not switch to auto-approve")).toBeDefined();
    expect(screen.getByText("disk full")).toBeDefined();
    expect(approveWaitingPromos).not.toHaveBeenCalled();
  });
});

describe("autoApproveSwitchedToast", () => {
  it("reports what was approved", () => {
    const t = autoApproveSwitchedToast("Music To You", { approved: 3, leftFlagged: 0 });
    expect(t.type).toBe("success");
    expect(t.title).toBe("Music To You now auto-approves");
    expect(t.message).toContain("3 waiting promos approved.");
  });

  it("says why some promos are still in the list", () => {
    // Promos the check flagged are deliberately left for a person.
    const t = autoApproveSwitchedToast("Music To You", { approved: 1, leftFlagged: 1 });
    expect(t.type).toBe("warning");
    expect(t.message).toContain("1 waiting promo approved.");
    expect(t.message).toContain("1 promo held by the automatic check still needs you.");
  });

  it("is honest when nothing was waiting", () => {
    expect(autoApproveSwitchedToast("X", { approved: 0, leftFlagged: 0 }).message).toContain("No promos were waiting.");
  });

  it("still confirms the switch when approving the waiting promos failed", () => {
    // The setting was saved; only the follow-up step failed.
    const t = autoApproveSwitchedToast("X", undefined);
    expect(t.type).toBe("warning");
    expect(t.title).toBe("X now auto-approves");
    expect(t.message).toContain("could not be approved automatically");
  });
});

/** Remove and Start over: both ask first, and only then act. */
describe("ToDo — remove and start over", () => {
  const stub = (extra: Record<string, unknown>, row: Record<string, unknown> = verificationRow) => {
    (window as any).bridgeApi = {
      ...(window as any).bridgeApi,
      getActiveProfiles: vi.fn().mockResolvedValue({ success: true, data: [] }),
      getCalendarData: vi.fn().mockResolvedValue({ success: true, data: [] }),
      getReportHistory: vi.fn().mockResolvedValue({ success: true, data: [] }),
      readAudioFile: vi.fn().mockResolvedValue({ success: false, error: "test stub" }),
      getPromoWorkItems: vi.fn().mockResolvedValue({ success: true, data: [row] }),
      ...extra,
    };
  };
  /** The dialog's button: rendered after the row's button of the same name. */
  const confirmWith = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
    const buttons = await screen.findAllByRole("button", { name });
    await user.click(buttons[buttons.length - 1]);
  };

  it.each([
    ["verification", verificationRow],
    ["manual", manualRow],
  ])("removes a promo from the %s list once confirmed", async (_list, row) => {
    const removePromo = vi.fn().mockResolvedValue({ success: true, data: { filename: "promo.wav", filesLeft: [] } });
    stub({ removePromo }, row);
    const user = userEvent.setup();
    renderToDo();
    await user.click(await screen.findByRole("button", { name: "Remove" }));
    expect(removePromo).not.toHaveBeenCalled();
    await confirmWith(user, "Remove");
    await waitFor(() => expect(removePromo).toHaveBeenCalledWith(42));
    expect(await screen.findByText("Promo removed")).toBeDefined();
  });

  it("does nothing when the question is cancelled", async () => {
    const removePromo = vi.fn();
    stub({ removePromo });
    const user = userEvent.setup();
    renderToDo();
    await user.click(await screen.findByRole("button", { name: "Remove" }));
    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(removePromo).not.toHaveBeenCalled();
  });

  it("starts a promo over, and shows why when it cannot", async () => {
    const restartPromo = vi.fn().mockResolvedValue({ success: false, error: "No promo file for 2026-05-01 was found" });
    stub({ restartPromo });
    const user = userEvent.setup();
    renderToDo();
    await user.click(await screen.findByRole("button", { name: "Start over" }));
    await confirmWith(user, "Start over");
    await waitFor(() => expect(restartPromo).toHaveBeenCalledWith(42));
    expect(await screen.findByText(/No promo file for 2026-05-01/)).toBeDefined();
  });

  it("offers Remove when Reject has no untagged copy to go back to", async () => {
    const removePromo = vi.fn().mockResolvedValue({ success: true, data: { filename: "promo.wav", filesLeft: [] } });
    stub({
      removePromo,
      rejectPromo: vi.fn().mockResolvedValue({
        success: false, error: "The untagged copy of this promo is missing.", data: { originalMissing: true },
      }),
    });
    const user = userEvent.setup();
    renderToDo();
    await user.click(await screen.findByRole("button", { name: "Reject" }));
    expect(await screen.findByText(/untagged copy of this promo is missing/)).toBeDefined();
    await confirmWith(user, "Remove");
    await waitFor(() => expect(removePromo).toHaveBeenCalledWith(42));
  });
});
