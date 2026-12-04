import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { TrackedPr, TrackerConfig as Config } from '../../../src/hub/tracker.shared.ts';
import { TrackerConfig } from './schema.ts';
import { classify } from './classify.ts';
import { fetchAll, toTrackedPr, type Fetched, type GitHubApi } from './fetch.ts';
import { ConfigConflict, pruneState, readConfig, writeConfig } from './files.ts';
import { hasReadOrg, parseSso, readIdentity } from './identity.ts';
import { operatorCount, REPO_BATCH, repoDocuments, searchDocument, searches } from './queries.ts';

const config = (o: Partial<Config> = {}) => TrackerConfig.parse(o);
const pr = (n: number, o: Partial<TrackedPr> = {}): TrackedPr => ({
  url: `https://github.com/acme/api/pull/${n}`, repo: 'acme/api', number: n, title: `PR ${n}`, author: { login: 'bob', avatarUrl: null },
  isDraft: false, createdAt: '2026-12-01T00:00:00Z', updatedAt: `2026-12-0${n}T00:00:00Z`, baseRef: 'main', headRef: `b${n}`, headOid: `head${n}`,
  additions: 1, deletions: 1, changedFiles: 1, reviewDecision: null, approvals: 0, reviews: 0, checks: { state: 'none', passed: 0, failed: 0, pending: 0 },
  requested: { users: [], teams: [] }, myReviewOid: null, ...o,
});
const fetched = (o: Partial<Fetched>): Fetched => ({ viewer: 'me', searches: new Map(), repos: new Map(), errors: [], ...o });
const state = { hidden: [] };

describe('queries', () => {
  test('three searches however many teams are ticked, all within GitHub operator limits', () => {
    const list = searches();
    expect(list.map((s) => s.source)).toEqual(['mine-to-review', 'returned', 'authored']);
    for (const s of list) expect(operatorCount(s.query)).toBeLessThanOrEqual(5);
    const doc = searchDocument(list);
    expect(doc.query).toContain('s_authored: search(type: ISSUE');
    expect(doc.variables.q_s_mine).toEndWith('sort:updated-desc');
  });

  test('tracked repos are batched into aliased documents', () => {
    const repos = Array.from({ length: REPO_BATCH * 2 + 1 }, (_, i) => `acme/r${i}`);
    const docs = repoDocuments(repos);
    expect(docs.map((d) => d.repos.length)).toEqual([REPO_BATCH, REPO_BATCH, 1]);
    expect(docs[2].variables).toEqual({ o0: 'acme', n0: `r${REPO_BATCH * 2}` });
  });
});

