import type { CallEdge, Classification, CodeSymbol, ParsedFile, RankedSymbol } from "./types.js";
import { buildIndexes, resolveCalls } from "./resolve.js";

const ENTRY_DECORATOR_PATTERNS = [
  "route", "get", "post", "put", "patch", "delete", "app.route", "blueprint.route",
  "shared_task", "task", "app.task", "command", "click.command", "click.group",
  "app.cli", "scheduler", "cron", "handler", "event", "on_", "receiver", "fixture",
];

const SAFE_NAMES = new Set(["main", "run", "cli", "handler", "setup", "teardown", "setUp", "tearDown"]);

export function analyze(files: ParsedFile[]): {
  symbols: Map<string, CodeSymbol>;
  edges: CallEdge[];
  ranked: Map<string, RankedSymbol>;
  entryPoints: Set<string>;
  moduleDeps: Map<string, Map<string, number>>;
  resolutionRate: number | null;
} {
  const symbols = new Map<string, CodeSymbol>();
  const idx = buildIndexes(files, symbols);
  const edges = resolveCalls(files, symbols, idx);

  const entryPoints = detectEntryPoints(files, edges);
  const { directInbound, outbound } = computeDegrees(edges);
  const entryReach = computeEntryPointReach(edges, entryPoints);
  const ranked = classify(symbols, edges, directInbound, outbound, entryReach, entryPoints);
  const moduleDeps = computeModuleDeps(files, symbols, edges);

  const total = edges.length;
  const resolved = edges.filter((e) => e.resolved).length;
  const resolutionRate = total === 0 ? null : resolved / total;

  return { symbols, edges, ranked, entryPoints, moduleDeps, resolutionRate };
}

function detectEntryPoints(files: ParsedFile[], edges: CallEdge[]): Set<string> {
  const entryPoints = new Set<string>();
  const patternRes = ENTRY_DECORATOR_PATTERNS.map(
    (p) => new RegExp(`(^|[^\\w])${p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^\\w]|$)`),
  );

  for (const file of files) {
    for (const sym of file.symbols) {
      if (sym.kind === "module") continue;
      const isRouteDecorator = sym.decorators.some((d) => {
        const head = d.split("(")[0];
        return patternRes.some((re) => re.test(head));
      });
      if (isRouteDecorator) entryPoints.add(sym.id);
    }
  }

  for (const edge of edges) {
    if (edge.callerId.endsWith("::<module>") && edge.resolved) {
      const callee = edge.calleeId;
      if (callee.startsWith("external::")) continue;
      const name = callee.slice(callee.lastIndexOf("::") + 2);
      if (name === "main" || name.endsWith(".main") || name === "run" || name === "app") {
        entryPoints.add(callee);
      }
    }
  }

  return entryPoints;
}

function computeDegrees(edges: CallEdge[]): {
  directInbound: Map<string, number>;
  outbound: Map<string, number>;
} {
  const directInbound = new Map<string, number>();
  const outbound = new Map<string, number>();

  for (const edge of edges) {
    if (edge.resolved) {
      directInbound.set(edge.calleeId, (directInbound.get(edge.calleeId) ?? 0) + 1);
    }
    outbound.set(edge.callerId, (outbound.get(edge.callerId) ?? 0) + 1);
  }

  return { directInbound, outbound };
}

function computeEntryPointReach(edges: CallEdge[], entryPoints: Set<string>): Map<string, number> {
  const adjacency = new Map<string, Set<string>>();
  for (const edge of edges) {
    if (!edge.resolved || edge.calleeId.startsWith("external::")) continue;
    const set = adjacency.get(edge.callerId) ?? new Set<string>();
    set.add(edge.calleeId);
    adjacency.set(edge.callerId, set);
  }

  const reach = new Map<string, number>();
  for (const entry of entryPoints) {
    const visited = new Set<string>();
    const queue = [entry];
    while (queue.length > 0) {
      const current = queue.pop()!;
      const neighbors = adjacency.get(current);
      if (!neighbors) continue;
      for (const next of neighbors) {
        if (visited.has(next)) continue;
        visited.add(next);
        reach.set(next, (reach.get(next) ?? 0) + 1);
        queue.push(next);
      }
    }
  }

  return reach;
}

function classify(
  symbols: Map<string, CodeSymbol>,
  edges: CallEdge[],
  directInbound: Map<string, number>,
  outbound: Map<string, number>,
  entryReach: Map<string, number>,
  entryPoints: Set<string>,
): Map<string, RankedSymbol> {
  const scores: number[] = [];
  for (const [id, sym] of symbols) {
    if (sym.kind === "module" || id.startsWith("external::")) continue;
    const inbound = directInbound.get(id) ?? 0;
    const reach = entryReach.get(id) ?? 0;
    scores.push(inbound + 3 * reach);
  }
  scores.sort((a, b) => b - a);
  const p90 = scores.length > 0 ? scores[Math.floor(scores.length * 0.1)] : 0;
  const loadBearingThreshold = Math.max(3, p90);

  const deadInbound = new Map<string, number>();
  for (const edge of edges) {
    if (!edge.resolved) continue;
    deadInbound.set(edge.calleeId, (deadInbound.get(edge.calleeId) ?? 0) + 1);
  }

  const ranked = new Map<string, RankedSymbol>();
  for (const [id, sym] of symbols) {
    if (sym.kind === "module") continue;

    if (id.startsWith("external::")) {
      ranked.set(id, {
        symbol: sym,
        directInbound: 0,
        outbound: 0,
        entryPointReachCount: 0,
        score: 0,
        classification: "external",
      });
      continue;
    }

    const inbound = directInbound.get(id) ?? 0;
    const out = outbound.get(id) ?? 0;
    const reach = entryReach.get(id) ?? 0;
    const score = inbound + 3 * reach;

    let classification: Classification;
    if (entryPoints.has(id)) {
      classification = "entry-point";
    } else if (score >= loadBearingThreshold || reach >= 2) {
      classification = "load-bearing";
    } else if (
      inbound === 0 &&
      (sym.kind === "function" || sym.kind === "method") &&
      sym.decorators.length === 0 &&
      !sym.name.startsWith("test_") &&
      !sym.name.startsWith("_") &&
      !SAFE_NAMES.has(sym.name) &&
      !sym.name.startsWith("__")
    ) {
      classification = "dead-code-suspect";
    } else if (inbound <= 1 && out <= 1) {
      classification = "peripheral";
    } else {
      classification = "core";
    }

    ranked.set(id, { symbol: sym, directInbound: inbound, outbound: out, entryPointReachCount: reach, score, classification });
  }

  return ranked;
}

function computeModuleDeps(
  files: ParsedFile[],
  symbols: Map<string, CodeSymbol>,
  edges: CallEdge[],
): Map<string, Map<string, number>> {
  const fileOf = new Map<string, string>();
  for (const file of files) {
    for (const sym of file.symbols) fileOf.set(sym.id, file.path);
  }

  const deps = new Map<string, Map<string, number>>();
  for (const edge of edges) {
    if (!edge.resolved) continue;
    const from = fileOf.get(edge.callerId);
    const to = fileOf.get(edge.calleeId);
    if (!from || !to || from === to) continue;
    const inner = deps.get(from) ?? new Map<string, number>();
    inner.set(to, (inner.get(to) ?? 0) + 1);
    deps.set(from, inner);
  }

  return deps;
}
