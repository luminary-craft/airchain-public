/**
 * Minimal reader/writer for userData/settings.json.
 *
 * WHY this exists: settings.json is the app's lightweight config store, but the
 * only load/save implementation lived privately inside dialogHandlers.ts. New
 * code that needs settings (startup flags, and anything after) would otherwise
 * copy that logic. This is the shared version; dialogHandlers keeps its own for
 * now so this change stays contained.
 *
 * Both functions are best-effort by design: a missing or corrupt settings file
 * must degrade to defaults, never prevent the app from starting.
 */
import fs from "node:fs";
import path from "node:path";
import { app } from "electron";

/** Absolute path to settings.json. */
export const getSettingsPath = (): string => path.join(app.getPath("userData"), "settings.json");

/**
 * Parses settings.json content.
 *
 * WHY the BOM strip: settings.json is documented as hand-editable, and Windows
 * editors (Notepad, PowerShell 5.1's `-Encoding utf8`) write UTF-8 with a
 * byte-order mark. JSON.parse rejects it, so without this a single manual edit
 * would silently revert EVERY setting to its default — launch-at-login, sleep
 * prevention, update window, retention — with only a warning in the log.
 *
 * WHY the shape guard: a hand-edited file could hold an array or a scalar, and
 * callers index the result like an object.
 *
 * @param raw - file contents
 * @returns the parsed object, or {} when unparseable or the wrong shape
 */
export const parseSettingsJson = (raw: string): Record<string, unknown> => {
  try {
    const parsed = JSON.parse(raw.replace(/^﻿/, ""));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
};

/**
 * Reads settings.json.
 *
 * @returns the parsed object, or {} when the file is absent/unreadable/corrupt
 */
export const readSettings = (): Record<string, unknown> => {
  try {
    const settingsPath = getSettingsPath();
    if (!fs.existsSync(settingsPath)) return {};
    return parseSettingsJson(fs.readFileSync(settingsPath, "utf-8"));
  } catch (error) {
    console.warn("[Settings] Failed to read settings.json:", error);
    return {};
  }
};

/**
 * Merges `patch` into settings.json and writes it back.
 *
 * WHY merge instead of overwrite: several subsystems own different keys in this
 * one file, so a blind write would drop everyone else's settings.
 *
 * @returns true when the file was written
 */
export const writeSettings = (patch: Record<string, unknown>): boolean => {
  try {
    const settingsPath = getSettingsPath();
    const merged = { ...readSettings(), ...patch };
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
    fs.writeFileSync(settingsPath, JSON.stringify(merged, null, 2), "utf-8");
    return true;
  } catch (error) {
    console.error("[Settings] Failed to write settings.json:", error);
    return false;
  }
};
