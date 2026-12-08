// `reviewroom hub` with real review servers: listed with counts, opened from a review, closed, stale records pruned.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { routeId } from '../cli/lib/registry.ts';
import { expectClientHeaders, field, op, readJson, setup } from './fixture.ts';
import { reviewStore } from '../cli/lib/review-store.ts';
import { until } from '../src/testing/wait.ts';
import { reviewEvents } from './transport.ts';

describe('hub', () => {
  // the review runs the assistant: reaching it through the hub must not reach Claude Code
  const { tmp, dir, d, cli, serve, sessions, hub: client } = setup({ assistant: true });
  let review = '', hub = '';
  const list = client.sessions;
  beforeAll(async () => {
    review = await serve();
    await cli(['comment', ...d, 'general', 'why?']);
    hub = await client.start();
  });
  afterAll(client.stop);

  test('hub serve prints and reuses the running hub URL', async () => {
    expect(hub).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/);
    expect((await cli(['hub', 'serve', '--no-open'])).stdout.trim()).toBe(hub);
    expect(await (await fetch(hub)).text()).toContain('/_rr/hub.js');
    expect((await fetch(hub + '_rr/hub.css')).status).toBe(200);
  });

  test('serves the client with the same cache and build headers as a review', () => expectClientHeaders(hub, 'api/sessions'));

  test("a review's /api/hub redirects to the hub", async () => {
    const r = await fetch(review + 'api/hub', { redirect: 'manual' });
    expect([r.status, r.headers.get('location')]).toEqual([302, hub]);
  });

  describe('proxy /r/<id>/', () => {
    let r = '';
    beforeAll(async () => {
      const [s] = (await (await fetch(hub + 'api/sessions')).json()).sessions.filter((x: { tool: string; stopped?: boolean }) => x.tool === 'reviewroom' && !x.stopped); // stopped reviews are listed too
      r = `${hub}r/${s.routeId}/`;
    });

    test('serves the review: page with a relative entry, its build, the same state as direct', async () => {
      expect(r).toMatch(/\/r\/[0-9a-f]{12}\/$/);
      const page = await (await fetch(r)).text();
      expect(page).toContain('src="_rr/reviewroom.js"');
      expect(page).not.toContain('"/_rr/reviewroom.js"');
      expect(await (await fetch(r + 'api/state')).json()).toEqual(await (await fetch(review + 'api/state')).json());
      // the client keys its storage by meta.routeId: the route id, whichever way it is reached
      expect((await (await fetch(review + 'api/meta')).json()).routeId).toBe(r.split('/').at(-2));
      expect((await (await fetch(r + 'api/meta')).json()).routeId).toBe(r.split('/').at(-2));
    });

    test("passes the review's cache and build headers through unchanged", () => expectClientHeaders(r, 'api/state'));

    test('sends the entry as its Brotli file, gzip to a client without br, and revalidates it as a 304', async () => {
      const plain = await (await fetch(r + '_rr/reviewroom.js', { headers: { 'accept-encoding': 'identity' } })).text();
      const br = await fetch(r + '_rr/reviewroom.js', { headers: { 'accept-encoding': 'gzip, br' }, decompress: false });
      expect([br.headers.get('content-encoding'), br.headers.get('vary')]).toEqual(['br', 'Accept-Encoding']);
      expect(zlib.brotliDecompressSync(new Uint8Array(await br.arrayBuffer())).toString()).toBe(plain); // encoded once, current
      const gz = await fetch(r + '_rr/reviewroom.js', { headers: { 'accept-encoding': 'gzip' }, decompress: false });
      expect(gz.headers.get('content-encoding')).toBe('gzip');
      expect(new TextDecoder().decode(Bun.gunzipSync(new Uint8Array(await gz.arrayBuffer())))).toBe(plain);
      const again = await fetch(r + '_rr/reviewroom.js', { headers: { 'accept-encoding': 'gzip, br', 'if-none-match': br.headers.get('etag')! } });
      expect(again.status).toBe(304);
    });

    test('the event stream passes through and delivers an op', async () => {
      const stream = await reviewEvents(r);
      try {
        await stream.find('hello');
        expect((await op(r, { op: 'createThread', id: 't_proxied', anchor: { kind: 'general' }, msgId: 'm_proxied', body: 'via the hub', author: 'you' })).status).toBe(200);
        await stream.find('state', 'via the hub');
      } finally { await stream.close(); }
    });

    test('refuses foreign Host and cross-site writes, through the hub and the proxy', async () => {
      const host = { host: 'evil.com' };
      expect((await fetch(hub, { headers: host })).status).toBe(403);
      expect((await fetch(r + 'api/state', { headers: host })).status).toBe(403);
      const write = (headers: Record<string, string>) => fetch(r + 'api/ops', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ ops: [] }) }).then((x) => x.status);
      expect(await write({ origin: 'https://evil.com' })).toBe(403);
      expect(await write({ 'sec-fetch-site': 'cross-site' })).toBe(403);
      expect(await write({ origin: hub.slice(0, -1) })).toBe(200);
      // spellings the review server might route as its API: never past the hub with a foreign Origin
      const odd = await Promise.all(['%61pi/ops', '/api/ops'].map((p) => fetch(r + p, { method: 'POST', headers: { origin: 'https://evil.com', 'content-type': 'application/json' }, body: '{"ops":[]}' }).then((x) => x.status)));
      expect(odd).toEqual([403, 403]);
    });

    test('the assistant answers only the review\'s own URL: through the hub it is refused and not offered', async () => {
      expect((await (await fetch(review + 'api/meta')).json()).assistant).toBe(true);
      expect((await fetch(review + 'api/assistant')).status).toBe(200);
      expect((await (await fetch(r + 'api/meta')).json()).assistant).toBeUndefined();
      const spellings = ['api/assistant', 'api/assistant/model', '%61pi/assistant', 'api/%61ssistant', '/api/assistant', 'api//assistant'];
      const proxied = await Promise.all(spellings.map((p) => fetch(r + p).then((x) => x.status)));
      expect(proxied.every((s) => s === 403 || s === 404)).toBe(true);
      expect(proxied[0]).toBe(403);
      const ask = await fetch(r + 'api/assistant', { method: 'POST', headers: { 'content-type': 'application/json', origin: hub.slice(0, -1) }, body: JSON.stringify({ trigger: 'submit-message', messages: [] }) });
      expect([ask.status, await ask.text()]).toEqual([403, expect.stringContaining('only on this machine')]);
      const generate = await fetch(r + 'api/generate', { method: 'POST', headers: { origin: hub.slice(0, -1) } });
      expect([generate.status, (await generate.json()).code]).toEqual([403, 'via_hub']);
      expect((await (await fetch(r + 'api/meta')).json()).generate).toBeUndefined();
      expect((await (await fetch(review + 'api/meta')).json()).generate).toBe(true);
      const store = reviewStore(dir);
      expect(store.progress.read()).not.toContain('"assistant"'); // nothing requested
      expect(store.assistant.exists()).toBe(false); // nothing ran
    });

    test('a session record for a port that is not a reviewroom server is not proxied to', async () => {
      const other = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('not reviewroom') });
      const fake = path.join(tmp, 'not-a-review');
      const file = path.join(tmp, 'home', 'sessions', `${process.pid}.json`);
      fs.writeFileSync(file, JSON.stringify({ ...sessions()[0], pid: process.pid, port: other.port, url: `http://127.0.0.1:${other.port}/`, dir: fake }));
      try {
        expect((await fetch(`${hub}r/${routeId(fake)}/`)).status).toBe(404);
        expect(fs.existsSync(file)).toBe(false); // the poll dropped it: nothing answered as that pid
      } finally {
        fs.rmSync(file, { force: true });
        void other.stop(true);
      }
    });
  });

  test('closing a review from the hub stops its server; the review stays listed, stopped', async () => {
    const [s] = (await list()).filter((x) => x.tool === 'reviewroom' && !x.stopped);
    const r = await client.post(`api/sessions/${encodeURIComponent(s.id)}/close`, 'close-session');
    expect(r.status).toBe(202);
    expect(reviewStore(dir).server.exists()).toBe(false);
    const now = (await list()).filter((x) => x.tool === 'reviewroom');
    expect([now.some((x) => !x.stopped), now.some((x) => x.id === `review:${s.routeId}`)]).toEqual([false, true]);
  });

  test('two hubs started at once: both print the one that runs', async () => {
    await cli(['hub', 'stop']);
    await until(() => !fs.existsSync(path.join(tmp, 'home', 'hub.json')));
    const [a, b] = await Promise.all([cli(['hub', 'serve', '--detach', '--no-open', '--port', '0']), cli(['hub', 'serve', '--detach', '--no-open', '--port', '0'])]);
    expect(a.stdout.trim()).toMatch(/^http:/);
    expect(b.stdout.trim()).toBe(a.stdout.trim());
    hub = a.stdout.trim();
    expect((await fetch(hub + 'api/health')).ok).toBe(true);
  });

  test('`hub stop` stops it', async () => {
    expect((await cli(['hub', 'stop'])).stdout).toStartWith('stopped');
    await until(() => !fs.existsSync(path.join(tmp, 'home', 'hub.json')));
  });

  test('a hub whose hub.json is gone exits (no `hub --stop` could reach it)', async () => {
    await cli(['hub', '--detach', '--no-open', '--port', '0']);
    const { pid } = JSON.parse(fs.readFileSync(path.join(tmp, 'home', 'hub.json'), 'utf8'));
    fs.rmSync(path.join(tmp, 'home', 'hub.json'));
    await until(() => { try { process.kill(pid, 0); return false; } catch { return true; } });
  });
});

