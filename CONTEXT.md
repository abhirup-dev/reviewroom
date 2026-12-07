# reviewroom

A local workbench where a reviewer reads a diff with an agent's help: the agent tells the diff's story in a
walkthrough played over the live code, keeps the detail in a report, and the two talk it through in rounds.

## Language

### People

**Author**:
The person who wrote the diff under review.
_Avoid_: owner, submitter

**Reviewer**:
The person reviewing the diff in reviewroom. May be the author, when reviewing their own PR with an agent.
_Avoid_: user, you

**Agent**:
The coding agent that helps the reviewer: it writes the walkthrough and the report, and answers the reviewer's threads.
_Avoid_: author, bot

**Assistant**:
The agent built into reviewroom. It can write the walkthrough and report without an outside agent.
_Avoid_: bot, chat

### The review

**Diff**:
The code under review: everything between a base and a head, whether it comes from a PR or a local branch.
_Avoid_: change, changeset, PR (when no PR is involved)

**Review**:
One reviewer's review of one diff, with its walkthrough, report, threads and rounds.
_Avoid_: session, workspace

**Review ID**:
The stable identity of a PR review, `owner/repo#n`, using the base repository.

**Walkthrough**:
The story of the diff, played over the workbench: chapters of slides, narration beside the code each slide shows.
The reviewer sees it first; the report is where they dig in.
_Avoid_: guided walkthrough, tour, slideshow, presentation

**Slide**:
One step of a walkthrough: its narration and the code it shows.
_Avoid_: page, card

**Draft**:
One save of the walkthrough while it is being written. Each is checked; the loading screen lists them until one passes
`slide-lint`. The agent says it has read the diff (`reviewroom progress <review> read`) before the first.

**Report**:
The agent's detailed record of the review: findings, evidence, questions and later answers. It need not mirror
the walkthrough.
_Avoid_: walkthrough, narrative, review page

**Risks chapter**:
The final chapter of a walkthrough: the main risks as one-liners with severities, each linking to its finding in
the report. Detailed findings stay out of the slides.

**Finding**:
An actionable problem in the diff, with a severity, where it is, why it matters and a suggested direction. Each has
its own place in the report, so the Risks chapter can link to it.
_Avoid_: issue, comment

**Flagged question**:
A question the agent flags in the report for the reviewer to settle; it may be partly or fully settled over the
review.
_Avoid_: open question, check, sign-off, checklist item

**Report profile**:
What a review looks for and the sections its report starts with. A review uses one, chosen when it is created.
_Avoid_: review profile, template, checklist

**Generation**:
The agent writing a review's walkthrough and report. The reviewer follows it on a loading screen until the
walkthrough is ready.

**GitHub review**:
The reviewer's pending or submitted review on the PR in GitHub. Separate from the review in reviewroom.

**Round**:
One cycle of the agent presenting the review and the reviewer responding. It ends when the reviewer sends feedback
or approves.
_Avoid_: iteration, pass

**Feedback**:
Everything the reviewer sends the agent when a round closes, together with the verdict: changes wanted, or approve.
_Avoid_: round summary

### Modes

**Peer review**:
Reviewing someone else's PR: the walkthrough first, then the report. The agent explains and reviews but never
changes the code, in any round. The mode reviewroom is built around; reviewing your own work is not described yet.
_Avoid_: team review

### Conversation

**Thread**:
A conversation the reviewer starts about one anchor, or about the review as a whole.
_Avoid_: comment (for the whole conversation)

**Anchor**:
What a thread is about: a quote in the report, a line range in the diff, or a symbol.
_Avoid_: target, location

**Agent thread**:
A thread between the reviewer and the agent, answered round by round.

**Team thread**:
A thread on the PR in GitHub, visible to the whole team. The agent can read it but not reply.
_Avoid_: GitHub comment

### Serving

**Hub**:
The one page per machine that lists every running review (reviewroom, Crit, Plannotator), and the stopped reviewroom
reviews too, so the reviewer can add a PR there and start a stopped review again.
_Avoid_: dashboard, index

**Hub proxy**:
The hub forwarding requests to each review's own server, so every review is reachable from one address.
_Avoid_: gateway, router

**Public origin**:
The one HTTPS address the reviewer configures at which something outside reviewroom makes the hub reachable from a
phone.
_Avoid_: remote URL, tunnel URL

### The PR tracker

**PR tracker**:
The hub's Open PRs tab: open PRs in the reviewer's tracked repos, each a step away from its review. Nothing outside a
tracked repo is listed, whatever it asks of the reviewer. It reads GitHub as the GitHub CLI's user and keeps what it
watches in `tracker.json`.
_Avoid_: inbox (in prose), notifications

**Bucket**:
One of the tracker's fixed lists over the tracked repos' PRs: needs my review, my teams, returned to me, tracked
repos, mine. A PR is in every bucket it matches.
_Avoid_: tab, folder, filter

**My teams**:
The reviewer's GitHub teams they ticked as their own: PRs whose review is asked of one get its chip and the my teams
bucket. Unticked teams still count for GitHub's "review requested" of the reviewer.

**Tracked repo**:
A repository the tracker lists PRs from: only tracked repos' PRs are listed. Its rule says which of them fill the
tracked repos bucket: all, those asking the reviewer or their teams, or only the reviewer's. Tracking it clones it.
_Avoid_: watched repo, subscribed repo

**Clone**:
reviewroom's own full clone of a GitHub repository, in `reposDir`: every review of the repository's PRs reads its code
from it, never the reviewer's checkout. Local work (a branch, uncommitted changes) is reviewed in the checkout.
_Avoid_: mirror, cache, internal checkout

**PR worktree**:
A PR review's own git worktree of its repository's clone, detached at the PR's head
(`<reposDir>/.worktrees/<owner>/<repo>/<n>`): the review server, the symbol index and the assistant all work there.
`pr` makes or moves it; removing the review deletes it.
_Avoid_: checkout (for a PR), sandbox

**Returned**:
A PR the reviewer reviewed whose author has pushed since: it is back with the reviewer.
_Avoid_: re-requested, updated

**Tracking**:
What tracks a PR, shown as chips: asked of the reviewer, of one of their teams (or of a team they are in through a
nested one, when GitHub doesn't say which), returned, or theirs; with none, only its repo's rule.
_Avoid_: why, reason, source

### Outside reviewroom

**CI checks**:
The results that CI reports for a commit on the PR.
_Avoid_: checks (bare)
