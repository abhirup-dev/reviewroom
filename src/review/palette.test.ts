import { AGENT } from '../kernel/agent';
import { expect, test } from 'bun:test';
import { catalogue, hitSpans, parseQuery, rank, symbolTargets, textTargets, type Reveal, type Sources } from './palette';
import type { CodeSymbol, Thread } from '../kernel/state/model.shared';

const opened: string[] = [];
const thread = (id: string, gh: boolean, bodies: [string, string?][], status = 'open') =>
  ({
    id,
    anchor: { kind: 'general' },
    status,
    created: '',
    ...(gh ? { gh: { node: id, url: '', canReply: true } } : {}),
    messages: bodies.map(([body, login], i) => ({ id: id + i, body, at: '', author: gh ? 'github' : i % 2 ? 'agent' : 'you', ...(login ? { gh: { login, avatar: `https://a/${login}` } } : {}) })),
  }) as unknown as Thread;

const src = (over: Partial<Sources> = {}): Sources => ({
  commands: [
    { id: 'palette', title: 'Go to anything', run() {} },
    { id: 'palette.threads', title: 'Find thread', run() {} },
    { id: 'theme.toggle', title: 'Toggle light / dark', group: 'View', keys: ['t'], run() {} },
  ],
  files: [
    { path: 'cli/lib/parse.go', status: 'modified' },
    { path: 'old.ts', status: 'deleted' },
  ],
  sections: [{ id: 'risk', title: 'Risks' }],
  threads: [thread('t1', false, [['Why **retry** here?'], ['Because the queue drops.']]), thread('gh_1', true, [['Nit: rename parser', 'octo'], ['done', undefined]], 'resolved')],
  anchorLabel: () => 'General',
  walkthrough: { title: 'Tour', chapters: [{ id: 'c1', title: 'Parsing', steps: [{ id: 's1', text: '<p>The <b>parser</b> splits lines</p>' }] }] } as Sources['walkthrough'],
  title: 'Faster parsing',
  description: { login: 'octo', avatar: 'https://a/octo' },
  plain: (md) => md.replace(/\*\*/g, ''),
  open: (r) => opened.push(r),
  openFile: (f) => opened.push('file:' + f.path),
  showReport: () => opened.push('report'),
  ...over,
});

test('prefixes pick a mode; # is threads now, @ symbols', () => {
  expect(parseQuery('')).toEqual({ mode: 'all', text: '' });
  expect(parseQuery('@ Parse')).toEqual({ mode: 'symbols', text: 'Parse' });
  expect(parseQuery('#retry')).toEqual({ mode: 'threads', text: 'retry' });
  expect(parseQuery('>theme')).toEqual({ mode: 'commands', text: 'theme' });
  expect(parseQuery('/foo(')).toEqual({ mode: 'text', text: 'foo(' });
  expect(parseQuery('rr:code/a.go#L3')).toEqual({ mode: 'all', text: 'rr:code/a.go#L3' });
});

test('everything mode reaches every destination type, with refs and origins', () => {
  const all = catalogue(src(), 'all');
  expect(new Set(all.map((t) => t.kind))).toEqual(new Set(['command', 'document', 'file', 'section', 'thread', 'slide']));
  expect(all.some((t) => t.label === 'Go to anything' || t.label === 'Find thread')).toBe(false); // the palette doesn't list itself
  expect(all[0].kind).toBe('document'); // content first, commands last
  expect(all.at(-1)!.kind).toBe('command');
  const files = all.filter((t) => t.kind === 'file');
  expect(files.map((f) => [f.label, f.detail, f.lang, f.ref])).toEqual([
    ['parse.go', 'cli/lib', 'go', 'rr:code/cli/lib/parse.go'],
    ['old.ts', 'deleted', 'ts', 'rr:code/old.ts@base'],
  ]);
  files[0].run(); // by path, not by its rr: link
  const docs = all.filter((t) => t.kind === 'document');
  expect(docs.map((d) => d.origin?.kind)).toEqual(['review', 'github']);
  expect(all.find((t) => t.kind === 'slide')).toMatchObject({ label: 'The parser splits lines', detail: 'Parsing · slide 1', ref: 'rr:tour/c1/s1' });
  all.find((t) => t.kind === 'section')!.run();
  docs[0].run();
  expect(opened.slice(-3)).toEqual(['file:cli/lib/parse.go', 'rr:doc/risk', 'report']);
});

test('a file mark is the basename extension: none for dotfiles', () => {
  const files = catalogue(src({ files: [{ path: '.github/CODEOWNERS', status: 'added' }, { path: '.gitignore', status: 'modified' }] }), 'all').filter((t) => t.kind === 'file');
  expect(files.map((f) => [f.lang, f.detail])).toEqual([['', '.github · added'], ['', '']]);
});