describe.skipIf(process.platform === 'win32')('review recovery', () => {
  const { dir, cli, git, repo, hub } = setup({ env: { CLAUDE_CODE_EXECUTABLE: '/nonexistent/reviewroom-test-claude' } });

  test('a saved review can switch listeners after a close or crash', async () => {
    const id = routeId(dir);
    const start = (args: string[] = []) => cli(['start', dir, '--no-open', ...args]);
    const status = async () => JSON.parse((await cli(['status', dir, '--json'])).stdout);
    const standalone = (await start(['--port', '0'])).stdout.trim();
    const saved = () => fetch(standalone + 'api/state').then((r) => r.text());
    await cli(['comment', dir, 'general', 'keep this thread']);
    expect(await saved()).toContain('keep this thread');
    expect(await status()).toMatchObject({ transport: 'standalone', port: Number(new URL(standalone).port) });

    const origin = await hub.start();
    const routed = origin + 'r/' + id + '/';
    const state = () => fetch(routed + 'api/state').then((r) => r.text());
    expect(await state()).toEqual(await saved()); // a live standalone worker is already reachable through the hub
    await cli(['stop', dir]);
    expect(await status()).toMatchObject({ transport: 'standalone', url: null });

    const resume = () => hub.post('api/reviews/' + id + '/play', 'play-review');
    const first = await (await resume()).json();
    expect(first).toMatchObject({ ok: true, url: routed, started: true, generate: null });
    expect(reviewStore(dir).config.read()?.assistant).toBeFalsy();
    expect(await state()).toContain('keep this thread');

    await git('branch', 'second-review', 'feat/upload-rate-limit');
    const other = field((await cli(['pr', 'second-review', '--repo', repo, '--no-open', '--no-agent'])).stdout, 'url');
    expect(new URL(other).origin).toBe(new URL(routed).origin);
    process.kill(first.pid, 'SIGKILL');
    await until(async () => (await hub.sessions()).find((row) => row.routeId === id && row.stopped));
    expect(await status()).toMatchObject({ transport: 'hub', url: null });
    expect((await fetch(other)).status).toBe(200);
    expect(await (await resume()).json()).toMatchObject({ ok: true, url: routed, started: true, generate: null });
    expect(await state()).toContain('keep this thread');

    await cli(['stop', dir]);
    const reopened = (await start(['--port', '0'])).stdout.trim();
    expect(await (await fetch(reopened + 'api/state')).text()).toContain('keep this thread');
    expect(await status()).toMatchObject({ transport: 'standalone', url: reopened });
  });
});

