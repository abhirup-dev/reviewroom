import { expect, test } from 'bun:test';
import type { InboxRow, TrackedPr, TrackerConfig } from './tracker.shared';
import { ago, NOW, trackedPr } from './tracker.fixtures.shared';
import { filterRows, githubSearch, groupKey, idleDays, jobSteps, openRoute, railRepos, railTeams, tileSub, whyEmpty, type InboxFilter } from './inbox.model';

const row = (n: number, over: Partial<InboxRow> = {}, p: Partial<TrackedPr> = {}): InboxRow => ({ pr: trackedPr(n, p), buckets: ['mine-to-review'], tracking: [{ kind: 'me' }], review: null, ...over });
const teamTracking = (team: string, name = team.split('/')[1]) => ({ kind: 'team' as const, team, name });
const config = (over: Partial<TrackerConfig> = {}): TrackerConfig => ({ host: 'github.com', teams: [], repos: [], ...over });
const filter = (over: Partial<InboxFilter> = {}): InboxFilter => ({ bucket: 'mine-to-review', ready: true, drafts: false, failing: false, team: null, repos: [], ...over });

test('idle: open two days or more with no approving or changes-requested review', () => {
  expect(idleDays(row(1, {}, { createdAt: ago(1.9) }), NOW)).toBeNull();
  expect(idleDays(row(1, {}, { createdAt: ago(3.2) }), NOW)).toBe(3);
  expect(idleDays(row(1, {}, { createdAt: ago(9), reviews: 1 }), NOW)).toBeNull();
});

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

test('by team, a PR with no team is grouped by what tracks it', () => {
  const byTeam = [row(1, { tracking: [teamTracking('acme/feed')] }), row(2), row(3, { tracking: [{ kind: 'returned' }] }), row(4, { tracking: [{ kind: 'author' }] }), row(5, { tracking: [] })];
  expect(byTeam.map(groupKey('team')!)).toEqual(['@feed', 'asked of you', 'returned to you', 'yours', 'tracked repos']);
  expect(groupKey('author')!(row(1, {}, { author: null }))).toBe('unknown author');
  expect(groupKey('none')).toBeNull();
});

test('tile lines', () => {
  const rows = [row(1), row(2, {}, { isDraft: true }), row(6, { tracking: [teamTracking('acme/feed')] }), row(3, { buckets: ['tracked'] }, { updatedAt: ago(3) }), row(4, { buckets: ['tracked'] }), row(5, { buckets: ['authored'] }, { createdAt: ago(4) })];
  const teams = [{ slug: 'acme/feed', name: 'Feed', org: 'acme', members: 3, parent: null }];
  expect(tileSub('mine-to-review', rows, config(), [], NOW)).toBe('1 asked of you · 1 of your teams');
  expect(tileSub('mine-to-review', [], config(), [], NOW)).toBe('nothing waiting');
  expect(tileSub('my-teams', rows, config(), teams, NOW)).toBe('pick teams in Identity & teams');
  expect(tileSub('my-teams', rows, config({ teams: ['acme/feed', 'acme/a', 'acme/b'] }), teams, NOW)).toBe('Feed · a +1');
  expect(tileSub('tracked', rows, config(), [], NOW)).toBe('track repos to fill this');
  expect(tileSub('tracked', rows, config({ repos: [{ repo: 'acme/api', show: 'all' }] }), [], NOW)).toBe('1 updated today');
  expect(tileSub('authored', rows, config(), [], NOW)).toBe('1 open 2+ days, no review');
});

test('rail teams: ticked first, then by count; names from identity, else from the PRs, else the slug', () => {
  const rows = [
    row(1, { tracking: [teamTracking('acme/infra')] }, { requested: { users: [], teams: [{ slug: 'acme/infra', name: 'Infra' }] } }),
    row(2, { tracking: [teamTracking('acme/infra')] }),
    row(3, { tracking: [teamTracking('acme/ops')] }),
  ];
  const teams = [{ slug: 'acme/feed', name: 'Feed', org: 'acme', members: 3, parent: null }];
  expect(railTeams(rows, config({ teams: ['acme/feed'] }), teams)).toEqual([
    { slug: 'acme/feed', name: 'Feed', ticked: true, count: 0 },
    { slug: 'acme/infra', name: 'Infra', ticked: false, count: 2 },
    { slug: 'acme/ops', name: 'ops', ticked: false, count: 1 },
  ]);
});

