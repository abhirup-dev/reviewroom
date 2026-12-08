import { expect, test } from 'bun:test';
import { fixture } from '../testing/fixture';
import { provideThreadsHost, type ThreadsTab } from './host';

test.each(['agent', 'github'] as const)('Send opens the %s preview and keeps the other queue available', async (first) => {
  using f = fixture();
  const { app } = await f.mount();
  const [{ pendingSendActions, sendAction }, { finishRound }] = await Promise.all([import('./controls'), import('./staging')]);
  const opened: ThreadsTab[] = [];
  provideThreadsHost(app, { open() {}, list(tab) { if (tab) opened.push(tab); } });
  await app.services.threads.createThread({ kind: 'general' }, 'A comment for Claude');
  app.services.github.set({ ok: true, threads: [], pending: { id: 'draft', drafts: 2 } });
  let finishes = 0;
  let submissions = 0;
  app.backend.finish = async (kind, note, round) => {
    finishes += 1;
    app.apply({ op: 'finishRound', kind, note, round });
    return { ok: true };
  };
  app.backend.githubAct = async () => {
    submissions += 1;
    return { ok: true, threads: [], pending: null };
  };
  const pending = () => pendingSendActions(app).map(({ github, count }) => [github ? 'github' : 'agent', count]);

  app.setPref('reviewMode', first === 'agent' ? 'agent' : 'team');
  expect(pending()).toEqual([['agent', 1], ['github', 2]]);
  sendAction(app).run();
  expect(opened).toEqual([first]);
  expect(finishes + submissions).toBe(0);

  if (first === 'agent') {
    await finishRound(app, 'feedback');
    expect(pending()).toEqual([['github', 2]]);
    expect(sendAction(app).label).toBe('Submit to GitHub');
  } else {
    await app.services.github.act({ action: 'submit', event: 'comment', body: '' });
    expect(pending()).toEqual([['agent', 1]]);
    expect(sendAction(app).label).toBe('Send to Claude');
  }
});
