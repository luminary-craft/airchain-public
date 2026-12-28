#!/usr/bin/env node
/**
 * Creates the GitHub tag and release for the current version BEFORE
 * electron-builder publishes, so its uploaders never race to create it.
 *
 * WHY this exists: electron-builder spins up one publisher per artifact. When
 * the release does not yet exist, each publisher independently decides
 * "release doesn't exist" and POSTs to create it. One wins; the other gets
 * `422 "Published releases must have a valid tag"` and dies, taking whatever
 * it was carrying with it. The surviving release is missing assets — and when
 * the casualty is `latest.yml`, auto-update silently cannot see the release at
 * all. Observed on both v0.1.2 (kept the exe, lost latest.yml) and v0.1.3
 * (kept only the blockmap).
 *
 * Making the release exist up front removes the race: every publisher finds it
 * and goes straight to uploading.
 *
 * Idempotent — safe to re-run for a version that is already tagged/released.
 *
 * Usage: node scripts/prepare-release.cjs      (requires GH_TOKEN)
 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const https = require("node:https");

// ── Pure helper (unit tested in src/test/prepareRelease.test.ts) ─────────────

/**
 * Extracts the GitHub publish target from electron-builder.yml.
 *
 * Deliberately a narrow parser rather than a YAML dependency: we control this
 * file, and the only thing needed is owner/repo from the `publish:` block.
 *
 * @param {string} yml - contents of electron-builder.yml
 * @returns {{owner: string, repo: string} | null}
 */
function parsePublishTarget(yml) {
  if (typeof yml !== "string" || !yml) return null;

  const lines = yml.split(/\r?\n/);
  const startIdx = lines.findIndex((l) => /^publish:\s*$/.test(l));
  if (startIdx === -1) return null;

  // The block runs until the next line that starts at column 0 (the next
  // top-level key), so `owner`/`repo` belonging to another section can't leak in.
  const block = [];
  for (let i = startIdx + 1; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*$/.test(line)) continue;
    if (/^\S/.test(line)) break;
    block.push(line);
  }

  const text = block.join("\n");
  const owner = text.match(/^\s*owner:\s*(\S+)\s*$/m)?.[1];
  const repo = text.match(/^\s*repo:\s*(\S+)\s*$/m)?.[1];
  if (!owner || !repo) return null;

  return { owner, repo };
}

module.exports = { parsePublishTarget };

// ── GitHub API ──────────────────────────────────────────────────────────────

const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;

/** Minimal GitHub API request. Resolves { status, body }. */
function api(method, urlPath, payload) {
  return new Promise((resolve, reject) => {
    const data = payload ? JSON.stringify(payload) : null;
    const req = https.request(
      {
        hostname: "api.github.com",
        path: urlPath,
        method,
        headers: {
          "User-Agent": "airchain-prepare-release",
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
          Authorization: `Bearer ${token}`,
          ...(data ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(data) } : {}),
        },
      },
      (res) => {
        let raw = "";
        res.on("data", (c) => (raw += c));
        res.on("end", () => {
          let body = null;
          try {
            body = raw ? JSON.parse(raw) : null;
          } catch {
            body = raw;
          }
          resolve({ status: res.statusCode, body });
        });
      }
    );
    req.on("error", reject);
    if (data) req.write(data);
    req.end();
  });
}

async function main() {
  if (!token) {
    console.error(
      "ERROR: GH_TOKEN is not set.\n" +
        'Set it for this shell first:  $env:GH_TOKEN = "<token with repo scope>"'
    );
    process.exit(1);
  }

  const root = path.join(__dirname, "..");
  // WHY strip the BOM: Windows tooling (PowerShell's `-Encoding utf8` on 5.1,
  // Notepad) writes UTF-8 with a byte-order mark. npm tolerates it; JSON.parse
  // does not, and the resulting "Unexpected token" is baffling.
  const pkgRaw = fs.readFileSync(path.join(root, "package.json"), "utf8").replace(/^﻿/, "");
  const version = JSON.parse(pkgRaw).version;
  const target = parsePublishTarget(
    fs.readFileSync(path.join(root, "electron-builder.yml"), "utf8")
  );

  if (!target) {
    console.error("ERROR: could not read publish owner/repo from electron-builder.yml");
    process.exit(1);
  }

  const { owner, repo } = target;
  const tag = `v${version}`;
  const base = `/repos/${owner}/${repo}`;
  console.log(`Preparing ${owner}/${repo} for ${tag}\n`);

  // 1. Resolve the default branch head — a published release needs a real
  //    commit for its tag to point at.
  const repoInfo = await api("GET", base);
  if (repoInfo.status !== 200) {
    console.error(`ERROR: cannot read repository (HTTP ${repoInfo.status})`);
    console.error(repoInfo.body?.message || "");
    process.exit(1);
  }
  const branch = repoInfo.body.default_branch;

  const headRef = await api("GET", `${base}/git/ref/heads/${branch}`);
  if (headRef.status !== 200) {
    console.error(
      `ERROR: cannot resolve ${branch} head (HTTP ${headRef.status}).\n` +
        "The releases repo needs at least one commit — add a README."
    );
    process.exit(1);
  }
  const sha = headRef.body.object.sha;
  console.log(`  default branch : ${branch} @ ${sha.slice(0, 7)}`);

  // 2. Ensure the tag exists.
  const existingTag = await api("GET", `${base}/git/ref/tags/${tag}`);
  if (existingTag.status === 200) {
    console.log(`  tag            : ${tag} (already exists)`);
  } else {
    const created = await api("POST", `${base}/git/refs`, {
      ref: `refs/tags/${tag}`,
      sha,
    });
    if (created.status !== 201) {
      console.error(`ERROR: could not create tag ${tag} (HTTP ${created.status})`);
      console.error(JSON.stringify(created.body, null, 2));
      process.exit(1);
    }
    console.log(`  tag            : ${tag} (created)`);
  }

  // 3. Ensure the release exists, published (not draft — electron-updater
  //    cannot see drafts).
  const existingRelease = await api("GET", `${base}/releases/tags/${tag}`);
  if (existingRelease.status === 200) {
    const assets = (existingRelease.body.assets || []).map((a) => a.name);
    console.log(`  release        : ${tag} (already exists)`);
    if (assets.length) console.log(`  existing assets: ${assets.join(", ")}`);
  } else {
    const created = await api("POST", `${base}/releases`, {
      tag_name: tag,
      name: tag,
      draft: false,
      prerelease: false,
    });
    if (created.status !== 201) {
      console.error(`ERROR: could not create release ${tag} (HTTP ${created.status})`);
      console.error(JSON.stringify(created.body, null, 2));
      process.exit(1);
    }
    console.log(`  release        : ${tag} (created)`);
  }

  console.log("\nReady — electron-builder will upload into the existing release.");
}

if (require.main === module) {
  main().catch((err) => {
    console.error("ERROR:", err);
    process.exit(1);
  });
}
