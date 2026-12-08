# Pictures for a report: which one, and in what

A report needs pictures (see "Show it, then say it" in `report-craft.md`). This file is the menu:
first the question the picture answers, then the smallest shape that answers it. Choose only the
formats that help explain the change; this catalog is a menu, not a checklist. Replace every
illustrative label with a name from the diff, and give each node a link to its code.

## Two ways to draw

| Draw it as | When | Lights up in a walkthrough |
|---|---|---|
| `<rr-mermaid>` (Mermaid, rendered by Pele) | Anything with nodes and edges: flows, sequences, states, trees, contracts, timelines. Fast to write, themed, clickable | yes, by node label, where the boxes have labels: flowchart, state, class, sequence, treeView, architecture. Not timeline or gitGraph |
| Your own HTML, SVG or `<table>` | A shape Mermaid has none for: a byte layout, a grid of cases, a before/after of a data structure, a latency budget, a tiny widget the reviewer can poke | no (embed it with `rr:doc/`) |

Prefer Mermaid. A table is a picture when the shape of the data is the point.
Boxes with no edges between them (only invisible `~~~` links) are a list: write a list or a table.
Don't force code, diffs or UI layouts into diagram labels: show the code with `<rr-code ref>`, the
diff in the pane, the UI as HTML.

## Which picture for which question

Adapted from HumanLayer's "Show Me" formats (their families: logic, calls, components, files,
interactions, data flow, states, diffs, blocks, signatures, HTML), reduced to what a reviewer asks.

| The reviewer wants to know | Draw | Mermaid |
|---|---|---|
| Who sends what, and in what order? | sequence | `sequenceDiagram` |
| Which states and transitions are allowed, and how does it recover? | state machine | `stateDiagram-v2` |
| How does data cross a boundary, and what transforms it? | data flow | `flowchart LR` with the boundary as a `subgraph` |
| What does this do to a real input? | worked example (before/after, casebook, call trace) | before/after flowchart (`rr-diagram-baseline` → `rr-diagram-delta`), `<table>` or `<rr-code>`; `sequenceDiagram` for a call stack |
| What calls what? Who reaches the changed code? | call tree | `<rr-calls ref="rr:sym/…">` (live, from the index; `authoring.md`); `treeView-beta` for a path the index can't see |
| Where does each responsibility live? Which files move or split? | file tree | `treeView-beta` |
| Which module or component owns the state? | component tree | `flowchart TD` with `subgraph` per owner |
| What contract are we agreeing on (types, signatures)? | class diagram next to the real signatures | `classDiagram` + `<rr-code ref>` |
| In what order do steps roll out, migrate, or expire? | timeline | `timeline` |
| How do the branches or stacked PRs relate? | branch graph | `gitGraph` |
| Which service or layer owns each step? | lanes | `swimlane`, or `flowchart TD` with a `subgraph` per service/layer |
| Where does traffic split, and what share falls back? | sankey | `sankey-beta` |
| What is the service's context before this diff? | context | `architecture-beta` or `C4Context`, as a `baseline` preset |
| How do tables, entities, or schemas relate? | ER / block | `erDiagram` or `block-beta` |

Pele 1.13 renders Mermaid 12.1 syntax and more (`swimlane`, `erDiagram`, `block-beta`, `packet`,
`kanban`, `mindmap`, `xychart`, `quadrantChart`, `radar-beta`, `venn`, `eventmodeling`); use them
when they fit a question above. For opening snapshot diagrams, see `snapshot-craft.md`.

## The delta, on any of them

A diff is not a diagram type. Mark what changed on whichever picture fits, with Mermaid classes
and the `rr-diagram-delta` preset, and say it in the label too (colour alone is not enough):

```html
<rr-mermaid class="rr-diagram-delta">
flowchart TD
  Req[Upload] --> Gate[Take, new]:::added --> Handler[ServeHTTP, changed]:::changed
  click Gate "rr:sym/Take" "the bucket"
  click Handler "rr:sym/ServeHTTP" "the handler"
</rr-mermaid>
```

The lines themselves stay in the pane: a `click` on each changed node takes the reviewer there.

## Snippets

Sequence, for a request's path (`click` is not supported on participants; link the message in prose):

```mermaid
sequenceDiagram
  Handler->>Bucket: Take(account, plan)
  Bucket-->>Handler: allowed, wait
  alt allowed
    Handler->>Store: Save(request)
  else empty
    Handler-->>Client: 429 and Retry-After
  end
```

State machine, for a lifecycle:

```mermaid
stateDiagram-v2
  [*] --> Pending
  Pending --> Allowed: token available
  Pending --> Rejected: bucket empty
  Allowed --> Stored
  Rejected --> Pending: client waits and retries
```

Call tree, numbered in execution order:

```mermaid
treeView-beta
  1 ServeHTTP()
    2 AccountFrom()
    3 Take()
    4 Store.Save()
```

Contract, next to the real signature (`<rr-code ref="rr:sym/Take">` under it):

```mermaid
classDiagram
  class Uploads {
    +Take(account, plan) allowed, wait
  }
  Handler --> Uploads : checks allowance
```

Rollout order:

```mermaid
timeline
  title Upload limits rollout
  Week 1 : validate every plan
  Week 2 : canary upload limits
  Week 3 : enable for all accounts
```

## Appearance

One class on `<rr-mermaid>` picks a preset; don't restyle diagrams yourself. Presets use the `--rr-*`
tokens and follow light and dark mode.

| Class | Use for |
|---|---|
| (none) | the default: nodes as small sheets, edgeless on the page |
| `rr-diagram-delta` | the diff: `:::added` green, `:::changed` neutral ink, `:::removed` dashed red |
| `rr-diagram-baseline` | context that already exists, quiet, like `data-baseline` blocks |
| `rr-diagram-soft` | rounded, green-tinted nodes: a happy path |
| `rr-diagram-blueprint` | strong outlines, dashed edges: a plan or a proposal |
| `rr-diagram-warm` | warm orange canvas: a risk, a hot path |
| `rr-diagram-square` | monochrome boxes: a data layout, a protocol |
| `rr-diagram-raised` | offset shadows: a few important boxes |
| `rr-diagram-signal` | shaded nodes, heavier connectors: a signal path |
| `rr-diagram-motion` | add to any of the above: connectors flow on hover (off under reduced motion). Not in ordinary reports |

Pele has no animation of its own (`animate: true` on an edge parses and renders static). The
walkthrough animates diagrams for you: the nodes a slide is about light up, the rest dim, and the
edges between lit nodes flow (in flowcharts and class diagrams). Don't add motion by hand for that.
