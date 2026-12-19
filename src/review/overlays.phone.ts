// The phone's palette: a full-screen search. A pill with back and clear around the input, chips that narrow
// the results by kind, a lead (Recent, or the report's sections and the files) and Actions before typing, then the
// results grouped by kind; a way on when nothing matched; the list kept above the on-screen keyboard.
import { debounce, h, icon } from '../kernel/dom';
import { loadRaw, saveLocal } from '../kernel/store';
import { trackKeyboard } from '../kernel/keyboard';
import type { ReviewApp } from '../app';
import type { PaletteGroup, PaletteHost, PaletteItem, PaletteVariant } from './overlays';

type Item = PaletteItem;
type Recent = Pick<Item, 'kind' | 'label' | 'detail' | 'ref' | 'cmd'>;

const NAME = 'Search this review';
/** The chips: what each narrows the results to (a kind), in the order results are grouped. */
const CHIPS = [
  ['all', 'All'],
  ['file', 'Files'],
  ['section', 'Sections'],
  ['symbol', 'Symbols'],
  ['thread', 'Threads'],
  ['command', 'Actions'],
] as const;
export type SearchChip = (typeof CHIPS)[number][0];
type Chip = SearchChip;
const LABEL = Object.fromEntries(CHIPS) as Record<Chip, string>;
const NOUN: Record<Chip, string> = { all: 'results', file: 'files', section: 'sections', symbol: 'symbols', thread: 'threads', command: 'actions' };
const GROUP: Partial<Record<Item['kind'], string>> = { link: 'Link', file: 'Files', section: 'Sections', symbol: 'Symbols', text: 'Code', thread: 'Threads', command: 'Actions' };
const ORDER: Item['kind'][] = ['link', 'file', 'section', 'symbol', 'text', 'thread', 'command'];
/** Before typing: how many of each lead; typed, each kind's share of All, and of its own chip. */
const LEAD = 5, RECENT = 6, ACTIONS = 6, SHARE = 40, OWN = 200;

const results = (n: number) => `${n} result${n === 1 ? '' : 's'}`;
/** A query as a row quotes it: one line, cut short. */
const quoted = (q: string) => {
  const t = q.trim().replace(/\s+/g, ' ');
  return `“${t.length > 24 ? t.slice(0, 23).trimEnd() + '…' : t}”`;
};

/** A chip's count: every result of its kind, whatever the list shows of them. Symbols are unknown (null) until the
 *  repo search has found some: nothing found yet is not none. */
export function chipCount(all: Item[], chip: Chip): number | null {
  if (chip === 'all') return all.length;
  const n = all.filter((i) => i.kind === chip).length;
  return chip === 'symbol' && !n ? null : n;
}

/** What the search lists while browsing. Before typing under All: the newest picks, else the report's sections and
 *  the files, then a few actions (the Actions chip has the rest). Otherwise the results by kind. */
export function searchGroups(all: Item[], chip: Chip, typed: boolean, recent: Item[]): PaletteGroup[] {
  const of = (k: Item['kind'], n: number) => all.filter((i) => i.kind === k).slice(0, n);
  let groups: PaletteGroup[];
  if (!typed && chip === 'all') {
    const again = new Set(recent.map((r) => r.cmd));
    const actions = all.filter((i) => i.kind === 'command' && !again.has(i.cmd)).slice(0, ACTIONS);
    groups = recent.length
      ? [['Recent', recent.slice(0, RECENT), 'history'], ['Actions', actions]]
      : [['Sections', of('section', LEAD)], ['Files', of('file', LEAD)], ['Actions', actions]];
  } else groups = ORDER.map((k): PaletteGroup => [GROUP[k]!, chip === 'all' ? of(k, SHARE) : chip === k ? of(k, OWN) : []]);
  return groups.filter(([, g]) => g.length);
}

/** Nothing to list: what to say, and the ways on (every result when a chip hid them, the repo's code for the query). */
export interface SearchEmpty {
  title: string;
  /** how many results the other chips have */
  all?: number;
  /** the text a code search would look for */
  code?: string;
}
export function searchEmpty(all: Item[], chip: Chip, q: string): SearchEmpty {
  const text = q.trim();
  const title = text
    ? chip === 'all' ? `No results for ${quoted(text)}` : `No ${NOUN[chip]} match ${quoted(text)}`
    : chip === 'symbol' ? 'Type to search symbols' : chip === 'all' ? 'Nothing to search in this review' : `No ${NOUN[chip]} in this review`;
  return { title, all: chip !== 'all' && all.length ? all.length : undefined, code: text.length >= 2 ? text : undefined };
}

