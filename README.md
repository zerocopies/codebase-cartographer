# Cartographer (carto)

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

## Install

```bash
npm install -g codebase-cartographer
```

## Usage

```bash
carto ingest path/to/repo   # parse + build call graph + cache to .carto/
carto stats path/to/repo    # summary: classification, hubs, dead code, entry points
carto map   path/to/repo    # module-level dependency summary
carto ask   "question"      # grounded Q&A (Sprint 2)
```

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

Sprint 1 (this release): analysis engine + CLI.
Sprint 2: `carto ask` — call-graph-grounded Q&A with file:line citations.

## License

MIT