describe('fetch', () => {
  test('flattens a PR node: team requests, approvals, checks', () => {
    const p = toTrackedPr({
      url: 'u', number: 1, title: 't', repository: { nameWithOwner: 'acme/api' }, author: null, headRefOid: 'h',
      reviewRequests: { nodes: [{ requestedReviewer: { __typename: 'Team', slug: 'feed', name: 'Feed Delivery Team', organization: { login: 'acme' } } }, { requestedReviewer: { __typename: 'User', login: 'me' } }] },
      latestOpinionatedReviews: { nodes: [{ state: 'APPROVED' }, { state: 'CHANGES_REQUESTED' }] },
      viewerLatestReview: { commit: { oid: 'old' } },
      commits: { nodes: [{ commit: { statusCheckRollup: { state: 'FAILURE', contexts: { checkRunCountsByState: [{ state: 'SUCCESS', count: 3 }, { state: 'FAILURE', count: 1 }], statusContextCountsByState: [{ state: 'PENDING', count: 2 }] } } } }] },
    })!;
    expect(p.requested).toEqual({ users: ['me'], teams: [{ slug: 'acme/feed', name: 'Feed Delivery Team' }] });
    expect(p.approvals).toBe(1);
    expect(p.checks).toEqual({ state: 'failure', passed: 3, failed: 1, pending: 2 });
    expect(p.myReviewOid).toBe('old');
    expect(toTrackedPr(null)).toBeNull();
  });

  test('a refresh is 3 searches + one request per REPO_BATCH tracked repos, whatever the teams', async () => {
    let requests = 0;
    const gh: GitHubApi = { request: async () => ({ data: null, headers: {} }), graphql: async () => (requests++, {}) as never };
    await fetchAll(gh, searches(), Array.from({ length: REPO_BATCH + 5 }, (_, i) => `acme/r${i}`));
    expect(requests).toBe(3 + 2);
  });

  test('one request per search; a failing one (partial data, or a GitHub 502) keeps the others', async () => {
    const node = { url: 'https://github.com/acme/api/pull/1', number: 1, title: 't', repository: { nameWithOwner: 'acme/api' } };
    const seen: string[] = [];
    const gh: GitHubApi = {
      request: async () => ({ data: null, headers: {} }),
      graphql: async (_query, vars) => {
        const alias = Object.keys(vars ?? {})[0].slice(2);
        seen.push(alias);
        if (alias === 's_returned') {
          throw Object.assign(new Error('partial'), {
            data: { viewer: { login: 'me' }, s_returned: null },
            errors: [{ message: 'Resource protected by organization SAML enforcement', path: ['s_returned'] }],
          });
        }
        if (alias === 's_authored') throw Object.assign(new Error('<html>502 Bad Gateway</html>'), { status: 502 });
        return { viewer: { login: 'me' }, [alias]: { issueCount: alias === 's_mine' ? 1 : 0, nodes: alias === 's_mine' ? [node] : [] } } as never;
      },
    };
    const f = await fetchAll(gh, searches(), []);
    expect(seen).toEqual(['s_mine', 's_returned', 's_authored']);
    expect(f.viewer).toBe('me');
    expect(f.searches.get('s_mine')!.prs.map((p) => p.number)).toEqual([1]);
    expect(f.errors).toEqual([
      { source: 'returned', message: 'Resource protected by organization SAML enforcement' },
      { source: 'authored', message: 'GitHub answered 502 (it timed out or is down; Refresh to retry)' },
    ]);
  });
});

describe('classify', () => {
  test('direct vs team requests, returned only after a push, tracked show filters, hidden, untracked repos', () => {
    const direct = pr(1, { requested: { users: ['me'], teams: [] } });
    const team = pr(2, { requested: { users: [], teams: [{ slug: 'acme/feed', name: 'Feed' }] } });
    const reviewedNoPush = pr(3, { myReviewOid: 'head3' });
    const reviewedPushed = pr(4, { myReviewOid: 'old' });
    const other = pr(5);
    const hidden = pr(6, { requested: { users: ['me'], teams: [] } });
    const untracked = pr(7, { repo: 'acme/web', url: 'https://github.com/acme/web/pull/7', requested: { users: ['me'], teams: [] } });
    const { rows, totals } = classify({
      fetched: fetched({
        searches: new Map([
          ['s_mine', { prs: [direct, team, hidden, untracked], total: 4 }], // "my teams" comes from here: no search of its own
          ['s_returned', { prs: [reviewedNoPush, reviewedPushed], total: 2 }],
        ]),
        repos: new Map([['acme/api', [team, other]]]),
      }),
      config: config({ teams: ['acme/feed'], repos: [{ repo: 'acme/api', show: 'my-teams' }] }),
      state: { hidden: [hidden.url] },
      teams: [{ slug: 'acme/feed', name: 'Feed', org: 'acme', members: 3, parent: null }],
    });
    const by = new Map(rows.map((r) => [r.pr.number, r]));
    expect([...by.keys()]).toEqual([4, 2, 1]); // newest first; 3 not pushed since my review, 5 filtered by show, 6 hidden, 7 in an untracked repo
    expect(by.get(1)!.tracking).toEqual([{ kind: 'me' }]);
    expect(by.get(2)!.buckets).toEqual(['mine-to-review', 'my-teams', 'tracked']);
    expect(by.get(2)!.tracking).toEqual([{ kind: 'team', team: 'acme/feed', name: 'Feed' }]);
    expect(by.get(4)!.tracking).toEqual([{ kind: 'returned' }]);
    expect(totals['mine-to-review']).toBe(2);
  });

  test('a request GitHub calls mine, with no direct one, names its teams (a parent of my team counts)', () => {
    const viaParent = pr(1, { requested: { users: ['someone'], teams: [{ slug: 'acme/infra', name: 'Infra' }] } });
    const { rows } = classify({ fetched: fetched({ searches: new Map([['s_mine', { prs: [viaParent], total: 1 }]]) }), config: config({ repos: [{ repo: 'acme/api', show: 'mine' }] }), state, teams: [] });
    expect(rows[0].tracking).toEqual([{ kind: 'team', team: 'acme/infra', name: 'Infra' }]);
  });

  test("totals count listed rows, not GitHub's total (which spans untracked repos)", () => {
    const { totals } = classify({ fetched: fetched({ searches: new Map([['s_authored', { prs: [pr(1)], total: 140 }]]) }), config: config({ repos: [{ repo: 'acme/api', show: 'all' }] }), state, teams: [] });
    expect(totals.authored).toBe(1);
  });
});

