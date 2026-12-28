#!/usr/bin/env node
/**
 * Architecture graph extractor.
 *
 * Parses every import/require/dynamic-import under src/ and resolves relative
 * specifiers against the filesystem, producing the raw module graph that
 * docs/architecture/architecture-graph.json is curated from.
 *
 * WHY this is not wired into the build: the curated JSON carries hand-written
 * descriptions, groupings, and the twelve flows. Regenerating it wholesale would
 * destroy exactly the information that makes the map worth reading. Instead this
 * script offers two safe operations:
 *
 *   node scripts/extract-graph.cjs          Report the raw graph + drift
 *   node scripts/extract-graph.cjs --sync   Refresh loc/deps in the curated JSON
 *
 * --sync only ever touches the two mechanically-derived fields. Everything a
 * human wrote is preserved byte for byte.
 *
 * Drift (a module on disk that the map has never heard of, or a mapped file that
 * no longer exists) is reported here and asserted in test/architectureGraph.test.ts.
 */
const fs = require("node:fs");
const path = require("node:path");

const REPO_ROOT = path.resolve(__dirname, "..");
const SRC = path.join(REPO_ROOT, "src");
const GRAPH_JSON = path.join(REPO_ROOT, "docs", "architecture", "architecture-graph.json");
const EXTS = [".ts", ".tsx"];

/**
 * Directories excluded from the mappable set.
 *
 * WHY: test/ mirrors the modules it covers and adds no structural information;
 * renderer/components/ is 64 leaf UI files that would dominate the canvas
 * without explaining architecture. Both decisions are recorded in the design
 * spec (2026-08-05-interactive-architecture-map-design.md).
 */
const EXCLUDED = [
  "test/",
  "renderer/components/",
  "renderer/theme/",
  "types/",
];

/**
 * Individually excluded files.
 *
 * renderer/index.tsx is the ReactDOM mount, and the two renderer barrels are
 * pure re-export lists — mapping them adds nodes with no architectural meaning.
 * The main-process barrels (ipc/index, database/index, services/index) are NOT
 * excluded: those are real API surfaces, and ipc/index.ts is the registration
 * hub every handler passes through.
 */
const EXCLUDED_FILES = [
  "renderer/types.d.ts",
  "renderer/index.tsx",
  "renderer/pages/index.ts",
  "renderer/pages/ProfileEditor/index.ts",
];

/** Barrel/index files that exist purely to re-export; kept only where mapped. */
const isMappable = (rel) =>
  !EXCLUDED.some((d) => rel.startsWith(d)) && !EXCLUDED_FILES.includes(rel);

const toPosix = (p) => p.replace(/\\/g, "/");

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (EXTS.includes(path.extname(entry.name))) out.push(full);
  }
  return out;
}

const relFromSrc = (abs) => toPosix(path.relative(SRC, abs));
const relFromRepo = (abs) => toPosix(path.relative(REPO_ROOT, abs));

/**
 * Resolve a relative import specifier to a real file under src/.
 *
 * Mirrors TypeScript/Node resolution closely enough for this codebase: bare
 * specifier, then .ts/.tsx, then directory index. Returns null for anything
 * that does not land on a real file (e.g. type-only paths that were deleted).
 */
function resolveSpecifier(fromFile, spec) {
  const base = path.resolve(path.dirname(fromFile), spec);
  const candidates = [
    base + ".ts",
    base + ".tsx",
    path.join(base, "index.ts"),
    path.join(base, "index.tsx"),
    base,
  ];
  for (const c of candidates) {
    if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
  }
  return null;
}

