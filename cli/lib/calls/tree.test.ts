import { expect, test } from 'bun:test';
import type { CallNode, CallSide } from '../../../src/kernel/state/model.shared.ts';
import { parseCallers, parseGraph, type CallerEvidence, type SemIndex } from '../source/entities.ts';
import { reviewCalls } from './index.ts';
import { annotate, evidenceIds, walk } from './tree.ts';

type Edge = [from: string, to: string];
const graphOf = (ids: [id: string, start: number, end: number][], calls: Edge[]) =>
  parseGraph(JSON.stringify({
    entities: ids.map(([id, startLine, endLine]) => {
      const [filePath, entityType, ...names] = id.split('::');
      return { id, name: names.at(-1)!.replace(/@L\d+$/, ''), entityType, filePath, startLine, endLine };
    }),
    edges: calls.map(([fromEntity, toEntity]) => ({ fromEntity, toEntity, refType: 'calls' })),
  }));
const F = (name: string) => `a.ts::function::${name}`;
// main -> route -> handle -> take -> refill -> clock; handle and take call each other; take has ten callers
const fns = ['main', 'route', 'handle', 'take', 'refill', 'clock', ...Array.from({ length: 10 }, (_, i) => 'c' + i)];
const head = graphOf(fns.map((n, i) => [F(n), i * 10 + 1, i * 10 + 5]), [
  [F('main'), F('route')], [F('route'), F('handle')], [F('handle'), F('take')], [F('take'), F('handle')],
  [F('take'), F('refill')], [F('refill'), F('clock')], ...fns.slice(6).map((c): Edge => [F(c), F('take')]),
]);
const take = head.entities.get(F('take'))!;
/** A side as `name[marks]` lines, indented by hop. */
const lines = (s: CallSide, pad = ''): string[] =>
  [...s.nodes.flatMap((n: CallNode) => [pad + n.name + mark(n), ...lines(n.side, pad + '  ')]), ...(s.hidden ? [pad + `+${s.hidden}`] : [])];
const mark = (n: CallNode) => [n.link === 'possible' && 'possible', n.change, n.cycle && 'cycle', n.more && 'more', n.changed && 'changed'].filter(Boolean).map((m) => ` [${m}]`).join('');

test('walk: hops each way, a few links per node, recursion cut, more past the last hop', () => {
  const up = walk(head, take, 'callers', 2, { fanout: 3 });
  expect(lines(up.side)).toEqual(['c0', 'c1', 'c2', '+8']);
  expect(lines(walk(head, take, 'callers', 3, { fanout: 20 }).side).slice(0, 3)).toEqual(['c0', 'c1', 'c2']);
  const handle = walk(head, take, 'callers', 2, { fanout: 20 }).side.nodes.find((n) => n.name === 'handle')!;
  expect(lines(handle.side)).toEqual(['route [more]', 'take [cycle]']);
  expect(lines(walk(head, take, 'callees', 2).side)).toEqual(['handle', '  take [cycle]', 'refill', '  clock']);
  expect(walk(head, take, 'callees', 0).side.nodes).toEqual([]);
  // the size cap cuts breadth first, and marks where to go on from
  expect(lines(walk(head, take, 'callees', 3, { limit: 2 }).side)).toEqual(['handle [more]', 'refill [more]']);
});

test('walk: tests come last, even the ones the diff adds', () => {
  const g = graphOf([[F('x'), 1, 2], ['a_test.go::function::TestX', 4, 5], [F('old'), 7, 8]], [['a_test.go::function::TestX', F('x')], [F('old'), F('x')]]);
  expect(lines(walk(g, g.entities.get(F('x'))!, 'callers', 1, { changed: (e) => e.name === 'TestX' }).side)).toEqual(['old', 'TestX [changed]']);
  // the ones not listed are counted, and so are the tests among them
  expect(walk(g, g.entities.get(F('x'))!, 'callers', 1, { fanout: 1 }).side).toMatchObject({ hidden: 1, hiddenTests: 1 });
});

test('walk against the base: new calls, removed calls (not walked), ids that moved stay the same', () => {
  const base = graphOf([[F('take'), 31, 35], [F('old'), 90, 95], ['a.ts::function::refill@L50', 50, 55], [F('handle'), 21, 25]],
    [[F('take'), F('old')], [F('take'), 'a.ts::function::refill@L50'], [F('handle'), F('take')]]);
  const moved = graphOf([[F('take'), 31, 35], [F('handle'), 21, 25], ['a.ts::function::refill@L60', 60, 65], [F('fresh'), 70, 75]],
    [[F('take'), 'a.ts::function::refill@L60'], [F('take'), F('fresh')], [F('handle'), F('take')]]);
  const changed = (e: { name: string }) => e.name === 'fresh';
  expect(lines(walk(moved, moved.entities.get(F('take'))!, 'callees', 2, { base, changed }).side)).toEqual(['fresh [added] [changed]', 'old [removed]', 'refill']);
  expect(lines(walk(moved, moved.entities.get(F('take'))!, 'callers', 1, { base }).side)).toEqual(['handle']);
});

