#!/usr/bin/env node
import { Command } from "commander";
import fs from "node:fs";
import path from "node:path";
import { analyzeRepository } from "./graph/analysis.js";
import { formatStats } from "./output/stats.js";
import { formatMap } from "./output/map.js";
import { saveIndex } from "./graph/serialize.js";
import { askQuestion, formatContextOnly, formatSources } from "./ask.js";
import { collectReportData, renderReport } from "./output/report.js";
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
  .command("report")
  .description("Generate a self-contained interactive HTML dashboard (.carto/report.html)")
  .argument("[dir]", "repository root", ".")
  .action((dir: string) => {
    const root = path.resolve(dir);
    const result = analyzeOrExit(root);
    if (!result) return;
    const data = collectReportData(result);
    const html = renderReport(root, data);
    const outPath = path.join(root, ".carto", "report.html");
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, html);
    console.log(`report written to ${path.relative(process.cwd(), outPath)} — open it in a browser (no server needed)`);
  });

program
  .command("ask")
  .description("Ask a grounded question about the codebase (answers cite file:line)")
  .argument("<question>")
  .option("--top <k>", "number of context chunks to retrieve", "6")
  .option("--no-llm", "show retrieved context without calling the model")
  .action(async (question: string, opts: { top: string; llm: boolean }) => {
    const root = path.resolve(".");
    const result = await askQuestion(root, question, {
      topK: Number.parseInt(opts.top, 10) || 6,
      noLlm: !opts.llm,
      onProgress: (msg) => process.stderr.write(`carto: ${msg}\n`),
    });

    if (result.usedLocalEmbeddings) {
      process.stderr.write("carto: using local retrieval (set CARTO_API_KEY for embedding-backed search)\n");
    }
    if (result.answer === null) {
      console.log(formatContextOnly(result));
      return;
    }
    console.log(result.answer);
    console.log(formatSources(result.matches));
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