describe('identity', () => {
  test('scopes and SSO headers', () => {
    expect(hasReadOrg({ 'x-oauth-scopes': 'repo, read:org' })).toBe(true);
    expect(hasReadOrg({ 'x-oauth-scopes': 'repo' })).toBe(false);
    expect(hasReadOrg({})).toBeNull();
    expect(parseSso({ 'x-github-sso': 'partial-results; organizations=21955855,20582480' })).toEqual({ url: null, orgIds: ['21955855', '20582480'] });
    expect(parseSso({ 'x-github-sso': 'required; url=https://github.com/orgs/acme/sso?authorization_request=x' })!.url).toStartWith('https://github.com/orgs/acme/sso');
  });

  test('teams with slugs, orgs hidden by SSO named from /user/orgs', async () => {
    const gh: GitHubApi = {
      graphql: async () => ({}) as never,
      request: async (route) => {
        if (route === 'GET /user') return { data: { login: 'me' }, headers: { 'x-oauth-scopes': 'repo, read:org' } };
        if (route === 'GET /user/orgs') return { data: [{ login: 'acme', id: 1 }, { login: 'moj', id: 2 }], headers: { 'x-github-sso': 'partial-results; organizations=2' } };
        return { data: [{ slug: 'feed', name: 'Feed Delivery Team', members_count: 14, organization: { login: 'acme' }, parent: { slug: 'platform' } }], headers: {} };
      },
    };
    const id = await readIdentity(gh, 'github.com');
    expect(id.login).toBe('me');
    expect(id.teams).toEqual([{ slug: 'acme/feed', name: 'Feed Delivery Team', org: 'acme', members: 14, parent: 'acme/platform' }]);
    expect(id.ssoOrgs).toEqual([{ org: 'moj', url: null }]);
  });
});

describe('files', () => {
  const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'rr-tracker-')), 'tracker.json');

  test('missing file: defaults; a write keeps unknown keys and refuses a stale version', () => {
    const file = tmp();
    expect(readConfig(file)).toMatchObject({ exists: false, error: null, config: { host: 'github.com', teams: [], repos: [] } });
    writeConfig({ teams: ['acme/feed'] }, null, file);
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    fs.writeFileSync(file, JSON.stringify({ ...raw, note: 'mine' }));
    const v = readConfig(file).version;
    writeConfig({ repos: [{ repo: 'acme/api', show: 'all' }] }, v, file);
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toMatchObject({ note: 'mine', teams: ['acme/feed'], repos: [{ repo: 'acme/api', show: 'all' }] });
    expect(() => writeConfig({ teams: [] }, v, file)).toThrow(ConfigConflict);
  });

  test('a broken file is reported, never overwritten', () => {
    const file = tmp();
    fs.writeFileSync(file, '{ nope');
    const read = readConfig(file);
    expect(read.error).toContain('not valid JSON');
    expect(() => writeConfig({ teams: [] }, read.version, file)).toThrow(ConfigConflict);
    expect(fs.readFileSync(file, 'utf8')).toBe('{ nope');
  });

  test('pruning keeps only PRs still returned', () => {
    expect(pruneState({ hidden: ['a', 'c'] }, new Set(['a']))).toEqual({ hidden: ['a'] });
  });
});
