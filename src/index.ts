#!/usr/bin/env node
import { Command } from "commander";
import fs from "node:fs";
import path from "node:path";
import { analyzeRepository } from "./graph/analysis.js";
import { formatStats } from "./output/stats.js";
import { formatMap } from "./output/map.js";
import { saveIndex } from "./graph/serialize.js";
import type { AnalysisResult } from "./graph/types.js";

const program = new Command();

program
  .name("carto")
  .description("Map a legacy Python codebase: call graph, blast radius, dead code, entry points.")
  .version("0.1.0");

program
  .command("ingest")
  .description("Parse a Python repository, build the call graph, and cache the analysis in .carto/")
  .argument("[dir]", "repository root", ".")
  .action((dir: string) => {
    const root = path.resolve(dir);
    const result = analyzeOrExit(root);
    if (!result) return;
    const outPath = saveIndex(root, result);
    console.log(formatStats(result, root));
    console.log("");
    console.log(`  index written to ${path.relative(process.cwd(), outPath)}`);
    console.log(`  run \`carto stats ${dir}\` or \`carto map ${dir}\` to explore`);
  });

program
  .command("stats")
  .description("Show the codebase summary: classification, hubs, dead code, entry points")
  .argument("[dir]", "repository root", ".")
  .action((dir: string) => {
    const root = path.resolve(dir);
    const result = analyzeOrExit(root);
    if (!result) return;
    console.log(formatStats(result, root));
  });

program
  .command("map")
  .description("Show module-level dependency summary")
  .argument("[dir]", "repository root", ".")
  .action((dir: string) => {
    const root = path.resolve(dir);
    const result = analyzeOrExit(root);
    if (!result) return;
    console.log(formatMap(result));
  });

program
  .command("ask")
  .description("Ask a grounded question about the codebase (Sprint 2 — coming soon)")
  .argument("<question>")
  .action(() => {
    console.log("`carto ask` ships in Sprint 2: grounded Q&A over the call graph with file:line citations.");
  });

function analyzeOrExit(root: string): AnalysisResult | null {
  if (!fs.existsSync(root)) {
    console.error(`error: path not found: ${root}`);
    process.exitCode = 1;
    return null;
  }
  return analyzeRepository(root);
}

program.parse(process.argv);
