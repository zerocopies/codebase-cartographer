import { scanPythonFiles } from "../scan.js";
import { analyze } from "./rank.js";
import type { AnalysisResult } from "./types.js";

export function analyzeRepository(rootDir: string): AnalysisResult {
  const files = scanPythonFiles(rootDir);
  const { symbols, edges, ranked, entryPoints, moduleDeps, resolutionRate } = analyze(files);
  return { files, symbols, edges, ranked, entryPoints, moduleDeps, resolutionRate };
}
