// What the Open PRs tab shows, as pure functions of the tracker's snapshot and the tab's own state: which rows
// pass the rail's filters, how they group, what each rail entry counts, which PRs have sat without a review, who has
// reviewed each and for which team, where its review stands, and the GitHub search that lists the same PRs. views/inbox.ts renders them; inbox.model.test.ts checks them.
import { whyEmpty, type FilterSpec } from './table';
import { phaseOf, type Phase } from './reviews.model';
import { BUCKET_SEARCH, BUCKETS, jobRunning, OPEN_PRS, sameName, type Bucket, type InboxRow, type JobStep, type PrReview, type ReviewJob, type Team, type TrackedPr, type ResolvedConfig } from './tracker.shared';

export type InboxGroup = 'repo' | 'team' | 'author' | 'none';

/** The tab's filters (State.inbox, without its sort and text query, which the table applies). */
export interface InboxFilter {
  bucket: Bucket;
  /** Ready for review (not drafts), drafts, or both; CI failing narrows either. */
  ready: boolean;
  drafts: boolean;
  failing: boolean;
  /** A team (`org/slug`) picked in the rail. */
  team: string | null;
  /** Tracked repos (`owner/name`) picked in the rail; none picked shows every tracked repo. */
  repos: string[];
}

const DAY = 86_400_000;
/** A PR open this long with no approving or changes-requested review is flagged idle. */
const IDLE_DAYS = 2;

/** Whole days a PR has been open without a review, when that is IDLE_DAYS or more (else null). */
export function idleDays(row: InboxRow, now: number): number | null {
  if (row.pr.reviewers.length || !row.pr.createdAt) return null;
  const days = Math.floor((now - Date.parse(row.pr.createdAt)) / DAY);
  return days >= IDLE_DAYS ? days : null;
}

/** Does the PR involve this team: asked of it, or listed for it. */
const hasTeam = (row: InboxRow, team: string) => row.pr.requested.teams.some((x) => sameName(x.slug, team)) || row.tracking.some((w) => w.kind === 'team' && sameName(w.team, team));

/** Rows in the bucket that pass the rail's state, team and repo filters. */
export function filterRows(rows: readonly InboxRow[], f: InboxFilter): InboxRow[] {
  return rows.filter(
    (r) =>
      r.buckets.includes(f.bucket) &&
      (r.pr.isDraft ? f.drafts : f.ready) &&
      (!f.failing || r.pr.checks.state === 'failure') &&
      (!f.team || hasTeam(r, f.team)) &&
      (!f.repos.length || f.repos.some((x) => sameName(x, r.pr.repo))),
  );
}

type Filters = InboxFilter & { query: string };
/** The rail's filters: the bar's chips and an empty list's reasons. */
export const FILTERS: FilterSpec<Filters>[] = [
  { label: (f) => `team ${f.team?.split('/')[1]}`, on: (f) => !!f.team, clear: () => ({ team: null }), tone: 'is-team' },
  { label: (f) => `repo ${f.repos.map((r) => r.split('/')[1]).join(', ')}`, on: (f) => f.repos.length > 0, clear: () => ({ repos: [] }) },
  { label: () => 'CI failing only', on: (f) => f.failing, clear: () => ({ failing: false }) },
  { label: (f) => (f.drafts ? 'drafts only' : 'no state ticked'), on: (f) => !f.ready, clear: () => ({ ready: true }) },
];
/** Only one repo is picked, and nothing else: the empty list is about that repo. */
export const oneRepo = (f: Filters) => (f.repos.length === 1 && !f.query && FILTERS.filter((s) => s.on(f)).length === 1 ? f.repos[0] : null);

/** Why the tab lists nothing: the filters on, and the tile with the most rows under them (for one repo: Tracked repos,
 *  so its open PRs are one click away). Null when nothing is on and no tile has rows. */
export function inboxWhy(rows: readonly InboxRow[], f: Filters) {
  const count = (bucket: Bucket) => ({ tile: bucket, n: filterRows(rows, { ...f, bucket }).length });
  const best = oneRepo(f) ? count('tracked') : BUCKETS.map(count).sort((a, b) => b.n - a.n)[0];
  return whyEmpty(FILTERS, f, best.n && best.tile !== f.bucket ? best : null);
}

