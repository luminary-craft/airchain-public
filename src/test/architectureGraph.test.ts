/**
 * Tests for docs/architecture/architecture-graph.json.
 *
 * WHY this exists: an architecture document that is not mechanically checked
 * against the source drifts, and a drifted diagram is worse than no diagram —
 * it teaches people a system that no longer exists. ARCHITECTURE.md's ASCII box
 * drawing is the cautionary example: by the time this map was built it was
 * missing six whole subsystems.
 *
 * These assertions make that failure mode loud. Rename or delete a module and
 * the suite names the stale entry; add one and it tells you the map has a hole.
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require_ = createRequire(import.meta.url);
const REPO_ROOT = path.resolve(__dirname, "..", "..");

const extractor = require_(path.join(REPO_ROOT, "scripts", "extract-graph.cjs")) as {
  listMappableFiles: () => string[];
};

interface GraphNode {
  id: string;
  label: string;
  file: string | null;
  group: string;
  lane: string;
  kind: string;
  desc: string;
  loc: number;
  deps: number;
  deprecated?: boolean;
  testOnly?: boolean;
  unused?: boolean;
  sharedTypes?: boolean;
}
interface GraphEdge {
  from: string;
  to: string;
  kind: string;
}
interface GraphFlow {
  id: string;
  label: string;
  desc: string;
  steps: { node: string; note: string }[];
}
interface Graph {
  meta: { canvas: unknown; lanes: { id: string }[] };
  groups: { id: string; label: string; lane: string; x: number; y: number; cols: number }[];
  nodes: GraphNode[];
  edges: GraphEdge[];
  flows: GraphFlow[];
}

const GRAPH_PATH = path.join(REPO_ROOT, "docs", "architecture", "architecture-graph.json");
const HTML_PATH = path.join(REPO_ROOT, "docs", "architecture", "architecture-map.html");

const graph: Graph = JSON.parse(fs.readFileSync(GRAPH_PATH, "utf8"));
const ids = new Set(graph.nodes.map((n) => n.id));
const groupIds = new Set(graph.groups.map((g) => g.id));
const laneIds = new Set(graph.meta.lanes.map((l) => l.id));

describe("architecture graph — referential integrity", () => {
  it("has no duplicate node ids", () => {
    const seen = new Set<string>();
    const dupes = graph.nodes.filter((n) => (seen.has(n.id) ? true : (seen.add(n.id), false)));
    expect(dupes.map((d) => d.id)).toEqual([]);
  });

  it("resolves every edge endpoint to a declared node", () => {
    const bad = graph.edges
      .flatMap((e) => [
        ids.has(e.from) ? null : `${e.from} (from)`,
        ids.has(e.to) ? null : `${e.to} (to)`,
      ])
      .filter(Boolean);
    expect(bad).toEqual([]);
  });

  it("resolves every flow step to a declared node", () => {
    const bad = graph.flows.flatMap((f) =>
      f.steps.filter((s) => !ids.has(s.node)).map((s) => `${f.id} → ${s.node}`)
    );
    expect(bad).toEqual([]);
  });

  it("puts every node in a declared group, and every group in a declared lane", () => {
    expect(graph.nodes.filter((n) => !groupIds.has(n.group)).map((n) => n.id)).toEqual([]);
    expect(graph.groups.filter((g) => !laneIds.has(g.lane)).map((g) => g.id)).toEqual([]);
  });

  it("gives every flow a unique id and at least two steps", () => {
    const flowIds = graph.flows.map((f) => f.id);
    expect(new Set(flowIds).size).toBe(flowIds.length);
    expect(graph.flows.filter((f) => f.steps.length < 2).map((f) => f.id)).toEqual([]);
  });

  it("describes every node", () => {
    // A node with no description is a tooltip that teaches nothing.
    expect(graph.nodes.filter((n) => !n.desc || n.desc.length < 10).map((n) => n.id)).toEqual([]);
  });
});

describe("architecture graph — no orphans", () => {
  it("connects every node, except those that are edgeless by construction", () => {
    const connected = new Set<string>();
    for (const e of graph.edges) {
      connected.add(e.from);
      connected.add(e.to);
    }
    for (const f of graph.flows) for (const s of f.steps) connected.add(s.node);

    const orphans = graph.nodes.filter((n) => {
      if (connected.has(n.id)) return false;
      // testOnly: its only importers live under test/, which the map excludes.
      // unused: nothing imports it at all — a real finding, deliberately kept
      // visible on the map rather than deleted from it.
      return !n.testOnly && !n.unused;
    });

    expect(orphans.map((o) => o.id)).toEqual([]);
  });

  it("keeps the unused flags honest", () => {
    // If something starts importing a module flagged `unused`, the flag is a
    // lie and must be cleared — otherwise the map reports dead code that isn't.
    const wrong = graph.nodes.filter((n) => n.unused && graph.edges.some((e) => e.to === n.id));
    expect(wrong.map((n) => n.id)).toEqual([]);
  });
});

describe("architecture graph — drift against src/", () => {
  const onDisk = extractor.listMappableFiles();
  const mapped = graph.nodes.filter((n) => n.file).map((n) => n.file as string);

  it("maps only files that still exist", () => {
    const missing = mapped.filter((f) => !fs.existsSync(path.join(REPO_ROOT, f)));
    expect(missing).toEqual([]);
  });

  it("maps every mappable module under src/", () => {
    const mappedSet = new Set(mapped);
    expect(onDisk.filter((f) => !mappedSet.has(f))).toEqual([]);
  });

  it("maps nothing that the extractor considers out of scope", () => {
    const diskSet = new Set(onDisk);
    expect(mapped.filter((f) => !diskSet.has(f))).toEqual([]);
  });

  it("records a plausible line count for every mapped module", () => {
    // Guards against a JSON hand-edit that zeroes the metrics: run
    // `node scripts/extract-graph.cjs --sync` to refresh them.
    expect(graph.nodes.filter((n) => n.file && (!n.loc || n.loc < 1)).map((n) => n.id)).toEqual([]);
  });
});

describe("architecture map — built HTML", () => {
  it("exists and is self-contained", () => {
    expect(fs.existsSync(HTML_PATH)).toBe(true);
    const html = fs.readFileSync(HTML_PATH, "utf8");

    // No external fetches: the file has to work opened straight off disk.
    expect(html).not.toMatch(/<script[^>]+\ssrc=/i);
    expect(html).not.toMatch(/<link[^>]+rel=["']?stylesheet/i);
    // Boundary matters: without it, ".js" matches inside "schema.json".
    expect(html).not.toMatch(/https?:\/\/[^"' )]+\.(js|css|woff2?)(?=["' )]|$)/i);
  });

  it("is in sync with the graph JSON", () => {
    // Editing the JSON without re-running the build would ship a stale diagram.
    const html = fs.readFileSync(HTML_PATH, "utf8");
    const match = html.match(
      /<script type="application\/json" id="graph-data">([\s\S]*?)<\/script>/
    );
    expect(match).toBeTruthy();

    const embedded = JSON.parse((match as RegExpMatchArray)[1].replace(/<\\\//g, "</"));
    expect(embedded.nodes.length).toBe(graph.nodes.length);
    expect(embedded.edges.length).toBe(graph.edges.length);
    expect(embedded.flows.length).toBe(graph.flows.length);
    expect(embedded).toEqual(graph);
  });
});