const ev = (e: Partial<CallerEvidence>): CallerEvidence => ({ complete: false, reasons: [{ code: 'value_refs', count: 2 }], possible: [], ...e });

test('evidence: possible callers listed (not walked, no duplicates, non-declarations dropped), unknowns flagged', () => {
  const w = walk(head, take, 'callers', 1, { fanout: 1 });
  expect(evidenceIds(w)).toEqual([take.id, F('c0')]);
  const at = (n: string) => ({ path: 'a.ts', line: head.entities.get(F(n))!.line, sites: ['value_ref'] });
  annotate(head, w, new Map([
    [take.id, ev({ possible: [at('main'), at('c0'), at('main'), { path: 'a.test.ts', line: 3, sites: ['call'] }] })],
    [F('c0'), null],
  ]));
  expect(lines(w.side)).toEqual(['c0', 'main [possible]', '+10']);
  expect(w.side.unproven).toEqual({ reasons: [{ code: 'value_refs', count: 2 }], possible: 1 });
  expect(w.side.nodes[0].side.unproven).toEqual({ reasons: [], possible: 0 });
  expect(w.side.nodes[1].sites).toEqual(['value_ref']);
  // past the last hop, possible callers alone are enough to go on
  const leaf = graphOf([[F('x'), 1, 2], [F('y'), 4, 5], [F('z'), 7, 8]], [[F('y'), F('x')]]);
  const lw = walk(leaf, leaf.entities.get(F('x'))!, 'callers', 1);
  annotate(leaf, lw, new Map([[F('y'), ev({ possible: [{ path: 'a.ts', line: 7, sites: ['member_call'] }] })]]));
  expect(lines(lw.side)).toEqual(['y [more]']);
});

test('sem find output: evidence, its counts and site kinds; an ambiguous name is unknown', () => {
  const json = JSON.stringify([{ complete: false, incomplete_because: [{ code: 'untyped_member_calls', detail: '25 member call with an untyped receiver' }], possible_callers: [{ entity: 'f', file: 'src\\a.ts', start_line: 3, sites: [{ kind: 'call' }, { kind: 'call' }, { kind: 'value_ref' }] }] }]);
  expect(parseCallers(json)).toEqual({ complete: false, reasons: [{ code: 'untyped_member_calls', count: 25 }], possible: [{ path: 'src/a.ts', line: 3, sites: ['call', 'value_ref'] }] });
  expect(parseCallers(JSON.stringify({ candidates: [], resolved: false }))).toBeNull();
});

test('the review: rooted by a line or a stale id; failed evidence still leaves the tree; a bad revision throws', async () => {
  const index: SemIndex = { graph: head, callers: async (id) => (id === take.id ? ev({}) : { complete: true, reasons: [], possible: [] }) };
  const src = { repo: '/r', patch: () => '', added: () => [], resolve: (r: string) => r };
  const calls = reviewCalls(src, async () => index);
  const g = await calls({ path: 'a.ts', line: take.line + 1, up: 1, down: 1 }, 'h', 'h');
  expect(g.root).toMatchObject({ id: take.id, name: 'take' });
  expect(g.callers.unproven?.reasons).toEqual([{ code: 'value_refs', count: 2 }]);
  expect(g.callees.nodes.map((n) => n.name)).toEqual(['handle', 'refill']);
  expect((await calls({ id: F('take') + '@L99', up: 0, down: 1 }, 'h', 'h')).root?.name).toBe('take');
  expect((await calls({ name: 'a.ts:take', up: 0, down: 0 }, 'h', 'h')).root?.id).toBe(take.id);
  expect((await calls({ name: 'Nope' }, 'h', 'h')).error).toBe('No declaration of Nope');
  expect((await calls({ path: 'a.ts', line: 500 }, 'h', 'h')).error).toBe('No declaration there');
  const broken = reviewCalls(src, async () => ({ graph: head, callers: async () => null }));
  expect((await broken({ id: take.id, up: 1, down: 0 }, 'h', 'h')).callers.nodes.length).toBe(8);
  expect(await reviewCalls(src, () => Promise.reject(new Error('sem missing')))({ id: take.id }, 'b', 'h')).toMatchObject({ root: null, error: 'sem missing' });
  const bad = reviewCalls({ ...src, resolve: () => { throw new Error('invalid revision'); } }, async () => index);
  expect(await bad({ id: take.id }, '--x', 'h').catch((e: Error) => e.message)).toBe('invalid revision');
});
