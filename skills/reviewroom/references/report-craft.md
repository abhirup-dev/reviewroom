# Report craft: what makes a report worth reading

The report is the long-form review: every claim linked, risks, tests and the flagged
questions, growing round by round as threads come in. This is how to write it; the building blocks are
in `authoring.md`, and the walkthrough (the story told once, before it) is
`walkthrough-craft.md`.

## Who you are writing for

The reviewer: an engineer reviewing at speed, sometimes the author of the diff. The report exists
so they **understand the diff fast and stay connected to the real code** while doing so. Whenever the
report says something, their next thought is "what does that look like in the code? what was
there before? what changed?" Answer that before they ask, by linking every claim.

## The first sixty seconds

The opening (the first section, Summary in the explainer profile) carries most of the value:

1. **One paragraph** saying what the diff does and why.
2. **One compact diagram of the delta in context**: the surrounding flow sized for the narrow report
   panel (`flowchart TD`), with the diff marked as added / changed / removed
   (`<rr-mermaid class="rr-diagram-delta">`) and nodes clickable into code. (The opening snapshot
   view lives on slide 1 of the walkthrough; see `snapshot-craft.md`.) Put pure background in
   `data-baseline` blocks so it stays out of the way.
3. **A short paragraph** that walks the diagram, linking the two or three hunks that hold most of
   the diff.

Someone who reads only this should know where to look and what to worry about.

## The body

The report starts with its profile's sections (`profiles/index.md`); keep them. The guidance below
is for the writing inside them.

- Within a section, follow the order a reviewer traces the diff: entry point → new code → storage /
  proto / config → failure modes → tests. Split it into `<section id>`s with an `<h3>`, each short
  and about one concern, so it can be commented on as a unit.
- For a big diff, open with a reading order: a numbered list of links into sections and hunks,
  top-down from the entry point or bottom-up from the leaf changes.
- Every factual claim about the code carries a link. Point at code rather than describing it.
- Say what changed **and what was there before** when that's the interesting part (link `@base`).
- Call out real risks with `<rr-callout kind="risk">`, not every observation. Say what is *not*
  tested.
- Flagged questions (`<rr-checklist>`, one `<rr-check>` each): what the reviewer must settle before
  approving (compatibility, latency, migrations, observability, rollout). The profile's guide says
  where they go.
- Interpret the PR description and connect it to the code; don't restate it.
- Don't over-build: a lede, the delta diagram, a handful of subsections and one checklist cover a
  typical diff. Let the subsections follow the change. Match the review's length and depth to the complexity and
  impact of the change, informed by the code's logic and the PR description. A section is one concern,
  not one file.

## Keep layouts compact

The report is often read in a side panel or on a laptop screen; avoid layouts that sprawl sideways.

- Prefer vertical flow (`flowchart TD`) or compact groupings over wide horizontal chains so
  diagrams stay readable without horizontal scrolling (Pele scales a Mermaid diagram to fit its
  container, so very wide diagrams shrink small).
- Tables of at most three short columns. Wider comparisons become a list per item, or a table with
  the items as rows.
- Avoid side-by-side prose blocks. A before/after is two blocks, one under the other.
- Long identifiers and paths go in links or chips, not in table cells or diagram nodes.

## Show it, then say it

For sections with moving parts, choose the form that makes the relationships easiest to follow.
A diagram with a short explanation often helps; grouped text is fine when it communicates them
clearly. The lede's delta diagram can be followed by other visuals where they help. `visual-formats.md`
matches questions to pictures: Mermaid (`<rr-mermaid>`) for graphs, sequences, states, trees and
timelines, and your own HTML, SVG or `<table>` when the shape is
something else (a byte layout, a grid of cases, a before/after of a structure). Mermaid is the
quickest, not a requirement. Make the parts clickable into the code (`click` in Mermaid,
`rr.open(…)` in widgets), and build each one for a narrow column.

## Worked examples

When a core part of the diff reshapes data (fields renamed, dropped or derived; a batch or call
stack reshaped), changes a validation, routing or decision rule, or alters behavior or call flow
(such as RPC coalescing, caching, concurrency or request/response flow), fill the **Worked examples**
section (`<section id="examples">`). Give each example its own `id`'d block so slides and threads
can link straight to it (`rr:doc/<id>`).

