// What the Open PRs tab shows, as pure functions of the tracker's snapshot and the tab's own state: which rows
// pass the rail's filters, how they group, what each tile and rail entry counts, which PRs have sat without a review,
// and the GitHub search that lists the same PRs. views/inbox.ts renders them; inbox.model.test.ts checks them.
import type { Bucket, InboxRow, JobStep, ReviewJob, Team, TrackerConfig } from './tracker.shared';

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
  if (row.pr.reviews > 0 || !row.pr.createdAt) return null;
  const days = Math.floor((now - Date.parse(row.pr.createdAt)) / DAY);
  return days >= IDLE_DAYS ? days : null;
}

/** Does the PR involve this team: asked of it, or listed for it. */
const hasTeam = (row: InboxRow, team: string) => {
  const t = team.toLowerCase();
  return row.pr.requested.teams.some((x) => x.slug.toLowerCase() === t) || row.tracking.some((w) => w.kind === 'team' && w.team.toLowerCase() === t);
};

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Rows in the bucket that pass the rail's state, team and repo filters. */
export function filterRows(rows: readonly InboxRow[], f: InboxFilter): InboxRow[] {
  return rows.filter(
    (r) =>
      r.buckets.includes(f.bucket) &&
      (r.pr.isDraft ? f.drafts : f.ready) &&
      (!f.failing || r.pr.checks.state === 'failure') &&
      (!f.team || hasTeam(r, f.team)) &&
      (!f.repos.length || f.repos.some((x) => same(x, r.pr.repo))),
  );
}

/** A row's group name for `by`: its repo, its first team (or why it is mine), its author; '' for none. */
function groupOf(row: InboxRow, by: InboxGroup): string {
  switch (by) {
    case 'repo':
      return row.pr.repo;
    case 'author':
      return row.pr.author?.login ?? 'unknown author';
    case 'none':
      return '';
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

/** Rows grouped by `by`, in the order of each group's first row, so the sort decides which group leads. */
export function groupRows(rows: readonly InboxRow[], by: InboxGroup): [string, InboxRow[]][] {
  const out = new Map<string, InboxRow[]>();
  for (const r of rows) {
    const k = groupOf(r, by);
    out.set(k, [...(out.get(k) ?? []), r]);
  }
  return [...out];
}

/** Each tile's second line: what is new or notable in its bucket. */
export function tileSub(bucket: Bucket, rows: readonly InboxRow[], config: TrackerConfig, teams: readonly Team[], now: number): string {
  const inIt = rows.filter((r) => r.buckets.includes(bucket) && !r.pr.isDraft);
  switch (bucket) {
    case 'mine-to-review': {
      if (!inIt.length) return 'nothing waiting';
      const direct = inIt.filter((r) => r.tracking.some((w) => w.kind === 'me')).length;
      return `${direct} asked of you · ${inIt.length - direct} of your teams`;
    }
    case 'my-teams': {
      if (!config.teams.length) return 'pick teams in Identity & teams';
      const names = config.teams.map((slug) => teams.find((t) => t.slug.toLowerCase() === slug.toLowerCase())?.name ?? slug.split('/')[1]);
      return names.length > 2 ? `${names.slice(0, 2).join(' · ')} +${names.length - 2}` : names.join(' · ');
    }
    case 'returned':
      return 'pushed after your review';
    case 'tracked': {
      if (!config.repos.length) return 'track repos to fill this';
      const today = inIt.filter((r) => now - Date.parse(r.pr.updatedAt) < DAY).length;
      return `${today} updated today`;
    }
    case 'authored': {
      const idle = inIt.filter((r) => idleDays(r, now) !== null).length;
      return idle ? `${idle} open ${IDLE_DAYS}+ days, no review` : 'none waiting long';
    }
  }
}

/** The rail's teams: every team the viewer is in that has a PR here or is ticked, ticked first, with counts. */
export function railTeams(rows: readonly InboxRow[], config: TrackerConfig, teams: readonly Team[]) {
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
export function railRepos(rows: readonly InboxRow[], config: TrackerConfig, f: InboxFilter) {
  const shown = filterRows(rows, { ...f, repos: [] });
  return config.repos
    .map(({ repo, show }) => ({ repo, show, on: f.repos.some((x) => same(x, repo)), count: shown.filter((r) => same(r.pr.repo, repo)).length }))
    .sort((a, b) => a.repo.split('/')[1].localeCompare(b.repo.split('/')[1]) || a.repo.localeCompare(b.repo));
}

/** The GitHub search for what the tab lists (as cli/hub/tracker/queries.ts asks it), to open on github.com.
 *  Null when one search can't say it: several teams at once, or no repo tracked. */
export function githubSearch(f: InboxFilter, config: TrackerConfig): string | null {
  const q = ['is:pr', 'is:open', 'archived:false'];
  switch (f.bucket) {
    case 'mine-to-review':
      q.push('review-requested:@me');
      break;
    case 'my-teams': {
      const team = f.team ?? (config.teams.length === 1 ? config.teams[0] : null);
      if (!team) return null;
      q.push(`team-review-requested:${team}`);
      break;
    }
    case 'returned':
      q.push('reviewed-by:@me', '-author:@me');
      break;
    case 'tracked':
      break;
    case 'authored':
      q.push('author:@me');
      break;
  }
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

// ------------------------------------------------------------ the Review job, as the drawer lists it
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
export function jobSteps(job: Pick<ReviewJob, 'mode' | 'step' | 'routeId' | 'drafts'>): { label: string; state: StepState }[] {
  const steps = job.mode === 'setup' ? SETUP_STEPS : STEPS;
  const at = steps.findIndex((x) => x.steps.includes(job.step));
  const failedAt = job.step !== 'failed' ? -1 : !job.routeId ? 0 : job.mode === 'setup' ? 1 : job.drafts ? 2 : 1;
  return steps.map(({ label }, i) => ({
    label,
    state: failedAt >= 0 ? (i < failedAt ? 'done' : i === failedAt ? 'failed' : 'todo') : job.step === 'ready' || i < at ? 'done' : i === at ? 'now' : 'todo',
  }));
}
