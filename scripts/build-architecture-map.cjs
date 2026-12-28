#!/usr/bin/env node
/**
 * Inlines docs/architecture/architecture-graph.json into the viewer template and
 * writes docs/architecture/architecture-map.html.
 *
 * WHY inline rather than fetch: the map is opened straight off disk. Over
 * file:// a fetch of a sibling JSON is a cross-origin request, and any CSP
 * strict enough to be worth having would block it anyway. Inlining keeps the
 * file genuinely self-contained — one artifact, no loader, no network.
 *
 *   node scripts/build-architecture-map.cjs
 */
const fs = require("node:fs");
const path = require("node:path");

const REPO_ROOT = path.resolve(__dirname, "..");
const TEMPLATE = path.join(__dirname, "architecture-map.template.html");
const GRAPH = path.join(REPO_ROOT, "docs", "architecture", "architecture-graph.json");
const OUT = path.join(REPO_ROOT, "docs", "architecture", "architecture-map.html");

const PLACEHOLDER = "__GRAPH_JSON__";

function main() {
  for (const [label, file] of [["template", TEMPLATE], ["graph", GRAPH]]) {
    if (!fs.existsSync(file)) {
      console.error(`Missing ${label}: ${path.relative(REPO_ROOT, file)}`);
      process.exit(1);
    }
  }

  const template = fs.readFileSync(TEMPLATE, "utf8");
  const raw = fs.readFileSync(GRAPH, "utf8");

  // Parse to fail loudly on malformed JSON before it reaches the page.
  let graph;
  try {
    graph = JSON.parse(raw);
  } catch (error) {
    console.error(`architecture-graph.json is not valid JSON: ${error.message}`);
    process.exit(1);
  }

  if (!template.includes(PLACEHOLDER)) {
    console.error(`Template is missing the ${PLACEHOLDER} placeholder.`);
    process.exit(1);
  }

  // WHY escape "</": a literal </script> inside the JSON string would terminate
  // the host <script> element early and break the page. The escaped form parses
  // back to exactly the same value.
  const safe = JSON.stringify(graph).replace(/<\//g, "<\\/");

  fs.writeFileSync(OUT, template.replace(PLACEHOLDER, safe));

  const bytes = fs.statSync(OUT).size;
  console.log(
    `Wrote ${path.relative(REPO_ROOT, OUT)} — ` +
      `${graph.nodes.length} nodes, ${graph.edges.length} edges, ` +
      `${graph.flows.length} flows, ${(bytes / 1024).toFixed(0)} KB`
  );
}

main();
