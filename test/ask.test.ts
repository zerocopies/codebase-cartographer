import { describe, expect, it } from "vitest";
import path from "node:path";
import { analyzeRepository } from "../src/graph/analysis.js";
import { buildChunks, chunkToText } from "../src/retrieval/chunk.js";
import { localEmbed, cosineSimilarity } from "../src/retrieval/local-embed.js";
import { embedChunks, retrieve } from "../src/retrieval/retrieve.js";
import { askQuestion, buildPrompt, formatContextOnly } from "../src/ask.js";

const fixtureRoot = path.join(import.meta.dirname, "fixtures", "sample_py");

function setup() {
  const analysis = analyzeRepository(fixtureRoot);
  const chunks = buildChunks(fixtureRoot, analysis);
  embedChunks(chunks, null);
  return { analysis, chunks };
}

describe("buildChunks", () => {
  it("creates one chunk per function/method/class with graph context", () => {
    const { chunks } = setup();
    const ids = chunks.map((c) => c.id);

    expect(ids).toContain("service.py::OrderService.process_order");
    expect(ids).toContain("app.py::main");

    const processOrder = chunks.find((c) => c.id === "service.py::OrderService.process_order")!;
    expect(processOrder.context).toContain("Called by: main (app.py:7)");
    expect(processOrder.context).toContain("OrderService.calculate_total (service.py:14)");
    expect(processOrder.context).toContain("Role:");
    expect(processOrder.code).toContain("def process_order");

    const main = chunks.find((c) => c.id === "app.py::main")!;
    expect(main.classification).toBe("entry-point");
  });

  it("includes docstrings and class method listings", () => {
    const { chunks } = setup();
    const service = chunks.find((c) => c.id === "service.py::OrderService")!;
    expect(service.context).toContain("Docstring: Handles order processing.");
    expect(service.context).toContain("Methods: process_order");
  });

  it("round-trips through chunkToText", () => {
    const { chunks } = setup();
    for (const chunk of chunks) {
      expect(chunkToText(chunk)).toContain(chunk.title);
    }
  });
});

describe("local embeddings + retrieval", () => {
  it("produces normalized 256-dim vectors", () => {
    const v = localEmbed("def process_order(self, qty): return qty * 9.99");
    expect(v).toHaveLength(256);
    const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0));
    expect(norm).toBeCloseTo(1, 5);
  });

  it("ranks the relevant chunk first for a direct question", () => {
    const { chunks } = setup();
    const question = "where is calculate_total defined?";
    const result = retrieve(chunks, question, localEmbed(question), 6);
    expect(result.matches[0].chunk.id).toBe("service.py::OrderService.calculate_total");
  });

  it("places a semantically related chunk in the top results", () => {
    const { chunks } = setup();
    const question = "where is the order total calculated?";
    const result = retrieve(chunks, question, localEmbed(question), 6);
    const topIds = result.matches.slice(0, 6).map((m) => m.chunk.id);
    expect(topIds).toContain("service.py::OrderService.calculate_total");
    expect(topIds).toContain("service.py::OrderService.process_order");
  });

  it("expands retrieval via the call graph", () => {
    const { chunks } = setup();
    const question = "where is the order total calculated?";
    const result = retrieve(chunks, question, localEmbed(question), 2);
    const via = result.matches.map((m) => m.via);
    expect(via).toContain("graph-expansion");
    const expanded = result.matches.filter((m) => m.via === "graph-expansion").map((m) => m.chunk.id);
    expect(expanded.length).toBeGreaterThan(0);
    expect(expanded).not.toContain("service.py::OrderService.calculate_total");
  });

  it("prefers exact identifier matches via lexical scoring", () => {
    const { chunks } = setup();
    const question = "what does unused_helper do?";
    const result = retrieve(chunks, question, localEmbed(question), 6);
    expect(result.matches[0].chunk.id).toBe("utils.py::unused_helper");
  });
});

describe("buildPrompt", () => {
  it("builds system + user messages with citations in context", () => {
    const { chunks } = setup();
    const serviceChunks = chunks.filter((c) => c.file === "service.py").slice(0, 2);
    const messages = buildPrompt("where is the total calculated?", serviceChunks);
    expect(messages).toHaveLength(2);
    expect(messages[0].role).toBe("system");
    expect(messages[0].content).toContain("file:line");
    expect(messages[1].content).toContain("Question: where is the total calculated?");
    expect(messages[1].content).toContain("```python");
    expect(messages[1].content).toMatch(/service\.py:\d+-\d+/);
  });
});

describe("askQuestion", () => {
  it("returns context-only output without an API key", async () => {
    const result = await askQuestion(fixtureRoot, "where is the total calculated?", {
      env: {},
    });
    expect(result.usedLlm).toBe(false);
    expect(result.answer).toBeNull();
    expect(result.matches.length).toBeGreaterThan(0);
    const text = formatContextOnly(result);
    expect(text).toContain("CARTO_API_KEY");
    expect(text).toContain("service.py");
  });

  it("calls embeddings + chat with a mocked API and returns the answer", async () => {
    const fetchCalls: { url: string; body: unknown }[] = [];
    const fakeFetch = (async (url: string, init?: { body?: string }) => {
      fetchCalls.push({ url, body: init?.body ? JSON.parse(init.body) : null });
      if (String(url).endsWith("/embeddings")) {
        const count = (JSON.parse(init!.body!) as { input: string[] }).input.length;
        return new Response(
          JSON.stringify({ data: Array.from({ length: count }, () => ({ embedding: localEmbed("order total") })) }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({ choices: [{ message: { content: "The total is calculated in service.py:14-15." } }] }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const result = await askQuestion(fixtureRoot, "where is the total calculated?", {
      env: { CARTO_API_KEY: "test-key", CARTO_API_BASE: "https://api.test/v1" },
      fetchImpl: fakeFetch,
    });

    expect(result.usedLlm).toBe(true);
    expect(result.usedLocalEmbeddings).toBe(false);
    expect(result.answer).toContain("service.py:14-15");
    expect(fetchCalls.some((c) => c.url.endsWith("/embeddings"))).toBe(true);
    expect(fetchCalls.some((c) => c.url.endsWith("/chat/completions"))).toBe(true);

    const chatBody = fetchCalls.find((c) => c.url.endsWith("/chat/completions"))!.body as {
      messages: { role: string; content: string }[];
    };
    expect(chatBody.messages[0].role).toBe("system");
    expect(chatBody.messages[1].content).toContain("where is the total calculated?");
  });

  it("falls back to local retrieval when the embedding API fails", async () => {
    const fakeFetch = (async (url: string) => {
      if (String(url).endsWith("/embeddings")) {
        return new Response("server error", { status: 500 });
      }
      return new Response(
        JSON.stringify({ choices: [{ message: { content: "answer with citations" } }] }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const result = await askQuestion(fixtureRoot, "where is the total calculated?", {
      env: { CARTO_API_KEY: "test-key", CARTO_API_BASE: "https://api.test/v1" },
      fetchImpl: fakeFetch,
    });

    expect(result.usedLocalEmbeddings).toBe(true);
    expect(result.usedLlm).toBe(true);
    expect(result.answer).toBe("answer with citations");
  });
});

describe("cosineSimilarity", () => {
  it("is 1 for identical vectors and 0 for disjoint sparse vectors", () => {
    const a = localEmbed("process_order");
    expect(cosineSimilarity(a, a)).toBeCloseTo(1, 5);
    const b = new Array(256).fill(0);
    b[0] = 1;
    const c = new Array(256).fill(0);
    c[1] = 1;
    expect(cosineSimilarity(b, c)).toBe(0);
  });
});
