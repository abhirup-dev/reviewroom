import { expect, test } from 'bun:test';
import { groupBy, rowsTable } from './table';

type Row = { id: string; title: string; size: number | null };
const t = rowsTable<Row>([{ id: 'title', value: (r) => r.title, text: (r) => r.title }, { id: 'size', value: (r) => r.size }], (r) => r.id);
const data: Row[] = [{ id: 'a', title: 'Shard reads', size: 30 }, { id: 'b', title: 'bump driver', size: null }, { id: 'c', title: 'Ring refactor', size: 400 }];

test('sorts by a column (unknown values last) and filters by text, with new data each call', () => {
  expect(t.rows(data, { column: 'size', dir: 'desc' }, '').map((r) => r.id)).toEqual(['c', 'a', 'b']);
  expect(t.rows(data, { column: 'size', dir: 'asc' }, '').map((r) => r.id)).toEqual(['a', 'c', 'b']);
  expect(t.rows(data, { column: 'title', dir: 'asc' }, 'r').map((r) => r.id)).toEqual(['c', 'a', 'b']);
  expect(t.rows(data, null, 'shard').map((r) => r.id)).toEqual(['a']);
  expect(t.rows(data.slice(0, 1), null, '').map((r) => r.id)).toEqual(['a']);
});

test('groups keep the order of their first row; no key is one unnamed group', () => {
  expect(groupBy(data, (r) => (r.size === null ? 'unknown' : 'known')).map(([g, rows]) => [g, rows.map((r) => r.id)])).toEqual([
    ['known', ['a', 'c']],
    ['unknown', ['b']],
  ]);
  expect(groupBy(data, null)).toEqual([['', data]]);
});
