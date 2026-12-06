// The hub's tables (Reviews, Pull requests) through TanStack Table's headless core: it owns sorting and the text filter;
// the page owns the state (State.*.sort and .query) and the markup (views/list.ts). A view builds one
// RowsTable at module load and asks it for rows on every render.
import {
  columnFilteringFeature,
  constructTable,
  createFilteredRowModel,
  createSortedRowModel,
  filterFn_includesString,
  globalFilteringFeature,
  rowSortingFeature,
  sortFn_alphanumeric,
  sortFn_basic,
  tableFeatures,
  type ColumnDef,
  type RowData,
} from '@tanstack/table-core';
import { storeReactivityBindings } from '@tanstack/table-core/store-reactivity-bindings';
import type { Sort } from './store';

const features = tableFeatures({
  coreReactivityFeature: storeReactivityBindings(),
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
  sortFns: { alphanumeric: sortFn_alphanumeric, basic: sortFn_basic },
  columnFilteringFeature,
  globalFilteringFeature,
  filteredRowModel: createFilteredRowModel(),
  filterFns: { includesString: filterFn_includesString },
});
type Features = typeof features;

/** A sortable, filterable column: `value` is what it sorts by, `text` what the filter matches (both optional). */
export interface Column<T> {
  id: string;
  value?: (row: T) => string | number | null;
  text?: (row: T) => string;
}

interface RowsTable<T> {
  /** `data` filtered by `query` (case-insensitive, every column's text) and sorted by `sort`; unknown values last. */
  rows(data: readonly T[], sort: Sort | null, query: string): T[];
}

export function rowsTable<T extends RowData>(columns: readonly Column<T>[], rowId: (row: T) => string): RowsTable<T> {
  const defs = columns.map(
    (c): ColumnDef<Features, T> => ({
      id: c.id,
      // the filter reads `text`, the sort reads `value`: one accessor serves both through the column's own functions
      accessorFn: (row: T) => c.value?.(row) ?? undefined, // sortUndefined puts undefined (not null) last
      enableSorting: !!c.value,
      sortUndefined: 'last',
      sortFn: 'auto',
      enableGlobalFilter: !!c.text,
      filterFn: (row, _id, q: string) => (c.text?.(row.original) ?? '').toLowerCase().includes(q.toLowerCase()),
    }),
  );
  const table = constructTable<Features, T>({
    features,
    columns: defs,
    data: [] as T[],
    getRowId: (row: T) => rowId(row),
    globalFilterFn: (row, id, q: string) => (columns.find((c) => c.id === id)?.text?.(row.original) ?? '').toLowerCase().includes(q.toLowerCase()),
    getColumnCanGlobalFilter: (column) => !!columns.find((c) => c.id === column.id)?.text,
    enableSortingRemoval: false,
  });
  return {
    rows(data, sort, query) {
      table.setOptions((prev) => ({
        ...prev,
        data,
        state: { ...prev.state, sorting: sort ? [{ id: sort.column, desc: sort.dir === 'desc' }] : [], globalFilter: query.trim() },
      }));
      return table.getRowModel().rows.map((r) => r.original);
    },
  };
}

/** One filter a list can have on (besides its tile and text), once: the bar's chips and an empty list's reasons. */
export type FilterSpec<F> = { label: (f: F) => string; on: (f: F) => boolean; clear: (f: F) => Partial<F>; tone?: string };
/** Why a filtered list is empty: each filter that is on, with the patch that clears it, and a tile that has rows. */
export type WhyEmpty<P, T> = { on: { label: string; patch: P }[]; elsewhere: { tile: T; n: number } | null };
/** The filters on (and the text), with `elsewhere`, the tile that has rows; null when there is neither. */
export function whyEmpty<F extends { query: string }, T>(specs: readonly FilterSpec<F>[], f: F, elsewhere: WhyEmpty<Partial<F>, T>['elsewhere']): WhyEmpty<Partial<F>, T> | null {
  const on = specs.filter((s) => s.on(f)).map((s) => ({ label: s.label(f), patch: s.clear(f) }));
  if (f.query) on.push({ label: `text “${f.query}”`, patch: { query: '' } as Partial<F> });
  return on.length || elsewhere ? { on, elsewhere } : null;
}

/** `rows` in groups by `key`, in the order of each group's first row (so the sort decides which leads); one unnamed
 *  group when there is no key. */

export function groupBy<T>(rows: readonly T[], key: ((row: T) => string) | null): [string, T[]][] {
  if (!key) return [['', [...rows]]];
  const groups = new Map<string, T[]>();
  for (const r of rows) {
    const k = key(r);
    const g = groups.get(k);
    if (g) g.push(r);
    else groups.set(k, [r]);
  }
  return [...groups];
}
