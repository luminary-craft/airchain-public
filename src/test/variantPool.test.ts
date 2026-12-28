/**
 * Tests for weather variant-pool editing.
 *
 * These exist because the previous textarea editor caused a real on-air defect:
 * a sign-off ending "…since 1970. Listen on the internet at wxyzradio.org." was
 * split into two entries, and the orphaned fragment then aired as a complete
 * sign-off on every fourth script (deliveries 3, 7, 11 and 15 in one week).
 */
import { describe, it, expect } from "vitest";
import {
  updateVariant,
  addVariant,
  removeVariant,
  moveVariant,
  cleanPool,
  findSuspiciousVariants,
} from "../renderer/utils/variantPool";

describe("updateVariant", () => {
  it("replaces one entry without disturbing the others", () => {
    expect(updateVariant(["a", "b", "c"], 1, "B")).toEqual(["a", "B", "c"]);
  });

  it("does not mutate the input", () => {
    const pool = ["a", "b"];
    updateVariant(pool, 0, "z");
    expect(pool).toEqual(["a", "b"]);
  });

  it("ignores out-of-range indices", () => {
    expect(updateVariant(["a"], 5, "x")).toEqual(["a"]);
    expect(updateVariant(["a"], -1, "x")).toEqual(["a"]);
  });
});

describe("addVariant", () => {
  it("appends an empty row to type into", () => {
    expect(addVariant(["a"])).toEqual(["a", ""]);
  });
});

describe("removeVariant", () => {
  it("removes the entry at the index", () => {
    expect(removeVariant(["a", "b", "c"], 1)).toEqual(["a", "c"]);
  });

  it("never empties the pool", () => {
    // An empty pool silently reinstates the built-in defaults in the composer,
    // so "I deleted them all" would put text back on air.
    expect(removeVariant(["only"], 0)).toEqual([""]);
  });

  it("ignores out-of-range indices", () => {
    expect(removeVariant(["a", "b"], 9)).toEqual(["a", "b"]);
  });
});

describe("moveVariant", () => {
  it("moves an entry up and down", () => {
    expect(moveVariant(["a", "b", "c"], 1, -1)).toEqual(["b", "a", "c"]);
    expect(moveVariant(["a", "b", "c"], 1, 1)).toEqual(["a", "c", "b"]);
  });

  it("clamps at the ends rather than wrapping", () => {
    expect(moveVariant(["a", "b"], 0, -1)).toEqual(["a", "b"]);
    expect(moveVariant(["a", "b"], 1, 1)).toEqual(["a", "b"]);
  });
});

describe("cleanPool", () => {
  it("trims entries and drops blanks", () => {
    expect(cleanPool(["  a  ", "", "   ", "b"])).toEqual(["a", "b"]);
  });

  it("keeps intentional near-duplicates", () => {
    // Silently dropping one would be an unrequested edit of the user's content.
    expect(cleanPool(["Same line.", "Same line."])).toHaveLength(2);
  });
});

describe("findSuspiciousVariants", () => {
  it("flags the real-world orphaned fragment", () => {
    const pool = [
      "That's the forecast for the Capital Region and the Western Counties from WXYZ, AM 1000 and FM 99.9, and we're streaming at wxyzradio.org.",
      "That's the forecast for the Capital Region and the Western Counties from WXYZ, AM 1000 and FM 99.9, serving the Capital Region listening area since 1970.",
      "Listen on the internet at wxyzradio.org.",
      "That's the weather forecast from WXYZ AM 1000, FM 99.9, and we're streaming at wxyzradio.org.",
    ];
    // Index 2 is the fragment that aired alone every fourth script.
    expect(findSuspiciousVariants(pool)).toContain(2);
  });

  it("does not flag well-formed sign-offs", () => {
    const pool = [
      "That's the forecast for the Capital Region and the Western Counties from WXYZ, AM 1000 and FM 99.9, and we're streaming at wxyzradio.org.",
      "That's the weather forecast from WXYZ AM 1000, FM 99.9, and we're streaming at wxyzradio.org.",
    ];
    expect(findSuspiciousVariants(pool)).toEqual([]);
  });

  it("flags a mid-sentence tail that starts lowercase", () => {
    expect(findSuspiciousVariants(["and we're streaming at wxyzradio.org."])).toEqual([0]);
  });

  it("flags an entry with no terminal punctuation", () => {
    expect(findSuspiciousVariants(["Here is a reasonably long line with no ending mark"])).toEqual([
      0,
    ]);
  });

  it("ignores blank entries", () => {
    // Blanks are an in-progress edit, not a broken variant.
    expect(findSuspiciousVariants(["", "   "])).toEqual([]);
  });
});
