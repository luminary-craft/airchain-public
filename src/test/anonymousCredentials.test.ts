/**
 * Tests for anonymous FTP credential resolution.
 *
 * WHY: the browse modal refused to proceed without a username ("Host and
 * username are required"), so a public FTP that needs no login could not be
 * configured at all — even though FtpPoller already defaulted to "anonymous"
 * when credentials were absent. The UI was stricter than the transport.
 */
import { describe, it, expect } from "vitest";
import { resolveFtpUser, ANONYMOUS_USER } from "../shared/anonymousCredentials";

describe("resolveFtpUser", () => {
  it("passes a real username through untouched", () => {
    expect(resolveFtpUser("user1")).toBe("user1");
  });

  it("treats blank, undefined and whitespace as anonymous", () => {
    // All three are how "no login needed" arrives from the form.
    expect(resolveFtpUser("")).toBe(ANONYMOUS_USER);
    expect(resolveFtpUser(undefined)).toBe(ANONYMOUS_USER);
    expect(resolveFtpUser("   ")).toBe(ANONYMOUS_USER);
  });

  it("trims incidental whitespace around a real username", () => {
    // Pasted credentials routinely carry a trailing space.
    expect(resolveFtpUser("  user2  ")).toBe("user2");
  });

  it("leaves an explicit anonymous alone", () => {
    expect(resolveFtpUser("anonymous")).toBe(ANONYMOUS_USER);
  });
});
