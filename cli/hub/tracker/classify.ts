// Pure: what the fetched PRs mean for the inbox. Only PRs in tracked repos are listed. A PR's buckets come from the
// searches and, for what they missed (each returns at most 100), from its repo's PRs: who review is asked of, its
// author, my latest review. Each PR becomes one row, in every bucket it matches, with what tracks it (Tracking).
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

/** Who I am to the tracker: my login, and the teams a request to which is mine (ticked, mine, and their parents). */
interface Me {
  login: string | null;
  teams: ReadonlySet<string>;
}

const askedOf = (pr: TrackedPr, me: Me) => me.login !== null && pr.requested.users.some((u) => u.toLowerCase() === me.login);
const myTeamsAsked = (pr: TrackedPr, me: Me) => pr.requested.teams.filter((t) => me.teams.has(t.slug.toLowerCase()));
const isAuthor = (pr: TrackedPr, me: Me) => me.login !== null && pr.author?.login.toLowerCase() === me.login;
const returned = (pr: TrackedPr) => pr.myReviewOid !== null && pr.myReviewOid !== pr.headOid;

/** Each PR once, with every bucket it matched. */
function collect(fetched: Fetched, config: TrackerConfig, me: Me) {
  const ticked = new Set(config.teams.map((t) => t.toLowerCase()));
  const trackedRepos = new Map(config.repos.map((r) => [r.repo.toLowerCase(), r.show]));
  const byUrl = new Map<string, { pr: TrackedPr; buckets: Set<Bucket> }>();
  const add = (pr: TrackedPr, bucket: Bucket) => {
    const e = byUrl.get(pr.url) ?? { pr, buckets: new Set<Bucket>() };
    e.buckets.add(bucket);
    byUrl.set(pr.url, e);
  };
  const askedOfTicked = (pr: TrackedPr) => pr.requested.teams.some((t) => ticked.has(t.slug.toLowerCase()));
  // "my teams" has no search of its own (queries.ts): it is every fetched PR whose open requests name a ticked team
  const mayBeMyTeams = (pr: TrackedPr) => {
    if (askedOfTicked(pr)) add(pr, 'my-teams');
  };

  for (const [alias, prs] of fetched.searches) {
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
      // what the searches say, for the PRs past their first page
      const asked = askedOf(pr, me) || myTeamsAsked(pr, me).length > 0;
      if (asked) add(pr, 'mine-to-review');
      if (isAuthor(pr, me)) add(pr, 'authored');
      else if (returned(pr)) add(pr, 'returned');
      const mine = askedOf(pr, me) || isAuthor(pr, me);
      if (show === 'all' || (show === 'mine' && mine) || (show === 'my-teams' && (mine || askedOfTicked(pr)))) add(pr, 'tracked');
      mayBeMyTeams(pr);
    }
  }
  return byUrl.values();
}

/**
 * What tracks a PR besides its repo: asked of me, of a team I'm in, returned to me, mine. A request GitHub calls mine
 * with no direct one came through a team, perhaps one /user/teams doesn't list: with one team requested, that one;
 * with several and none known, a neutral "via a team".
 */
function reasons(pr: TrackedPr, buckets: ReadonlySet<Bucket>, me: Me): Tracking[] {
  const tracking: Tracking[] = [];
  const direct = askedOf(pr, me);
  if (direct) tracking.push({ kind: 'me' });
  const viaTeam = !direct && buckets.has('mine-to-review');
  const known = myTeamsAsked(pr, me);
  const teams = known.length || !viaTeam || pr.requested.teams.length !== 1 ? known : pr.requested.teams;
  for (const t of teams) tracking.push({ kind: 'team', team: t.slug, name: t.name });
  if (viaTeam && !teams.length) tracking.push({ kind: 'via-team' });
  if (buckets.has('returned')) tracking.push({ kind: 'returned' });
  if (buckets.has('authored')) tracking.push({ kind: 'author' });
  return tracking;
}

export function classify({ fetched, config, state, teams, reviewOf = () => null }: ClassifyInput): { rows: InboxRow[]; totals: Partial<Record<Bucket, number>> } {
  // membership of a child team counts for its parent
  const mine = [...config.teams, ...teams.flatMap((t) => (t.parent ? [t.slug, t.parent] : [t.slug]))];
  const me: Me = { login: fetched.viewer?.toLowerCase() ?? null, teams: new Set(mine.map((t) => t.toLowerCase())) };
  const tracked = new Set(config.repos.map((r) => r.repo.toLowerCase()));
  const hidden = new Set(state.hidden);
  const rows: InboxRow[] = [];
  for (const { pr, buckets } of collect(fetched, config, me)) {
    if (hidden.has(pr.url) || !tracked.has(pr.repo.toLowerCase())) continue;
    rows.push({ pr, tracking: reasons(pr, buckets, me), buckets: BUCKETS.filter((b) => buckets.has(b)), review: reviewOf(pr) });
  }
  rows.sort((a, b) => b.pr.updatedAt.localeCompare(a.pr.updatedAt));
  const totals: Partial<Record<Bucket, number>> = {};
  for (const r of rows) for (const b of r.buckets) totals[b] = (totals[b] ?? 0) + 1;
  return { rows, totals };
}
