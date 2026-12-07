import { expect, test } from 'bun:test';
import type { CallGraph, CallNode } from '../kernel/state/model.shared';
import { hasSelfCalls, stackRows, type StackOptions, type StackRow } from './call-stack.shared';

const A = 'a.go::struct::A';
let seq = 0;
const node = (name: string, extra: Partial<CallNode> = {}, kids: CallNode[] = []): CallNode =>
  ({ id: `${extra.path ?? 'a.go'}::${name}#${seq++}`, name, kind: 'method', path: 'a.go', line: 1, link: 'proven', side: { nodes: kids }, ...extra });
const own = (name: string, extra: Partial<CallNode> = {}, kids: CallNode[] = []) => node(name, { container: 'A', owner: A, ...extra }, kids);

// Build (A) calls install (A, new), prepare (A) -> Fetch (B, in b.go), and log; tests and others call Build
const graph = (): CallGraph & { root: NonNullable<CallGraph['root']> } => ({
  root: { id: 'root', name: 'Build', kind: 'method', path: 'a.go', line: 10, container: 'A', owner: A, changed: true },
  callers: {
    nodes: [
      node('Run', { path: 'cmd/main.go', container: 'App', owner: 'App' }),
      node('Serve', { path: 'cmd/main.go', container: 'App', owner: 'App' }),
      node('TestBuild', { path: 'a_test.go', change: 'added' }),
    ],
    hidden: 5,
    hiddenTests: 4,
  },
  callees: {
    nodes: [
      own('install', { change: 'added', at: 12 }),
      own('prepare', { at: 13 }, [node('Fetch', { path: 'b.go', container: 'B', owner: 'B', at: 40 })]),
      node('log', { path: 'log.go', kind: 'function' }),
    ],
  },
  up: 1,
  down: 2,
});
const opts = (o: Partial<StackOptions> = {}): StackOptions => ({ skipTests: true, skipSelf: false, onlyChanged: false, byFile: false, ...o });
const text = (rows: StackRow[]) =>
  rows.map((r) => '  '.repeat(r.depth) + (r.type === 'frame' ? r.name + (r.via.length ? ` via ${r.via.map((v) => v.name).join(' › ')}` : '') + (r.kept ? ` (self, ${r.kept})` : '') : r.type === 'group' ? `[${r.path}] ${r.note}` : r.text));

test('tests are left out and counted, the unlisted ones too', () => {
  const s = stackRows(graph(), opts(), new Map());
  expect(s.upCount).toBe('3 · 5 tests skipped');
  expect(text(s.up)).toEqual(['App.Run', 'App.Serve', '1 more, not listed', '5 tests skipped']);
  expect(text(stackRows(graph(), opts({ skipTests: false }), new Map()).up)).toContain('TestBuild');
});

test('own methods read as .name; skip self calls passes through the unchanged ones and keeps changed ones', () => {
  expect(text(stackRows(graph(), opts(), new Map()).down)).toEqual(['.install', '.prepare', '  B.Fetch', 'log']);
  const s = stackRows(graph(), opts({ skipSelf: true }), new Map());
  expect(text(s.down)).toEqual(['.install (self, new)', 'B.Fetch via .prepare', 'log', '1 call inside A skipped']);
  const fetch = s.down.find((r) => r.type === 'frame' && r.node.name === 'Fetch');
  // its call is in prepare, the frame it was reached through
  expect(fetch?.type === 'frame' && fetch.site).toMatchObject({ caller: 'A.prepare', callee: 'B.Fetch', line: 40 });
});

test('the hover site: the caller and its line, or the declaration when the text names nothing', () => {
  const rows = stackRows(graph(), opts(), new Map()).down.filter((r) => r.type === 'frame');
  expect(rows[0].type === 'frame' && rows[0].site).toEqual({ path: 'a.go', line: 12, caller: 'A.Build', callee: '.install', changed: false });
  const log = rows.at(-1);
  expect(log?.type === 'frame' && log.site).toMatchObject({ path: 'log.go', declaration: true, changed: false });
});

test('only changed folds the rest; by file only groups when it groups something', () => {
  expect(text(stackRows(graph(), opts({ onlyChanged: true }), new Map()).down)).toEqual(['.install', '2 unchanged']);
  const s = stackRows(graph(), opts({ byFile: true, skipTests: false }), new Map());
  expect(s.groupable).toBe(true);
  // a group of untouched callers with nothing under them starts folded
  expect(text(s.up)).toEqual(['TestBuild', '[cmd/main.go] 2 callers', '5 more, not listed']); // the diff's first
  expect(text(stackRows(graph(), opts({ byFile: true, skipTests: false }), new Map([['up#cmd/main.go', true]])).up).slice(1, 4)).toEqual(['[cmd/main.go] 2 callers', '  App.Run', '  App.Serve']);
  // callees stay frame by frame
  expect(text(s.down)).toEqual(['.install', '.prepare', '  B.Fetch', 'log']);
  const one = graph();
  one.callers.nodes = one.callers.nodes.slice(0, 1);
  expect(stackRows(one, opts({ byFile: true }), new Map()).groupable).toBe(false);
});

test('hasSelfCalls: only when some frame shares its parent struct', () => {
  expect(hasSelfCalls(graph())).toBe(true);
  const g = graph();
  g.callees.nodes = [node('log')];
  expect(hasSelfCalls(g)).toBe(false);
});

test('distinguishes direct changed callees from changed below, removed self calls, and non-Go test file groups', () => {
  const g = graph();
  g.callers.nodes = [
    node('handlesEmpty', { path: 'pkg/a.test.ts' }),
    node('handlesNull', { path: 'pkg/a.test.ts' }),
    node('Run', { path: 'pkg/run.ts' }),
  ];
  g.callees.nodes = [
    own('gone', { change: 'removed' }),
    own('direct', { changed: true }),
    own('parent', {}, [node('deep', { path: 'b.go', changed: true })]),
  ];
  const s = stackRows(g, opts({ skipTests: false, skipSelf: true, byFile: true }), new Map());
  expect(s.downChanged).toBe(2); // direct + deep lifted through parent via skipSelf
  expect(s.downChangedBelow).toBe(0);
  const sNoSkip = stackRows(g, opts({ skipTests: false, skipSelf: false, byFile: true }), new Map());
  expect(sNoSkip.downChanged).toBe(1);
  expect(sNoSkip.downChangedBelow).toBe(1);
  const removed = s.down.find((r) => r.type === 'frame' && r.node.name === 'gone');
  expect(removed?.type === 'frame' && removed.kept).toBe('removed');
  const testGroup = s.up.find((r) => r.type === 'group');
  expect(testGroup?.type === 'group' && testGroup.note).toBe('2 tests');
});
