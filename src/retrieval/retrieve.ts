import type { Chunk } from "./chunk.js";
import { chunkToText } from "./chunk.js";
import { localEmbed, cosineSimilarity, tokenize } from "./local-embed.js";

export interface RetrievedChunk {
  chunk: Chunk;
  score: number;
  via: "direct" | "graph-expansion";
}

export interface RetrievalResult {
  matches: RetrievedChunk[];
  usedLocalEmbeddings: boolean;
}

export function embedChunks(
  chunks: Chunk[],
  embeddings: number[][] | null,
): boolean {
  if (embeddings && embeddings.length === chunks.length) {
    for (let i = 0; i < chunks.length; i++) chunks[i].embedding = embeddings[i];
    return false;
  }
  for (const chunk of chunks) chunk.embedding = localEmbed(chunkToText(chunk));
  return true;
}

export function retrieve(
  chunks: Chunk[],
  question: string,
  questionEmbedding: number[],
  topK = 6,
  expansionLimit = 4,
): RetrievalResult {
  const qTokens = new Set(tokenize(question));
  const scored: RetrievedChunk[] = [];

  for (const chunk of chunks) {
    const emb = chunk.embedding ?? localEmbed(chunkToText(chunk));
    const vectorScore = cosineSimilarity(questionEmbedding, emb);

    const titleTokens = tokenizeIdentifiers(chunk.title);
    const codeTokens = new Set(tokenizeIdentifiers(chunk.code));
    let lexical = 0;
    for (const t of qTokens) {
      if (titleTokens.has(t)) lexical += 3;
      else if (codeTokens.has(t)) lexical += 1;
    }
    const lexicalScore = qTokens.size > 0 ? lexical / (2 * qTokens.size) : 0;

    const roleBoost =
      chunk.classification === "entry-point" || chunk.classification === "load-bearing" ? 0.05 : 0;

    scored.push({ chunk, score: lexicalScore + 0.25 * vectorScore + roleBoost, via: "direct" });
  }

  scored.sort((a, b) => b.score - a.score);
  const matches = scored.slice(0, topK);

  const selected = new Set(matches.map((m) => m.chunk.id));
  const expansionIds = collectGraphNeighbors(matches.map((m) => m.chunk.id), chunks, selected, expansionLimit);

  const expansions: RetrievedChunk[] = [];
  for (const id of expansionIds) {
    const chunk = chunks.find((c) => c.id === id);
    if (chunk) expansions.push({ chunk, score: 0, via: "graph-expansion" });
  }

  return {
    matches: [...matches, ...expansions],
    usedLocalEmbeddings: chunks.length > 0 && chunks[0].embedding !== null && chunks[0].embedding.length === 256,
  };
}

function collectGraphNeighbors(
  seedIds: string[],
  chunks: Chunk[],
  excluded: Set<string>,
  limit: number,
): string[] {
  const byId = new Map(chunks.map((c) => [c.id, c]));
  const result: string[] = [];
  const seen = new Set<string>();

  for (const seedId of seedIds) {
    const chunk = byId.get(seedId);
    if (!chunk) continue;
    for (const line of [
      (chunk.context.match(/Called by: (.*)/) ?? [])[1],
      (chunk.context.match(/Calls: (.*)/) ?? [])[1],
    ]) {
      if (!line) continue;
      for (const ref of line.split(", ")) {
        const id = refToChunkId(ref);
        if (!id || excluded.has(id) || seen.has(id)) continue;
        if (!byId.has(id)) continue;
        seen.add(id);
        result.push(id);
        if (result.length >= limit) return result;
      }
    }
  }
  return result;
}

function refToChunkId(ref: string): string | null {
  const match = ref.match(/^(.+) \(([^:]+):(\d+)\)$/);
  if (!match) return null;
  return `${match[2]}::${match[1].trim()}`;
}

function tokenizeIdentifiers(text: string): Set<string> {
  return new Set(tokenize(text));
}
