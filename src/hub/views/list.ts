// What the lists share: the lenses, the rail's sections and items, the find box, and the card list every board shows
// its rows in (Open PRs, Active reviews, Track repos: a card per group under one shared head row).
import { html, nothing } from 'lit-html';
import { repeat } from 'lit-html/directives/repeat.js';
import { icon } from '../../kernel/dom';
import type { Sort } from '../store';
import { groupBy, type Column, type FilterSpec, type WhyEmpty } from '../table';
import { toggled } from '../tracker.shared';
import { sortButton } from './bits';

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

/** A group's head: its name (`mono` for a repository), and anything after its count. */
type GroupHead = { name: string; mono: boolean; extra?: unknown };

interface CardList<T, C> {
  /** The list's accessible name, and its class besides rr-hb-cards: the board's column widths (--_cols). */
  label: string;
  cls: string;
  columns: readonly ListColumn<T, C>[];
  ctx: C;
  rows: readonly T[];
  rowId: (row: T) => string;
  rowAttrs?: (row: T) => { cls?: string; selected?: boolean };
  /** A click anywhere on a row that isn't on one of its controls (the title stays the keyboard's way in). */
  rowClick?: (row: T) => void;
  sort: Sort;
  setSort: (sort: Sort) => void;
  /** What a row is grouped by: a card per group; null lists them all in one card that fills the height. */
  group: ((row: T) => string) | null;
  groupHead: (name: string, rows: T[]) => GroupHead;
  collapsed: readonly string[];
  setCollapsed: (collapsed: string[]) => void;
  empty: unknown;
}

function cardHead<T, C>(col: ListColumn<T, C>, o: CardList<T, C>) {
  if (col.head) return html`<div class=${`rr-hb-cell ${col.cls}`} role="columnheader">${col.head(o.ctx)}</div>`;
  if (!col.value) return html`<div class=${`rr-hb-cell ${col.cls}`} role="columnheader" title=${col.tip ?? nothing}>${col.label}</div>`;
  const b = sortButton(col.label, col.id, o.sort, o.setSort, { tip: col.tip, first: col.first });
  return html`<div class=${`rr-hb-cell ${col.cls}`} role="columnheader" aria-sort=${b.ariaSort ?? nothing}>${b.button}</div>`;
}

const CONTROL = 'a, button, input, label, ui-menu, ui-segmented-control';

function cardRow<T, C>(r: T, o: CardList<T, C>) {
  const at = o.rowAttrs?.(r) ?? {};
  const click = o.rowClick;
  const cls = ['rr-hb-crow', at.cls, click && 'is-clickable'].filter(Boolean).join(' ');
  return html`<div class=${cls} role="row" aria-selected=${at.selected === undefined ? nothing : String(at.selected)}
    @click=${click ? (e: Event) => !(e.target as Element).closest(CONTROL) && click(r) : nothing}>
    ${o.columns.map((c) => html`<div class=${`rr-hb-cell ${c.cls}`} role="cell" title=${c.title?.(r) ?? nothing}>${c.cell(r, o.ctx)}</div>`)}
  </div>`;
}

/** A card: its head (fold, name, count), then its rows. `--_n` (rows shown) sets how small the card may get. */
function card<T, C>(name: string, rows: T[], o: CardList<T, C>) {
  const shut = !!o.group && o.collapsed.includes(name);
  const g = o.group ? o.groupHead(name, rows) : null;
  return html`<section class="rr-hb-card" role="rowgroup" aria-label=${g?.name ?? o.label} style=${`--_n: ${shut ? 0 : rows.length}`}>
    ${g
      ? html`<div class="rr-hb-card__head" role="row"><div role="rowheader">
          <button type="button" class="rr-hb-group__fold" aria-expanded=${shut ? 'false' : 'true'} title=${shut ? 'Show this group' : 'Fold this group'}
            @click=${() => o.setCollapsed(toggled(o.collapsed, name, !shut))}>
            ${icon(shut ? 'chevron' : 'chevronDown', 12)}<span class=${g.mono ? 'rr-hb-mono rr-hb-group__name' : 'rr-hb-group__name'}>${g.name}</span><span class="rr-hb-dim">${rows.length}</span>
          </button>${g.extra ?? nothing}
        </div></div>`
      : nothing}
    ${shut ? nothing : html`<div class="rr-hb-card__body">${repeat(rows, o.rowId, (r) => cardRow(r, o))}</div>`}
  </section>`;
}

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** The rows as cards under one head row whose columns every card shares. Cards keep their place whatever the rows'
 *  sort (by name), and size to the board: each fits its rows up to 70% of the height, cards that don't all fit share
 *  it down to 4½ rows each, and past that the board scrolls. With no groups, one card fits its rows up to the full height. */
export function cardList<T, C>(o: CardList<T, C>) {
  const groups = groupBy(o.rows, o.group).sort(([a], [b]) => byName.compare(a, b));
  return html`<div class=${`rr-hb-cards ${o.cls}${o.group ? '' : ' is-flat'}`} role="table" aria-label=${o.label}>
    ${o.rows.length
      ? html`<div class="rr-hb-crow is-head" role="row">${o.columns.map((c) => cardHead(c, o))}</div>
          <div class="rr-hb-cards__stack">${repeat(groups, ([name]) => name, ([name, rows]) => card(name, rows, o))}</div>`
      : html`<div class="rr-hb-card rr-empty">${o.empty}</div>`}
  </div>`;
}

/** One lens: a count and a caption, which is also a filter. */
type Lens = { label: string; title: string; on: boolean; n: number; pick: () => void };

export const lenses = (label: string, items: readonly Lens[]) =>
  html`<nav class="rr-hb-lenses" aria-label=${label}>
    ${items.map(
      (l) => html`<button class="rr-hb-lens" type="button" title=${l.title} aria-pressed=${l.on ? 'true' : 'false'} @click=${l.pick}>
        <span class=${l.n ? 'rr-hb-lens__n' : 'rr-hb-lens__n is-zero'}>${l.n}</span><span class="rr-hb-lens__cap">${l.label}</span>
      </button>`,
    )}
  </nav>`;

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
