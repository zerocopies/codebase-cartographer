import fs from "node:fs";
import path from "node:path";
import type { AnalysisResult, Classification } from "../graph/types.js";

export interface Chunk {
  id: string;
  symbolId: string;
  title: string;
  kind: string;
  classification: Classification;
  file: string;
  startLine: number;
  endLine: number;
  code: string;
  context: string;
  embedding: number[] | null;
}

export function buildChunks(rootDir: string, analysis: AnalysisResult): Chunk[] {
  const fileCache = new Map<string, string[]>();

  const readLines = (file: string): string[] => {
    let lines = fileCache.get(file);
    if (!lines) {
      try {
        lines = fs.readFileSync(path.join(rootDir, file), "utf8").split("\n");
      } catch {
        lines = [];
      }
      fileCache.set(file, lines);
    }
    return lines;
  };

  const edgesByCaller = new Map<string, string[]>();
  const edgesByCallee = new Map<string, string[]>();
  for (const edge of analysis.edges) {
    if (!edge.resolved) continue;
    const calls = edgesByCaller.get(edge.callerId) ?? [];
    calls.push(edge.calleeId);
    edgesByCaller.set(edge.callerId, calls);
    const callers = edgesByCallee.get(edge.calleeId) ?? [];
    callers.push(edge.callerId);
    edgesByCallee.set(edge.calleeId, callers);
  }

  const label = (id: string): string => {
    const sym = analysis.symbols.get(id);
    return sym ? `${sym.qualifiedName} (${sym.file}:${sym.startLine})` : id;
  };

  const chunks: Chunk[] = [];

  for (const ranked of analysis.ranked.values()) {
    if (ranked.classification === "external") continue;
    const sym = ranked.symbol;

    if (sym.kind === "module") continue;

    const lines = readLines(sym.file);
    const code = lines
      .slice(sym.startLine - 1, Math.min(sym.endLine, sym.startLine + 120))
      .join("\n")
      .trimEnd();

    const contextParts: string[] = [];
    if (sym.docstring) contextParts.push(`Docstring: ${sym.docstring}`);
    contextParts.push(`Role: ${ranked.classification}`);
    contextParts.push(
      `Blast radius: ${ranked.directInbound} direct inbound calls, reached from ${ranked.entryPointReachCount} entry point(s)`,
    );

    const callers = [...new Set(edgesByCallee.get(sym.id) ?? [])].slice(0, 8);
    if (callers.length > 0) contextParts.push(`Called by: ${callers.map(label).join(", ")}`);
    const callees = [...new Set(edgesByCaller.get(sym.id) ?? [])].slice(0, 10);
    if (callees.length > 0) contextParts.push(`Calls: ${callees.map(label).join(", ")}`);

    if (sym.kind === "class") {
      const methods = [...analysis.ranked.values()]
        .filter((r) => r.symbol.className === sym.qualifiedName && r.symbol.file === sym.file && r.symbol.kind === "method")
        .map((r) => `${r.symbol.name} (${r.symbol.startLine})`);
      if (methods.length > 0) contextParts.push(`Methods: ${methods.join(", ")}`);
    }

    chunks.push({
      id: sym.id,
      symbolId: sym.id,
      title: `${sym.qualifiedName} — ${sym.file}:${sym.startLine}-${sym.endLine}`,
      kind: sym.kind,
      classification: ranked.classification,
      file: sym.file,
      startLine: sym.startLine,
      endLine: sym.endLine,
      code,
      context: contextParts.join("\n"),
      embedding: null,
    });
  }

  return chunks;
}

export function chunkToText(chunk: Chunk): string {
  return [
    `${chunk.kind}: ${chunk.title} [${chunk.classification}]`,
    chunk.context,
    "",
    chunk.code,
  ].join("\n");
}
