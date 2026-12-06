import { expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Hono } from 'hono';
import type { SessionInfo } from '../../../src/hub/model.shared.ts';
import { HUB_ACTIONS } from '../../../src/hub/model.shared.ts';
import type { RepoList, TrackerSnapshot } from '../../../src/hub/tracker.shared.ts';
import { fakeGitHub, searchAnswer } from './testing.ts';
import { trackerRoutes } from './routes.ts';
import { FORCE_MIN_MS, REFRESH_MS, Tracker } from './tracker.ts';
import type { GenerateResult } from '../reviews.ts';
import { recordArtifact, requestGeneration } from '../../lib/progress.ts';
import { WALKTHROUGH_FILE } from '../../../src/kernel/state/files.shared.ts';

const URL1 = 'https://github.com/acme/api/pull/7';
const URL2 = 'https://github.com/acme/web/pull/8';
const node = { url: URL1, number: 7, title: 'Shard reads', updatedAt: '2026-12-04T10:00:00Z', headRefOid: 'new', repository: { nameWithOwner: 'acme/api' }, reviewRequests: { nodes: [{ requestedReviewer: { __typename: 'User', login: 'me' } }] } };

function setup({ track = true, generate = { ok: true, started: true }, gate }: { track?: boolean; generate?: GenerateResult | null; gate?: Promise<void> } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-tracker-'));
  // the inbox lists only tracked repos' PRs
  if (track) fs.writeFileSync(path.join(dir, 'tracker.json'), JSON.stringify({ repos: [{ repo: 'acme/api', show: 'mine' }] }));
  let now = 1_000_000;
  const auth = { ok: true };
  const calls = { forget: 0, graphql: 0, repoList: 0, addPr: [] as string[], play: [] as string[], stop: [] as string[], detail: [] as string[], repoDocs: [] as unknown[] };
  const gh = fakeGitHub({
    graphql: async (query, vars) => {
      if (!auth.ok) throw Object.assign(new Error('Bad credentials'), { status: 401 });
      if (query.includes('repositories(')) {
        calls.repoList++; // an org behind SSO answers null for its repos
        const repo = (name: string, pushedAt: string, more = {}) => ({ nameWithOwner: name, pushedAt, isPrivate: true, isArchived: false, pullRequests: { totalCount: 3 }, ...more });
        const contributed = [repo('acme/api', '2026-12-01T10:00:00Z'), repo('acme/old', '2026-12-05T10:00:00Z', { isArchived: true })];
        return { viewer: { contributed: { nodes: contributed }, repositories: { nodes: [repo('ACME/api', '2026-12-01T10:00:00Z'), repo('me/dots', '2026-12-03T10:00:00Z', { isPrivate: false }), null] } } } as never;
      }
      if (vars && 'o0' in vars) {
        calls.repoDocs.push(vars.n0);
        await gate;
        return { r0: { pullRequests: { nodes: [vars.n0 === 'web' ? { ...node, url: URL2, number: 8, repository: { nameWithOwner: 'acme/web' } } : node] } } } as never;
      }
      if (vars && 'pr' in vars) {
        calls.detail.push(vars.pr as string);
        return { resource: { body: 'Shards **reads**.' } } as never;
      }
      if (String(vars?.q).includes('review-requested')) calls.graphql++; // one per refresh (each search is its own request)
      return searchAnswer([node]);
    },
    request: async (route, params) => {
      if (route === 'GET /repos/{owner}/{repo}') {
        if (params?.repo !== 'API') throw Object.assign(new Error('Not Found'), { status: 404 });
        return { data: { full_name: 'acme/api' }, headers: {} };
      }
      return fakeGitHub().request(route);
    },
  });
  const sessions: Partial<SessionInfo>[] = [];
  const tracker = new Tracker({
    api: async () => gh,
    forgetApi: () => void calls.forget++,
    sessions: async () => sessions as SessionInfo[],
    addPr: async (url) => {
      calls.addPr.push(url);
      return { ok: true, routeId: 'abc123' };
    },
    play: async (id) => {
      calls.play.push(id);
      return { ok: true, started: true, generate };
    },
    stopGeneration: async (id) => {
      calls.stop.push(id);
      return { ok: true };
    },
    now: () => now,
    configFile: path.join(dir, 'tracker.json'),
  });
  const app = new Hono();
  trackerRoutes(app, tracker);
  const req = (p: string, init: RequestInit = {}, act?: string) => app.request(p, { ...init, headers: { 'content-type': 'application/json', ...(act ? { 'x-reviewroom-action': act } : {}) } });
  const get = async () => (await (await req('/api/tracker')).json()) as TrackerSnapshot;
  /** Wait out the fetch a look started (a look returns before it ends). */
  const settle = async () => {
    while ((await get()).syncing) await Bun.sleep(1);
  };
  return { tracker, req, get, settle, auth, calls, sessions, advance: (ms: number) => (now += ms), dir };
}

