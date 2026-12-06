# Show HN — live playbook

**Status:** the post is already live as a link post at
https://news.ycombinator.com/item?id=50786024 (submitted Sun, no "Show HN:" prefix,
no text field — URL only). This doc is the fix-it-and-engage sequence.

---

## Step 1 — Fix the title (do this first, the edit link expires)

Open the item page, click **edit** next to the title (visible to you while logged
in, usually disappears after a couple of hours or once comments land), and set:

```
Show HN: Cartographer – call graphs, blast radius, grounded Q&A for Python
```

(74 characters — HN rejects titles over 80, which is what truncated the first
attempt.)

The `Show HN:` prefix is how HN tags the story (`show_hn`), how moderators treat it,
and how search surfaces it. The current title also lost its spaces
(`codebase(call graph,blast radius`), which reads as spammy on the front page.

If the edit link is already gone: don't resubmit yet. Post the first comment below,
and if the post hasn't caught by Monday evening, resubmit Tuesday 8–10am ET with the
correct title (HN norms allow reposting a story that got no traction).

## Step 2 — Post the intro as the first comment (immediately)

The submission has no text field, so visitors land on the repo cold. Paste this as
your first comment on the item:

```
I kept joining teams where the only person who understood the 500k-line monolith was one person — and they were interviewing elsewhere. Existing tools give you grep and ctags. Cartographer gives you a map.

It's a CLI that parses a Python repo into a static call graph and classifies every function and class by blast radius:

- carto stats — entry points, load-bearing code, dead-code suspects, top hubs
- carto map — module dependency summary
- carto ask "where do we validate JWTs?" — Q&A grounded in the call graph, every answer cites file:line
- carto report — self-contained HTML dashboard (fan-in/fan-out map, searchable symbols)

carto ask is not generic RAG: chunks are aligned to symbol boundaries and carry their callers/callees from the call graph, so answers explain call structure rather than summarizing keyword-matching windows.

I benchmarked retrieval directly — does fixed-window RAG actually find the right code? — on click, flask, and django-rest-framework, 35 questions with verified gold answers, same embedding function across all configs:

- naive 60-line-window RAG: MRR 0.179, hit@5 34%, hit@1 3%
- symbol-boundary chunks: MRR 0.387 (2.2x), hit@5 66%

Framework-magic code is where naive RAG dies hardest: on DRF it managed 10% MRR — it retrieves windows talking about permissions, not check_permissions(). Full methodology, reproducible harness, and an honest negative result (graph expansion helps the model's context, not retrieval ranking): https://github.com/zerocopies/codebase-cartographer/blob/main/docs/benchmark.md

Stack: TypeScript + tree-sitter, MIT, works offline with zero config (carto ask falls back to context-only mode without an API key; set CARTO_API_KEY for a Mistral/OpenAI-compatible endpoint for full answers).

It's early — static resolution is ~26–46% of call sites on these repos, and the dead-code list is labeled "suspects" for a reason. What would make this useful to you on your codebase? TypeScript/JS support is next on the roadmap.
```

## Step 3 — Prepared replies

**Objection 1: "The benchmark questions were written by the author."**

> True — I wrote them, so treat the absolute numbers with suspicion and the
> comparison as directional. The harness is checked in
> (scripts/benchmark.ts + scripts/questions/*.json), gold answers are verified
> against the parsed symbol table rather than my opinion, and the same embedding
> function runs in both configs. PRs adding questions to any public repo are very
> welcome — that's the fastest way to falsify the result.

**Objection 2: "Static analysis can't resolve dynamic Python."**

> Agreed, and I put the number in the post before anyone had to dig for it: 26–46%
> of call sites resolve statically on these repos depending on how much
> framework magic they use. That's exactly why the resolution rate is printed
> prominently in carto stats — I want you to know what you're not seeing. The
> unresolved calls still produce edges with callee names, so ask's retrieval can
> use them. Runtime tracing to close the gap is on the roadmap.

**Objection 3: "So it's grep + GPT?"**

> The retrieval benchmark is the direct answer: identical embedder, identical
> questions, the only variable is fixed 60-line windows vs symbol-boundary chunks
> with call-graph context — MRR 0.179 vs 0.387, and on DRF specifically 10% vs
> much higher because framework-magic code never discusses itself in prose near
> the definition. Grep is a great tool; this is a different index over the same
> files. And carto works with zero API key (context-only mode), so you can
> separate the graph from the LLM.

**General engagement rules**

- Reply to every substantive comment within the first 2–3 hours; that window
  decides whether a Show HN lives.
- Concede real limitations immediately and specifically ("you're right, X fails
  because Y; it's issue-worthy"). Defensiveness kills Show HN threads.
- If someone reports a bug on their repo, ask for the repo link and fix it in a
  same-day patch release (bump to 0.1.1, push a tag — the release workflow does
  the rest).
- Don't mention votes; don't cross-post the article link into the thread — save
  the article for after the thread cools.

## Step 4 — If it doesn't catch

- Give it until Monday evening. A Sunday post that collects no votes is not a
  failure of the product; HN traffic bottoms out on weekends.
- Resubmit Tuesday–Thursday 8–10am ET with the corrected title. Use the same
  account, mention "previously submitted" nowhere — a no-traction resubmit is
  routine.
- The article (docs/launch/article.md) goes out after the HN thread has cooled,
  not simultaneously.
