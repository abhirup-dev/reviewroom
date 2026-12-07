import { expect, test } from 'bun:test';
import { fixture, type Fixture } from '../testing/fixture';
import type { TrackerSnapshot } from './tracker.shared';

// The page's actions against a fake hub: `fail` names the paths that answer 500.
async function hub(t: Fixture, fail: string[]) {
  const dom = t.dom();
  t.global('location', dom.window.location);
  const tracker = { config: { repos: [], teams: [] }, configVersion: 1, rows: [], jobs: [], totals: {} } as unknown as TrackerSnapshot;
  t.global('fetch', async (path: string) => {
    const at = path.split('?')[0];
    if (fail.includes(at)) return Response.json({ error: `${at} broke` }, { status: 500 });
    return Response.json(at === 'api/tracker' ? tracker : { sessions: [] });
  });
  const { startApp } = await import('./app'); // where.ts reads location at load
  const app = startApp(dom.window.document.body);
  t.defer(() => app.dispose());
  return app;
}

test("an action's failure stays on screen after the poll that follows it works", async () => {
  using t = fixture();
  const { store, actions } = await hub(t, ['api/tracker/config']);
  expect(await actions.setConfig({ teams: ['acme/feed'] })).toBe(false);
  expect(store.get().notice).toEqual({ text: 'api/tracker/config broke', risk: true });
  expect(store.get().error).toBeNull();
});
