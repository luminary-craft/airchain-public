/**
 * Tests for settings.json parsing.
 *
 * WHY this matters more than it looks: settings.json is documented as
 * hand-editable, and every Windows editor writes UTF-8 with a byte-order mark
 * by default (Notepad; PowerShell 5.1's `-Encoding utf8`). JSON.parse rejects a
 * BOM. Without stripping it, one manual edit silently reverts EVERY setting to
 * its default — launch-at-login, sleep prevention, the update window, job
 * retention — leaving nothing but a warning in the log.
 *
 * This is not hypothetical: a BOM written into package.json by exactly that
 * PowerShell flag broke the release script during development.
 */
import { describe, it, expect } from "vitest";
import { parseSettingsJson } from "../main/utils/settingsFile";

const BOM = "﻿";

describe("parseSettingsJson", () => {
  it("parses ordinary JSON", () => {
    expect(parseSettingsJson('{"startup.openAtLogin":true}')).toEqual({
      "startup.openAtLogin": true,
    });
  });

  it("parses JSON preceded by a UTF-8 BOM", () => {
    expect(parseSettingsJson(`${BOM}{"startup.openAtLogin":true}`)).toEqual({
      "startup.openAtLogin": true,
    });
  });

  it("preserves nested structures through a BOM", () => {
    const parsed = parseSettingsJson(`${BOM}{"weather":{"destinationPath":"\\\\\\\\srv\\\\Audio"}}`);
    expect(parsed.weather).toEqual({ destinationPath: "\\\\srv\\Audio" });
  });

  it("returns {} for malformed JSON rather than throwing", () => {
    // A truncated or half-saved file must not prevent the app from starting.
    expect(parseSettingsJson("{ not json")).toEqual({});
    expect(parseSettingsJson("")).toEqual({});
  });

  it("returns {} for valid JSON of the wrong shape", () => {
    // Callers index the result like an object.
    expect(parseSettingsJson("[1,2,3]")).toEqual({});
    expect(parseSettingsJson('"a string"')).toEqual({});
    expect(parseSettingsJson("42")).toEqual({});
    expect(parseSettingsJson("null")).toEqual({});
  });

  it("only strips a LEADING BOM", () => {
    // A BOM-like character inside a value is data, not encoding.
    expect(parseSettingsJson(`{"note":"has ${BOM} inside"}`)).toEqual({
      note: `has ${BOM} inside`,
    });
  });
});
