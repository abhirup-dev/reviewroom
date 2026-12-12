# Review state

What reviewroom keeps beside the agent's documents ([review artifacts](review-artifacts.md)). Agents and reviewers
change it only through the CLI and the page.

## The store

Every file in a review folder is declared once in `REVIEW_FILES` (`cli/lib/review-store.ts`: name, schema, write rule)
and reached only through `reviewStore(dir)`. JSON is validated on read and written atomically; `progress.jsonl` is
append-only. A broken JSON file is moved aside (`state.json`, `assistant.json`), reported (`config.json`) or read as
missing (caches and records), as declared. None of these files, nor `rounds/`, is served; only the agent's documents
and assets are.

`reviewSummary(dir)` (`cli/lib/review-summary.ts`) derives a review's status from its folder alone: round, thread
counts, generation, whose move it is, last activity. The hub uses it for every review, running or stopped, and
`api/summary` returns it.

## In a review folder

Review folders live outside the checkout; PR reviews at `<home>/reviews/<owner>_<repo>/pulls/<n>/`, whose
`config.json` carries a write-once `id` matching the folder.

| File | Written by | Holds |
| --- | --- | --- |
| `config.json` | `reviewroom pr` | `repoPath`: a local review's checkout (a PR review records none: it reads its PR worktree, below), base, head, PR metadata, report profile. `github` holds the selected host, account reference, and verified login when available. `reportScaffoldHash`: the untouched scaffold (Remove asks before losing edits). `assistant: true`: the built-in assistant runs this review (hub Play, `pr --assistant`). Optional `assistantPreferences` overrides machine defaults by `model` and `effort` for new turns. |
| `state.json` | the CLI and the server | Threads, rounds, viewed files, sign-offs. Schema in `src/kernel/state/schema.shared.ts`; `bun run schema` regenerates `schema/state.schema.json`. |
| `state.lock` | the CLI and the server | `{pid, port, socket?}`. A running server holds it with a Unix socket or TCP port. A CLI writing directly holds it with a null port and no socket. While a server holds it, the CLI sends writes to that server. |
| `server.json`, `server.log` | the review server | The running server's PID, endpoint, browser URL and start time, plus its output. A socket-backed server has a null port and a hub URL. |
| `closed.json` | `stop`, the hub's Close | An intentional close records the last listener and makes a pending `wait` exit 3. The next start removes it. After a crash the last listener is still in `server.json`. |
| `progress.jsonl` | the CLI and the server | Generation events per document (below). |
| `layout.json` | the browser | The dock as the reviewer left it. |
| `github.json` | the server | The last PR snapshot. |
| `assistant.json` | the server | The assistant's transcript and resume state (mode 0600). The first turn pins `harness`. Older conversations belong to Claude. Session `startupEffort` preserves the original ACP metadata for cold resume. New Claude sessions use null and set effort on the process. Codex uses ACP model IDs containing the effort. |
| `assistant-process.json` | the server | The assistant's process group, reaped after a crash. |
| `rounds/<n>/` | the server | Each finished round: the report snapshot and `feedback.md`. |

To change a saved review's listener, stop the worker and use `reviewroom start <review>` for the hub or
`reviewroom start <review> --port <n>` for standalone TCP. Both read the same directory. A running standalone
review is also reachable at its hub route.

**Clarifications.** An Ask from a slide creates an agent thread with its destination and delivery state. The built-in
assistant takes it in its next idle turn. On external reviews, `wait` can claim and return a single question while the
round stays open. The running server checks the attempt, exact artifact hash and answer link when the agent completes
it with `reply --attempt … --target …`. It saves the answer in the thread and broadcasts the refreshed artifact.

**Rounds.** The server saves `feedback.md`, then marks the round sent. `wait` prints the oldest undelivered round and
then records `deliveredAt`; an interrupted `wait` can reprint it.

**`progress.jsonl`** is reduced to one state per document by `src/kernel/state/progress.shared.ts`:

| Event | State | Written by |
| --- | --- | --- |
| (none) | `idle` | |
| `requested` (`by: agent` or `assistant`, an `id`) | `requested` | `pr` on a new or `--force`d review; `api/generate` |
| `read` (walkthrough, naming its request) | `writing` | `reviewroom progress <review> read` |
| `written` (hash) | `writing` | the server, when the file changes |
| `validated` (hash) | `validated` while the file has that hash | full `slide-lint`, `check` |
| `stopped` (`failed` or `interrupted`, naming its request) | `stopped` | the server, for the assistant's turns only |
| `reset` | `idle` | `pr --force --no-agent` |

Events before the first request are ignored, except a walkthrough imported from the PR. An agent's request is never
stopped by the server. Unknown events are skipped.

**The assistant** runs each turn with every tool approved. A turn's stream lives in server memory and is served at
`api/assistant/<chatId>/stream?turn=<id>`. Leaving the page keeps the turn running. Use `POST api/assistant/stop` to stop
it. The assistant answers on the hub's loopback URL for socket-backed workers and on the direct URL for
standalone workers (ADR 0001).

