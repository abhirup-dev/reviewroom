// What the two lists (Open PRs, Active reviews) share: the snapshot tiles, the rail's sections and items, the find
// box, and one table built from a column spec (sortable heads, rows keyed by id, grouped under heads that fold).
import { html, nothing } from 'lit-html';
import { repeat } from 'lit-html/directives/repeat.js';
import { icon } from '../../kernel/dom';
import type { Sort } from '../store';
import { groupBy, type Column, type FilterSpec, type WhyEmpty } from '../table';
import { toggled } from '../tracker.shared';
import { sortHead } from './bits';

/** One column: its head, and a cell per row. `C` is what cells read besides the row (State, Actions…). */
export interface ListColumn<T, C> extends Column<T> {
  label: string;
  /** The column's class on its head and cells (c-*): CSS sizes and hides columns by it. */
  cls: string;
  tip?: string;
  /** The direction of the first click on a sortable head. */
  first?: Sort['dir'];
  /** A head of its own (a select-all box) instead of the label. A column with no `value` doesn't sort. */
  head?: (c: C) => unknown;
  cell: (row: T, c: C) => unknown;
  /** The cell's own tooltip. */
  title?: (row: T) => string | undefined;
}

/** A group's head: its name (`mono` for a repository), a dim line after it, and anything after that. */
type GroupHead = { name: string; mono: boolean; meta: string; extra?: unknown };

interface ListTable<T, C> {
  /** The list's accessible name, and its table's class besides rr-hb-table. */
  label: string;
  cls: string;
  /** The bar above the table: counts, filters, bulk actions, the find box. */
  bar: unknown;
  columns: readonly ListColumn<T, C>[];
  ctx: C;
  rows: readonly T[];
  rowId: (row: T) => string;
  rowAttrs?: (row: T) => { cls?: string; selected?: boolean };
  sort: Sort;
  setSort: (sort: Sort) => void;
  /** What a row is grouped by; null lists them with no groups. */
  group: ((row: T) => string) | null;
  groupHead: (name: string, rows: T[]) => GroupHead;
  collapsed: readonly string[];
  setCollapsed: (collapsed: string[]) => void;
  /** What shows instead of an empty table. */
  empty: unknown;
}

function head<T, C>(col: ListColumn<T, C>, o: ListTable<T, C>) {
  if (col.head) return html`<th class=${col.cls} scope="col">${col.head(o.ctx)}</th>`;
  if (col.value) return sortHead(col.label, col.id, o.sort, o.setSort, { cls: col.cls, tip: col.tip, first: col.first });
  return html`<th class=${col.cls} scope="col" title=${col.tip ?? nothing}>${col.label}</th>`;
}

function groupRow<T, C>(name: string, rows: T[], o: ListTable<T, C>) {
  const shut = o.collapsed.includes(name);
  const g = o.groupHead(name, rows);
  return html`<tr class="rr-hb-group">
    <th colspan=${o.columns.length} scope="rowgroup">
      <div class="rr-hb-group__row">
        <button type="button" class="rr-hb-group__fold" aria-expanded=${shut ? 'false' : 'true'} title=${shut ? 'Show this group' : 'Fold this group'}
          @click=${() => o.setCollapsed(toggled(o.collapsed, name, !shut))}>
          ${icon(shut ? 'chevron' : 'chevronDown', 12)}<span class=${g.mono ? 'rr-hb-mono rr-hb-group__name' : 'rr-hb-group__name'}>${g.name}</span>
        </button>
        <span class="rr-hb-dim">${g.meta}</span>
        ${g.extra ?? nothing}
      </div>
    </th>
  </tr>`;
}

function row<T, C>(r: T, o: ListTable<T, C>) {
  const at = o.rowAttrs?.(r) ?? {};
  return html`<tr class=${at.cls ? `rr-hb-row ${at.cls}` : 'rr-hb-row'} aria-selected=${at.selected === undefined ? nothing : String(at.selected)}>
    ${o.columns.map((c) => html`<td class=${c.cls} title=${c.title?.(r) ?? nothing}>${c.cell(r, o.ctx)}</td>`)}
  </tr>`;
}

