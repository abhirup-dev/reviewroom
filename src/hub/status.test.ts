import { expect, test } from 'bun:test';
import { status } from './status';
import { initialState, type Route } from './store';
import type { TrackerSnapshot } from './tracker.shared';

test('what breaks a view shows in it; background health, and what breaks other views, go to the panel', () => {
  const tracker = (rows: unknown[]) => ({ rows, errors: [{ source: 'github', message: 'rate limited' }], configError: 'bad', identity: { error: 'no login', host: 'github.com' } }) as unknown as TrackerSnapshot;
  const at = (route: Route, rows: unknown[]) => {
    const r = status({ ...initialState(route), tracker: tracker(rows), repoList: { repos: [], error: 'timed out' }, warnings: [{ text: 'Crit 2', tone: 'warn' }] });
    return { inline: r.inline.map((i) => i.text), panel: r.panel.map((i) => `${i.tone} ${i.text}`) };
  };
  const [login, config] = ['GitHub: no login', 'tracker.json can’t be read, so the hub won’t change it: bad'];
  // Open PRs with nothing listed: the fetch error is why, so it shows there; with rows it's background
  expect(at('prs', [])).toEqual({ inline: [login, config, 'GitHub: rate limited'], panel: ['warn Crit 2', 'warn Listing your repositories: timed out'] });
  expect(at('prs', [{}]).inline).toEqual([login, config]);
  expect(at('reviews', [])).toEqual({ inline: [], panel: [`risk ${login}`, `risk ${config}`, 'warn Crit 2', 'warn GitHub: rate limited', 'warn Listing your repositories: timed out'] });
});
