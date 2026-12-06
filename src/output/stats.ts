import type { AnalysisResult } from "../graph/types.js";

export function formatStats(result: AnalysisResult, rootLabel: string): string {
  const lines: string[] = [];
  const symbolList = [...result.ranked.values()].filter((r) => r.classification !== "external");
  const modules = new Set(symbolList.map((r) => r.symbol.file));
  const byClass = (c: string) => symbolList.filter((r) => r.classification === c).length;

  lines.push(`Cartographer — ${rootLabel}`);
  lines.push("");
  lines.push(`  ${modules.size} modules · ${symbolList.length} functions/classes · ${result.edges.length} call sites`);
  const resolution = result.resolutionRate === null ? "n/a (no call sites)" : `${(result.resolutionRate * 100).toFixed(1)}%`;
  lines.push(`  Call resolution: ${resolution}`);
  lines.push("");
  lines.push(`  entry-points        ${byClass("entry-point")}`);
  lines.push(`  load-bearing        ${byClass("load-bearing")}`);
  lines.push(`  core                ${byClass("core")}`);
  lines.push(`  peripheral          ${byClass("peripheral")}`);
  lines.push(`  dead-code suspects  ${byClass("dead-code-suspect")}`);
  lines.push("");

  const hubs = [...result.ranked.values()]
    .filter((r) => r.classification !== "external")
    .sort((a, b) => b.directInbound - a.directInbound || b.score - a.score)
    .slice(0, 5);
  if (hubs.length > 0) {
    lines.push("  Top hubs (most depended-on):");
    for (const hub of hubs) {
      lines.push(`    ${hub.symbol.file}:${hub.symbol.startLine}  ${hub.symbol.qualifiedName}  (${hub.directInbound} inbound calls)`);
    }
    lines.push("");
  }

  const dead = symbolList
    .filter((r) => r.classification === "dead-code-suspect")
    .sort((a, b) => (b.symbol.endLine - b.symbol.startLine) - (a.symbol.endLine - a.symbol.startLine))
    .slice(0, 10);
  if (dead.length > 0) {
    lines.push("  Dead-code suspects (never called, not exported):");
    for (const d of dead) {
      lines.push(`    ${d.symbol.file}:${d.symbol.startLine}  ${d.symbol.qualifiedName}`);
    }
    lines.push("");
  }

  const entryList = symbolList
    .filter((r) => r.classification === "entry-point")
    .sort((a, b) => b.entryPointReachCount - a.entryPointReachCount)
    .slice(0, 5);
  if (entryList.length > 0) {
    lines.push("  Entry points (start reading here):");
    for (const e of entryList) {
      lines.push(`    ${e.symbol.file}:${e.symbol.startLine}  ${e.symbol.qualifiedName}  (reaches ${e.entryPointReachCount} functions)`);
    }
  }

  return lines.join("\n");
}