## In `~/.reviewroom/`

`REVIEWROOM_HOME` overrides the root.

- `reviews/`: the review folders.
- `sessions/<pid>.json`: one per running server, for `list` and the hub (which deletes stale ones). `hub.json`: the
  running hub.
- `layouts/<name>.json`: saved layouts (`src/kernel/layouts/layout.shared.ts`); `default-layout.json` names the default.
- `config.json`: the reviewer's settings: `publicOrigin`, `defaultAgentHarness`, `defaultReviewModel`,
  `defaultReviewEffort`, `claudeReviewerModels` (ordered subset of `["Opus", "Sonnet", "Fable"]`, all three by default),
  `reviewAgentPromptFile`, `claudeExecutable`, `reposDir`, `github`.
  For the built-in assistant, `defaultAgentHarness` is `claude` (default) or `codex`. Set it before starting a new review server.
  Claude defaults to Sonnet. Codex uses the model and reasoning level from ACP unless overridden.
  When changing agents, remove or update model and effort overrides that belong to the previous agent.
  The machine defaults apply to new conversations. Each existing conversation resumes on its original agent.
- `repos/<owner>/<repo>/`: the repository clones (`cli/lib/repos.ts`, the only code that builds their paths), or
  wherever `reposDir` points (`~` expanded; the hub's Identity & teams page edits it, refusing a folder inside a git
  checkout or `reviews/`). Every PR review reads its code in its repository's full clone, never the reviewer's
  checkout: `reviewroom pr` clones on first use, the hub when a repo is tracked (and, on its first fetch, any tracked
  repo without one), one clone at a time; each tracker fetch fetches the ready clones, and `pr` (so each Add) fetches the PR's head and base. A clone is marked
  (`git config reviewroom.clone true`); Reclone and Delete remove only marked folders or ones under the default root.
  Git LFS files are never downloaded (`GIT_LFS_SKIP_SMUDGE`, and the clone's LFS filter set to `--skip`): reviews see
  their pointers.
  A folder that isn't a git repository with the expected origin is broken: reported with its path, never used.
  `.tmp/` holds clones in progress. Changing `reposDir` moves nothing: repos there show as not cloned. Local reviews
  (branches, uncommitted work) stay in the reviewer's checkout.
- `repos/.worktrees/<owner>/<repo>/<n>/`: each PR review's own worktree of the clone, detached at the PR's head: the
  review server, the symbol index (sem) and the assistant all work there. `reviewroom pr` makes it, and on a re-run
  moves it to the new head (`checkout --force`, `clean -fd`: what was written in it is dropped). Removing the review
  deletes it; Reclone and Delete of the clone delete the repository's worktrees with it. A command other than `pr` on a
  PR review without one asks for `reviewroom pr`.
- `tracker.json`: what the hub's Open PRs tab watches (`TrackerConfig`, `src/hub/tracker.shared.ts`): `host`,
  `teams` (`org/slug`; absent: all the viewer's teams), `repos` (`{ repo, show }`). The reviewer, the agent and the hub's settings views edit it; a
  broken file is reported, never overwritten, and a write refuses when the file changed since it was read.
- `assistant/`: the assistant harness's runtime files. CLI setup prepares them before the first review.
  Re-prepare them after a full reset with `reviewroom setup-assistant`. Bun keeps downloaded packages
  in its user cache (or `BUN_INSTALL_CACHE_DIR`), outside the review home by default.

## GitHub access

Machine config at `~/.reviewroom/config.json` (or under `REVIEWROOM_HOME`) can define account names and defaults:

```json
{
  "github": {
    "accounts": {
      "personal": { "host": "github.com", "source": "gh", "login": "ana" },
      "work": { "host": "github.com", "source": "env", "login": "ana-work", "variable": "WORK_GITHUB_TOKEN" }
    },
    "defaults": { "github.com": "personal", "github.com/acme": "work" }
  }
}
```

A new PR review chooses its organization default before the host default. Without either it discovers the
host's environment token or active `gh` login. Set `GH_HOST` for automatic token discovery on an Enterprise host.
Setup → Repos & teams can assign accounts already defined in machine config. `reviewroom pr <review> --github-account <name>`
chooses a specific account. Stop a running review before changing its account. Subsequent commands use the saved
selection without a flag, including after an organization default changes.

Use `source: "keychain"` with `service` and `login` to read an existing macOS generic-password entry.
Managed Git uses HTTPS with the API credential by default. An account with `git: "ssh"` uses SSH, with optional
`sshHost` naming an alias from SSH config. For a code-only SSH account, use `source: "none"` and `git: "ssh"`.
Reviewroom stores names and references only. Set environment credentials in the shell that starts the hub and review
servers. Restart those processes after changing their environment.

`reviewroom access <review> --json` prints the configured selection without secrets. Add `--check` to verify the API
viewer, PR author and repository access over the selected Git transport.
