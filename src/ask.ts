import { analyzeRepository } from "./graph/analysis.js";
import { buildChunks, chunkToText, type Chunk } from "./retrieval/chunk.js";
import { localEmbed } from "./retrieval/local-embed.js";
import { embedChunks, retrieve, type RetrievedChunk } from "./retrieval/retrieve.js";
import { chat, embedTexts, loadLlmConfig, type ChatMessage, type LlmConfig } from "./llm/client.js";

export interface AskOptions {
  topK?: number;
  noLlm?: boolean;
  fetchImpl?: typeof fetch;
  env?: NodeJS.ProcessEnv;
  onProgress?: (message: string) => void;
}

export interface AskResult {
  answer: string | null;
  matches: RetrievedChunk[];
  usedLocalEmbeddings: boolean;
  usedLlm: boolean;
}

export async function askQuestion(rootDir: string, question: string, options: AskOptions = {}): Promise<AskResult> {
  const { topK = 6, noLlm = false, fetchImpl = fetch, env = process.env, onProgress = () => {} } = options;

  onProgress("analyzing codebase...");
  const analysis = analyzeRepository(rootDir);
  const chunks = buildChunks(rootDir, analysis);

  const config = loadLlmConfig(env);
  let usedLocalEmbeddings = true;

  if (config && !noLlm) {
    onProgress("embedding with API...");
    try {
      const embeddings = await embedTexts(config, chunks.map(chunkToText), fetchImpl);
      embedChunks(chunks, embeddings);
      usedLocalEmbeddings = false;
    } catch (err) {
      onProgress(`embedding API failed (${err instanceof Error ? err.message : err}); falling back to local retrieval`);
      embedChunks(chunks, null);
    }
  } else {
    embedChunks(chunks, null);
  }

  const questionEmbedding = usedLocalEmbeddings
    ? localEmbed(question)
    : await embedQuestion(config!, question, fetchImpl);
  const { matches } = retrieve(chunks, question, questionEmbedding, topK);

  if (noLlm || !config) {
    return { answer: null, matches, usedLocalEmbeddings, usedLlm: false };
  }

  onProgress("asking model...");
  const messages = buildPrompt(question, matches.map((m) => m.chunk));
  const answer = await chat(config, messages, fetchImpl);
  return { answer, matches, usedLocalEmbeddings, usedLlm: true };
}

async function embedQuestion(config: LlmConfig, question: string, fetchImpl: typeof fetch): Promise<number[]> {
  const [embedding] = await embedTexts(config, [question], fetchImpl);
  return embedding;
}

export function buildPrompt(question: string, chunks: Chunk[]): ChatMessage[] {
  const contextBlocks = chunks
    .map((chunk, i) => {
      const citation = `${chunk.file}:${chunk.startLine}-${chunk.endLine}`;
      return `### Context [${i + 1}]: ${chunk.title} (${citation}) [${chunk.classification}]\n${chunk.context}\n\n\`\`\`python\n${chunk.code}\n\`\`\``;
    })
    .join("\n\n");

  return [
    {
      role: "system",
      content: [
        "You are a codebase navigation assistant. Answer the developer's question using ONLY the provided context.",
        "Rules:",
        "- Cite every claim as file:line (e.g. service.py:7-12) taken from the context headers.",
        "- If the context does not contain the answer, say so explicitly and suggest which files might be relevant.",
        "- Explain the call structure when relevant: who calls what, and which paths are load-bearing.",
        "- Be concise. No preamble.",
      ].join("\n"),
    },
    {
      role: "user",
      content: `Question: ${question}\n\n${contextBlocks}`,
    },
  ];
}

export function formatContextOnly(result: AskResult): string {
  const lines: string[] = [];
  lines.push("No API key configured (set CARTO_API_KEY). Showing retrieved context instead of a model answer:");
  lines.push("");
  for (const match of result.matches) {
    const via = match.via === "graph-expansion" ? " [via call-graph expansion]" : "";
    lines.push(`- ${match.chunk.title} [${match.chunk.classification}]${via}`);
  }
  lines.push("");
  for (const match of result.matches) {
    lines.push(`--- ${match.chunk.title} ---`);
    lines.push(match.chunk.code);
    lines.push("");
  }
  return lines.join("\n");
}

export function formatSources(matches: RetrievedChunk[]): string {
  const lines = ["", "Sources:"];
  for (const match of matches) {
    const via = match.via === "graph-expansion" ? " (call-graph expansion)" : "";
    lines.push(`  ${match.chunk.file}:${match.chunk.startLine}-${match.chunk.endLine}  ${match.chunk.title}${via}`);
  }
  return lines.join("\n");
}
