import { expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { UIMessage } from 'ai';
import { assistantEnabled, assistantRoutes } from './assistant.ts';
import { discover, fakeAgent } from '../../e2e/fake-assistant.ts';
import { PKG } from './paths.ts';
import { assistantStore } from './assistant-store.ts';
import { REVIEW_FILES, reviewStore } from './review-store.ts';
import { progressLines, readProgress, recordArtifact, requestGeneration } from './progress.ts';
/** Polls until `fn` holds (CLI tests import only shared modules, so not src/testing/wait.ts). */
async function until(fn: () => unknown, timeout = 5000) {
  for (const end = Date.now() + timeout; !fn(); await Bun.sleep(10)) if (Date.now() > end) throw new Error('until: timed out');
}

const settings = { defaultAgentHarness: 'claude' as const, defaultReviewModel: 'sonnet', reviewAgentPromptFile: path.join(PKG, 'templates/assistant-prompt.md') };
const user = (text: string, metadata?: unknown): UIMessage => ({ id: text, role: 'user', parts: [{ type: 'text', text }], metadata });

test('the assistant is on per review, only by `assistant: true` in its config.json', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-assistant-on-'));
  try {
    expect(assistantEnabled(dir)).toBe(false);
    for (const [config, on] of [['{"assistant": true}', true], ['{"assistant": "yes"}', false], ['{broken', false]] as const) {
      fs.writeFileSync(reviewStore(dir).config.file, config);
      expect(assistantEnabled(dir)).toBe(on);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// The routes run AI SDK's real stream through the one fake agent (e2e/fake-assistant.ts), shaped like the harness.
const answers = async ({ say }: { say: (t: string) => void }) => say('partial answer');
const hangs = async ({ say }: { say: (t: string) => void }) => {
  say('partial answer');
  await new Promise(() => {}); // runs until it is stopped
};
const HUB = { 'x-reviewroom-via-hub': '1' };
type Told = { activeStreamId: string | null; origin: string | null; generation: { awaitingApproval: boolean } };
/** A review's assistant over a temp dir: the server's routes, opened (and `restart`ed) as serve.ts does. */
function review({ script = answers, held, starting, ready = true, readSettings = () => settings }: { script?: Parameters<typeof fakeAgent>[0]; held?: () => boolean; starting?: Promise<void>; ready?: boolean; readSettings?: () => typeof settings & { claudeExecutable?: string } } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-assistant-routes-'));
  const agent = fakeAgent(script, { starting, held });
  const sent: { event: string; data: Told }[] = [];
  const open = () => {
    const r = assistantRoutes({ repo: dir, dir, cfg: { base: 'b', head: 'h' }, readSettings, discover, launch: agent.launch, send: (event, data) => void sent.push({ event, data: data as Told }) });
    if (ready) r.ready(); // as serve.ts does once it holds the lock
    return r;
  };
  let routes = open();
  const post = (messages: UIMessage[], headers: Record<string, string> = {}) => routes.app.request('/', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ trigger: 'submit-message', messages }) });
  const generate = async (headers: Record<string, string> = {}) => {
    const res = await routes.generate.request('/', { method: 'POST', headers });
    const text = await res.text();
    return [res.status, (() => { try { return JSON.parse(text); } catch { return { text }; } })()] as const;
  };
  const get = async () => (await routes.app.request('/')).json();
  const turn = async (): Promise<string | null> => (await get()).activeStreamId;
  return {
    dir, sent, post, generate, get, turn,
    pick: (choice: unknown, headers = {}) => routes.app.request('/preferences', { method: 'POST', headers, body: JSON.stringify(choice) }),
    get routes() { return routes; },
    calls: agent.calls,
    /** Another window following a turn (the running one by default), as the AI SDK resumes it. */
    follow: async (id?: string | null, headers: Record<string, string> = {}) => routes.app.request(`/x/stream?turn=${id ?? (await turn())}`, { headers }),
    stop: (streamId: string | null) => routes.app.request('/stop', { method: 'POST', body: JSON.stringify({ streamId }) }),
    saved: () => assistantStore(dir, dir).saved,
    events: () => progressLines(dir).map((l) => `${l.artifact} ${l.event}${'by' in l ? ` ${l.by}` : ''}${'reason' in l ? ` ${l.reason}` : ''}`),
    /** Until the pages are told the generation waits on an approval. */
    awaiting: () => until(() => sent.some((s) => s.event === 'assistant' && s.data.generation.awaitingApproval)),
    /** The server closing and a new one starting over the same review. */
    restart: async () => {
      await routes.close();
      routes = open();
    },
    // a turn still running writes to the dir: close it first, or the removal races its writes
    [Symbol.asyncDispose]: async () => {
      await routes.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}
/** Reads `res` until `done` holds of what it said so far (or it ends). */
async function readUntil(res: Response, done: (said: string) => boolean = () => false) {
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let said = '';
  for (let x; !done(said); said += x.value) if ((x = await reader.read()).done) return { said, ended: true, reader };
  return { said, ended: false, reader };
}
const partial = (said: string) => said.includes('partial answer');

test('one turn at a time, told to every page; a window that leaves only detaches; Stop takes only its turn\'s id, and saves what was said', async () => {
  await using r = review({ script: hangs });
  expect((await r.routes.app.request('/', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{broken' })).status).toBe(400);
  const asked = await r.post([user('q1')]);
  const id = await r.turn();
  expect((await r.pick({ model: 'opus' })).status).toBe(409);
  expect(r.sent.slice(1).map((s) => [s.event, s.data.activeStreamId, s.data.origin])).toEqual([['assistant', id, 'question']]); // after ready's
  await (await readUntil(asked, partial)).reader.cancel(); // the asker's page reloads
  expect((await readUntil(await r.follow(), partial)).ended).toBe(false); // the turn runs on, for the next window
  const second = await r.post([user('q1'), user('q2')]);
  expect([second.status, await second.text()]).toEqual([409, 'The assistant is already answering a question.']);
  expect((await r.generate())[1].code).toBe('busy');
  await r.stop('another-turn');
  expect([await r.turn(), (await r.follow('another-turn')).status]).toEqual([id, 204]); // a turn not running: the page fetches the history again
  await r.stop(id);
  await until(() => r.saved().status === 'interrupted');
  expect([await r.turn(), r.saved().messages.map((m) => m.role), r.events(), (await r.follow(id)).status]).toEqual([null, ['user', 'assistant'], [], 204]);
});

test('everything is refused through the hub: questions, the turn\'s stream, Stop and generate', async () => {
  await using r = review({ script: hangs });
  await r.generate();
  const id = await r.turn();
  const [status, body] = await r.generate(HUB);
  const stop = await r.routes.app.request('/stop', { method: 'POST', headers: HUB, body: JSON.stringify({ streamId: id }) });
  expect([status, body.code, (await r.post([user('q')], HUB)).status, (await r.follow(id, HUB)).status, (await r.routes.app.request('/', { headers: HUB })).status, stop.status]).toEqual([403, 'via_hub', 403, 403, 403, 403]);
  expect(await r.turn()).toBe(id); // nothing stopped
  await r.routes.close();
});

test('the conversation is saved: a window that missed a turn is refused and nothing is written; an approval continues the last answer in place', async () => {
  await using r = review();
  const res = await r.post([user('q1')]);
  const id = (await res.text()).match(/"type":"start","messageId":"([^"]+)"/)![1]; // the id the window got
  const transcript = r.saved().messages;
  expect(transcript.map((m) => m.id)).toEqual(['q1', id]);
  const stale = await r.post([user('q2')]); // another window, still showing nothing
  expect([stale.status, await stale.text(), r.saved().messages]).toEqual([409, 'This conversation changed in another window.', transcript]);
  const answered = { ...transcript[1], parts: [...transcript[1].parts, { type: 'text' as const, text: 'approval answered' }] };
  await (await r.post([transcript[0], answered])).text();
  expect([r.saved().messages.map((m) => m.id), JSON.stringify(r.saved().messages[1]).includes('approval answered'), r.calls.launched]).toEqual([['q1', id], true, 1]);
});

test('closing stops a running answer and saves it, stops the agent once; the next server finds it interrupted, as it does a turn the last one never ended', async () => {
  await using r = review({ script: hangs });
  void (await r.post([user('q1')])).text();
  await until(() => r.calls.launched === 1);
  await Promise.all([r.routes.close(), r.routes.close()]);
  expect([r.saved().messages.map((m) => m.role), r.calls.stopped]).toEqual([['user', 'assistant'], 1]);
  await r.restart();
  const restored = await r.get();
  expect([restored.status, restored.messages.map((m: UIMessage) => m.id)]).toEqual(['interrupted', r.saved().messages.map((m) => m.id)]);
  // a server killed mid-turn left it working on disk: the next one keeps every message, marked interrupted
  const store = assistantStore(r.dir, r.dir);
  store.saved.messages = [...store.saved.messages, user('asked as it died')];
  store.saved.status = 'working';
  store.write();
  const before = structuredClone(store.saved.messages);
  await r.restart();
  const after = await r.get();
  expect([after.status, after.messages, r.saved().messages]).toEqual(['interrupted', before, before]);
});

test('the store is private to its review and writes atomically', async () => {
  await using r = review();
  const store = assistantStore(r.dir, r.dir);
  store.saved.messages = [user('why?')];
  store.write();
  expect(assistantStore(r.dir, r.dir).saved.messages).toEqual(store.saved.messages);
  expect(fs.statSync(reviewStore(r.dir).assistant.file).mode & 0o777).toBe(0o600);
  expect(fs.readdirSync(r.dir)).toEqual([REVIEW_FILES.assistant.name]);
});

test('a failed start keeps the question, so the same window can ask again', async () => {
  let fail!: (e: Error) => void;
  await using r = review({ starting: new Promise<void>((_, no) => (fail = no)) });
  const res = await r.post([user('q1')]);
  fail(new Error('bridge did not start'));
  expect([res.status, await res.text()]).toEqual([200, expect.stringContaining('"errorText":"bridge did not start"')]); // the chat's error
  expect(r.saved().messages.map((m) => m.id)).toEqual(['q1']);
  expect((await r.post([user('q1'), user('q2')])).status).toBe(200); // in step: not refused
});

test('a broken conversation or settings disable only the assistant, keep what was saved, and save nothing new', async () => {
  await using r = review();
  const file = reviewStore(r.dir).assistant.file;
  fs.writeFileSync(file, '{broken');
  const read = async (res: Response) => [res.status, await res.text()] as const;
  expect(await read(await r.routes.app.request('/'))).toEqual([503, expect.stringContaining('is not valid JSON')]);
  const aside = fs.readdirSync(r.dir).filter((f) => f.startsWith(`${REVIEW_FILES.assistant.name}.corrupt-`));
  expect([aside.length, fs.readFileSync(path.join(r.dir, aside[0]), 'utf8')]).toEqual([1, '{broken']);
  expect(await read(await r.routes.app.request('/'))).toEqual([503, expect.stringContaining('was moved aside')]); // never a silent new conversation
  fs.renameSync(path.join(r.dir, aside[0]), file);
  fs.writeFileSync(file, JSON.stringify({ version: 1, repo: '/another/checkout', messages: [user('mine')] }));
  expect(await read(await r.routes.app.request('/'))).toEqual([503, expect.stringContaining('was started in /another/checkout')]);
  expect(JSON.parse(fs.readFileSync(file, 'utf8')).messages).toEqual([user('mine')]);
  fs.rmSync(file);
  await using bad = review({ readSettings: () => { throw new Error('Invalid assistant settings in config.json'); } });
  expect(await read(await bad.routes.app.request('/'))).toEqual([503, 'Invalid assistant settings in config.json']);
  expect(await read(await bad.post([user('q1')]))).toEqual([503, 'Invalid assistant settings in config.json']);
  expect(reviewStore(bad.dir).assistant.exists()).toBe(false); // read before the question is saved
});

test('generate requests only what is not validated and starts one turn; meanwhile it starts nothing, a question is refused, Stop interrupts what it requested, not an agent\'s request', async () => {
  await using r = review({ script: hangs });
  const [status, body] = await r.generate();
  expect([status, body.started, body.generation, body.walkthrough]).toEqual([200, true, { running: true, awaitingApproval: false }, { state: 'requested', by: 'assistant', request: expect.any(String), since: expect.any(String) }]);
  expect(r.events()).toEqual(['walkthrough requested assistant', 'report requested assistant']);
  await until(() => r.calls.launched === 1);
  const [, again] = await r.generate();
  const chat = await r.post([user('q1')]);
  expect([again.started, r.events().length, chat.status, await chat.text()]).toEqual([false, 2, 409, 'The assistant is writing the review.']);
  expect(r.saved().messages.map((m) => [m.role, m.metadata])).toEqual([['user', { custom: { generate: true } }]]); // the generate prompt, marked (shown folded)
  reviewStore(r.dir).progress.append(JSON.stringify({ at: new Date().toISOString(), artifact: 'report', event: 'requested', by: 'agent' }) + '\n'); // pr --force meanwhile
  await readUntil(await r.follow(), partial);
  expect((await r.stop(await r.turn())).status).toBe(204);
  await until(() => r.saved().status === 'interrupted');
  expect(await r.turn()).toBeNull();
  await r.routes.close();
  expect([r.events().slice(2), r.calls.launched]).toEqual([['report requested agent', 'walkthrough stopped interrupted'], 1]);

  await using kept = review();
  fs.writeFileSync(path.join(kept.dir, 'walkthrough.json'), '{}');
  requestGeneration(kept.dir, 'agent', undefined, ['walkthrough']);
  recordArtifact(kept.dir, 'walkthrough', 'validated', { source: 'pr' }); // a PR walkthrough kept
  requestGeneration(kept.dir, 'agent', undefined, ['report']);
  const previous = readProgress(kept.dir);
  const [, one] = await kept.generate();
  expect(one.report.request).not.toBe(previous.report.request);
  expect(one.walkthrough).toEqual(previous.walkthrough);
  expect([one.started, one.walkthrough.state, one.report]).toEqual([true, 'validated', expect.objectContaining({ state: 'requested', by: 'assistant' })]);
  expect(kept.saved().messages[0].parts[0]).toMatchObject({ type: 'text', text: expect.stringContaining('in order: report. Do not modify or revalidate any other review artifact.') });
  expect(kept.saved().messages[0].parts[0]).not.toMatchObject({ type: 'text', text: expect.stringContaining('walkthrough') });
  await until(() => kept.events().includes('report stopped failed'));
  expect(readProgress(kept.dir).walkthrough.state).toBe('validated'); // not failed with the turn
});

test('a generation turn ends: failed what it did not validate, told to the pages; paused on an approval it keeps running until the panel continues it', async () => {
  let waiting = true;
  await using r = review({ held: () => waiting });
  await r.generate();
  await r.awaiting();
  const [, paused] = await r.generate();
  expect((await r.get()).paused).toBe(true);
  expect((await r.pick({ effort: 'high' })).status).toBe(409);
  expect([paused.started, paused.generation, paused.report.state, r.events().length]).toEqual([false, { running: true, awaitingApproval: true }, 'requested', 2]); // neither failed nor stopped
  waiting = false;
  const [ask, answer] = r.saved().messages;
  await (await r.post([ask, { ...answer, parts: [...answer.parts, { type: 'text' as const, text: 'approved' }] }])).text();
  await until(() => r.events().length === 4);
  expect([r.events().slice(2), r.sent.slice(-2).map((s) => s.event)]).toEqual([['walkthrough stopped failed', 'report stopped failed'], ['assistant', 'progress']]);
  expect((await r.pick({ effort: 'high' })).status).toBe(204);
  expect((await r.generate())[1].started).toBe(true); // a new generation may start
});

test('a failed log append starts nothing and leaves nothing running or half-requested', async () => {
  await using r = review({ script: hangs });
  const log = reviewStore(r.dir).progress.file;
  fs.mkdirSync(log); // appending fails
  expect((await r.generate())[0]).toBe(500);
  expect(r.calls.launched).toBe(0);
  fs.rmdirSync(log);
  const [again, body] = await r.generate(); // not wedged as running
  expect([again, body.started, r.events()]).toEqual([200, true, ['walkthrough requested assistant', 'report requested assistant']]);
  await r.routes.close();
});

test.each([
  ['a configured Claude that is missing', { claudeExecutable: '/nonexistent/claude' }, [503, 'assistant_unavailable'], '/nonexistent/claude'],
  ['nothing left to write: started false, before it looks for Claude', { claudeExecutable: '/nonexistent/claude' }, [200, undefined], undefined],
] as const)('generate checks what a turn needs before answering: %s, nothing requested', async (_, override, [status, code], why) => {
  await using r = review({ readSettings: () => ({ ...settings, ...override }) });
  if (status === 200)
    for (const [artifact, file] of [['walkthrough', 'walkthrough.json'], ['report', 'report.html']] as const) {
      fs.writeFileSync(path.join(r.dir, file), artifact === 'report' ? '<rr-review></rr-review>' : '{}');
      recordArtifact(r.dir, artifact, 'validated', { source: 'pr' }); // imported, nothing requested (pr --no-agent)
    }
  const [got, body] = await r.generate();
  expect([got, body.code, body.started]).toEqual([status, code, status === 200 ? false : undefined]);
  if (why) expect(body.error).toContain(why);
  expect(r.events().filter((e) => e.includes('requested'))).toEqual([]);
});

test('review preferences validate before writing, preserve config and rotate only for effort', async () => {
  await using r = review();
  reviewStore(r.dir).config.write({ assistant: true, title: 'Keep' });
  expect((await r.pick({ model: 'opus' }, HUB)).status).toBe(403);
  expect((await r.routes.app.request('/models', { headers: HUB })).status).toBe(403);
  expect(await (await r.routes.app.request('/models')).json()).toEqual(await discover());
  const ask = async (question: string) => { await (await r.post([...r.saved().messages, user(question)])).text(); };
  await ask('one');
  expect((await r.pick({ model: 'opus' })).status).toBe(204);
  await ask('two');
  expect(r.calls).toEqual({ launched: 1, stopped: 0 });
  expect((await r.pick({ model: 'opus', effort: 'max' })).status).toBe(204);
  await ask('three');
  expect(r.calls).toEqual({ launched: 2, stopped: 1 });
  expect(r.saved().messages.at(-1)?.metadata).toMatchObject({ model: 'opus', custom: { selection: { effort: 'max' } } });
  const before = r.saved().messages;
  for (const bad of [{ model: 'unknown' }, { model: 'sonnet', effort: 'max' }, { harness: 'other' }])
    expect((await r.pick(bad)).status).toBe(400);
  expect(reviewStore(r.dir).config.read()).toMatchObject({ assistant: true, title: 'Keep', assistantPreferences: { model: 'opus', effort: 'max' } });
  await r.restart();
  expect(await r.get()).toMatchObject({ model: 'opus', messages: before });
  expect((await r.pick({})).status).toBe(204);
  expect(await r.get()).toMatchObject({ model: 'sonnet', preferences: {}, messages: before });
});

test('Claude drops incompatible machine effort without saving a review effort', async () => {
  await using r = review({ readSettings: () => ({ ...settings, defaultReviewModel: 'opus', defaultReviewEffort: 'max' }) });
  expect((await r.pick({ model: 'sonnet' })).status).toBe(204);
  await (await r.post([user('one')])).text();
  const answer = r.saved().messages.at(-1)?.metadata;
  expect(answer).toMatchObject({ model: 'sonnet', custom: { selection: {} } });
  expect(answer).not.toHaveProperty('custom.selection.effort');
  expect(await r.get()).toMatchObject({ preferences: { model: 'sonnet' } });
});

test('Codex uses one live harness across model and effort changes and stays pinned after a machine change', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-codex-routes-'));
  let codex = true;
  const agent = fakeAgent(answers);
  const open = () => {
    const r = assistantRoutes({
      repo: dir, dir, cfg: { base: 'b', head: 'h' }, launch: agent.launch,
      readSettings: () => codex ? { ...settings, defaultAgentHarness: 'codex', defaultReviewModel: 'default', defaultReviewEffort: 'medium' } : settings,
      discover: async () => ['a', 'b'].map((value) => ({ value, displayName: value, current: value === 'a', efforts: value === 'a' ? ['medium'] : ['low', 'high'], recommended: 'low' })),
    });
    r.ready();
    return r;
  };
  let routes = open();
  try {
    const post = (url: string, data: unknown) => routes.app.request(url, { method: 'POST', body: JSON.stringify(data) });
    const saved = () => assistantStore(dir, dir).saved.messages;
    const ask = async (id: string) => { await (await post('/', { trigger: 'submit-message', messages: [...saved(), user(id)] })).text(); };
    await ask('one');
    expect(saved().at(-1)?.metadata).toMatchObject({ custom: { selection: { model: 'a', effort: 'medium' } } });
    expect((await post('/preferences', { model: 'b' })).status).toBe(204);
    await ask('two');
    expect(saved().at(-1)?.metadata).toMatchObject({ custom: { selection: { model: 'b', effort: 'low' } } });
    expect((await post('/preferences', { model: 'b', effort: 'high' })).status).toBe(204);
    await ask('three');
    expect(saved().at(-1)?.metadata).toMatchObject({ custom: { selection: { model: 'b', effort: 'high' } } });
    expect(agent.calls).toEqual({ launched: 1, stopped: 0 });
    await routes.close();
    codex = false;
    routes = open();
    expect(routes.harness()).toBe('codex');
    expect((await (await routes.app.request('/')).json()).model).toBe('b');
  } finally {
    await routes.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