describe('hub with a public origin', () => {
  const { tmp, cli, serve } = setup();
  const pub = 'https://reviewroom.example.test';
  let started = { stdout: '', stderr: '' };
  const settings = () => readJson(tmp, 'home', 'config.json');
  let hub = '';
  beforeAll(async () => {
    await serve();
    expect((await cli(['hub', 'serve', '--public-origin', 'reviewroom.example.test'])).code).toBe(1); // not an origin
    started = await cli(['hub', 'serve', '--public-origin', pub + '/', '--detach', '--no-open', '--port', '0']);
    hub = started.stdout.trim();
  });
  afterAll(() => cli(['hub', 'stop']));

  test('is saved in ~/.reviewroom/config.json', () => expect(settings()).toEqual({ publicOrigin: pub }));

  test('hub serve also prints the public URL on reuse', async () => {
    expect(started.stderr).toContain(`public: ${pub}/`);
    const again = await cli(['hub', 'serve', '--no-open']);
    expect(again.stdout.trim()).toBe(hub);
    expect(again.stderr).toContain(`public: ${pub}/`);
  });

  test('a request on the public origin passes, and its writes reach the review', async () => {
    const as = { host: 'reviewroom.example.test', 'sec-fetch-site': 'same-origin' };
    const [s] = (await (await fetch(hub + 'api/sessions', { headers: as })).json()).sessions.filter((x: { tool: string; stopped?: boolean }) => x.tool === 'reviewroom' && !x.stopped); // stopped reviews are listed too
    const r = `${hub}r/${s.routeId}/`;
    expect((await fetch(r, { headers: as })).status).toBe(200);
    const post = (origin: string, ops: unknown[]) => fetch(r + 'api/ops', { method: 'POST', headers: { ...as, origin, 'content-type': 'application/json' }, body: JSON.stringify({ ops }) }).then((x) => x.status);
    expect(await post(pub, [{ op: 'createThread', id: 't_pub', anchor: { kind: 'general' }, msgId: 'm_pub', body: 'from the phone', author: 'you' }])).toBe(200);
    expect(await post('https://evil.com', [])).toBe(403);
    expect((await fetch(hub, { headers: { host: 'other.example.test' } })).status).toBe(403);
    expect((await fetch(hub)).status).toBe(200); // loopback passes too
  });

  test('`--public-origin none` clears it', async () => {
    await cli(['hub', 'serve', '--public-origin', 'none', '--no-open']);
    expect(settings()).toEqual({});
  });
});
