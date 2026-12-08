import { expect, test } from 'bun:test';
import { fixture } from '../testing/fixture';
import { pendingSendActions, sendAction } from './controls';

test.each(['agent', 'github'] as const)('clearing %s leaves the other send action available across modes', async (first) => {
  using f = fixture();
  const { app } = await f.mount();
  await app.services.threads.createThread({ kind: 'general' }, 'A comment for Claude');
  app.services.github.set({ ok: true, threads: [], pending: { id: 'draft', drafts: 2 } });
  app.backend.finish = async (kind, note, round) => {
    app.apply({ op: 'finishRound', kind, note, round });
    return { ok: true };
  };
  app.backend.githubAct = async () => ({ ok: true, threads: [], pending: null });
  const pending = () => pendingSendActions(app).map(({ github, count }) => [github ? 'github' : 'agent', count]);

  app.setPref('reviewMode', first === 'agent' ? 'agent' : 'team');
  expect(pending()).toEqual([['agent', 1], ['github', 2]]);

  if (first === 'agent') {
    await sendAction(app).run(false);
    expect(pending()).toEqual([['github', 2]]);
    expect(sendAction(app).label).toBe('Submit to GitHub');
  } else {
    await app.services.github.act({ action: 'submit', event: 'comment', body: '' });
    expect(pending()).toEqual([['agent', 1]]);
    expect(sendAction(app).label).toBe('Send to Claude');
  }
});