test('rail repos: every tracked repo by name, picked or not, counting what it adds under the other filters', () => {
  const rows = [row(1, {}, { repo: 'acme/web' }), row(2), row(3), row(4, {}, { isDraft: true }), row(5, { buckets: ['tracked'] })];
  const c = config({ repos: [{ repo: 'acme/web', show: 'mine' }, { repo: 'acme/api', show: 'all' }, { repo: 'acme/quiet', show: 'all' }] });
  expect(railRepos(rows, c, filter({ repos: ['acme/web'] }))).toEqual([
    { repo: 'acme/api', show: 'all', on: false, count: 2 },
    { repo: 'acme/quiet', show: 'all', on: false, count: 0 },
    { repo: 'acme/web', show: 'mine', on: true, count: 1 },
  ]);
});

test('an empty list says which filters emptied it, and the way out to a tile with rows', () => {
  const rows = [row(1, { buckets: ['tracked'] }, { repo: 'acme/web' }), row(2, { buckets: ['tracked'] }, { repo: 'acme/web' }), row(3, { buckets: ['authored'] }, { repo: 'acme/api' })];
  const why = (f: Partial<InboxFilter & { query: string }>) => whyEmpty(rows, { ...filter(f), query: '', ...f });
  expect(why({ repos: ['acme/web'] })).toEqual({ on: [{ label: 'repo filter', patch: { repos: [] } }], elsewhere: { tile: 'tracked', n: 2 } });
  expect(why({})).toEqual({ on: [], elsewhere: { tile: 'tracked', n: 2 } });
  expect(why({ failing: true, query: 'x' })?.on.map((o) => o.patch)).toEqual([{ failing: false }, { query: '' }]);
  expect(why({ failing: true })?.elsewhere).toBeNull();
  expect(why({ bucket: 'tracked' })).toBeNull(); // nothing on, and this tile has the most
});

test('the GitHub search: one per bucket and filters; none for several teams at once', () => {
  const q = (f: Partial<InboxFilter>, c: Partial<TrackerConfig> = {}) => {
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

test('job steps: where it is, and where a failed one stopped', () => {
  const states = (job: Parameters<typeof jobSteps>[0]) => jobSteps(job).map((s) => s.state);
  expect(states({ mode: 'walkthrough', step: 'fetching', routeId: null, drafts: 0 })).toEqual(['now', 'todo', 'todo', 'todo']);
  expect(states({ mode: 'walkthrough', step: 'generating', routeId: 'r', drafts: 1 })).toEqual(['done', 'done', 'now', 'todo']);
  expect(states({ mode: 'walkthrough', step: 'ready', routeId: 'r', drafts: 3 })).toEqual(['done', 'done', 'done', 'done']);
  expect(states({ mode: 'walkthrough', step: 'failed', routeId: null, drafts: 0 })).toEqual(['failed', 'todo', 'todo', 'todo']);
  expect(states({ mode: 'walkthrough', step: 'failed', routeId: 'r', drafts: 0 })).toEqual(['done', 'failed', 'todo', 'todo']);
  expect(states({ mode: 'walkthrough', step: 'failed', routeId: 'r', drafts: 2 })).toEqual(['done', 'done', 'failed', 'todo']);
  expect(states({ mode: 'setup', step: 'ready', routeId: 'r', drafts: 0 })).toEqual(['done', 'done']);
  expect(states({ mode: 'setup', step: 'failed', routeId: 'r', drafts: 0 })).toEqual(['done', 'failed']);
});

test("a PR's Open link goes only to a review that runs: a stopped one's page is gone until Play", () => {
  const review = { routeId: 'r1', stopped: false, round: 1, generation: 'ready', waitingOn: null, newCommits: false } as const;
  expect(openRoute(review, undefined)).toBe('r1');
  expect(openRoute({ ...review, stopped: true }, { step: 'ready', routeId: 'r1' })).toBeNull();
  expect(openRoute(null, { step: 'generating', routeId: 'r2' })).toBe('r2');
  expect(openRoute(null, { step: 'fetching', routeId: 'r2' })).toBeNull();
});
