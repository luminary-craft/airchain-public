/**
 * Spoken area-name grammar for weather alert sentences.
 *
 * Shared by the main-process composer and the renderer's live preview so the
 * preview cannot drift from what actually airs.
 *
 * WHY this module exists at all: NWS "county" zones are not all counties.
 * Louisiana has parishes, Alaska boroughs, Missouri and Virginia have
 * independent cities ("St. Louis City"), Puerto Rico has municipios, and
 * Hawaii's zone name reads "Oahu in Honolulu". Appending "county"
 * unconditionally puts wrong words on air, so the noun is derived per state
 * and stays user-editable.
 */

/**
 * States whose NWS C-zones are not called counties.
 * Empty string = render a bare list with no trailing noun.
 */
const NOUN_BY_STATE: Record<string, string> = {
  LA: "parishes",
  AK: "boroughs",
  // Territories + Hawaii: zone names are municipios, districts, or island
  // phrases. A bare list ("for San Juan and Bayamón") reads correctly instead.
  PR: "",
  GU: "",
  VI: "",
  AS: "",
  MP: "",
  HI: "",
};

/**
 * Default spoken noun for a set of covered states.
 *
 * @param states - Two-letter codes, one per selected county (duplicates fine).
 * @returns "counties" | "parishes" | "boroughs" | "" (bare list)
 */
export const defaultAreaNounFor = (states: string[]): string => {
  const unique = Array.from(new Set(states.filter(Boolean).map((s) => s.toUpperCase())));
  // No single noun can be correct across states, and none is safer than a
  // wrong one — a bare list is always readable.
  if (unique.length !== 1) return "";
  const state = unique[0];
  return state in NOUN_BY_STATE ? NOUN_BY_STATE[state] : "counties";
};

/** Plural noun → capitalized singular, for the one-name case. */
const SINGULAR: Record<string, string> = {
  counties: "County",
  parishes: "Parish",
  boroughs: "Borough",
  districts: "District",
};

/**
 * Render selected area names as one spoken phrase.
 *
 *   ["Blue Earth"],              "counties" → "Blue Earth County"
 *   ["Blue Earth", "Nicollet"],  "counties" → "Blue Earth and Nicollet counties"
 *   ["A", "B", "C"],             "counties" → "A, B and C counties"
 *   ["San Juan"],                ""         → "San Juan"
 *
 * Singular is capitalized because it joins the proper name ("Blue Earth
 * County"); plural is lowercase because it trails a list.
 *
 * @param names - NWS zone names, in selection order.
 * @param areaNoun - Plural noun, or "" for a bare list.
 */
export const formatAreaList = (names: string[], areaNoun: string): string => {
  const clean = names.map((n) => n.trim()).filter(Boolean);
  if (clean.length === 0) return "";

  const list =
    clean.length === 1
      ? clean[0]
      : `${clean.slice(0, -1).join(", ")} and ${clean[clean.length - 1]}`;

  const noun = areaNoun.trim();
  if (!noun) return list;

  // One name takes the singular. An unknown custom noun has no singular we can
  // safely derive, so it trails unchanged rather than being mangled.
  if (clean.length === 1) {
    const singular = SINGULAR[noun.toLowerCase()];
    return `${list} ${singular ?? noun}`;
  }
  return `${list} ${noun}`;
};
