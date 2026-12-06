# Cartographer (carto)

[![CI](https://github.com/zerocopies/codebase-cartographer/actions/workflows/ci.yml/badge.svg)](https://github.com/zerocopies/codebase-cartographer/actions/workflows/ci.yml)

Map a legacy Python codebase so a new developer understands it in days, not weeks.

`carto` parses every Python file in a repository, builds a static call graph, and
classifies every function and class by its **blast radius** — so you know what is
load-bearing, where to start reading, and what is probably dead code.

## Why

Joining a team with a 500k-line monolith means weeks of reverse-engineering.
Existing tools give you grep and ctags. Cartographer gives you structure:

- **Entry points** — where execution actually starts (main blocks, HTTP routes, tasks)
- **Load-bearing code** — high blast radius: many callers, reached from many entry points
- **Dead-code suspects** — never called, not exported, not a test
- **Top hubs** — the functions everything else depends on
- **Module dependency map** — which files call which
- **Interactive dashboard** — `carto report` renders the whole analysis as one shareable HTML file

## Install

```bash
npm install -g @prubbs88/codebase-cartographer
```

## Usage

```bash
carto ingest path/to/repo   # parse + build call graph + cache to .carto/
carto stats path/to/repo    # summary: classification, hubs, dead code, entry points
carto map   path/to/repo    # module-level dependency summary
carto ask   "question"      # grounded Q&A with file:line citations
carto report path/to/repo   # interactive HTML dashboard (.carto/report.html)
```

## Interactive dashboard (`carto report`)

Generates a **single self-contained HTML file** — no server, no CDN, no
external assets — that you can open in any browser, commit to the repo, or
share with your team:

- stat cards (modules, symbols, call sites, resolution rate)
- **module map**: fan-in vs fan-out scatter — hubs, orchestrators, and balanced modules at a glance; click a bubble to filter symbols
- searchable symbol table with classification badges and blast-radius numbers

## Grounded Q&A (`carto ask`)

Run from inside the target repository (or pass the path as your cwd):

```bash
cd path/to/repo
carto ask "where do we validate JWTs?"
```

Every answer is grounded in retrieved code chunks and must cite `file:line`.
Retrieval is **call-graph aware**: besides the top-matching functions, the
prompt includes their callers and callees (`[via call-graph expansion]` in
source lists), so answers reflect call structure, not just text similarity.

Without configuration, `carto ask` runs fully offline and prints the retrieved
code context instead of a model answer. To get model answers, set:

```bash
export CARTO_API_KEY=...            # required (Mistral API key)
export CARTO_API_BASE=...           # optional, default https://api.mistral.ai/v1
export CARTO_MODEL=...              # optional, default mistral-small-latest
export CARTO_EMBED_MODEL=...        # optional, default mistral-embed
```

Flags: `--top <k>` (context chunks, default 6), `--no-llm` (context only).

Example output:

```
Cartographer — /srv/legacy-app

  87 modules · 1204 functions/classes · 3421 call sites
  Call resolution: 78.4%

  entry-points        12
  load-bearing        96
  core                402
  peripheral          538
  dead-code suspects  156

  Top hubs (most depended-on):
    utils/http.py:41  request  (63 inbound calls)
  ...
```

## How it works

1. **Parse** — tree-sitter-python AST extraction: functions, methods, classes, imports, calls, decorators, docstrings.
2. **Resolve** — call sites are resolved to definitions using: same-file scope → from-imports → module attribute access → `self`/`cls` methods → classmethod-style calls. Unresolved calls become typed external nodes rather than noise.
3. **Rank** — direct inbound calls + transitive reachability from entry points produce a blast-radius score; the top decile is flagged `load-bearing`.
4. **Classify** — zero-inbound, undecorated, non-test functions become `dead-code-suspect`.

## Status

- Sprint 1: analysis engine + CLI (`ingest` / `stats` / `map`)
- Sprint 2: `carto ask` — call-graph-grounded Q&A with file:line citations
- Sprint 2.5: `carto report` — self-contained HTML dashboard; benchmark harness vs naive RAG (`docs/benchmark.md`)

## License

MIT
