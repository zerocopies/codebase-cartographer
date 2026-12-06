import fs from "node:fs";
import path from "node:path";
import type { AnalysisResult, CallEdge, CodeSymbol, RankedSymbol } from "../graph/types.js";

const CARTO_DIR = ".carto";
const INDEX_FILE = "index.json";

export interface SerializedIndex {
  version: 1;
  generatedAt: string;
  root: string;
  symbolCount: number;
  edgeCount: number;
  resolutionRate: number | null;
  symbols: CodeSymbol[];
  edges: CallEdge[];
  ranked: Record<string, RankedSymbol>;
  entryPoints: string[];
  moduleDeps: Record<string, Record<string, number>>;
}

export function saveIndex(rootDir: string, result: AnalysisResult): string {
  const cartoDir = path.join(rootDir, CARTO_DIR);
  fs.mkdirSync(cartoDir, { recursive: true });

  const moduleDeps: Record<string, Record<string, number>> = {};
  for (const [from, targets] of result.moduleDeps) {
    moduleDeps[from] = Object.fromEntries(targets);
  }

  const ranked: Record<string, RankedSymbol> = {};
  for (const [id, r] of result.ranked) ranked[id] = r;

  const serialized: SerializedIndex = {
    version: 1,
    generatedAt: new Date().toISOString(),
    root: rootDir,
    symbolCount: result.symbols.size,
    edgeCount: result.edges.length,
    resolutionRate: result.resolutionRate,
    symbols: [...result.symbols.values()],
    edges: result.edges,
    ranked,
    entryPoints: [...result.entryPoints],
    moduleDeps,
  };

  const outPath = path.join(cartoDir, INDEX_FILE);
  fs.writeFileSync(outPath, JSON.stringify(serialized));
  return outPath;
}

export function loadIndex(rootDir: string): SerializedIndex | null {
  const outPath = path.join(rootDir, CARTO_DIR, INDEX_FILE);
  if (!fs.existsSync(outPath)) return null;
  return JSON.parse(fs.readFileSync(outPath, "utf8")) as SerializedIndex;
}
