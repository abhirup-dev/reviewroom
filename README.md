# reviewroom

An agent-driven code review workbench. The agent writes a **freeform HTML report** of a diff;
reviewroom puts it next to a **live diff of your local clone** and gives you everything around it:
docking panels, contents, a file tree, symbol search, anchored comment threads, and Crit-style
**review rounds** with the agent.

```
┌ header: PR · ⌘P · Agent / Team · Claude · pick · layout · theme ──────────────────────────┐
│ Contents  │ Review (agent's HTML)                       ┊ │ Code (@pierre/diffs)           │
│           │   prose, Mermaid diagrams, widgets,       ┊ │   all files, split/unified,    │
│───────────│   live <rr-code> snippets, rr: links        ┊ │   ws, +/− focus, wrap,         │
│ Files     │   highlights + thread chips in the margin → ┊ │   inline threads, base/head    │
│ Threads   │                                             ┊ │   full file, commit ranges     │
└───────────┴─────────────────────────────────────────────┴─┴────────────────────────────────┘
       every pane is a dockview panel: drag tabs to split/stack, float, maximise; layouts persist
```

## Quick start

Install the CLI on macOS or glibc-based Linux (x64 or arm64):

```bash
curl -fsSL https://github.com/abhirup-dev/reviewroom/releases/latest/download/install.sh | bash
```

Answer yes to add the Reviewroom plugin to Claude Code. The installer can install Claude Code if
it is missing. Start or restart Claude Code, sign in if needed, and ask it to *“review PR 4821 in
Reviewroom”*. For another agent, point it at [`skills/reviewroom/`](skills/reviewroom/SKILL.md).
Run `reviewroom --help` for CLI usage.

Contributing to Reviewroom itself: [AGENTS.md](AGENTS.md).

## Install options

The installer selects and verifies the archive for your OS and CPU. It provisions the pinned
Bun, ast-grep, sem, and Claude assistant dependencies separately. It puts `reviewroom` in
`~/.local/bin` and stores releases under `${XDG_DATA_HOME:-$HOME/.local/share}/reviewroom`.
Add `~/.local/bin` to your PATH if prompted, then run `reviewroom --version`.

The installer can offer to install missing Git, GitHub CLI, and Linux Chromium with the
system tools available on your machine. On macOS, Git may require Apple's Command Line Tools.
Run `gh auth login` after installing GitHub CLI if you use it for GitHub PR reviews.

Walkthrough validation (`reviewroom slide-lint`) and screenshots (`reviewroom shot`) on Linux
require Chrome or Chromium on the machine running the CLI. If Reviewroom cannot find it, set
`BUN_CHROME_PATH` to the browser executable on that machine. Basic CLI and hub use can proceed
without a local renderer.

Rerun the installer to update the CLI. Pass options after `bash -s --`:

- `--claude` or `--yes` installs the Claude plugin and provisions Claude Code if needed.
- `--no-claude` skips Claude plugin setup.
- `--system-deps` enables system dependency installation where supported. The package manager may ask for sudo.
- `--no-system-deps` skips changes through the system package manager.
- `--version vX.Y.Z` selects a specific release. Running review servers keep using their original release files.
- `--archive FILE` installs a local archive with its adjacent `.sha256` file. Runtime dependency downloads still apply.

Optional steps default to no without a terminal. Releases through v0.1.2 include Linux CLI archives.
For the Mac CLI from those releases, use `bun run setup:cli` in a matching source checkout.

### Build and install from a checkout

On the target OS and architecture, use the Bun version pinned in `package.json`:

```bash
bun install --frozen-lockfile
bun run release:cli
```

Pass the generated archive under `release/` to `./install.sh --archive`. For development,
use `bun run setup:cli` to build and link the checkout.

## Install the macOS app

Download the universal DMG and its matching `.sha256` file from the
[latest GitHub release](https://github.com/abhirup-dev/reviewroom/releases/latest). The DMG supports Intel and
Apple Silicon on macOS 13 or later. From the download folder, verify the checksum before opening the DMG.
For v0.1.2, run:

```bash
shasum -a 256 -c Reviewroom_0.1.2_universal.dmg.sha256
```

If verification succeeds, open the DMG and drag Reviewroom to Applications. The v0.1.2 app is ad-hoc signed
and has no Apple notarization. If Gatekeeper blocks this verified copy because the developer is unidentified,
try opening it once, then use **System Settings → Privacy & Security → Open Anyway** for Reviewroom.
See [Apple's first-launch instructions](https://support.apple.com/en-us/102445).

To clear quarantine for that verified copy from Terminal, run the following and reopen Reviewroom:

```bash
xattr -dr com.apple.quarantine /Applications/Reviewroom.app
```

Install the CLI using the [installer above](#quick-start). The app expects `reviewroom` on your login
shell's PATH. CLI setup prepares the pinned Claude assistant runtime without starting Claude. Run `reviewroom setup-assistant` to prepare it again after
clearing review data. Bun can reuse its package downloads outside the review home.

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
