# Why RAG fails on large codebases (and the 2.2× fix we measured)

*Full article for dev.to / personal blog. Cross-link the repo and the Show HN post.*

---

Every "AI codebase assistant" demo goes the same way: chunk the code, embed it,
retrieve, answer. It works beautifully on the demo repo — the one the tool was
built on. Then you point it at a real 500k-line monolith and it starts
confidently explaining an architecture that doesn't exist.

I hit this while building [Cartographer](https://github.com/zerocopies/codebase-cartographer),
a CLI that maps legacy Python codebases so new developers understand them in
days instead of weeks. Its Q&A needed to actually work on unfamiliar code. So
instead of assuming, we measured the thing everyone takes for granted:

**Does fixed-window RAG retrieve the *right code* when a developer asks "where
does X happen in this codebase?"**

The short answer: no — and a two-line change to how you chunk more than
doubles it.

## The experiment

Three repositories with different personalities:

| repo | style | why it's hard |
|---|---|---|
| [click](https://github.com/pallets/click) | CLI framework | decorator-heavy, dynamic dispatch |
| [flask](https://github.com/pallets/flask) | web framework | sansio split, context layers |
| [django-rest-framework](https://github.com/encode/django-rest-framework) | API framework | base-class dispatch, mixins, dynamic registration |

35 questions — 11–12 per repo — each with one **gold answer**: the specific
function a maintainer would point a new developer to. For example:

> *"how does an incoming request get dispatched to the view function?"*
> → gold: `Flask.full_dispatch_request` (flask/app.py:1023)

The harness fails loudly if a gold symbol isn't in the parsed symbol table, so
the question set can't silently rot. It's checked in — add your own questions
and try to make the results look wrong.

Three retrieval configs, all using the **same embedding function** (an offline
256-dim hash vectorizer), so the comparison isolates *structure*, not model
quality:

1. **naive-window-rag** — what everyone ships: 60-line windows, 10-line overlap, cosine similarity
2. **carto-chunks** — chunks aligned to symbol boundaries: one chunk = one function/class, plus its docstring, its callers, its callees, and its blast-radius role
3. **carto-chunks+graph** — same, plus the top matches pull in their callers and callees as extra context

## Results

| config | MRR | hit@1 | hit@5 | hit@10 |
|---|---|---|---|---|
| naive-window-rag | 0.179 | 3% | 34% | 46% |
| carto-chunks | **0.387** | **17%** | **66%** | **77%** |
| carto-chunks+graph | 0.389 | 17% | 66% | 77% |

### Finding 1: symbol boundaries are the whole ballgame

A **2.2× MRR improvement from chunking alone**. The mechanism is almost
embarrassingly simple: when your retrieval unit *is* a function, the exact
answer can *be* a chunk. When your unit is lines 340–400, the answer is
usually torn in half at line 387 — and neither half wins the similarity race.

The extra context attached to each chunk is not decoration, either. The chunk
for `full_dispatch_request` literally says *"called by: `wsgi_app`
(app.py:1627)"* and *"calls: `request_started.send`, `dispatch_request`,
`handle_user_exception`"*. A question like "how does a request become a
response?" can match on call structure, not just vocabulary.

### Finding 2: framework magic kills naive RAG hardest

The worst repo for naive RAG was django-rest-framework: **10% MRR, zero
first-place hits in 12 questions**. DRF is where the answer is never in the
file that mentions the topic — it's in a base class three levels up, reached
through `dispatch()`. Text similarity retrieves windows that *talk about*
permissions; it does not retrieve `check_permissions()`.

This is the uncomfortable part: enterprise monoliths are *mostly* framework
magic. The more "senior" the codebase, the worse the default approach performs.

### Finding 3: our call-graph expansion didn't help ranking — and that's fine

We expected the graph expansion to lift retrieval metrics. It didn't, and the
reason is structural: expansion appends neighbors *after* the direct matches,
so it can't reorder the gold answer upward. What it changes is downstream —
when the model answers "who calls this?" or "what breaks if I change it?",
the caller/callee context is already in the prompt, no second retrieval round
needed.

We're calling this out because *not* finding an effect is information. The
follow-up (re-ranking the merged pool instead of appending) is on the roadmap.

### The 3% line

Naive RAG's hit@1 was 3%. Read that as: for 97% of navigation questions, the
first thing the assistant shows you is not the answer. For a developer in week
one at a new job, that's worse than grep — grep doesn't sound confident while
showing you the wrong file.

## What Cartographer actually does

```bash
npm install -g @zerocopies/codebase-cartographer

carto stats /path/to/repo    # entry points, load-bearing code, dead-code suspects, top hubs
carto ask  "where do we validate JWTs?"   # grounded Q&A, file:line citations
carto report /path/to/repo   # self-contained HTML dashboard — no server, no CDN
```

`carto ask` runs offline with zero config (it shows the retrieved code with
citations instead of a model answer); set `CARTO_API_KEY` and it answers
through any Mistral/OpenAI-compatible endpoint. Every answer must cite
`file:line` and must say so explicitly when the context doesn't contain the
answer.

The benchmark is fully reproducible:

```bash
git clone https://github.com/zerocopies/codebase-cartographer && cd codebase-cartographer
npm ci && npm run build
# clone click / flask / drf (instructions in docs/benchmark.md)
npx tsx scripts/benchmark.ts
```

## Limitations, stated plainly

- **35 author-authored questions.** Selection bias is real. The harness and question sets are checked in; the useful response is to add questions, not to trust me.
- **Weak local embeddings by design** — the point is the relative comparison. Real embedding models will raise every number; they will not change the chunking story.
- **Static resolution on dynamic Python is incomplete** (~26–46% of call sites resolve on these repos). Dead-code results are labeled "suspects" for a reason.
- **One gold answer per question** — some questions legitimately have multiple valid answers.

## The takeaway

If you're building anything that answers questions about code, the highest-leverage
change you can make is not a better model. It's making your retrieval unit match
the mental unit of the code — the function — and wiring the call graph into the
context so structure arrives for free.

Repo: https://github.com/zerocopies/codebase-cartographer (MIT, TypeScript + tree-sitter)

*Next on the roadmap: TypeScript/JavaScript support and runtime-trace-assisted
resolution. If you try `carto` on your codebase, the benchmark harness wants
your questions.*
