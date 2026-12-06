import { afterEach, expect, test } from 'bun:test';
import { installDOM } from '../testing/dom';
import type { TrackerSnapshot } from './tracker.shared';

// The page's actions against a fake hub: `fail` names the paths that answer 500.
const real = { fetch: globalThis.fetch };
let dom: ReturnType<typeof installDOM> | undefined;
let app: { dispose(): void } | undefined;
afterEach(() => {
  app?.dispose();
  Object.assign(globalThis, real);
  Reflect.deleteProperty(globalThis, 'location');
  dom?.restore();
});

async function hub(fail: string[]) {
  dom = installDOM();
  Object.assign(globalThis, { location: dom.window.location });
  const tracker = { config: { repos: [], teams: [] }, configVersion: 1, rows: [], jobs: [], totals: {} } as unknown as TrackerSnapshot;
  globalThis.fetch = (async (path: string) => {
    const at = path.split('?')[0];
    if (fail.includes(at)) return Response.json({ error: `${at} broke` }, { status: 500 });
    if (at === 'api/tracker/repo') return Response.json({ repo: 'acme/api' });
    return Response.json(at === 'api/tracker' ? tracker : { sessions: [] });
  }) as typeof fetch;
  const { startApp } = await import('./app'); // where.ts reads location at load
  return (app = startApp(dom.window.document.body));
}

test("an action's failure stays on screen after the poll that follows it works", async () => {
  const { store, actions } = await hub(['api/tracker/config']);
  expect(await actions.setConfig({ teams: ['acme/feed'] })).toBe(false);
  expect(store.get().notice).toEqual({ text: 'api/tracker/config broke', risk: true });
  expect(store.get().error).toBeNull();
});

test('Track repos says why a repo was not tracked when saving it fails', async () => {
  const { store, actions } = await hub(['api/tracker/config']);
  expect(await actions.trackRepo('acme/api')).toBe(false);
  expect(store.get().repoForm).toEqual({ busy: false, error: 'api/tracker/config broke', done: null });
});
