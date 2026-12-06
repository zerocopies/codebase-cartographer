import type { AnalysisResult } from "../graph/types.js";

export function formatMap(result: AnalysisResult): string {
  const lines: string[] = [];
  lines.push("Module dependency map (cross-file call counts):");
  lines.push("");

  const moduleWeight = new Map<string, { in: number; out: number }>();
  for (const [from, targets] of result.moduleDeps) {
    const w = moduleWeight.get(from) ?? { in: 0, out: 0 };
    for (const count of targets.values()) w.out += count;
    moduleWeight.set(from, w);
  }
  for (const [, targets] of result.moduleDeps) {
    for (const [to, count] of targets) {
      const w = moduleWeight.get(to) ?? { in: 0, out: 0 };
      w.in += count;
      moduleWeight.set(to, w);
    }
  }

  const sorted = [...moduleWeight.entries()]
    .map(([mod, w]) => ({ mod, weight: w.in + w.out, in: w.in, out: w.out }))
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 25);

  if (sorted.length === 0) {
    lines.push("  No cross-module calls found.");
    return lines.join("\n");
  }

  const width = Math.max(...sorted.map((s) => s.mod.length));
  for (const s of sorted) {
    const deps = result.moduleDeps.get(s.mod);
    const topDeps = deps
      ? [...deps.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([d, c]) => `${d} (${c})`)
      : [];
    const depStr = topDeps.length > 0 ? `  ->  ${topDeps.join(", ")}` : "";
    lines.push(`  ${s.mod.padEnd(width)}  in:${String(s.in).padStart(4)}  out:${String(s.out).padStart(4)}${depStr}`);
  }

  return lines.join("\n");
}