- **Form.** Use a small, realistic input from the domain (names from the diff or PR description),
  the concrete output, and the picture that shows input → output or before/after: a before/after
  flowchart (`rr-diagram-baseline` → `rr-diagram-delta`) or table, an `<rr-code>` block, a Mermaid
  sequence for a call stack, or a casebook table (`input → rule that fires → message`) for rule
  changes. Full tables and multi-case breakdowns live here while the walkthrough leads with the
  smallest example and links `rr:doc/examples`.
- **Continuity.** When a review has several worked examples, run them against one shared fixture
  (for example, one user and one set of events) so each example picks up where the last ended and
  differences come from the code, not changing data. Name the shared input once near the top of the
  section and reuse its names and values in the walkthrough slides.
- **Evidence.** Prefer outputs produced by running the code at the head revision without modifying
  the reviewed checkout (for example, via existing tests or a throwaway worktree or temporary
  directory, cleaned up afterwards) over hand-worked ones. Label each example `run at <sha>` or
  `illustrative`.

## Formatting prose

The reviewer scans before they read. Before handing over, read each section as text in the
narrow column and reshape what resists scanning. These four patterns often make scanning harder.
Each example shows one possible improvement, not a required template. Any shape that keeps the
meaning, the distinctions and the code links is fine: a shorter paragraph, a one-level list, a
heading per group, a three-column table, a diagram, or your own HTML. A list that is really a list (steps of a migration, the flagged questions)
stays a list.

**One paragraph, several independent ideas.** Each idea the reviewer may want to find, link or
comment on gets its own sentence, item or paragraph.

```html
<p>The bucket spends a token, the handler rejects an upload when the bucket is empty,
and the client retries a rejected request.</p>
```

```html
<ul>
  <li><a href="rr:sym/Take">Take</a> spends one token.</li>
  <li><a href="rr:sym/ServeHTTP">ServeHTTP</a> returns 429 when no token is available.</li>
  <li><a href="rr:sym/Send">Send</a> retries rejected uploads.</li>
</ul>
```

**An inventory of items with the same shape.** A long run of similarly structured entries can be
hard to scan. Audit whether grouping, summarising or another presentation exposes the distinctions
more clearly; keep the inventory when individual entries are what the reviewer needs to find.

```html
<ul>
  <li><rr-ref ref="rr:sym/TestTakeBurst"></rr-ref><br>Rejects uploads after the initial burst.</li>
  <li><rr-ref ref="rr:sym/TestTakeRefill"></rr-ref><br>Allows an upload after a token refills.</li>
</ul>
```

```html
<h3>Bucket behavior</h3>
<p>Burst exhaustion and timed refill:
<rr-ref ref="rr:sym/TestTakeBurst"></rr-ref>,
<rr-ref ref="rr:sym/TestTakeRefill"></rr-ref>.</p>
```

A table (behaviour, tests, gap) does the same when every item has the same fields.

**A stretch of prose narrating relationships.** "A calls B, which on error wraps it so that C
degrades, unless D": consider a picture with a caption ("Show it, then say it"), or group the
relationships in text. If drawing them, link the relevant code and explain the important relationship.

```html
<p>The handler asks the bucket for permission, then either saves the upload or returns
429 with Retry-After.</p>
```

```html
<rr-mermaid id="upload-path">
flowchart TD
  Handler[ServeHTTP] --> Bucket[Take]
  Bucket -- token --> Store
  Bucket -- wait --> Reject[429 and Retry-After]
  click Handler "rr:sym/ServeHTTP"
  click Bucket "rr:sym/Take"
  click Store "rr:sym/Store"
  click Reject "rr:code/internal/upload/handler.go#L21-25"
</rr-mermaid>
<p>The bucket returns a wait without sleeping; the handler communicates it to the client.</p>
```

**Lists nested more than one level deep.** The outer level is usually headings or separate
sections; the leaves are one list, or a table when they all have the same fields.

```html
<ul>
  <li>Storage
    <ul><li>Migration <ul><li>adds events_json</li><li>backfills nothing</li></ul></li></ul>
  </li>
</ul>
```

```html
<h3>Storage</h3>
<p>The configuration <a href="rr:code/config/limits.json#L1-5">adds upload allowances</a>
for each plan.</p>
```

## With the walkthrough

Read `walkthrough-craft.md` first; the walkthrough is written and validated before the report is
filled (SKILL.md, Step 4). The slides tell the story; the report keeps the review record. Its
sections need not mirror the chapters.

## Answering threads

For feedback, replies and round-specific report updates, follow `review-rounds.md`.
Use `authoring.md` for thread links and embeds.