test('fetches only when looked at and stale; Refresh forces at most every 10 s', async () => {
  const t = setup();
  expect((await t.get()).syncing).toBe(true); // the first look starts a fetch and returns at once
  await t.settle();
  const snap = await t.get();
  expect(snap.rows.map((r) => r.pr.number)).toEqual([7]);
  expect(snap.rows[0].tracking).toEqual([{ kind: 'me' }]);
  expect(snap.identity?.login).toBe('me');
  expect(t.calls.graphql).toBe(1);
  await t.get();
  expect(t.calls.graphql).toBe(1); // fresh: no GitHub request
  t.advance(FORCE_MIN_MS + 1);
  await t.req('/api/tracker?refresh=1');
  await t.settle();
  expect(t.calls.graphql).toBe(2);
  await t.req('/api/tracker?refresh=1');
  expect(t.calls.graphql).toBe(2); // forced again too soon
  t.advance(REFRESH_MS + 1);
  await t.get();
  await t.settle();
  expect(t.calls.graphql).toBe(3);
});

test('writes need their action header; config refuses a stale version', async () => {
  const t = setup({ track: false });
  const put = (version: number | null, act?: string) => t.req('/api/tracker/config', { method: 'PUT', body: JSON.stringify({ patch: { teams: ['acme/feed'] }, version }) }, act);
  expect((await put(null)).status).toBe(403);
  const ok = await put(null, HUB_ACTIONS.config);
  expect(ok.status).toBe(200);
  expect((await put(null, HUB_ACTIONS.config)).status).toBe(409); // the file exists now
  expect(JSON.parse(fs.readFileSync(path.join(t.dir, 'tracker.json'), 'utf8')).teams).toEqual(['acme/feed']);
});

test('the Review job adds, plays, and is ready when generation is; the row joins the review', async () => {
  const t = setup();
  await t.tracker.sync();
  const res = await t.req('/api/tracker/review', { method: 'POST', body: JSON.stringify({ url: URL1, mode: 'walkthrough' }) }, HUB_ACTIONS.review);
  expect(res.status).toBe(202);
  await Bun.sleep(0);
  expect(t.calls).toMatchObject({ addPr: [URL1], play: ['abc123'] });
  expect((await t.get()).jobs[0]).toMatchObject({ step: 'generating', routeId: 'abc123' });
  t.sessions.push({ tool: 'reviewroom', reviewId: 'acme/api#7', routeId: 'abc123', stopped: false, reviewRound: 1, generation: 'ready', waitingOn: 'reviewer' });
  const snap = await t.get();
  expect(snap.jobs[0].step).toBe('ready');
  expect(snap.rows[0].review).toMatchObject({ routeId: 'abc123', round: 1, generation: 'ready', waitingOn: 'reviewer', newCommits: false });
});

test('the snapshot says where tracker.json lives', async () => {
  const t = setup();
  expect((await t.get()).configPath).toBe(path.join(t.dir, 'tracker.json'));
});

test('the drawer detail: a PR url only, its description', async () => {
  const t = setup();
  expect((await t.req('/api/tracker/pr?url=https://example.com/x')).status).toBe(400);
  const res = await t.req(`/api/tracker/pr?url=${encodeURIComponent(URL1)}`);
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ body: 'Shards **reads**.' });
  expect(t.calls.detail).toEqual([URL1]);
});