/** A row's group name for `by`: its repo, its first team (or why it is mine), its author. */
function groupOf(row: InboxRow, by: Exclude<InboxGroup, 'none'>): string {
  switch (by) {
    case 'repo':
      return row.pr.repo;
    case 'author':
      return row.pr.author?.login ?? 'unknown author';
    case 'team': {
      const team = row.tracking.find((w) => w.kind === 'team');
      if (team?.kind === 'team') return `@${team.team.split('/')[1]}`;
      if (row.tracking.some((w) => w.kind === 'me')) return 'asked of you';
      if (row.tracking.some((w) => w.kind === 'via-team')) return 'a team of yours';
      if (row.tracking.some((w) => w.kind === 'returned')) return 'returned to you';
      if (row.tracking.some((w) => w.kind === 'author')) return 'yours';
      return 'tracked repos';
    }
  }
}

/** What a row is grouped by for `by` (table.ts groupBy); null for none. */
export const groupKey = (by: InboxGroup) => (by === 'none' ? null : (r: InboxRow) => groupOf(r, by));

/** The rail's teams: every team the viewer is in that has a PR here or is ticked, ticked first, with counts. */
export function railTeams(rows: readonly InboxRow[], config: ResolvedConfig, teams: readonly Team[]) {
  const ticked = new Set(config.teams.map((t) => t.toLowerCase()));
  const named = new Map(teams.map((t) => [t.slug.toLowerCase(), t]));
  const slugs = new Map<string, string>(); // lower -> as spelled
  for (const t of config.teams) slugs.set(t.toLowerCase(), t);
  for (const r of rows) for (const w of r.tracking) if (w.kind === 'team') slugs.set(w.team.toLowerCase(), w.team);
  return [...slugs]
    .map(([low, slug]) => ({ slug, name: named.get(low)?.name ?? rows.flatMap((r) => r.pr.requested.teams).find((t) => t.slug.toLowerCase() === low)?.name ?? slug.split('/')[1], ticked: ticked.has(low), count: rows.filter((r) => !r.pr.isDraft && hasTeam(r, slug)).length }))
    .sort((a, b) => Number(b.ticked) - Number(a.ticked) || b.count - a.count || a.name.localeCompare(b.name));
}

/** The rail's repo picker: every tracked repo by name, each with how many rows it would add under the tab's other filters. */
export function railRepos(rows: readonly InboxRow[], config: ResolvedConfig, f: InboxFilter) {
  const shown = filterRows(rows, { ...f, repos: [] });
  return config.repos
    .map(({ repo, show }) => ({ repo, show, on: f.repos.some((x) => sameName(x, repo)), count: shown.filter((r) => sameName(r.pr.repo, repo)).length }))
    .sort((a, b) => a.repo.split('/')[1].localeCompare(b.repo.split('/')[1]) || a.repo.localeCompare(b.repo));
}

/** The GitHub search for what the tab lists (as cli/hub/tracker/queries.ts asks it), to open on github.com.
 *  Null when one search can't say it: several teams at once, or no repo tracked. */
export function githubSearch(f: InboxFilter, config: ResolvedConfig): string | null {
  const q: string[] = [OPEN_PRS];
  if (f.bucket === 'my-teams') {
    const team = f.team ?? (config.teams.length === 1 ? config.teams[0] : null);
    if (!team) return null;
    q.push(`team-review-requested:${team}`);
  } else if (f.bucket !== 'tracked') q.push(BUCKET_SEARCH[f.bucket]);
  // the tab lists only tracked repos: the picked ones, else all (repeated repo: qualifiers are ORed)
  const repos = f.repos.length ? f.repos : config.repos.map((r) => r.repo);
  if (!repos.length) return null;
  q.push(...repos.map((r) => `repo:${r}`));
  if (f.team && f.bucket !== 'my-teams') q.push(`team-review-requested:${f.team}`);
  if (!f.drafts) q.push('draft:false');
  else if (!f.ready) q.push('draft:true');
  if (f.failing) q.push('status:failure');
  return `https://${config.host}/pulls?q=${encodeURIComponent(q.join(' '))}`;
}

// ------------------------------------------------------------ the Review job, as the snapshot lists it
const STEPS: { steps: JobStep[]; label: string }[] = [
  { steps: ['fetching'], label: 'Fetch the pull request and set up its review' },
  { steps: ['starting'], label: 'Start the review' },
  { steps: ['generating'], label: 'The assistant writes the walkthrough and report' },
  { steps: ['ready'], label: 'Ready to read' },
];
const SETUP_STEPS: typeof STEPS = [STEPS[0], { steps: ['ready'], label: 'Set up: Play it from Active reviews' }];
export type StepState = 'done' | 'now' | 'failed' | 'todo';

