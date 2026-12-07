# reviewroom

An agent-driven code review workbench. The agent writes a **freeform HTML report** of a diff;
reviewroom puts it next to a **live diff of your local clone** and gives you everything around it:
docking panels, contents, a file tree, symbol search, anchored comment threads, and Crit-style
**review rounds** with the agent.

```
┌ header: PR · round · ⌘P · pick · layout · theme · Send feedback ──────────────────────────┐
│ Contents  │ Review (agent's HTML)                       ┊ │ Code (@pierre/diffs)           │
│ Pinned    │   prose, Mermaid diagrams, widgets,       ┊ │   all files, split/unified,    │
│───────────│   live <rr-code> snippets, rr: links        ┊ │   ws, +/− focus, wrap,         │
│ Files     │   highlights + thread chips in the margin → ┊ │   inline threads, base/head    │
│ Threads   │                                             ┊ │   full file, commit ranges     │
└───────────┴─────────────────────────────────────────────┴─┴────────────────────────────────┘
       every pane is a dockview panel: drag tabs to split/stack, float, maximise; layouts persist
```

## Quick start

The CLI runs on [Bun](https://bun.sh) (>= 1.3.12). In Claude Code (installs the skill and puts `reviewroom` on the agent's PATH):

```
/plugin install reviewroom --marketplace abhirup-dev/reviewroom
```

Then ask for a review: *"review PR 4821 in reviewroom"*. Without Claude Code, `bun add -g reviewroom`
and point your agent at [`skills/reviewroom/`](skills/reviewroom/SKILL.md). The `reviewroom` CLI
documents itself: `reviewroom --help`.

Contributing to reviewroom itself: [AGENTS.md](AGENTS.md).

## The review loop

1. The agent writes the report and waits for you.
2. You read, jump into code, comment on anything, and press **Send feedback** (or **Approve**).
3. The agent gets structured feedback, replies per thread, adds `data-round="2"` sections for bigger
   answers, changes code, and waits again. Your open tab reconnects and shows round 2.

Everything is kept outside the repo, in `~/.reviewroom/reviews/`:
what the agent writes ([review artifacts](docs/review-artifacts.md)) and [reviewroom's own state](docs/review-state.md):
threads, rounds, viewed files and the panels as you left them. Browse old rounds from the **Round** menu. Layouts you save from the layout menu go to `~/.reviewroom/layouts/`, for every review.

## Use reviewroom from a phone

A phone reaches your reviews through the hub, which serves each one at `/r/<id>/`. reviewroom only binds
`127.0.0.1`; something that ends in HTTPS sits in front of the hub, and the hub is told that public origin once.
With Tailscale (HTTPS certificates on), one optional step, not part of `bun run setup`, does it all:

```bash
bun run setup-phone   # tailscale serve --bg --https=4847 → the hub; portless alias reviewroom 4847 (if installed);
                      # saves https://<this mac>.<tailnet>.ts.net:4847 as the public origin; restarts the hub
```

The phone address is then fixed (the Mac's tailnet name and port 4847), and on this Mac the hub is also
`https://reviewroom.localhost:1355`. Any other front works too: `reviewroom hub serve --public-origin <https origin>`, saved
in your settings ([review state](docs/review-state.md); restart the hub to apply).

Open the public URL on the phone: the hub lists your reviews, and each opens in a phone layout (bottom tabs,
sheets, touch commenting). Install it from **More › Install app** or the palette (`Install app`); on iOS, Safari's
**Share › Add to Home Screen**. It updates itself when you rebuild or upgrade reviewroom, waiting while a comment is
unsent. Pick the origin for good: an installed app is tied to it. Anyone the front lets through can read and write
every running review.

## Walkthroughs

An agent can also write a walkthrough: chapters of slides the reviewer plays
over the workbench, narration on the left, the slide's code (one chunk or several, across files) on the
right, ← → between slides, pause to a pill to dig around, and **Comment** on a slide to start a thread
anchored to it. It tells the main story; the report is where the reviewer digs in,
and a slide that draws questions gets a report section of its own with the slide embedded
(`<rr-embed ref="rr:tour/…">`).
The agent plays every slide in a headless browser to check it fits the screen. A PR author can ship one
with the PR, and a review of that PR pulls it. The demo has one (**Guided walkthrough** in the header).

## GitHub threads and team reviews

For a GitHub PR review (with `gh` logged in), the PR's own comment threads show
up in the diff and in **Threads › GitHub**, with avatars, drafts, outdated markers and links to
github.com. Reply, edit, delete and resolve there as on GitHub. The header's **Agent / Team** switch
picks where your new code and general comments go: to the agent (round by round), or into your
pending GitHub review, posted with **Submit review** (comment, approve or request changes).
Comments on the report always go to the agent. The agent sees GitHub threads read-only and can link
them (`rr:thread/gh_<n>`).

Thread markers tell the two apart: GitHub's mark for threads on the PR, Clawd for threads with the
agent, each with its message count; they turn grey once resolved.
The PR's own **Description** sits above the agent's review: read-only (edit it on GitHub), but you can
comment on it like the report, and those threads go to the agent.
The **CI** tab (next to Threads) shows the latest commit's checks, from GitHub Actions or any CI that
reports a commit status (Jenkins, TeamCity, …). When it failed or is still running, it also shows the
last commit on the PR that passed; while checks run it refreshes every 30 seconds.

## Commenting

- **Select text** in the report → Comment / Copy link / Pin.
- **Hover any block** (paragraph, list item, table, diagram, widget) → gutter handle → comment on the whole block.
- **Hold Alt** (or press `x`, or the target button) to pick **any element**, devtools-style.
- **Code:** click/drag line numbers to select a range, or the `+` in the gutter.
- Threads render as passive highlights + chips in the margin (report) or compact rows (code),
  open as a centred markdown popup, and can be **docked** as a panel.
- In the composer, `[[` links anything (sections, files, lines, symbols, threads); a pasted `rr:` link becomes a chip;
  `![](rr:…)` embeds a live preview.

## Keyboard

| | |
|---|---|
| `⌘P` / `Ctrl P` (or `⌘K`) | Go to anything (files, sections, threads, slides, commands; `@` symbols, `#` threads, `>` commands, `/` search code) |
| `g n` `g c` `g f` `g t` `g o` | Focus report / code / files / threads / contents |
| `n` `p` or `]` `[` | Next / previous section (report) |
| `j` `k`, `J` `K` / `] f` `[ f` | Next / previous change, file (code) |
| `s` `w` `i` `+` `-` `v` | Split/unified, wrap, ignore whitespace, focus new/old, mark viewed (code) |
| `c` | Comment on current selection |
| `x` / hold `Alt` | Pick an element to comment on |
| `Alt 1–4` | Layouts: reading, wide code, code focus, report focus (`narrative-focus`) |
| `⌘⇧↵` | Finish round & send feedback |
| hover anything | Tooltip explaining it, with its shortcut |
| double-click a file, diff header, section or pin | Open it big in a centred window (`Esc` puts it back) |

## Code sources

1. **Local clone** (default, via the CLI server): `git diff`, `git show`, `git grep` — no rate limits,
   symbol search across the whole repo, works offline, uncommitted changes too. `@` symbols come from
   [`sem`](https://github.com/Ataraxy-Labs/sem) (Tree-sitter, any language it parses): it indexes the head once per
   revision in a throwaway snapshot and exits, and ranks what the diff changed first, then what the report and
   walkthrough link, then code within two calls of either.
2. **GitHub** fallback (`<rr-app repo="owner/name">` + base/head in `#rr-meta`): 2 API calls per
   review; file contents come from raw.githubusercontent.com. Token: `localStorage['reviewroom:github-token']`.
3. **Static fixture** (`<script type="application/json" id="rr-fixture">`): self-contained demos.

Write your own by implementing `CodeProvider` (`src/kernel/providers/contracts.ts`).

## Package layout

```
src/
  main.ts             boot, public exports, window.rr, feature composition
  app.ts              ReviewApp compatibility facade and lifecycle
  services.ts         composition of narrow code, thread and GitHub services
  kernel/             state/refs, DOM helpers, dock and phone shell, layouts, presentation (device), Back history,
                      sheets, providers, header
  review/             code/report/files/contents, elements, previews, navigation
  threads/            local/GitHub threads, composer, controls, CI and docking
  slides/             walkthrough model, player machines, view and audit
  hub/                standalone hub UI and model
  pwa/                web app manifest and icons
  testing/            DOM fixtures and integration tests
  */styles/           CSS owned by each feature; build.ts preserves cascade order
  *.shared.ts         DOM-free contracts shared with the CLI (also within folders)
  *.machine.ts        DOM-free XState machines, beside their owning views
cli/                  CLI (TypeScript, bundled for Bun): server + round commands
templates/            the assistant's prompts
schema/               JSON schemas (generated from the *.shared.ts contracts by `bun run schema`)
skills/reviewroom/   the skill agents use (SKILL.md + references/)
```

Exports: `import { boot, definePanel, ReviewApp, LocalProvider, … } from 'reviewroom'`;
`reviewroom/style.css` if you want the stylesheet as a file (it is injected automatically otherwise).
Restyle by overriding `--rr-*` variables; add panels with `definePanel()`; add commands with
`rr.commands.register()`.

Built on [@pierre/diffs](https://diffs.com) (diff rendering) and [dockview](https://dockview.dev) (docking).
Thread markers: Clawd icons by [Icons8](https://icons8.com), GitHub's mark from [Octicons](https://primer.style/octicons).
