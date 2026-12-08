# ReviewRoom

**An agent-driven code review workspace and harness, for you, your agents <img src="docs/media/clawd.png" alt="" height="20" align="top"> and your human collaborators 🧑‍💻👩‍💻**

Your agent reads the diff and writes you a guided walkthrough and a detailed report. You read them beside the live
code and comment on anything. The agent answers round by round, and your team sees the comments you post to GitHub.

ReviewRoom helped review and build itself!

## Here’s your workflow in ReviewRoom

### Start from the hub

See the open pull requests across the repositories you track. Pick one and watch the agent write its walkthrough
and report.

![Starting a review from the hub and following generation into the walkthrough](docs/media/features/08-hub-review-flow.gif)

### Walk through what changed

#### Follow the story, chapter by chapter

The walkthrough tells the change in chapters: narration and diagrams on one side, the code they describe on the
other. Click a diagram node to open its code. Comment on a slide or a line.

![Following a diagram link and commenting on a walkthrough slide and its code](docs/media/features/09-walkthrough-and-comments.gif)

#### Ask for clarifications

Stuck on a slide? Ask. The agent adds a clarification slide or explains the prerequisite in the report, then
brings you back to where you asked.

![Requesting walkthrough and report clarifications, opening both answers, and returning to the original slides](docs/media/features/10-11-clarification-loop.gif)

#### Share it as a single HTML file

Export the walkthrough as one standalone HTML page that anyone can open in a browser.

![Downloading the walkthrough and opening the standalone HTML export](docs/media/features/12-walkthrough-export.gif)

### Explore the diff with your agents

The agent's report, its diagrams and the live diff sit side by side, and everything links to code.

![Opening files and code from the review report and its diagram](docs/media/features/01-report-and-diagram.gif)

#### Jump to a symbol, then up its call stack

Press **⌘P**, type **@** and jump to any symbol. Build its call stack, skip the tests, and hover a frame to see
the call.

![Using the command palette to jump to a symbol](docs/media/features/03-jump-to-symbol.gif)

![Generating a call stack, skipping tests, and inspecting a call site](docs/media/features/02-call-stack.gif)

#### Annotate for your agents and your peers

Comment on the report or any line of code. Send the threads to your agent as one round, or stage them as a GitHub
review for your teammates.

![Commenting on the report and code, then handing the threads off to the agent](docs/media/features/04-comments-and-agent-handoff.gif)

![Staging multiple comments and publishing the review to GitHub](docs/media/features/05-github-comment-draft.gif)

#### Clarify with the built-in agent

Ask Claude about the change without leaving the review. Its answers link straight to the report and the code.

![Asking Claude about the change and following its reply to the report](docs/media/features/07-built-in-agent.gif)

#### Arrange the layout your way

Switch between Reading and Code focus, drag and resize panels, and save the layouts you like.

![Switching layouts, rearranging and resizing panels, saving a layout, and undoing a change](docs/media/features/06-layout-customization.gif)

**Coming soon: the full review experience on your phone!**

## Get started

See [Getting started](getting-started.md) to install ReviewRoom and open your first review.
Contributing to ReviewRoom itself: [AGENTS.md](AGENTS.md).

## Package and release the Claude skill

`bun run package:claude` writes the skill archive and hosted marketplace catalog to `release/`.
It also creates a local marketplace in `.claude-package/` for development:

```bash
claude plugin install reviewroom --marketplace ./.claude-package
```

The tagged release workflow attaches the catalog and ZIP to the same draft as the Linux and macOS CLI archives and
universal macOS DMG. Publishing the draft triggers the workflow that copies the latest stable release catalog
to the `abhirup/claude-marketplace` branch. The ZIP carries the package version, and Claude Code
verifies its SHA-256 against the catalog. Users can refresh it with
`claude plugin marketplace update reviewroom` and then `claude plugin update reviewroom@reviewroom`.

Run `bun run test:claude-marketplace` after packaging to test the hosted install in a fresh Claude
configuration. It needs Claude Code, OpenSSL, and a non-loopback IPv4 address.

## The review loop

1. The agent writes the report and waits for you.
2. You read, jump into code, comment on anything, and press **Send** (or **Approve**).
3. The agent gets structured feedback, replies per thread, adds `data-round="2"` sections for bigger
   answers, changes code, and waits again. Your open tab reconnects and shows round 2.

Everything is kept outside the repo, in `~/.reviewroom/reviews/`:
what the agent writes ([review artifacts](docs/review-artifacts.md)) and [reviewroom's own state](docs/review-state.md):
threads, rounds, viewed files and the panels as you left them. Browse old rounds from the **Round** menu. Layouts you save from the layout menu go to `~/.reviewroom/layouts/`, for every review.

## Use reviewroom from a phone

See [Experimental phone setup](src/kernel/phone.md).

## Walkthroughs

An agent can also write a walkthrough: chapters of slides the reviewer plays
over the workbench, narration on the left, the slide's code (one chunk or several, across files) on the
right, ← → between slides, pause to a pill to dig around, and **Comment** on a slide to start a thread
anchored to it. It tells the main story; the report is where the reviewer digs in,
and a slide that draws questions gets a report section of its own with the slide embedded
(`<rr-embed ref="rr:tour/…">`).
The agent plays every slide in a headless browser to check it fits the screen. A PR author can ship one
with the PR, and a review of that PR pulls it. The demo has one (its card tops **Contents**).

## GitHub threads and team reviews

For a GitHub PR review (with `gh` logged in), the PR's own comment threads show
up in the diff and in the **Threads** window, with avatars, drafts, outdated markers and links to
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

- **Select text** in the report → Comment.
- **Hover any block** (paragraph, list item, table, diagram, widget) → gutter handle → comment on the whole block.
- **Hold Alt** (or the target button) to pick **any element**, devtools-style.
- **Code:** click/drag line numbers to select a range, or the `+` in the gutter.
- Threads render as passive highlights + chips in the margin (report) or compact rows (code),
  open as a centred markdown popup, and can be **docked** as a panel.
- In the composer, `[[` links anything (sections, files, lines, symbols, threads); a pasted `rr:` link becomes a chip;
  `![](rr:…)` embeds a live preview.

## Keyboard

No shortcuts: everything is a click, or the palette.

| | |
|---|---|
| `⌘P` / `Ctrl P` (or `⌘K`) | Go to anything (files, sections, threads, slides, commands; `@` symbols, `#` threads, `>` commands, `/` search code) |
| `Esc` | Close what is open, or clear the selection |
| `⌘↵` | Send a reply from the composer |
| `←` `→` | Previous / next slide in the walkthrough |
| hold `Alt` | Pick an element to comment on |
| double-click a file, diff header or section | Open it big in a centred window (`Esc` puts it back) |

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
