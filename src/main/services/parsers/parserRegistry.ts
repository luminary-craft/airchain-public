/**
 * Parser Registry - Maps automation system names to parser instances.
 *
 * WHY: Decouples the index layer from specific parsers. Adding a new system
 * (e.g. RadiologikDJ) only requires creating the parser class and registering
 * it here — no changes needed in the import/report layers.
 */
import type { AutomationLogParser } from "../../../shared/reportTypes";
import { IMediaTouchParser } from "./iMediaTouchParser";

const parsers: Map<string, AutomationLogParser> = new Map();

// Register all available parsers
parsers.set("iMediaTouch", new IMediaTouchParser());

/**
 * Returns the parser for a given automation system name.
 * @throws Error if the system is not supported.
 */
export function getParser(systemName: string): AutomationLogParser {
  const parser = parsers.get(systemName);
  if (!parser) {
    throw new Error(
      `Unknown automation system "${systemName}". Available: ${[...parsers.keys()].join(", ")}`
    );
  }
  return parser;
}

/** Returns list of supported automation system names. */
export function getSupportedSystems(): string[] {
  return [...parsers.keys()];
}
