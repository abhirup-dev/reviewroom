import { expect, test } from 'bun:test';
import { parseGraph } from './source/entities.ts';
import { changedSpans, reviewSymbols, symbolIndex, tierSymbols } from './symbols.ts';

const entity = (id: string, startLine: number, endLine: number, parentId?: string) => {
  const [filePath, entityType, ...names] = id.split('::');
  return { id, name: names.at(-1)!, entityType, filePath, startLine, endLine, ...(parentId && { parentId }) };
};
// a.ts: changed() calls helper(), which calls deep(), which calls far(); Store.load is linked by the report;
// b.ts: linked by line ranges. The last three entities are not declarations.
const graph = parseGraph(JSON.stringify({
  entities: [
    entity('a.ts::function::changed', 1, 5), entity('a.ts::function::helper', 7, 9), entity('a.ts::function::deep', 11, 13),
    entity('a.ts::function::far', 15, 17), entity('a.ts::class::Store', 20, 30), entity('a.ts::method::Store::load', 22, 24, 'a.ts::class::Store'),
    entity('b.ts::function::ranged', 3, 8), entity('b.ts::function::untouched', 10, 12), entity('c.ts::function::load', 1, 2),
    entity('notes.md::heading::Intro', 1, 4), entity('a.ts::property::host', 2, 2), entity('conf.json::function::looksLikeCode', 1, 1),
  ],
  edges: [
    { fromEntity: 'a.ts::function::changed', toEntity: 'a.ts::function::helper', refType: 'calls' },
    { fromEntity: 'a.ts::function::helper', toEntity: 'a.ts::function::deep', refType: 'calls' },
    { fromEntity: 'a.ts::function::deep', toEntity: 'a.ts::function::far', refType: 'calls' },
    { fromEntity: 'a.ts::function::far', toEntity: 'b.ts::function::untouched', refType: 'typeref' },
  ],
}));
const atHead = (rev: string) => rev === 'head';

test('changed lines: additions and deletion points only, whatever the content or path looks like', () => {
  const patch = [
    'diff --git a/a.ts b/a.ts', '--- a/a.ts', '+++ b/a.ts',
    '@@ -1,5 +1,5 @@', ' ctx', ' ctx', '-old', '+new', '++ looks like a header', ' ctx',
    'diff --git a/s p.ts b/s p.ts', '--- a/s p.ts', '+++ b/s p.ts\t', '@@ -4,2 +4,0 @@', '-x', '-y',
    'diff --git "a/q\\"\\303\\251.ts" "b/q\\"\\303\\251.ts"', '--- "a/q\\"\\303\\251.ts"', '+++ "b/q\\"\\303\\251.ts"', '@@ -0,0 +1 @@', '+z',
    'diff --git a/gone.ts b/gone.ts', '--- a/gone.ts', '+++ /dev/null', '@@ -1,2 +0,0 @@', '-a', '-b',
  ].join('\n');
  expect(Object.fromEntries(changedSpans(patch))).toEqual({ 'a.ts': [[3, 4]], 's p.ts': [[4, 4]], 'q"\u00e9.ts': [[1, 1]] });
});

test('only declarations in source files are symbols; only calls link them', () => {
  expect([...graph.entities.keys()].filter((id) => /Intro|host|looksLikeCode/.test(id))).toEqual([]);
  expect(graph.callers.get('b.ts::function::untouched')).toBeUndefined();
});

test('tiers: changed, documented (rr:sym with owner, head-side ranges), two call hops out, then the rest', () => {
  // L1-4 starts on a comment above `ranged` and ends inside it; the L10-12 links are at other revisions
  const refs = ['rr:sym/Store.load', 'rr:code/b.ts#L1-4', 'rr:code/b.ts@base#L10-12', 'rr:code/b.ts@0123abc#L10-12'];
  const tiers = tierSymbols(graph, new Map([['a.ts', [[2, 2]]]]), refs, atHead);
  expect(Object.fromEntries(tiers)).toEqual({
    'a.ts::function::changed': 'changed', 'a.ts::method::Store::load': 'documented', 'b.ts::function::ranged': 'documented',
    'a.ts::function::helper': 'nearby', 'a.ts::function::deep': 'nearby',
  });
});

test('ranking: no query lists what the review touches; a query searches the repo, closeness breaking near-ties', () => {
  const search = symbolIndex(graph, tierSymbols(graph, new Map([['a.ts', [[2, 2]]]]), ['rr:sym/Store.load'], atHead));
  const empty = search('');
  expect(empty.symbols.map((s) => s.name)).toEqual(['changed', 'load', 'helper', 'deep']);
  expect(empty.tiers).toEqual({ changed: 1, documented: 1, nearby: 2, repo: 5 });
  expect(search('load').symbols.map((s) => `${s.tier}:${s.path}`)).toEqual(['documented:a.ts', 'repo:c.ts']);
  expect(search('far').symbols[0]).toMatchObject({ name: 'far', tier: 'repo' });
  expect(search('Store.lo').symbols[0]).toMatchObject({ name: 'load', container: 'Store' });
});

test('the review: added files count as changed; a broken index is reported, a bad revision throws', async () => {
  const src = { repo: '/r', patch: () => '', added: () => ['c.ts'], resolve: (r: string) => r, refs: () => [] };
  expect((await reviewSymbols(src, async () => graph)('', 'b', 'h')).symbols.map((s) => s.path)).toEqual(['c.ts']);
  expect(await reviewSymbols(src, () => Promise.reject(new Error('sem missing')))('x', 'b', 'h')).toMatchObject({ symbols: [], error: 'sem missing' });
  const bad = { ...src, resolve: () => { throw new Error('invalid revision'); } };
  expect(await reviewSymbols(bad, async () => graph)('', 'b', '--x').catch((e: Error) => e.message)).toBe('invalid revision');
});