test('no PR description, no walkthrough: no rows for them', () => {
  const all = catalogue(src({ description: null, walkthrough: null }), 'all');
  expect(all.filter((t) => t.kind === 'document')).toHaveLength(1);
  expect(all.some((t) => t.kind === 'slide')).toBe(false);
});

test('threads: one row each, the best-matching message, origin and author; missing GitHub login falls back', () => {
  const rows = catalogue(src(), 'threads');
  expect(rows.every((r) => r.kind === 'thread')).toBe(true);
  expect(rank(rows, '').map((r) => r.label)).toEqual(['Why retry here?', 'Nit: rename parser']);
  const hit = rank(rows, 'queue drops');
  expect(hit.map((r) => [r.label, r.detail, r.origin?.kind])).toEqual([['Because the queue drops.', `${AGENT.name} · General`, 'agent']]);
  expect(rank(rows, 'done')[0]).toMatchObject({ detail: 'GitHub · General', resolved: true });
  expect(rank(rows, 'resolved').map((r) => r.group)).toEqual(['gh_1']);
  expect(rank(rows, 'retry')[0].origin).toEqual({ kind: 'you' });
  expect(rank(rows, 'rename')[0].origin).toEqual({ kind: 'github', login: 'octo', avatar: 'https://a/octo' });
  // prose needs the words, not scattered letters
  expect(rank(rows, 'rtry')).toEqual([]);
  expect(rank(rows, 'queue retry')).toEqual([]);
});

test('mode filters: commands only, threads only', () => {
  expect(catalogue(src(), 'commands').map((t) => t.kind)).toEqual(['command']);
  expect(catalogue(src({ threads: [] }), 'threads')).toEqual([]);
});

test('ranking: best first, ties keep catalogue order, no match drops', () => {
  const run = () => {};
  const ts = ['alpha', 'beta', 'alphabet'].map((label) => ({ kind: 'section' as const, label, hay: label, run }));
  expect(rank(ts, '').map((t) => t.label)).toEqual(['alpha', 'beta', 'alphabet']);
  expect(rank(ts, 'alpha').map((t) => t.label)).toEqual(['alpha', 'alphabet']);
  const tie = ['first', 'second'].map((label) => ({ kind: 'section' as const, label, hay: 'parser', run }));
  expect(rank(tie, 'pars').map((t) => t.label)).toEqual(['first', 'second']);
  expect(rank(tie.toReversed(), 'pars').map((t) => t.label)).toEqual(['second', 'first']);
  expect(rank(ts, 'zzz')).toEqual([]);
  expect(rank(ts, '', 2)).toHaveLength(2);
  // duplicate titles stay separate rows
  expect(rank([...ts, { ...ts[0] }], 'alpha')).toHaveLength(3);
});

const revealed: [string, number, string][] = [];
const at: Reveal = { inDiff: (p) => p === 'a.go', reveal: (path, line, view) => revealed.push([path, line, view]) };

test('symbol rows keep the server order and carry kind, tier, path and a precise link', () => {
  const sym = (name: string, kind: string, tier: CodeSymbol['tier'], path = 'a.go'): CodeSymbol => ({ name, kind, path, line: 10, endLine: 13, tier, ...(kind === 'method' ? { container: 'Parser' } : {}) });
  const rows = symbolTargets([sym('Parse', 'method', 'changed'), sym('Helper', 'function', 'repo', 'lib/x.go')], at);
  expect(rows.map((r) => [r.label, r.symbolKind, r.lang, r.detail, r.tier, r.ref])).toEqual([
    ['Parse', 'method', 'go', 'Parser · a.go:10', 'changed', 'rr:code/a.go#L10-13'],
    ['Helper', 'function', 'go', 'lib/x.go:10', 'repo', 'rr:file/lib/x.go@head#L10-13'],
  ]);
  rows[0].run();
  rows[1].run();
  expect(revealed.slice(-2)).toEqual([['a.go', 10, 'diff'], ['lib/x.go', 10, 'file']]);
});

test('code text rows say where the line is', () => {
  const rows = textTargets([{ path: 'a.go', line: 3, text: 'func Parse() {', rev: 'h', kind: 'definition' }, { path: 'b.go', line: 7, text: 'Parse()', rev: 'h' }], at);
  expect(rows.map((r) => [r.label, r.detail])).toEqual([
    ['func Parse() {', 'a.go:3 · definition'],
    ['Parse()', 'b.go:7 · outside diff'],
  ]);
});

test('hits: fuzzy letters in names, whole words in prose and code lines', () => {
  expect(hitSpans('file', 'parse.go', 'prs')).toEqual([[0, 1], [2, 4]]);
  expect(hitSpans('thread', 'Why retry here? Retry.', 'retry why')).toEqual([[0, 3], [4, 9]]);
  expect(hitSpans('text', 'func Parse() {', 'nope')).toEqual([]);
  expect(hitSpans('file', 'parse.go', ' ')).toEqual([]);
});