/** The list: its bar, then the table (or `empty`), grouped by `group` with folded groups' rows left out. */
export function listTable<T, C>(o: ListTable<T, C>) {
  return html`<section class="rr-hb-list" aria-label=${o.label}>
    <div class="rr-hb-bar">${o.bar}</div>
    <div class="rr-hb-scroll">
      ${o.rows.length
        ? html`<table class=${`rr-hb-table ${o.cls}`}>
            <thead>
              <tr>${o.columns.map((c) => head(c, o))}</tr>
            </thead>
            ${repeat(
              groupBy(o.rows, o.group),
              ([name]) => name,
              ([name, rows]) => html`<tbody>
                ${o.group ? groupRow(name, rows, o) : nothing}
                ${o.group && o.collapsed.includes(name) ? nothing : repeat(rows, o.rowId, (r) => row(r, o))}
              </tbody>`,
            )}
          </table>`
        : html`<div class="rr-empty">${o.empty}</div>`}
    </div>
  </section>`;
}

/** One snapshot tile: a count that is also a filter. */
type Tile = { label: string; title: string; on: boolean; n: number; tone: string; sub: string; pick: () => void };

export const tiles = (label: string, items: readonly Tile[]) =>
  html`<section class="rr-hb-strip" aria-label=${label}>
    ${items.map(
      (t) => html`<button class="rr-hb-tile" type="button" title=${t.title} aria-pressed=${t.on ? 'true' : 'false'} @click=${t.pick}>
        <span class="rr-hb-tile__label">${t.label}</span>
        <span class="rr-hb-tile__num"><span class=${`rr-hb-tile__value ${t.n ? `rr-hb-tone ${t.tone}` : 'rr-muted'}`}>${t.n}</span><span class="rr-hb-tile__sub rr-hb-dim">${t.sub}</span></span>
      </button>`,
    )}
  </section>`;

export const rail = (...sections: unknown[]) => html`<aside class="rr-hb-rail" aria-label="Filters and grouping">${sections}</aside>`;

export const railSection = (label: unknown, body: unknown) =>
  html`<section class="rr-hb-rail__section"><h3 class="rr-hb-rail__label">${label}</h3>${body}</section>`;

/** A rail entry that filters the list: pressed while it does, with its count in the tile (and in all, when that differs;
 *  dimmed when the tile has none). */
export const railItem = (on: boolean, label: unknown, n: number | null, pick: () => void, { title, cls = '', total }: { title: string; cls?: string; total?: number }) =>
  html`<button type="button" class=${`rr-hb-rail__item${cls ? ` ${cls}` : ''}${on ? ' is-on' : ''}${n === 0 && total ? ' is-dim' : ''}`} aria-pressed=${on ? 'true' : 'false'} title=${title} @click=${pick}>
    ${label}${n === null ? nothing : html`<span class="rr-hb-dim">${total !== undefined && total !== n ? `${n} / ${total}` : n}</span>`}
  </button>`;

/** An empty list's reason and its ways out: the tile with rows (primary), then Clear for each filter on. */
export function emptyWhy<P, T>(text: unknown, why: WhyEmpty<P, T>, apply: (patch: P) => void, show: (to: { tile: T; n: number }) => { label: string; run: () => void }) {
  const exits = [...(why.elsewhere ? [show(why.elsewhere)] : []), ...why.on.map((o) => ({ label: `Clear ${o.label}`, run: () => apply(o.patch) }))];
  return html`${text}<div class="rr-hb-exits">${exits.map((e, i) => html`<button class=${`rr-btn rr-btn--small${i ? '' : ' rr-btn--primary'}`} type="button" @click=${e.run}>${e.label}</button>`)}</div>`;
}
/** What an empty list's reason adds: ` with <the filters on>`. */
export const withOn = (why: WhyEmpty<unknown, unknown>) => (why.on.length ? ` with ${why.on.map((o) => o.label).join(', ')}` : '');
/** The bar's filters as chips, each with the × that clears it. */
export const chips = <F>(specs: readonly FilterSpec<F>[], f: F, apply: (patch: Partial<F>) => void) =>
  specs.filter((s) => s.on(f)).map((s, _i, _all, text = s.label(f)) =>
    html`<span class=${`rr-pill ${s.tone ?? ''}`}>${text}<button type="button" class="rr-hb-pill__x" aria-label=${`Remove the filter ${text}`} title="Remove this filter" @click=${() => apply(s.clear(f))}>${icon('close', 10)}</button></span>`);

/** The bar's text filter. */
export const findInput = (placeholder: string, title: string, value: string, set: (query: string) => void) =>
  html`<label class="rr-hb-find">${icon('search', 14)}<input class="rr-input" type="search" placeholder=${placeholder} aria-label="Filter"
    title=${title} .value=${value} @input=${(e: Event) => set((e.target as HTMLInputElement).value)} /></label>`;
