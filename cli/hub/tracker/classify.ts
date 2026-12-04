// Pure: what the fetched PRs mean for the inbox. Only PRs in tracked repos are listed: the searches decide buckets, never
// which repos show. Each PR becomes one row, in every bucket it matches, with what tracks it (Tracking).
// Team requests are told apart from direct ones by reviewRequests, not by a second search;
// GitHub drops a team's request once any member reviews, so "my teams" shows what still waits on the team.
import { BUCKETS, type Bucket, type InboxRow, type PrReview, type Team, type TrackedPr, type TrackerConfig, type TrackerState, type Tracking } from '../../../src/hub/tracker.shared.ts';
import type { Fetched } from './fetch.ts';

export interface ClassifyInput {
  fetched: Fetched;
  config: TrackerConfig;
  state: TrackerState;
  /** Every team the viewer is in (identity), for chip names and for team requests to unticked teams. */
  teams: readonly Team[];
  /** The reviewroom review of a PR url, if any. */
  reviewOf?: (pr: TrackedPr) => PrReview | null;
}

const BUCKET_OF_ALIAS: Record<string, Bucket> = { s_mine: 'mine-to-review', s_returned: 'returned', s_authored: 'authored' };

const askedOf = (pr: TrackedPr, viewer: string | null) => viewer !== null && pr.requested.users.some((u) => u.toLowerCase() === viewer);

/** Each PR once, with every bucket it matched. */
function collect(fetched: Fetched, config: TrackerConfig) {
  const viewer = fetched.viewer?.toLowerCase() ?? null;
  const ticked = new Set(config.teams.map((t) => t.toLowerCase()));
  const trackedRepos = new Map(config.repos.map((r) => [r.repo.toLowerCase(), r.show]));
  const byUrl = new Map<string, { pr: TrackedPr; buckets: Set<Bucket> }>();
  const add = (pr: TrackedPr, bucket: Bucket) => {
    const e = byUrl.get(pr.url) ?? { pr, buckets: new Set<Bucket>() };
    e.buckets.add(bucket);
    byUrl.set(pr.url, e);
  };

  const askedOfTicked = (pr: TrackedPr) => pr.requested.teams.some((t) => ticked.has(t.slug.toLowerCase()));
  const returned = (pr: TrackedPr) => pr.myReviewOid !== null && pr.myReviewOid !== pr.headOid;

  // "my teams" has no search of its own (queries.ts): it is every fetched PR whose open requests name a ticked team
  const mayBeMyTeams = (pr: TrackedPr) => {
    if (askedOfTicked(pr)) add(pr, 'my-teams');
  };
  for (const [alias, { prs }] of fetched.searches) {
    const bucket = BUCKET_OF_ALIAS[alias];
    if (!bucket) continue;
    for (const pr of prs) {
      if (bucket !== 'returned' || returned(pr)) add(pr, bucket);
      mayBeMyTeams(pr);
    }
  }
  for (const [repo, prs] of fetched.repos) {
    const show = trackedRepos.get(repo.toLowerCase()) ?? 'all';
    for (const pr of prs) {
      const mine = askedOf(pr, viewer) || pr.author?.login.toLowerCase() === viewer;
      if (show === 'all' || (show === 'mine' && mine) || (show === 'my-teams' && (mine || askedOfTicked(pr)))) add(pr, 'tracked');
      mayBeMyTeams(pr);
    }
  }
  return byUrl.values();
}

/**
 * What tracks a PR besides its repo: asked of me, of a team I'm in (ticked or not), returned to me, mine.
 * GitHub's review-requested:@me already says the request is mine; without a direct one it came through a requested
 * team, even one /user/teams doesn't list (membership of a child team counts for its parent).
 */
function reasons(pr: TrackedPr, buckets: ReadonlySet<Bucket>, viewer: string | null, myTeams: ReadonlySet<string>): Tracking[] {
  const tracking: Tracking[] = [];
  const direct = askedOf(pr, viewer);
  const viaTeam = !direct && buckets.has('mine-to-review');
  if (direct) tracking.push({ kind: 'me' });
  for (const t of pr.requested.teams) if (viaTeam || myTeams.has(t.slug.toLowerCase())) tracking.push({ kind: 'team', team: t.slug, name: t.name });
  if (buckets.has('returned')) tracking.push({ kind: 'returned' });
  if (buckets.has('authored')) tracking.push({ kind: 'author' });
  return tracking;
}

export function classify({ fetched, config, state, teams, reviewOf = () => null }: ClassifyInput): { rows: InboxRow[]; totals: Partial<Record<Bucket, number>> } {
  const viewer = fetched.viewer?.toLowerCase() ?? null;
  const myTeams = new Set([...config.teams, ...teams.map((t) => t.slug)].map((t) => t.toLowerCase()));
  const tracked = new Set(config.repos.map((r) => r.repo.toLowerCase()));
  const hidden = new Set(state.hidden);
  const rows: InboxRow[] = [];
  for (const { pr, buckets } of collect(fetched, config)) {
    if (hidden.has(pr.url) || !tracked.has(pr.repo.toLowerCase())) continue;
    rows.push({
      pr,
      tracking: reasons(pr, buckets, viewer, myTeams),
      buckets: BUCKETS.filter((b) => buckets.has(b)),
      review: reviewOf(pr),
    });
  }
  rows.sort((a, b) => b.pr.updatedAt.localeCompare(a.pr.updatedAt));

  // the rows themselves: a search's own total counts untracked repos too
  const totals: Partial<Record<Bucket, number>> = {};
  for (const r of rows) for (const b of r.buckets) totals[b] = (totals[b] ?? 0) + 1;
  return { rows, totals };
}
