# reviewroom: contributor guide

For changing reviewroom itself. To review a PR with it, read `skills/reviewroom/SKILL.md`. Vocabulary: `CONTEXT.md`.

## Layout

- `cli/` (Bun, built to `dist/cli/`): reads git, serves the page and its API, stores threads and rounds, runs the
  round loop. `reviewroom.ts` dispatches to `commands/`; `lib/` holds git, server, PWA, state, GitHub (Octokit, as the `gh` user); `hub/proxy.ts` serves reviews through the hub.
- `src/` (browser, framework-free, built by `scripts/build.ts`): boots from `<rr-app>` in the page the server builds around the report.
  `main.ts`, `app.ts` and `services.ts` compose the app. `kernel/` owns infrastructure; `review/`, `threads/`,
  `slides/` and `hub/` own features, including their CSS and XState machines.
  `*.shared.ts` contracts and `*.machine.ts` are checked without DOM or Node types; the CLI consumes only shared contracts.
- The walkthrough: schema and PR block in `src/slides/model.shared.ts`, player in
  `src/slides/player.ts` (its phone and desktop parts in `player.phone.ts`, `player.desktop.ts`), CLI in `cli/commands/slides.ts` (lint, one slide's shot) and `walkthrough.ts` (publish), with `cli/lib/slide-lint.ts`
  (its checks), `cli/lib/slides-file.ts` (file and PR-block helpers), and `cli/lib/render.ts` (the headless browser,
  `Bun.WebView`: its only user).
- `e2e/`: the built CLI under Bun against the demo repo. `examples/`: demo review and demo repo script.
- `app/` (Tauri, Rust): the macOS app. `reviewroom` hands it each review (`open -b dev.reviewroom.mac <url>`); it shows
  the hub and each review in native tabs, and polls nothing. `bun run app`; `bun run setup` installs it.

## Where reviews live

By default in `~/.reviewroom/reviews/`, never inside the reviewed repo. What the agent writes there:
`docs/review-artifacts.md`; everything else: `docs/review-state.md`.

## Contracts (change deliberately, update the skill when you do)

- **Review artifacts** (`docs/review-artifacts.md`): what the agent writes, and the constant that names each file.
  Code uses the constants, never the file names.
- **The report is the agent's.** The client never rewrites `<rr-review>` content; it only layers tools around it
  (CSS Highlight API, overlays, data attributes).
- **The page around it is reviewroom's.** `report.html` holds only the report; `reportPage()` (`cli/lib/report-page.ts`)
  serves it inside the shell (head, client entry, `<rr-app>`, `<rr-review>`). Never ask agents to write the shell;
  keep older reports that carry one working.
- **`rr:` links** (`src/kernel/refs/refs.shared.ts`) address everything in HTML, threads, the CLI and agent replies. Keep old forms
  parsing.
- **The walkthrough** follows `schema/walkthrough.schema.json`, generated from
  `src/slides/model.shared.ts` by `bun run schema`. It can come from a PR comment: its prose is sanitized.
- **Review state** (`docs/review-state.md`): what reviewroom keeps per review and in `~/.reviewroom/`, and how to
  change it. Every file in a review folder is declared once in `cli/lib/review-store.ts` (name, schema, write rule)
  and read or written only through `reviewStore(dir)`.
- **The PWA** (Collie's update flow). `scripts/build.ts` writes `dist/build-info.json` (the build id) and `dist/sw.js`
  (from `src/sw.ts`, with that id and the precache list baked in). Cache headers (`serveClient()`, `cli/lib/pwa.ts`):
  hashed `_rr/chunks/` immutable, fonts a day, everything else (pages, entries, CSS, `sw.js`, the manifest,
  `build-info.json`) `no-cache`, the API `no-store`; every response carries `x-reviewroom-build`. Keep
  `_rr/reviewroom.js` unhashed (every agent's report names it). `src/pwa/manifest.webmanifest`: never add an `id`, keep
  `start_url` and `scope` `./` (either change orphans installed icons). `src/kernel/pwa.ts` reloads only on
  `controllerchange`, never while a worker installs, and holds the reload over unsent work. The worker never intercepts
  `/api/` or `/r/<id>/api/`. The build writes a Brotli copy (`<file>.br`) of each client file; `serveClient()` sends it
  when the browser accepts br, and the hub proxy passes the review's encoding through. Code in a shared chunk sits
  under `chunks/`: resolve sibling files against the entry's URL (passed in), never a module's `import.meta.url`
  (the build checks).
- **The hub proxy** (ADR 0001): a phone sees only the hub, which serves each review at `/r/<id>/`. `hubAccess()`
  (`cli/hub/access.ts`) is the single access seam (loopback or the public origin; identity goes there, nowhere else).
  Client paths are relative (`api`, `_rr/…`) so one build works at `/` and `/r/<id>/`; the manifest link, the worker
  and All reviews point at the hub root on purpose.
- **`reviewroom --help`** (`cli/reviewroom.ts`) is the CLI reference: keep it complete.
- **`window.rr` and the custom elements** are documented in `skills/reviewroom/references/authoring.md`.

## Conventions

- Panels via `definePanel()`; UI coordination goes through `ReviewApp` and its event bus. Palette commands go through the
  registry in `src/kernel/commands.ts`. No keyboard shortcuts: only ⌘K / ⌘P and Esc are bound there.
- Domain services take narrow typed capabilities and live getters, never `ReviewApp` or DOM dependencies.
  `src/services.ts` composes code, thread and GitHub services; boot supplies the factory to the app; callers use
  `app.services.*`. `rr.app` is internal and may change; review pages use only the documented `window.rr` API. Provider contracts live in `src/kernel/providers/contracts.ts`, separate from implementations.
- The presentation is chosen once (`app.presentation`, `src/kernel/presentation.ts`: the dock or the phone shell).
  Features expose panels, commands and events and don't branch on phone vs desktop: they read the presentation's data
  or take what composition hands them (`src/presentation.ts` for the desktop, `src/phone.ts` for the phone,
  `src/turned.ts` for a phone on its side). Each is a lazy chunk `main.ts` picks at boot, as is the composer's editor
  (`src/threads/editor.ts`); the build checks the phone never loads dockview and nothing loads CodeMirror at boot. Phone-only
  or desktop-only UI lives in its presentation's files (`src/kernel/phone.ts`, `*.phone.ts`, `*.desktop.ts`,
  `*.phone.css`); core never imports them (`scripts/features.ts`). Checks on input modality (touch, `hover: none`)
  are fine anywhere.
- Colours, fonts, font sizes, spacing, weights (400/500/600) and letter-spacing only through `--rr-*` tokens
  (`src/kernel/styles/tokens.css`), or `em`/`%` relative to their context; controls take `--rr-control-sm/-/-lg` heights.
  stylelint (`stylelint.config.js`, in `bun run lint`) enforces it; a deliberate exception carries a
  `stylelint-disable` comment saying why. The phone CSS follows it too (sizes from the role table in `DESIGN.md`, Phone).
- The design system is `DESIGN.md` (Google's DESIGN.md format: tokens in its front matter, the rules in prose); the phone's
  is `docs/design/phone.md`. Change a token, a shared component or a design rule, and update `DESIGN.md` with it.
- Controls whose purpose isn't obvious get a `title`.
- No raw `rr:` strings, ids or CSS paths in visible text: use `app.label()` / `describeElement()`.

- Some code identifiers differ from the vocabulary: `src/review/walkthrough.ts` and the `narrative` panel are the report, and
  `slides` modules (`src/slides/`) are the walkthrough. Preserve the existing `narrative`
  panel/scope/CSS identifiers, `narrative-focus` layout key, the walkthrough's file name, `rr:tour` links and public API names
  for compatibility.
- Runtime dependencies flow `threads`/`slides` -> `review` -> `kernel`; `hub` -> `kernel`.
  Root composition modules may import all features. `bun run check` rejects runtime cycles and layer violations.
- Type-only dependencies may reference `ReviewApp` at the composition root or shared contracts; otherwise follow layers.
- Shared contracts import only shared contracts and DOM-free dependencies. Machines import no views or app.
- Keep functional, public-contract and bug-regression tests beside their code; integration fixtures live in
  `src/testing/`, built CLI/browser checks in `e2e/`.
- Register global listeners and actor/backend cleanup through `app.onDispose()`; use `app.listen()` for page events.

## Working on it

Bun 1.5.0 or later installs, builds, tests and runs the built CLI. Use the exact `packageManager` version from
`package.json` for release builds. Libraries are bundled into `dist/` (not
committed). The AST-grep CLI is a runtime dependency for platform-specific binary selection; so are the
assistant's server packages (`ai`, `@ai-sdk/harness*`, `ai-sdk-sandbox-local`), which the CLI bundle leaves external
(the harness reads its bridge files beside its module); other libraries are `devDependencies`.

```bash
bun run setup       # install, build, put `reviewroom` and the pinned `ast-grep` on PATH
bun run dev         # rebuild on change; `reviewroom` runs dist/, not cli/ source
bun run typecheck   # run the project's five TypeScript checks without linting or tests
bun run check       # typecheck, lint, unit tests, no build: run before committing
bun run smoke       # build + e2e: the built CLI against the demo repo
bun run test:slides # build + the slide browser suite (slide-lint, shot, audit)
bun run check:full  # all of the above: run before a PR, or after touching the CLI, server or slides
bun run demo        # demo repo + a resumable review seeded from examples/uploads
```

During small iterations, run only relevant targeted checks/tests (e.g. `bun test <file>`, `bun run build`, `bunx stylelint <file>`). Save the full test suite (`bun run check` / `bun run check:full`) for the end of the implementation, before committing.

`bun run typecheck` uses the repository's `tsc` for the browser, CLI, scripts and tests, shared contracts, and service worker.

Commit both lockfiles: root `bun.lock` makes development and CI reproducible; the shipped
`cli/lib/assistant-agent/pnpm-lock.yaml` pins the assistant's runtime bootstrap. When upgrading the ACP harness,
sync the agent manifest's bridge dependencies with `@ai-sdk/harness-acp/dist/bridge/package.json`, then regenerate
the agent lock with `bunx --bun pnpm@10.11.0 --dir cli/lib/assistant-agent install --lockfile-only`.
pnpm is only needed for this maintainer command; users bootstrap through Bun.

A refactor that must not change how anything looks: `bun scripts/snapshot.ts before.json` on the old build, again on
the new one, then `bun scripts/snapshot.ts --diff before.json after.json` (computed styles of the demo on a phone and
a computer, light and dark).

Lint is oxlint (`.oxlintrc.json`), stylelint (`stylelint.config.js`: the design tokens) plus `ast-grep scan` (`rules/*.yml`: structural checks oxlint has no rule for, such as
raw `innerHTML` and global listeners outside the kernel). `scripts/css-usage.ts` keeps the CSS in step with its producers: an `rr-` class nothing writes, a `--rr-*`
token set outside `tokens.css`, a variable read but never set or set but never read. The `overrides` lists in `.oxlintrc.json` are ratchets: each names
the files that broke a rule when it was turned on. Take a file off a list once it complies; never add one.

Verify UI changes in a real browser on the demo (light and dark, wide and laptop widths). To get a new build into
Claude Code, reinstall the plugin (`claude plugin uninstall reviewroom@reviewroom`, then `install`); running servers keep
their old build until restarted.

## Agent skills

- Issue tracker: Beads (`bd`). See `docs/agents/issue-tracker.md`.
- Triage labels: the five defaults. See `docs/agents/triage-labels.md`.
- Domain docs: single-context (`CONTEXT.md`, `docs/adr/`). See `docs/agents/domain.md`.
