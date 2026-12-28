/**
 * Tests for the publish-target parser used by scripts/prepare-release.cjs.
 *
 * WHY this matters: the parser decides WHICH GitHub repository gets a release
 * created in it. Reading the wrong owner/repo would either fail loudly or, at
 * worst, publish build artifacts somewhere unintended. It has to be exact about
 * block scoping.
 */
import { describe, it, expect } from "vitest";
// eslint-disable-next-line @typescript-eslint/no-require-imports -- plain CJS release script
const { parsePublishTarget } = require("../../scripts/prepare-release.cjs");

const YML = `appId: com.example.app
productName: Airchain

publish:
  provider: github
  owner: example-owner
  repo: example-releases
  releaseType: release

win:
  target:
    - nsis
`;

describe("parsePublishTarget", () => {
  it("reads owner and repo from the publish block", () => {
    expect(parsePublishTarget(YML)).toEqual({
      owner: "example-owner",
      repo: "example-releases",
    });
  });

  it("stops at the next top-level key", () => {
    // A later section with its own owner/repo must not bleed into the result.
    const yml = `publish:
  provider: github
  owner: correct-owner
  repo: correct-repo

somethingElse:
  owner: wrong-owner
  repo: wrong-repo
`;
    expect(parsePublishTarget(yml)).toEqual({
      owner: "correct-owner",
      repo: "correct-repo",
    });
  });

  it("returns null when there is no publish block", () => {
    expect(parsePublishTarget("appId: com.example\nwin:\n  target: nsis\n")).toBeNull();
  });

  it("returns null when owner or repo is missing", () => {
    expect(parsePublishTarget("publish:\n  provider: github\n  owner: only-owner\n")).toBeNull();
    expect(parsePublishTarget("publish:\n  provider: github\n  repo: only-repo\n")).toBeNull();
  });

  it("tolerates CRLF line endings", () => {
    // The repo has core.autocrlf behaviour, so the file may be read with CRLF.
    expect(parsePublishTarget(YML.replace(/\n/g, "\r\n"))).toEqual({
      owner: "example-owner",
      repo: "example-releases",
    });
  });

  it("handles blank lines inside the block", () => {
    const yml = `publish:
  provider: github

  owner: a-owner
  repo: a-repo

win:
  target: nsis
`;
    expect(parsePublishTarget(yml)).toEqual({ owner: "a-owner", repo: "a-repo" });
  });

  it("returns null for empty or non-string input", () => {
    expect(parsePublishTarget("")).toBeNull();
    expect(parsePublishTarget(undefined as never)).toBeNull();
    expect(parsePublishTarget(null as never)).toBeNull();
  });

  it("parses the real electron-builder.yml in this repo", async () => {
    // Guards against the config being restructured out from under the script.
    const fs = await import("node:fs");
    const actual = fs.readFileSync("electron-builder.yml", "utf8");
    const parsed = parsePublishTarget(actual);
    expect(parsed).not.toBeNull();
    expect(parsed.owner).toBeTruthy();
    expect(parsed.repo).toBeTruthy();
  });
});
