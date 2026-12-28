/**
 * Tests for unattended-operation startup settings.
 *
 * WHY these matter: on an air machine these two flags are the difference
 * between "survives a 3am Windows Update reboot" and "silently stopped
 * ingesting three days ago". A settings value that fails to coerce must land
 * on a safe, predictable default rather than throwing during boot.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

// Electron is not available in the test environment, and these tests need to
// observe exactly what gets passed to the login-item APIs.
const { mockApp, mockBlocker } = vi.hoisted(() => ({
  mockApp: {
    isPackaged: true,
    setLoginItemSettings: vi.fn(),
    getLoginItemSettings: vi.fn(() => ({ openAtLogin: true })),
  },
  mockBlocker: {
    start: vi.fn(() => 1),
    stop: vi.fn(),
    isStarted: vi.fn(() => false),
  },
}));

vi.mock("electron", () => ({ app: mockApp, powerSaveBlocker: mockBlocker }));

// Stub only the registry I/O. buildRunCommand/isRunCommandFor stay REAL so
// these tests actually assert that a QUOTED command reaches the registry —
// the unquoted form is the bug that stopped the app launching at logon.
const { mockIo } = vi.hoisted(() => ({
  mockIo: {
    writeRunValue: vi.fn(async () => {}),
    deleteRunValue: vi.fn(async () => {}),
    readRunValue: vi.fn(async (): Promise<string | null> => null),
  },
}));

vi.mock("../main/services/windowsAutoStart", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../main/services/windowsAutoStart")>();
  return { ...actual, ...mockIo };
});

import {
  resolveStartupSettings,
  STARTUP_KEYS,
  shouldManageLoginItem,
  applyOpenAtLogin,
  isOpenAtLoginActive,
  LOGIN_ITEM_ARGS,
} from "../main/services/startupService";

describe("resolveStartupSettings", () => {
  it("defaults both flags to false when settings are empty", () => {
    // WHY false: enabling autostart implicitly would change the behaviour of
    // an existing install the moment it updates. The runbook makes turning
    // these on an explicit, verified step instead.
    expect(resolveStartupSettings({})).toEqual({
      openAtLogin: false,
      preventSleep: false,
    });
  });

  it("passes real booleans through", () => {
    const raw = {
      [STARTUP_KEYS.openAtLogin]: true,
      [STARTUP_KEYS.preventSleep]: true,
    };

    expect(resolveStartupSettings(raw)).toEqual({
      openAtLogin: true,
      preventSleep: true,
    });
  });

  it('coerces the strings "true" and "false"', () => {
    // settings.json is hand-editable and older UI paths wrote strings.
    expect(
      resolveStartupSettings({
        [STARTUP_KEYS.openAtLogin]: "true",
        [STARTUP_KEYS.preventSleep]: "false",
      })
    ).toEqual({ openAtLogin: true, preventSleep: false });
  });

  it("treats null, undefined and junk as false rather than throwing", () => {
    expect(
      resolveStartupSettings({
        [STARTUP_KEYS.openAtLogin]: null,
        [STARTUP_KEYS.preventSleep]: { nope: 1 },
      })
    ).toEqual({ openAtLogin: false, preventSleep: false });

    expect(
      resolveStartupSettings({
        [STARTUP_KEYS.openAtLogin]: undefined,
        [STARTUP_KEYS.preventSleep]: 7,
      })
    ).toEqual({ openAtLogin: false, preventSleep: false });
  });

  it("resolves the two flags independently", () => {
    expect(resolveStartupSettings({ [STARTUP_KEYS.preventSleep]: true })).toEqual({
      openAtLogin: false,
      preventSleep: true,
    });
  });
});

describe("login item registration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockApp.isPackaged = true;
  });

  /**
   * REGRESSION — the packaged build registered launch-at-login and Windows
   * silently ignored it. Electron's setLoginItemSettings writes the executable
   * path UNQUOTED; with a path containing a space plus a trailing --hidden,
   * Windows cannot tell where the path ends and never launches the app.
   *
   * Verified on hardware: unquoted, no launch at all; the identical value
   * quoted launched 76s after logon. The stored command MUST be quoted.
   */
  it("writes a QUOTED command line", async () => {
    await applyOpenAtLogin(true);

    expect(mockIo.writeRunValue).toHaveBeenCalledTimes(1);
    const written = mockIo.writeRunValue.mock.calls[0][0] as unknown as string;
    expect(written.startsWith('"')).toBe(true);
    expect(written).toContain(process.execPath);
  });

  it("includes the --hidden argument so an unattended boot lands in the tray", async () => {
    await applyOpenAtLogin(true);

    const written = mockIo.writeRunValue.mock.calls[0][0] as unknown as string;
    for (const arg of LOGIN_ITEM_ARGS) expect(written).toContain(arg);
  });

  it("deletes the entry rather than writing one when disabled", async () => {
    await applyOpenAtLogin(false);

    expect(mockIo.deleteRunValue).toHaveBeenCalledTimes(1);
    expect(mockIo.writeRunValue).not.toHaveBeenCalled();
  });

  it("does not touch the registry in an unpackaged build", async () => {
    mockApp.isPackaged = false;

    await expect(applyOpenAtLogin(true)).resolves.toBe(false);
    expect(mockIo.writeRunValue).not.toHaveBeenCalled();
    expect(mockIo.deleteRunValue).not.toHaveBeenCalled();
  });

  it("reports active state from what is actually in the registry", async () => {
    // The whole point of this readout: report the OS's answer, not our intent.
    mockIo.readRunValue.mockResolvedValueOnce(`"${process.execPath}" --hidden`);
    await expect(isOpenAtLoginActive()).resolves.toBe(true);

    mockIo.readRunValue.mockResolvedValueOnce(null);
    await expect(isOpenAtLoginActive()).resolves.toBe(false);
  });

  it("still recognises a legacy unquoted entry as registered", async () => {
    // Machines upgrading from the Electron-written form must not show OFF.
    mockIo.readRunValue.mockResolvedValueOnce(`${process.execPath} --hidden`);
    await expect(isOpenAtLoginActive()).resolves.toBe(true);
  });
});

describe("shouldManageLoginItem", () => {
  it("manages the login item only in packaged builds", () => {
    // WHY: in dev the executable is electron.exe from node_modules. Registering
    // that as a login item would launch a broken dev shell on every boot and
    // outlive the checkout.
    expect(shouldManageLoginItem(true)).toBe(true);
    expect(shouldManageLoginItem(false)).toBe(false);
  });
});
