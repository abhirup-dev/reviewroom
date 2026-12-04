import { expect, test } from 'bun:test';
import type { SessionInfo } from '../model.shared';
import { facetCounts, filterSessions, groupSessions, groupTotals, stateText, subject, TILES } from './reviews.model';

const session = (id: string, over: Partial<SessionInfo> = {}): SessionInfo =>
  ({ id, tool: 'reviewroom', kind: 'pull-request-review', category: 'review', repository: 'acme/api', author: 'ana', health: 'ok', browserClients: 0, reviewRound: 1, commentCount: 0, unresolvedCommentCount: 0, updatedAt: null, startedAt: null, ...over }) as SessionInfo;

test('subject: the label, the PR, a file name, the branch', () => {
  expect(subject(session('a', { label: 'Shard reads', reviewId: 'acme/api#7' }))).toBe('Shard reads');
  expect(subject(session('a', { reviewId: 'acme/api#7' }))).toBe('acme/api#7');
  expect(subject(session('a', { tool: 'crit', target: '/work/plans/rollout.md' }))).toBe('rollout.md');
  expect(subject(session('a', { tool: 'crit', kind: 'code-review', branch: 'feat/x' }))).toBe('feat/x');
});

test('state in words: running or stopped, generation, whose move', () => {
  expect(stateText(session('a', { stopped: true, generation: 'ready', waitingOn: 'reviewer' }))).toBe('Stopped · ready · waiting on you');
  expect(stateText(session('a', { generation: 'generating', waitingOn: 'agent' }))).toBe('Running · generating · waiting on the agent');
  expect(stateText(session('a', { tool: 'crit' }))).toBe('Running');
});

const all = [
  session('a', { stopped: true }),
  session('b', { browserClients: 2, unresolvedCommentCount: 3, commentCount: 4, reviewRound: 2 }),
  session('c', { tool: 'crit', repository: 'acme/web', author: null, browserClients: true, health: 'unreachable', unresolvedCommentCount: 1, commentCount: 1 }),
];

test('tiles count and filter: all (with how many run), open in a tab, open threads (summed), round 2+, unreachable', () => {
  const tile = (id: string) => TILES.find((t) => t.id === id)!;
  const count = (id: string) => (tile(id).value ?? ((rows: SessionInfo[]) => rows.filter(tile(id).test).length))(all);
  expect(['all', 'tab', 'threads', 'round', 'down'].map(count)).toEqual([3, 2, 4, 1, 1]);
  expect(tile('all').sub(all)).toBe('2 running');
  expect(tile('threads').sub(all)).toBe('in 2 reviews');
  expect(filterSessions(all, 'tab', {}).map((s) => s.id)).toEqual(['b', 'c']);
});

test('facets: counts most first, and a picked one filters; an unknown tile shows all', () => {
  expect(facetCounts(all, 'repo')).toEqual([
    ['acme/api', 2],
    ['acme/web', 1],
  ]);
  expect(facetCounts(all, 'author')).toEqual([
    ['ana', 2],
    ['No PR author', 1],
  ]);
  expect(facetCounts(all, 'tool')).toEqual([
    ['reviewroom', 2],
    ['Crit', 1],
  ]);
  expect(filterSessions(all, 'all', { tool: 'Crit' }).map((s) => s.id)).toEqual(['c']);
  expect(filterSessions(all, 'gone', { repo: 'acme/api', author: 'ana' }).map((s) => s.id)).toEqual(['a', 'b']);
});

test('groups in the order of their first row, with their totals', () => {
  const rows = [all[2], all[0], all[1]];
  expect(groupSessions(rows, 'repo').map(([g, list]) => [g, list.map((s) => s.id)])).toEqual([
    ['acme/web', ['c']],
    ['acme/api', ['a', 'b']],
  ]);
  expect(groupSessions(rows, 'none')).toEqual([['', rows]]);
  expect(groupTotals([session('x', { updatedAt: '2026-12-01T00:00:00Z', unresolvedCommentCount: 2 }), session('y', { startedAt: '2026-12-03T00:00:00Z', health: 'unreachable' })])).toEqual({
    open: 2,
    down: 1,
    latest: '2026-12-03T00:00:00Z',
  });
});
