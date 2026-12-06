import { afterAll, expect, test } from 'bun:test';
import { addPr, generate } from './reviews.ts';

test('Add rejects invalid PR URLs before attempting a clone', async () => {
  for (const bad of [
    '', 'acme/demo#7', 'http://github.com/acme/demo/pull/7', 'https://gitlab.com/acme/demo/pull/7',
    'https://github.com/acme/../pull/7', 'https://github.com/acme/demo/issues/7', 'https://github.com/acme/demo/pull/0',
    'https://github.com/acme/de%2Fmo/pull/7', 'https://user@github.com/acme/demo/pull/7',
  ]) {
    expect(await addPr(bad)).toMatchObject({ ok: false, error: expect.stringContaining('GitHub pull request URL') });
  }
  expect(await addPr('https://github.com/acme/demo/pull/7', undefined, 'ghe.example')).toMatchObject({ ok: false, error: expect.stringContaining('https://ghe.example/') });
});

// a review server's api/meta and api/generate, as Play meets them right after starting one; null: never answers
const servers: ReturnType<typeof Bun.serve>[] = [];
afterAll(() => servers.forEach((s) => s.stop(true)));
function stub(meta: object, answers: ([number, object] | null)[]) {
  const calls: string[] = [];
  const s = Bun.serve({ port: 0, fetch: (req) => {
    const p = new URL(req.url).pathname;
    calls.push(`${req.method} ${p}`);
    if (p === '/api/meta') return Response.json(meta);
    const a = answers.shift();
    return a ? Response.json(a[1], { status: a[0] }) : new Promise<Response>(() => {});
  } });
  servers.push(s);
  return { url: `http://127.0.0.1:${s.port}/`, calls };
}

test.each<[string, object, ([number, object] | null)[], object, number]>([
  ['waits out a server still starting', { generate: true }, [[409, { code: 'starting' }], [409, { code: 'starting' }], [200, { started: true }]], { ok: true, started: true }, 4],
  ['reports a refusal', { generate: true }, [[503, { code: 'assistant_unavailable', error: 'Claude executable not found' }]], { ok: false, code: 'assistant_unavailable', error: 'Claude executable not found' }, 2],
  ['never asks where the assistant is off', {}, [], { ok: false, code: 'assistant_off' }, 1],
  ['is bounded: a POST that never answers is an error, not a held lock', { generate: true }, [null], { ok: false, code: null, error: expect.stringContaining('The review did not answer') }, 2],
])('Play\'s generate %s', async (...[, meta, answers, result, calls]) => {
  const s = stub(meta, answers);
  expect(await generate(s, 300)).toMatchObject(result);
  expect(s.calls).toHaveLength(calls);
});
