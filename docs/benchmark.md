# Benchmark: fixed-window RAG vs. symbol-aware chunking vs. + call-graph expansion

**Date:** December 2025 · **Engine version:** 0.1.0 (Sprint 2) · **Retriever:** offline local hash embeddings (identical across all configs)

## Question

Naive RAG on codebases chunks files into fixed-size windows and retrieves by embedding
similarity. Cartographer instead chunks on **symbol boundaries** (function/class with its
call-graph context) and expands retrieval through the **call graph**. How much does that
matter for the core onboarding task: *"where in this codebase does X happen?"*

## Method

- **Repos:** [pallets/click](https://github.com/pallets/click), [pallets/flask](https://github.com/pallets/flask), [encode/django-rest-framework](https://github.com/encode/django-rest-framework) — 35 questions total, 11–12 per repo
- **Gold answers:** one specific symbol per question (e.g. `Flask.full_dispatch_request`), verified to exist in the parsed symbol table; harness fails loudly if a gold is missing
- **Configs:**
  - `naive-window-rag` — 60-line windows (10-line overlap), embedding similarity only
  - `carto-chunks` — symbol chunks with call-graph context, hybrid vector+lexical+role scoring, no expansion
  - `carto-chunks+graph` — same, plus top matches pull in their callers/callees
- **All three use the same embedding function** (256-dim local hash TF vectors), isolating the effect of chunking and graph structure from embedding quality
- **Metrics:** MRR over the gold symbol; hit@k = fraction of questions where a chunk overlapping the gold symbol appears in the top k

## Results

| repo | questions | config | MRR | hit@1 | hit@3 | hit@5 | hit@10 | parse (s) |
|---|---|---|---|---|---|---|---|---|
| click | 11 | naive-window-rag | 0.156 | 0 | 2 | 3 | 5 | 0.6 |
| click | 11 | carto-chunks | 0.340 | 2 | 4 | 6 | 9 | 0.6 |
| click | 11 | carto-chunks+graph | 0.347 | 2 | 4 | 6 | 9 | 0.6 |
| flask | 12 | naive-window-rag | 0.280 | 1 | 4 | 6 | 8 | 0.1 |
| flask | 12 | carto-chunks | 0.522 | 2 | 11 | 11 | 12 | 0.1 |
| flask | 12 | carto-chunks+graph | 0.522 | 2 | 11 | 11 | 12 | 0.1 |
| django-rest-framework | 12 | naive-window-rag | 0.101 | 0 | 2 | 3 | 3 | 1.2 |
| django-rest-framework | 12 | carto-chunks | 0.294 | 2 | 5 | 6 | 6 | 1.2 |
| django-rest-framework | 12 | carto-chunks+graph | 0.294 | 2 | 5 | 6 | 6 | 1.2 |

| total (35 questions) | config | MRR | hit@1 | hit@3 | hit@5 | hit@10 |
|---|---|---|---|---|---|---|
| | naive-window-rag | 0.179 | 3% | 23% | 34% | 46% |
| | carto-chunks | **0.387** | **17%** | **57%** | **66%** | **77%** |
| | carto-chunks+graph | **0.389** | **17%** | **57%** | **66%** | **77%** |

## Reading the numbers

1. **Symbol-boundary chunking is the big win: 2.2× MRR (0.179 → 0.387) and nearly 2× hit@5 (34% → 66%)** over fixed-window RAG, with identical embeddings. Aligning retrieval units with function boundaries means the exact answer can *be* a chunk instead of being split across two windows.
2. **The largest gains are on the most framework-magic repo.** On django-rest-framework (heavy base-class dispatch, mixins, dynamic registration) naive RAG manages only 10% MRR — it retrieves generic windows that mention the topic. Symbol chunking more than doubles that.
3. **Honest finding on graph expansion:** expansion does not improve *retrieval ranking*, because it appends neighbors *after* the direct matches — by construction it can only add context, not reorder. Its value is downstream: those expanded chunks (marked "via call-graph expansion" in sources) are what let the model answer *"who calls this?"* and *"what breaks if I change it?"* follow-ups without another retrieval round. A better design would re-rank the merged pool; that's future work.
4. **3% hit@1 for naive RAG means: in a third of cases the first window you see is wrong.** For a new developer that's worse than grep — it teaches the wrong architecture with confidence.

## Limitations

- **Local hash embeddings** (256-dim bucketed TF) are weak; real embedding models will raise all numbers. The *relative* comparison is the point: same embedder, different chunking.
- **35 questions** authored by the tool's author — selection bias is real. The harness and question sets are checked in (`scripts/benchmark.ts`, `scripts/questions/`) so anyone can add questions or rerun on other repos.
- **Gold = single symbol.** Some questions legitimately have multiple valid answers; gold was chosen as the canonical one a maintainer would point to first.
- **Static resolution is incomplete** (~26–46% of call sites on these repos resolve), so the call-graph context attached to chunks is partially missing. Runtime tracing would improve it.

## Reproduce

```bash
git clone https://github.com/zerocopies/codebase-cartographer
cd codebase-cartographer && npm ci && npm run build
for r in pallets/click pallets/flask encode/django-rest-framework; do
  git clone --depth 1 https://github.com/$r /tmp/bm_$(basename $r | tr '-' '_')
done
npx tsx scripts/benchmark.ts
```

Flask is analyzed at `/tmp/bm_flask/src` (its package lives under `src/`).
