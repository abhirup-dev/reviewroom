import { expect, test } from 'bun:test';
import type { InboxRow, TrackedPr, ResolvedConfig } from './tracker.shared';
import { trackedPr } from './tracker.fixtures.shared';
import { filterRows, githubSearch, openRoute, prPhase, reviewLines, type InboxFilter } from './inbox.model';
import { phaseOf } from './reviews.model';

const row = (n: number, over: Partial<InboxRow> = {}, p: Partial<TrackedPr> = {}): InboxRow => ({ pr: trackedPr(n, p), buckets: ['mine-to-review'], tracking: [{ kind: 'me' }], review: null, ...over });
const teamTracking = (team: string, name = team.split('/')[1]) => ({ kind: 'team' as const, team, name });
const config = (over: Partial<ResolvedConfig> = {}): ResolvedConfig => ({ host: 'github.com', teams: [], repos: [], ...over });
const filter = (over: Partial<InboxFilter> = {}): InboxFilter => ({ bucket: 'mine-to-review', ready: true, drafts: false, failing: false, team: null, repos: [], ...over });

test('filters: the bucket, ready or drafts, failing CI, a team (asked of it or listed for it), picked repos (any case)', () => {
  const rows = [
    row(1),
    row(2, {}, { isDraft: true }),
    row(3, {}, { checks: { state: 'failure', passed: 0, failed: 1, pending: 0 } }),
    row(4, { buckets: ['tracked'] }),
    row(5, { tracking: [teamTracking('acme/feed')] }),
    row(6, {}, { requested: { users: [], teams: [{ slug: 'acme/feed', name: 'Feed' }] } }),
    row(7, {}, { repo: 'acme/Web' }),
  ];
  const n = (f: Partial<InboxFilter>) => filterRows(rows, filter(f)).map((r) => r.pr.number);
  expect(n({})).toEqual([1, 3, 5, 6, 7]);
  expect(n({ drafts: true })).toEqual([1, 2, 3, 5, 6, 7]);
  expect(n({ drafts: true, ready: false })).toEqual([2]);
  expect(n({ failing: true })).toEqual([3]);
  expect(n({ team: 'ACME/feed' })).toEqual([5, 6]);
  expect(n({ repos: ['acme/web'] })).toEqual([7]);
  expect(n({ repos: ['acme/web', 'acme/api'] })).toEqual([1, 3, 5, 6, 7]);
  expect(n({ bucket: 'tracked' })).toEqual([4]);
});

test('the GitHub search: one per bucket and filters; none for several teams at once', () => {
  const q = (f: Partial<InboxFilter>, c: Partial<ResolvedConfig> = {}) => {
    const url = githubSearch(filter(f), config(c));
    return url && decodeURIComponent(url.split('?q=')[1]);
  };
  const api = { repos: [{ repo: 'acme/api', show: 'all' as const }] };
  expect(q({}, api)).toBe('is:pr is:open archived:false review-requested:@me repo:acme/api draft:false');
  expect(q({ bucket: 'my-teams' }, { teams: ['acme/a', 'acme/b'] })).toBeNull();
  expect(q({ bucket: 'my-teams', team: 'acme/a' }, { teams: ['acme/a', 'acme/b'], ...api })).toBe('is:pr is:open archived:false team-review-requested:acme/a repo:acme/api draft:false');
  expect(q({ bucket: 'tracked' })).toBeNull(); // nothing tracked: nothing listed
  expect(q({ bucket: 'tracked', drafts: true, failing: true }, { repos: [{ repo: 'acme/api', show: 'all' }, { repo: 'acme/web', show: 'all' }] })).toBe(
    'is:pr is:open archived:false repo:acme/api repo:acme/web status:failure',
  );
  expect(q({ bucket: 'returned', repos: ['acme/web'], team: 'acme/a', drafts: true, ready: false }, api)).toBe('is:pr is:open archived:false reviewed-by:@me -author:@me repo:acme/web team-review-requested:acme/a draft:true');
  expect(githubSearch(filter(), config({ host: 'ghe.example', ...api }))).toStartWith('https://ghe.example/pulls?q=');
});

test("a PR's Open link goes only to a review that runs: a stopped one's page is gone until Play", () => {
  const review = { routeId: 'r1', stopped: false, round: 1, generation: 'ready', waitingOn: null, newCommits: false } as const;
  expect(openRoute(review, undefined)).toBe('r1');
  expect(openRoute({ ...review, stopped: true }, { step: 'ready', routeId: 'r1' })).toBeNull();
  expect(openRoute(null, { step: 'generating', routeId: 'r2' })).toBe('r2');
  expect(openRoute(null, { step: 'fetching', routeId: 'r2' })).toBeNull();
});

test("the snapshot's reviews: one line per team reviewed for, else per person; asked again waits again", () => {
  const sam = { login: 'sam', avatarUrl: null, state: 'APPROVED' as const, teams: [{ slug: 'acme/feed', name: 'Feed' }] };
  const kai = { login: 'kai', avatarUrl: null, state: 'CHANGES_REQUESTED' as const, teams: [] };
  const lee = { login: 'lee', avatarUrl: null, state: 'APPROVED' as const, teams: [] };
  const lines = reviewLines({ reviewers: [sam, kai, lee], requested: { users: ['Lee', 'mo'], teams: [{ slug: 'acme/web', name: 'Web' }] } });
  expect(lines.map((l) => [l.kind, l.who, l.state, l.by?.login ?? null])).toEqual([
    ['user', 'kai', 'changes', 'kai'],
    ['team', 'Feed', 'approved', 'sam'],
    ['team', 'Web', 'waiting', null],
    ['user', 'lee', 'waiting', 'lee'], // asked again after approving
    ['user', 'mo', 'waiting', null],
  ]);
});

test("a review's phase: ready once written, writing a round, active after round 1, stopped", () => {
  expect(phaseOf({ generation: 'ready', round: 1 })).toEqual({ kind: 'ready', round: 1 });
  expect(phaseOf({ generation: 'generating', round: 2 })).toEqual({ kind: 'writing', round: 2 });
  expect(phaseOf({ generation: 'ready', round: 3 })).toEqual({ kind: 'active', round: 3 });
  expect(phaseOf({ generation: 'idle', round: null })).toEqual({ kind: 'active', round: 1 }); // set up for your own agent
  expect(phaseOf({ stopped: true, generation: 'ready', round: 2 })).toEqual({ kind: 'stopped', round: 2 });
  expect(phaseOf({ generation: 'stopped', round: 1 }).kind).toBe('stopped');
  const review = { routeId: 'r1', stopped: false, round: 2, generation: 'ready', waitingOn: null, newCommits: false } as const;
  expect(prPhase(review, undefined)).toEqual({ kind: 'active', round: 2 });
  expect(prPhase(null, { step: 'fetching' } as never)).toEqual({ kind: 'writing', round: 1 });
  expect(prPhase(null, { step: 'failed' } as never)).toBeNull();
});