// import ... from 'x' | import 'x' | require('x') | import('x')
const IMPORT_RE =
  /(?:import\s+(?:[\s\S]*?\s+from\s+)?|require\s*\(\s*|import\s*\(\s*)['"]([^'"]+)['"]/g;

/** Build the raw graph: every mappable file with its internal imports and LOC. */
function extract() {
  const files = walk(SRC);
  const byRepoPath = new Map();
  const externals = new Map();

  for (const abs of files) {
    const rel = relFromSrc(abs);
    if (!isMappable(rel)) continue;

    const source = fs.readFileSync(abs, "utf8");
    const imports = new Set();
    let m;
    IMPORT_RE.lastIndex = 0;
    while ((m = IMPORT_RE.exec(source)) !== null) {
      const spec = m[1];
      if (spec.startsWith(".")) {
        const target = resolveSpecifier(abs, spec);
        if (!target) continue;
        const targetRel = relFromSrc(target);
        // Self-imports and unmappable targets are not edges on the map.
        if (targetRel !== rel && isMappable(targetRel)) {
          imports.add(relFromRepo(target));
        }
      } else {
        const pkg = spec.startsWith("@")
          ? spec.split("/").slice(0, 2).join("/")
          : spec.split("/")[0];
        externals.set(pkg, (externals.get(pkg) || 0) + 1);
      }
    }

    byRepoPath.set(relFromRepo(abs), {
      file: relFromRepo(abs),
      loc: source.split("\n").length,
      imports: [...imports].sort(),
    });
  }

  return { byRepoPath, externals };
}

/** Compare the curated map against what is actually on disk. */
function computeDrift(byRepoPath, graph) {
  const mappedFiles = new Set(
    graph.nodes.filter((n) => n.file).map((n) => toPosix(n.file))
  );
  const onDisk = new Set(byRepoPath.keys());

  const missingFromDisk = [...mappedFiles].filter((f) => !onDisk.has(f)).sort();
  const missingFromMap = [...onDisk].filter((f) => !mappedFiles.has(f)).sort();
  return { missingFromDisk, missingFromMap };
}

function main() {
  const sync = process.argv.includes("--sync");
  const { byRepoPath, externals } = extract();

  console.log(`Scanned ${byRepoPath.size} mappable modules under src/`);

  if (!fs.existsSync(GRAPH_JSON)) {
    console.log("\nNo curated graph at docs/architecture/architecture-graph.json yet.");
    console.log("Raw extraction only:\n");
    for (const [file, data] of [...byRepoPath].sort()) {
      if (data.imports.length) {
        console.log(`${file}\n    -> ${data.imports.join("\n    -> ")}`);
      }
    }
    return;
  }

  const graph = JSON.parse(fs.readFileSync(GRAPH_JSON, "utf8"));

  // Inbound counts let us report which modules are hubs.
  const inbound = new Map();
  for (const data of byRepoPath.values()) {
    for (const imp of data.imports) inbound.set(imp, (inbound.get(imp) || 0) + 1);
  }

  if (sync) {
    let changed = 0;
    for (const node of graph.nodes) {
      if (!node.file) continue;
      const data = byRepoPath.get(toPosix(node.file));
      if (!data) continue;
      const deps = data.imports.length;
      if (node.loc !== data.loc || node.deps !== deps) {
        node.loc = data.loc;
        node.deps = deps;
        changed++;
      }
    }
    graph.generated = {
      ...(graph.generated || {}),
      metricsSyncedAt: new Date().toISOString().split("T")[0],
    };
    fs.writeFileSync(GRAPH_JSON, JSON.stringify(graph, null, 2) + "\n");
    console.log(`--sync: refreshed loc/deps on ${changed} node(s).`);
  }

  const { missingFromDisk, missingFromMap } = computeDrift(byRepoPath, graph);

  if (missingFromDisk.length) {
    console.log("\nDRIFT — mapped but no longer on disk:");
    missingFromDisk.forEach((f) => console.log(`  ${f}`));
  }
  if (missingFromMap.length) {
    console.log("\nDRIFT — on disk but not in the map:");
    missingFromMap.forEach((f) => console.log(`  ${f}  (${byRepoPath.get(f).loc} loc)`));
  }
  if (!missingFromDisk.length && !missingFromMap.length) {
    console.log("\nNo drift: the map and src/ agree.");
  }

  const topExternals = [...externals].sort((a, b) => b[1] - a[1]).slice(0, 12);
  console.log("\nTop external packages:");
  topExternals.forEach(([p, c]) => console.log(`  ${String(c).padStart(3)}  ${p}`));

  process.exitCode = missingFromDisk.length || missingFromMap.length ? 1 : 0;
}

/**
 * Exported so src/test/architectureGraph.test.ts can assert drift against the
 * SAME exclusion rules this script uses. Duplicating the rules in the test would
 * let the two definitions diverge, which is the one thing this file exists to
 * prevent.
 */
module.exports = {
  extract,
  computeDrift,
  isMappable,
  GRAPH_JSON,
  /** Repo-relative paths of every module the map is expected to cover. */
  listMappableFiles: () => [...extract().byRepoPath.keys()].sort(),
};

// Only run the CLI when invoked directly, never on require().
if (require.main === module) main();