/** Each step of a job with its state. A failed job failed at the first step it hadn't finished: Add had made the
 *  folder (routeId) or not; once generating, it had drafts or reached that step. */
export function jobSteps(job: Pick<ReviewJob, 'mode' | 'step' | 'routeId' | 'drafts' | 'cloning'>): { label: string; state: StepState }[] {
  const steps = job.mode === 'setup' ? SETUP_STEPS : STEPS;
  const at = steps.findIndex((x) => x.steps.includes(job.step));
  const failedAt = job.step !== 'failed' ? -1 : !job.routeId ? 0 : job.mode === 'setup' ? 1 : job.drafts ? 2 : 1;
  return steps.map(({ label }, i) => ({
    label: i === 0 && job.cloning ? 'Waiting for the repository’s clone' : label,
    state: failedAt >= 0 ? (i < failedAt ? 'done' : i === failedAt ? 'failed' : 'todo') : job.step === 'ready' || i < at ? 'done' : i === at ? 'now' : 'todo',
  }));
}

/**
 * The review a PR's Open link goes to: its review while that runs, else the one its job is writing. Null when none
 * runs: a stopped review's page is gone (r/<id>/ answers 404) until Play starts it.
 */
export function openRoute(review: PrReview | null | undefined, job: Pick<ReviewJob, 'step' | 'routeId'> | undefined): string | null {
  if (review) return review.stopped ? null : review.routeId;
  return job?.routeId && (job.step === 'generating' || job.step === 'ready') ? job.routeId : null;
}

// ------------------------------------------------------------ the snapshot: who has reviewed, and the review's phase
export type ReviewState = 'changes' | 'approved' | 'waiting';
/** One line of the snapshot's Reviews: a team (reviewed on its behalf, or asked) or a person, and where it stands. */
export interface ReviewLine {
  kind: 'team' | 'user';
  /** A team's name, or a login. */
  who: string;
  /** A team's `org/slug`. */
  slug?: string;
  state: ReviewState;
  /** Who reviewed (for a team, the member who did); null while it waits. */
  by: { login: string; avatarUrl: string | null } | null;
}
const STATE_ORDER: Record<ReviewState, number> = { changes: 0, approved: 1, waiting: 2 };

/** Each team and person's review: one line per team a review was made on behalf of (else per reviewer), then each one
 *  still asked; asked again after reviewing waits again. Changes requested first, then approvals, then those waiting;
 *  teams before people. */
export function reviewLines(p: Pick<TrackedPr, 'reviewers' | 'requested'>): ReviewLine[] {
  const asked = (l: ReviewLine) => (l.kind === 'team' ? p.requested.teams.some((t) => sameName(t.slug, l.slug ?? '')) : p.requested.users.some((u) => sameName(u, l.who)));
  const lines: ReviewLine[] = p.reviewers.flatMap((r): ReviewLine[] => {
    const state: ReviewState = r.state === 'APPROVED' ? 'approved' : 'changes';
    const by = { login: r.login, avatarUrl: r.avatarUrl };
    return r.teams.length ? r.teams.map((t) => ({ kind: 'team', who: t.name, slug: t.slug, state, by })) : [{ kind: 'user', who: r.login, state, by }];
  });
  for (const l of lines) if (asked(l)) l.state = 'waiting';
  for (const t of p.requested.teams) if (!lines.some((l) => l.kind === 'team' && sameName(l.slug ?? '', t.slug))) lines.push({ kind: 'team', who: t.name, slug: t.slug, state: 'waiting', by: null });
  for (const u of p.requested.users) if (!lines.some((l) => l.kind === 'user' && sameName(l.who, u))) lines.push({ kind: 'user', who: u, state: 'waiting', by: null });
  return lines.sort((a, b) => STATE_ORDER[a.state] - STATE_ORDER[b.state] || Number(a.kind === 'user') - Number(b.kind === 'user'));
}

/** Where a PR's review stands: a Review just started is writing round 1; none when it has no review. */
export const prPhase = (review: PrReview | null, job: ReviewJob | undefined): Phase | null =>
  jobRunning(job) ? { kind: 'writing', round: 1 } : review ? phaseOf(review) : null;