test('Stop: only a generating job, through its review; drafts counted from the review progress', async () => {
  const t = setup();
  await t.tracker.sync();
  const stop = () => t.req('/api/tracker/review/stop', { method: 'POST', body: JSON.stringify({ url: URL1 }) }, HUB_ACTIONS.stop);
  expect((await stop()).status).toBe(409); // nothing generating yet
  await t.req('/api/tracker/review', { method: 'POST', body: JSON.stringify({ url: URL1, mode: 'walkthrough' }) }, HUB_ACTIONS.review);
  await Bun.sleep(0);
  // the review saved its walkthrough twice since the assistant was asked for it: two drafts
  const review = fs.mkdtempSync(path.join(t.dir, 'review-'));
  requestGeneration(review, 'assistant');
  for (const body of ['{"a":1}', '{"a":2}']) {
    fs.writeFileSync(path.join(review, WALKTHROUGH_FILE), body);
    recordArtifact(review, 'walkthrough', 'written');
  }
  t.sessions.push({ tool: 'reviewroom', reviewId: 'acme/api#7', routeId: 'abc123', reviewPath: review, stopped: false, generation: 'generating' });
  expect((await t.get()).jobs[0]).toMatchObject({ step: 'generating', drafts: 2 });
  expect((await stop()).status).toBe(200);
  expect(t.calls.stop).toEqual(['abc123']);
  t.sessions[0].generation = 'stopped';
  expect((await t.get()).jobs[0]).toMatchObject({ step: 'failed', error: 'Generation stopped. Open the review to continue it.' });
});

test('Play that started the review but could not generate fails the job; Review again starts a new one', async () => {
  const t = setup({ generate: { ok: false, code: 'assistant_off', error: 'The assistant is off.' } });
  await t.tracker.sync();
  const start = async () => (await (await t.req('/api/tracker/review', { method: 'POST', body: JSON.stringify({ url: URL1, mode: 'walkthrough' }) }, HUB_ACTIONS.review)).json()) as { id: string };
  const first = await start();
  await Bun.sleep(0);
  expect((await t.get()).jobs[0]).toMatchObject({ step: 'failed', error: 'The review started, but the built-in assistant is not writing it: The assistant is off.' });
  expect((await start()).id).not.toBe(first.id);
});

test('a config saved during a fetch: that answer is dropped and the new tracker.json fetched', async () => {
  let open = () => {};
  const t = setup({ gate: new Promise<void>((r) => (open = r)) });
  const first = t.tracker.sync(); // for acme/api, held at its repo document
  await Bun.sleep(5);
  const saved = t.tracker.setConfig({ repos: [{ repo: 'acme/web', show: 'all' }] }, (await t.get()).configVersion);
  open();
  await Promise.all([first, saved]);
  expect(t.calls.repoDocs).toEqual(['api', 'web']);
  expect((await t.get()).rows.map((r) => r.pr.url)).toEqual([URL2]);
});

test('an unreadable tracker.json is reported, and the fetch still ends', async () => {
  const t = setup({ track: false });
  fs.mkdirSync(path.join(t.dir, 'tracker.json'));
  await t.tracker.sync();
  const snap = await t.get();
  expect(snap.configError).toBeTruthy();
  expect(snap.syncing).toBe(false);
});

test('a refused token (401) and Refresh drop the GitHub client, so gh is asked for its token again', async () => {
  const t = setup();
  t.auth.ok = false;
  await t.tracker.sync();
  expect((await t.get()).errors[0].message).toContain('401');
  expect(t.calls.forget).toBe(0); // dropped before the next request, not after this one
  t.auth.ok = true;
  t.advance(REFRESH_MS + 1);
  await t.get();
  await t.settle();
  expect(t.calls.forget).toBe(1);
  expect((await t.get()).errors).toEqual([]);
  t.advance(FORCE_MIN_MS + 1);
  await t.req('/api/tracker?refresh=1');
  await t.settle();
  expect(t.calls.forget).toBe(2);
});

test('Track repos checks a typed repo (or its URL) exists, and answers its name as GitHub spells it', async () => {
  const t = setup();
  const check = (name: string) => t.req(`/api/tracker/repo?${new URLSearchParams({ name })}`);
  expect(await (await check('https://github.com/Acme/API/pulls')).json()).toEqual({ repo: 'acme/api' });
  expect((await check('acme/nope')).status).toBe(404);
  expect((await check('not a repo')).status).toBe(400);
});

test("Track repos' list: the viewer's repositories, read again only once the inbox's would be", async () => {
  const t = setup();
  const list = async () => (await (await t.req('/api/tracker/repos')).json()) as RepoList;
  expect(await list()).toEqual({ // both listings, each repo once, newest push first, no archived ones
    repos: [{ repo: 'me/dots', pushedAt: '2026-12-03T10:00:00Z', private: false, openPrs: 3 }, { repo: 'acme/api', pushedAt: '2026-12-01T10:00:00Z', private: true, openPrs: 3 }],
    error: null,
  });
  await list();
  expect(t.calls.repoList).toBe(1);
  t.advance(REFRESH_MS + 1);
  await list();
  expect(t.calls.repoList).toBe(2);
});
