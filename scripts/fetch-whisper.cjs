#!/usr/bin/env node
/**
 * Fetches the speech-recognition runtime into resources/whisper/:
 *   - whisper.cpp's command-line program and the DLLs it needs (~10 MB)
 *   - the Whisper base.en model (~148 MB)
 *
 * WHY a fetch script instead of committing the files: the model is 148 MB and
 * GitHub rejects files over 100 MB, and *.exe is gitignored. electron-builder
 * then ships resources/whisper/ via extraResources (see electron-builder.yml).
 *
 * WHY pinned checksums: these files run on the air machine. Every download is
 * verified against a SHA-256 recorded here, and anything that does not match
 * is deleted and the script fails — a release can never be built with a
 * substituted binary or a truncated model. To move to a newer whisper.cpp,
 * change the URL and checksum together, then re-run the promo timing trial
 * (word timings are what the tag review depends on; see speechRecognizer.ts).
 *
 * Idempotent: files already present with the right checksum are left alone.
 *
 * Usage: node scripts/fetch-whisper.cjs          (runs before dist / release)
 *        node scripts/fetch-whisper.cjs --check  (verify only; exit 1 if missing)
 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const https = require("node:https");
const crypto = require("node:crypto");
const { spawnSync } = require("node:child_process");

const TARGET_DIR = path.join(__dirname, "..", "resources", "whisper");

/** whisper.cpp v1.9.2, official Windows x64 CPU build. */
const RUNTIME = {
  url: "https://github.com/ggml-org/whisper.cpp/releases/download/v1.9.2/whisper-bin-x64.zip",
  sha256: "49dcc16de826f20bd53d44f947a1ae49dfa81f86cad67a64d80820cb192d674a",
  zipName: "whisper-bin-x64.zip",
  /**
   * Only what whisper-cli.exe needs. The zip also carries a server, a chess
   * demo, SDL and more; none of that belongs on the air machine.
   * ggml-cpu-*.dll are per-CPU builds; the program picks one at start-up.
   */
  keep: (name) =>
    name === "whisper-cli.exe" ||
    name === "whisper.dll" ||
    name === "ggml.dll" ||
    name === "ggml-base.dll" ||
    /^ggml-cpu-[a-z0-9]+\.dll$/.test(name),
};

/** Whisper base.en in whisper.cpp's ggml format. */
const MODEL = {
  url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en.bin",
  sha256: "a03779c86df3323075f5e796cb2ce5029f00ec8869eee3fdfb897afe36c6d002",
  fileName: "ggml-base.en.bin",
};

/** Records which runtime zip the extracted files came from. */
const STAMP = path.join(TARGET_DIR, "runtime.sha256");

const sha256Of = (file) =>
  new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    fs.createReadStream(file)
      .on("data", (chunk) => hash.update(chunk))
      .on("end", () => resolve(hash.digest("hex")))
      .on("error", reject);
  });

/** Downloads url to dest, following redirects (GitHub and Hugging Face both redirect). */
const download = (url, dest, redirectsLeft = 5) =>
  new Promise((resolve, reject) => {
    https
      .get(url, { headers: { "User-Agent": "fetch-whisper" } }, (res) => {
        const { statusCode, headers } = res;
        if (statusCode >= 300 && statusCode < 400 && headers.location) {
          res.resume();
          if (redirectsLeft <= 0) return reject(new Error(`Too many redirects for ${url}`));
          const next = new URL(headers.location, url).toString();
          return download(next, dest, redirectsLeft - 1).then(resolve, reject);
        }
        if (statusCode !== 200) {
          res.resume();
          return reject(new Error(`HTTP ${statusCode} for ${url}`));
        }
        const out = fs.createWriteStream(dest);
        res.pipe(out);
        out.on("finish", () => out.close(resolve));
        out.on("error", reject);
      })
      .on("error", reject);
  });

/** Downloads to a temp name, verifies, then renames — never leaves a bad file in place. */
const fetchVerified = async (url, dest, expectedSha) => {
  const partial = `${dest}.partial`;
  console.log(`  downloading ${path.basename(dest)} ...`);
  await download(url, partial);
  const actual = await sha256Of(partial);
  if (actual !== expectedSha) {
    fs.rmSync(partial, { force: true });
    throw new Error(
      `Checksum mismatch for ${path.basename(dest)}\n  expected ${expectedSha}\n  got      ${actual}\n` +
        "The download was removed. Do NOT ship a build until this is understood."
    );
  }
  fs.renameSync(partial, dest);
};

const modelReady = async () => {
  const file = path.join(TARGET_DIR, MODEL.fileName);
  return fs.existsSync(file) && (await sha256Of(file)) === MODEL.sha256;
};

const runtimeReady = () =>
  fs.existsSync(path.join(TARGET_DIR, "whisper-cli.exe")) &&
  fs.existsSync(STAMP) &&
  fs.readFileSync(STAMP, "utf8").trim() === RUNTIME.sha256;

const fetchRuntime = async () => {
  const work = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "airchain-whisper-"));
  try {
    const zip = path.join(work, RUNTIME.zipName);
    await fetchVerified(RUNTIME.url, zip, RUNTIME.sha256);
    // WHY tar: Windows 10+ ships bsdtar, which reads zip files; no npm
    // dependency is needed just to unpack one archive.
    // WHY the full System32 path: under Git Bash, plain "tar" resolves to GNU
    // tar, which cannot read zips and misreads "C:\..." as a remote host.
    const systemTar = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe");
    const result = spawnSync(systemTar, ["-xf", zip, "-C", work], { stdio: "inherit" });
    if (result.status !== 0) throw new Error("Could not extract the whisper.cpp archive (tar failed).");

    const releaseDir = path.join(work, "Release");
    const names = fs.readdirSync(releaseDir).filter(RUNTIME.keep);
    if (!names.includes("whisper-cli.exe")) throw new Error("whisper-cli.exe not found in the archive.");
    for (const name of names) {
      fs.copyFileSync(path.join(releaseDir, name), path.join(TARGET_DIR, name));
    }
    fs.writeFileSync(STAMP, `${RUNTIME.sha256}\n`);
    console.log(`  installed ${names.length} runtime files`);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
};

const main = async () => {
  const checkOnly = process.argv.includes("--check");
  fs.mkdirSync(TARGET_DIR, { recursive: true });

  const haveRuntime = runtimeReady();
  const haveModel = await modelReady();

  if (checkOnly) {
    if (haveRuntime && haveModel) {
      console.log("whisper: runtime and model present and verified.");
      return;
    }
    console.error(
      `whisper: missing or unverified (${haveRuntime ? "" : "runtime "}${haveModel ? "" : "model"}). Run: npm run whisper:fetch`
    );
    process.exit(1);
  }

  console.log("Preparing speech-recognition runtime in resources/whisper/");
  if (haveRuntime) console.log("  runtime already present");
  else await fetchRuntime();

  if (haveModel) console.log("  model already present");
  else await fetchVerified(MODEL.url, path.join(TARGET_DIR, MODEL.fileName), MODEL.sha256);

  console.log("whisper: ready.");
};

main().catch((err) => {
  console.error(`\nERROR: ${err.message}`);
  process.exit(1);
});
