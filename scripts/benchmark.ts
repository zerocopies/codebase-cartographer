import fs from "node:fs";
import path from "node:path";
import { analyzeRepository } from "../src/graph/analysis.js";
import { buildChunks, chunkToText, type Chunk } from "../src/retrieval/chunk.js";
import { localEmbed, cosineSimilarity } from "../src/retrieval/local-embed.js";
import { embedChunks, retrieve } from "../src/retrieval/retrieve.js";
import type { AnalysisResult } from "../src/graph/types.js";

interface Question {
  q: string;
  gold: string;
}

interface RepoResult {
  name: string;
  questions: number;
  parseSeconds: number;
  configs: Record<string, { mrr: number; hits: Record<number, number> }>;
}

const WINDOW_LINES = 60;
const WINDOW_OVERLAP = 10;
const KS = [1, 3, 5, 10];

const REPOS: { name: string; path: string; file: string }[] = [
  { name: "click", path: "/tmp/bm_click", file: "scripts/questions/click.json" },
  { name: "flask", path: "/tmp/bm_flask/src", file: "scripts/questions/flask.json" },
  { name: "django-rest-framework", path: "/tmp/bm_django_rest_framework", file: "scripts/questions/django_rest_framework.json" },
];

function naiveChunks(rootDir: string): { file: string; start: number; end: number; text: string; embedding: number[] }[] {
  const chunks: { file: string; start: number; end: number; text: string; embedding: number[] }[] = [];
  const collect = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (["__pycache__", "locale", ".git"].includes(entry.name) || entry.name.endsWith(".egg-info")) continue;
        collect(full);
      } else if (entry.name.endsWith(".py")) {
        const lines = fs.readFileSync(full, "utf8").split("\n");
        const rel = path.relative(rootDir, full).split(path.sep).join("/");
        for (let start = 0; start < lines.length; start += WINDOW_LINES - WINDOW_OVERLAP) {
          const end = Math.min(start + WINDOW_LINES, lines.length);
          const code = lines.slice(start, end).join("\n");
          if (code.trim().length === 0) continue;
          chunks.push({
            file: rel,
            start: start + 1,
            end,
            text: `${rel} lines ${start + 1}-${end}\n${code}`,
            embedding: localEmbed(`${rel}\n${code}`),
          });
        }
      }
    }
  };
  collect(rootDir);
  return chunks;
}

function goldRange(analysis: AnalysisResult, goldId: string): { file: string; start: number; end: number } {
  const sym = analysis.symbols.get(goldId);
  if (!sym) throw new Error(`gold symbol not found: ${goldId}`);
  return { file: sym.file, start: sym.startLine, end: sym.endLine };
}

function overlaps(
  chunk: { file: string; start: number; end: number },
  range: { file: string; start: number; end: number },
): boolean {
  return chunk.file === range.file && chunk.start <= range.end && chunk.end >= range.start;
}

function rankOf<T extends { file: string; start: number; end: number }>(
  ranked: T[],
  range: { file: string; start: number; end: number },
): number {
  for (let i = 0; i < ranked.length; i++) {
    if (overlaps(ranked[i], range)) return i + 1;
  }
  return Infinity;
}

function score(ranks: number[]): { mrr: number; hits: Record<number, number> } {
  const hits: Record<number, number> = {};
  for (const k of KS) hits[k] = ranks.filter((r) => r <= k).length;
  return { mrr: ranks.reduce((s, r) => s + (r === Infinity ? 0 : 1 / r), 0) / ranks.length, hits };
}

function runNaive(analysis: AnalysisResult, questions: Question[], rootDir: string): number[] {
  const chunks = naiveChunks(rootDir);
  const qv = questions.map((x) => localEmbed(x.q));
  return questions.map((question, i) => {
    const range = goldRange(analysis, question.gold);
    const ranked = chunks
      .map((c) => ({ file: c.file, start: c.start, end: c.end, score: cosineSimilarity(qv[i], c.embedding) }))
      .sort((a, b) => b.score - a.score);
    return rankOf(ranked, range);
  });
}

function runCarto(
  analysis: AnalysisResult,
  chunks: Chunk[],
  questions: Question[],
  withExpansion: boolean,
): number[] {
  return questions.map((question) => {
    const range = goldRange(analysis, question.gold);
    const { matches } = retrieve(chunks, question.q, localEmbed(question.q), 10, withExpansion ? 4 : 0);
    const ranked = matches.map((m) => ({ file: m.chunk.file, start: m.chunk.startLine, end: m.chunk.endLine }));
    return rankOf(ranked, range);
  });
}

function main(): void {
  const results: RepoResult[] = [];
  const configNames = ["naive-window-rag", "carto-chunks", "carto-chunks+graph"];

  for (const repo of REPOS) {
    const questions: Question[] = JSON.parse(fs.readFileSync(path.join(repo.file), "utf8"));
    const started = Date.now();
    const analysis = analyzeRepository(repo.path);
    const parseSeconds = (Date.now() - started) / 1000;

    for (const q of questions) {
      if (!analysis.symbols.has(q.gold)) {
        throw new Error(`[${repo.name}] gold symbol not found: ${q.gold}`);
      }
    }

    const chunks = buildChunks(repo.path, analysis);
    embedChunks(chunks, null);

    const ranks = {
      "naive-window-rag": runNaive(analysis, questions, repo.path),
      "carto-chunks": runCarto(analysis, chunks, questions, false),
      "carto-chunks+graph": runCarto(analysis, chunks, questions, true),
    };

    results.push({
      name: repo.name,
      questions: questions.length,
      parseSeconds,
      configs: Object.fromEntries(configNames.map((c) => [c, score(ranks[c])])),
    });
  }

  const totals: Record<string, { mrr: number; hits: Record<number, number> }> = {};
  for (const name of configNames) {
    const allRanks: number[] = [];
    void allRanks;
    let mrrSum = 0;
    const hits: Record<number, number> = {};
    let count = 0;
    for (const r of results) {
      mrrSum += r.configs[name].mrr * r.questions;
      for (const k of KS) hits[k] = (hits[k] ?? 0) + r.configs[name].hits[k];
      count += r.questions;
    }
    for (const k of KS) hits[k] = hits[k] / count;
    totals[name] = { mrr: mrrSum / count, hits };
  }

  console.log("| repo | questions | config | MRR | hit@1 | hit@3 | hit@5 | hit@10 | parse (s) |");
  console.log("|---|---|---|---|---|---|---|---|---|");
  for (const r of results) {
    for (const name of configNames) {
      const c = r.configs[name];
      console.log(
        `| ${r.name} | ${r.questions} | ${name} | ${c.mrr.toFixed(3)} | ${c.hits[1]} | ${c.hits[3]} | ${c.hits[5]} | ${c.hits[10]} | ${r.parseSeconds.toFixed(1)} |`,
      );
    }
  }
  console.log("");
  const totalQ = results.reduce((s, r) => s + r.questions, 0);
  for (const name of configNames) {
    const t = totals[name];
    console.log(
      `| **total (${totalQ} questions)** | | **${name}** | **${t.mrr.toFixed(3)}** | ${(t.hits[1] * 100).toFixed(0)}% | ${(t.hits[3] * 100).toFixed(0)}% | ${(t.hits[5] * 100).toFixed(0)}% | ${(t.hits[10] * 100).toFixed(0)}% | |`,
    );
  }
}

main();