export function phonePalette(app: ReviewApp, { input, close, refresh }: PaletteHost): PaletteVariant {
  let chip: Chip = 'all';
  let stopKb: (() => void) | undefined; // the full-screen palette keeps its list above the keyboard
  let go: (() => void) | undefined; // what Go (Enter) does when nothing matched

  for (const [k, v] of Object.entries({ 'aria-label': NAME, enterkeyhint: 'go', autocapitalize: 'off', autocorrect: 'off' })) input.setAttribute(k, v);
  const clear = h('button', { class: 'rr-icon-btn rr-palette__clear', type: 'button', 'aria-label': 'Clear', title: 'Clear', hidden: true, onclick: () => type('') }, icon('close', 20));
  /** The query replaced, as if typed: the palette stays open and searches again. */
  const type = (q: string) => {
    input.value = q;
    input.dispatchEvent(new Event('input'));
    input.focus();
  };

  // the chips are built once and updated in place: a repaint keeps their scroll and focus
  const chipEls = CHIPS.map(([c, label]) => {
    const count = h('span', { class: 'rr-palette__count' });
    // a 48px target around the 32px pill
    const btn = h('button', { class: 'rr-palette__chip', type: 'button', 'aria-pressed': 'false', onclick: () => choose(c) }, h('span', { class: 'rr-palette__pill' }, icon('check', 16), label, count));
    return { c, label, btn, count };
  });
  const chips = h('div', { class: 'rr-palette__chips', role: 'group', 'aria-label': 'Show', hidden: true }, ...chipEls.map((e) => e.btn));
  /** More chips past the trailing edge: the row fades there. */
  const cue = () => chips.classList.toggle('is-more', chips.scrollLeft + chips.clientWidth < chips.scrollWidth - 1);
  chips.addEventListener('scroll', cue, { passive: true });
  const sized = new ResizeObserver(cue);
  const choose = (c: Chip) => {
    chip = c;
    refresh();
    chipEls.find((e) => e.c === c)!.btn.scrollIntoView({ block: 'nearest', inline: 'center' });
  };

  // what the results came to, for a screen reader: said once typing settles
  const status = h('div', { class: 'rr-sr', role: 'status', 'aria-live': 'polite' });
  const say = debounce((text: string) => { status.textContent = text; }, 400);
  // nothing matched: said in place of the list's own "No matches", with the ways on
  const none = h('div', { class: 'rr-palette__none', hidden: true });
  const act = (label: string, mark: Parameters<typeof icon>[0], run: () => void, first: boolean) =>
    h('button', { class: 'rr-palette__act' + (first ? ' is-sel' : ''), type: 'button', onclick: run }, h('span', { class: 'rr-palette__kind' }, icon(mark, 16)), h('span', { class: 'rr-palette__label' }, label));
  let previous: SearchEmpty | null = null;
  const showEmpty = (e: SearchEmpty | null) => {
    // The count belongs to the chip. Only gaining or losing "Switch to All" changes the actions.
    if (previous?.title === e?.title && Boolean(previous?.all) === Boolean(e?.all) && previous?.code === e?.code) return;
    previous = e;
    if (none.contains(document.activeElement)) input.focus();
    none.hidden = !e;
    go = undefined;
    if (!e) return none.replaceChildren();
    const ways: [string, Parameters<typeof icon>[0], () => void][] = [];
    if (e.all) ways.push(['Switch to All', 'toc', () => choose('all')]);
    if (e.code) ways.push([`Search code for ${quoted(e.code)}`, 'code', () => type('/' + e.code)]);
    go = ways[0]?.[2];
    none.replaceChildren(h('p', { class: 'rr-palette__none-title' }, e.title), ...ways.map(([label, mark, run], i) => act(label, mark, run, !i)));
  };
  // before the palette's own keys (added after the variant): Go takes the first way on, and nothing after it runs
  input.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.isComposing || none.hidden || !go) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    go();
  });

  const recentKey = () => `reviewroom:recent:${app.meta.routeId}`;
  // a list (loadLocal merges objects): anything else stored there is no list of recents
  const stored = (): Recent[] => {
    try {
      const v: unknown = JSON.parse(loadRaw(recentKey()) ?? '[]');
      return Array.isArray(v) ? v : [];
    } catch {
      return [];
    }
  };
  const recents = (): Item[] =>
    stored().map((r) => ({ ...r, score: 0, run: () => (r.cmd ? app.commands.run(r.cmd) : r.ref && void app.open(r.ref)) }));

  return {
    top: [h('div', { class: 'rr-palette__bar' }, h('button', { class: 'rr-icon-btn', type: 'button', 'aria-label': 'Back', title: 'Back', onclick: () => close() }, icon('back', 24)), input, clear), chips, status, none],
    placeholder: NAME,
    iconSize: 16,
    paint: (all, q, browsing) => {
      chips.hidden = !browsing;
      clear.hidden = !q;
      // picking a link, or a typed mode (> # /): the palette's own grouping and its "No matches"
      if (!browsing) {
        showEmpty(null);
        say('');
        return undefined;
      }
      const typed = !!q.trim();
      for (const { c, label, btn, count } of chipEls) {
        const n = chipCount(all, c);
        btn.setAttribute('aria-pressed', String(c === chip));
        // a kind with nothing in it can't be chosen; All always can, and the chosen one stays as it is
        btn.disabled = n === 0 && c !== 'all' && c !== chip;
        count.textContent = n === null ? '' : String(n);
        btn.setAttribute('aria-label', n === null ? label : `${label}, ${n ? results(n) : 'no results'}`);
      }
      requestAnimationFrame(cue);
      const groups = searchGroups(all, chip, typed, recents());
      const empty = groups.length ? null : searchEmpty(all, chip, q);
      showEmpty(empty);
      const n = chipCount(all, chip) ?? 0;
      say(empty ? empty.title : !typed && chip === 'all' ? '' : chip === 'all' ? results(n) : `${results(n)} in ${LABEL[chip]}`);
      return groups;
    },
    ran: (it) => {
      if (!it.ref && !it.cmd) return;
      const r: Recent = { kind: it.kind, label: it.label, detail: it.detail, ref: it.ref, cmd: it.cmd };
      saveLocal(recentKey(), [r, ...stored().filter((x) => x.ref !== r.ref || x.cmd !== r.cmd)].slice(0, 6));
    },
    opened: () => {
      chip = 'all';
      chips.scrollLeft = 0;
      // named as its field reads: the search, or what a link is being picked for
      const name = input.placeholder || NAME;
      input.setAttribute('aria-label', name);
      input.closest('dialog')?.setAttribute('aria-label', name);
      sized.observe(chips);
      stopKb ??= trackKeyboard();
    },
    closed: () => {
      sized.disconnect();
      stopKb?.();
      stopKb = undefined;
    },
  };
}
