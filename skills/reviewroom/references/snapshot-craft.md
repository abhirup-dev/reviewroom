# Snapshot craft

A **snapshot view** gives the reviewer an at-a-glance picture of the whole change before they read
code. Place it on **slide 1 of the walkthrough** (first step of the opening chapter) in `step.text`
(not chapter `lead`), omitting `ref` so the diagram owns the solo canvas. You do not need to repeat
it in the narrow report Summary.

## Layout (pick one)

Choose one of these four layouts instead of improvising an awkward or thin full-width ribbon:

1. **One square-ish diagram** (~1:1 to 4:3, within ~70% width) — compact `stateDiagram-v2`,
   `sequenceDiagram`, `erDiagram`, or balanced `flowchart`. To place the caption beside a square
   diagram (left or right) instead of above/below, wrap `<p>` and `<rr-mermaid>` in
   `<div class="rr-snapshot-aside">` in the order you want them laid out.
2. **One wide diagram** (within ~70% width, ~4–6 hops) — a clean end-to-end flow that fits without
   shrinking.
3. **Stacked pair** (top & bottom, both within ~70% width) — two complementary `<rr-mermaid>`
   diagrams when a flow exceeds ~6 hops or splits into two concerns (e.g. init/setup on top,
   runtime or error path below).
4. **Side-by-side split** (40/60, full width) — wrap two `<div>`s inside
   `<div class="rr-snapshot-split">` (left: compact schema, lifecycle, or vertical summary; right:
   main flow or sequence diagram). Each `<div>` holds one `<rr-mermaid>` and its optional caption.

## Format & routing

- **Match the diagram to the diff:**
  - Handshakes, retries, locks, or multi-party RPCs → `sequenceDiagram`
  - Tables, foreign keys, or schema migrations → `erDiagram` (optionally paired with a write path)
  - Lifecycles, leases, or status transitions → `stateDiagram-v2`
  - Architecture, data flow, or package boundaries → `flowchart` with `subgraph`s (or `swimlane`)
- **Show the real shape:** entry points, boundaries, primary path, and key exclusion (`--x`),
  fallback, or error branches — not a 3–4 box stub.
- **Keep routing clean:** minimize crossing arrows, long arrows beside long edge text, and wordy
  labels. If a horizontal layout causes wide eye travel, switch to a compact vertical `flowchart TD`
  or split into two diagrams.
- **Captions:** optional, max 25–30 words per diagram.

## Colour, edges & shapes

- **Restrained colour:** keep most nodes neutral; use **1–2 semantic accents** (max 3–4). In
  monochrome diagrams (e.g. `sequenceDiagram`), highlight the critical path with subtle cues such as
  `rect` bands (green for allowed/approved, red for blocked/rejected).
- **Node classes** (theme-safe in light & dark):
  - Diff (`class="rr-diagram-delta"`): `:::added` (green), `:::changed` (neutral ink), `:::removed`
    (dashed red) — state `new` / `changed` / `removed` in labels too.
  - Roles: `:::external` (blue), `:::store` (amber), `:::contract` (purple), `:::layer` (teal),
    `:::risk` (red), plus muted `subgraph` fills for boundaries.
- **Edges & shapes (optional hints):** `==>` primary path, `-.->` async/retry/fallback, `<-->`
  bidirectional, `--x` blocked/excluded. Mermaid 12.1 shapes (`@{ shape: … }` or classic syntax):
  `stadium`/`flag` (entry), `cyl`/`lin-cyl` (DB), `h-cyl` (queue), `cloud` (external), `hex`/`doc`
  (config/contract), `diam` (decision), `procs` (workers). Link code-backed nodes via `click` to
  `rr:sym/` or `rr:code/`.
