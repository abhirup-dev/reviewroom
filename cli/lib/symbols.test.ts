import { expect, test } from 'bun:test';
import { parseGraph } from './source/entities.ts';
import { changedSpans, reviewSymbols, symbolIndex, tierSymbols } from './symbols.ts';

const entity = (id: string, startLine: number, endLine: number, parentId?: string) => {
  const [filePath, entityType, ...names] = id.split('::');
  return { id, name: names.at(-1)!, entityType, filePath, startLine, endLine, ...(parentId && { parentId }) };
};
// a.ts: changed() calls helper(), which calls deep(), which calls far(); Store.load is linked by the report;
// b.ts: linked by a line range; notes.md is prose.
const graph = parseGraph(JSON.stringify({
  entities: [
    entity('a.ts::function::changed', 1, 5), entity('a.ts::function::helper', 7, 9), entity('a.ts::function::deep', 11, 13),
    entity('a.ts::function::far', 15, 17), entity('a.ts::class::Store', 20, 30), entity('a.ts::method::Store::load', 22, 24, 'a.ts::class::Store'),
    entity('b.ts::function::ranged', 3, 8), entity('b.ts::function::untouched', 10, 12), entity('notes.md::heading::Intro', 1, 4),
  ],
  edges: [
    { fromEntity: 'a.ts::function::changed', toEntity: 'a.ts::function::helper', refType: 'calls' },
    { fromEntity: 'a.ts::function::helper', toEntity: 'a.ts::function::deep', refType: 'calls' },
    { fromEntity: 'a.ts::function::deep', toEntity: 'a.ts::function::far', refType: 'calls' },
    { fromEntity: 'a.ts::function::far', toEntity: 'b.ts::function::untouched', refType: 'typeref' },
  ],
}));

const patch = ['diff --git a/a.ts b/a.ts', '--- a/a.ts', '+++ b/a.ts', '@@ -2,1 +2,2 @@', '-x', '+y', '+z', 'diff --git a/gone.ts b/gone.ts', '--- a/gone.ts', '+++ /dev/null', '@@ -1,3 +0,0 @@'].join('\n');

test('changed spans come from the head side of each hunk; deleted files have none', () => {
  expect([...changedSpans(patch)]).toEqual([['a.ts', [[2, 3]]]]);
  expect(changedSpans('+++ b/x.ts\n@@ -5,2 +4,0 @@\n')).toEqual(new Map([['x.ts', [[4, 4]]]]));
});

test('prose and data are not symbols; only calls link entities', () => {
  expect([...graph.entities.keys()]).not.toContain('notes.md::heading::Intro');
  expect(graph.callers.get('b.ts::function::untouched')).toBeUndefined();
});

test('tiers: changed, documented (rr:sym with owner, rr:code range), two call hops out, then the rest', () => {
  const refs = ['rr:sym/Store.load', 'rr:code/b.ts@head#L4-6', 'rr:code/b.ts@base#L10-12'];
  const tiers = tierSymbols(graph, changedSpans(patch), refs, new Set(['base']));
  expect(Object.fromEntries(tiers)).toEqual({
    'a.ts::function::changed': 'changed', 'a.ts::method::Store::load': 'documented', 'b.ts::function::ranged': 'documented',
    'a.ts::function::helper': 'nearby', 'a.ts::function::deep': 'nearby',
  });
});

test('ranking: no query lists what the review touches; a query searches the repo, nudged by tier', () => {
  const search = symbolIndex(graph, tierSymbols(graph, changedSpans(patch), ['rr:sym/Store.load'], new Set()));
  const empty = search('');
  expect(empty.symbols.map((s) => s.name)).toEqual(['changed', 'load', 'helper', 'deep']);
  expect(empty.tiers).toEqual({ changed: 1, documented: 1, nearby: 2, repo: 4 });
  expect(empty.symbols[1]).toMatchObject({ container: 'Store', path: 'a.ts', line: 22, endLine: 24, kind: 'method', tier: 'documented' });
  expect(search('far').symbols[0]).toMatchObject({ name: 'far', tier: 'repo' });
  expect(search('Store.lo').symbols[0]?.name).toBe('load');
});

test('a failing index reports an error instead of throwing', async () => {
  const run = reviewSymbols({ repo: '/r', patch: () => '', resolve: (r) => r, refs: () => [] }, () => Promise.reject(new Error('sem missing')));
  expect(await run('x', 'b', 'h')).toEqual({ symbols: [], tiers: { changed: 0, documented: 0, nearby: 0, repo: 0 }, error: 'sem missing' });
});
