# Show HN — submission package

**Title** (submit as link post to https://github.com/zerocopies/codebase-cartographer):

```
Show HN: Cartographer – Map a legacy Python codebase (call graph, blast radius, grounded Q&A)
```

**Text** (paste into the "text" field — HN shows this under the link):

---

I kept joining teams where the only person who understood the 500k-line monolith was
one person — and they were interviewing elsewhere. Existing tools give you grep and
ctags. Cartographer gives you a map.

It's a CLI that parses a Python repo into a static call graph and classifies every
function and class by blast radius:

- `carto stats` — entry points, load-bearing code, dead-code suspects, top hubs
- `carto map` — module dependency summary
- `carto ask "where do we validate JWTs?"` — Q&A grounded in the call graph, every answer cites file:line
- `carto report` — generates a single self-contained HTML dashboard (fan-in/fan-out map, searchable symbols)

`carto ask` is not generic RAG: chunks are aligned to symbol boundaries and carry
their callers/callees from the call graph, so answers explain call structure rather
than summarizing keyword-matching windows.

I benchmarked the retrieval question directly — does fixed-window RAG actually find
the right code? — on click, flask, and django-rest-framework, 35 questions with
verified gold answers, same embedding function across all configs:

- naive 60-line-window RAG: MRR 0.179, hit@5 34%, hit@1 3%
- symbol-boundary chunks: MRR 0.387 (2.2x), hit@5 66%

Framework-magic code is where naive RAG dies hardest: on DRF it managed 10% MRR —
it retrieves windows *talking about* permissions, not `check_permissions()`.
Full methodology, reproducible harness, and an honest negative result (graph
expansion helps the model's context, not retrieval ranking) in the repo:
https://github.com/zerocopies/codebase-cartographer/blob/main/docs/benchmark.md

Stack: TypeScript + tree-sitter, MIT, works offline with zero config (`carto ask`
falls back to context-only mode without an API key; set CARTO_API_KEY for a
Mistral/OpenAI-compatible endpoint for full answers).

It's early — static resolution is ~26–46% of call sites on these repos, and the
dead-code list is labeled "suspects" for a reason. What would make this useful to
you on your codebase? TypeScript/JS support is next on the roadmap.

---

**Posting notes:**
- Best window: Tuesday–Thursday, 8–10am US Eastern (weekday HN traffic peak)
- The benchmark is your defense against "so it's just grep + GPT?" — it's linked in the third text paragraph
- Expect the top objection to be author-authored questions; the answer is that the harness is checked in and anyone can add questions — say that in your first reply
- Second likely objection: "static analysis can't resolve dynamic Python" — agree, cite the 26–46% number yourself before someone digs it out of the README, and mention runtime tracing is on the roadmap
