# Why RAG fails on large codebases (and what fixes it)

*Draft launch post — target: Hacker News / dev.to / Lobsters. All numbers reproducible from `scripts/benchmark.ts` in this repo.*

---

Every "AI codebase assistant" demo goes the same way: embed the code, chunk it,
retrieve, answer. It works beautifully on the demo repo. Then you point it at a
real 500k-line monolith and it starts confidently explaining an architecture
that doesn't exist.

We built [Cartographer](https://github.com/zerocopies/codebase-cartographer), a
CLI that maps legacy Python codebases, and needed its Q&A to actually work on
unfamiliar code. So we measured the thing everyone assumes: **does
fixed-window RAG retrieve the right code?** Then we changed one variable at a
time and measured again.

## The experiment

Three repositories with different personalities — click (CLI framework,
decorator-heavy), flask (web framework, sansio split), django-rest-framework
(class dispatch, mixins, dynamic registration). 35 "where does X happen?"
questions with one gold answer each: the specific function a maintainer would
point a new developer to. Example:

> *"how does an incoming request get dispatched to the view function?"*
> gold: `Flask.full_dispatch_request` (flask/app.py)

Three retrieval configs, all using the **same embedding function**, so the
comparison isolates structure, not model quality:

1. **naive-window-rag** — the thing everyone ships: 60-line windows, cosine similarity
2. **carto-chunks** — chunks aligned to symbol boundaries (one chunk = one function/class, plus its docstring, callers, callees, and blast-radius role)
3. **carto-chunks+graph** — same, plus the top matches pull in their callers and callees

## Results (35 questions)

| config | MRR | hit@5 |
|---|---|---|
| naive-window-rag | 0.179 | 34% |
| carto-chunks | **0.387** | **66%** |
| carto-chunks+graph | 0.389 | 66% |

Three things worth your attention:

**Symbol boundaries are the whole ballgame.** A 2.2× MRR improvement from
chunking alone. When your retrieval unit *is* a function, the exact answer can
be the chunk. When your unit is lines 340–400, the answer is usually torn in
half at line 387.

**Framework magic kills naive RAG.** The worst repo for naive RAG was
django-rest-framework: 10% MRR, zero first-place hits out of 12 questions. DRF
is where the answer is *never in the file that mentions the topic* — it's in a
base class three levels up, reached through `dispatch()`. Text similarity
retrieves windows that *talk about* permissions; it does not retrieve
`check_permissions()`.

**Our graph expansion didn't help ranking — and that's the interesting part.**
Expansion appends neighbors after the direct matches, so by construction it
can't reorder the gold upward. What it does change is the *model's* ability to
answer the follow-up: "and who calls that?" without another retrieval round.
Retrieval metrics measure finding the answer; expansion measures understanding
it. We're now re-ranking the merged pool so both improve.

## The 3% line

Naive RAG's hit@1 was 3%. Read that as: for 97% of navigation questions, the
first thing the assistant shows you is not the answer. For a developer on
week one of a new job, that's worse than grep — grep doesn't sound confident
while showing you the wrong file.

The uncomfortable takeaway: most "AI codebase assistants" are retrieving 60-line
windows and summarizing them. The fix isn't a bigger model. It's making the
retrieval unit match the mental unit of the code — and then wiring the call
graph into the context so structure comes along for free.

## Try it

```
npm install -g codebase-cartographer
carto stats /path/to/repo     # entry points, load-bearing code, dead code
carto ask  "where do we validate JWTs?"   # grounded, file:line citations
```

Benchmark harness and question sets are checked in — add your own questions and
try to make us look wrong: `scripts/benchmark.ts`.

*Cartographer is open source under MIT. Sprint 3 (runtime-trace resolution and
multi-language support) is in progress — contributions welcome.*
