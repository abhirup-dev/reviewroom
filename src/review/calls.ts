// The Calls panel: the call graph around one declaration, opened on demand (a symbol's preview card). Callers above,
// callees below, five hops each way; a node at the edge goes five further when asked. Links the index resolved are
// solid and walked; uses it could not resolve are dashed, listed, and never walked past, with sem's reasons in words.
import { h, icon } from '../kernel/dom';
import { addPanelAt, definePanel, setPanelTitle, showPanel, type PanelInstance } from '../kernel/dock';
import type { CallGraph, CallNode, CallQuery, CallReason, CallSide } from '../kernel/state/model.shared';
import type { ReviewApp } from '../app';
import { parseRef } from '../kernel/refs/refs.shared';

const PANEL = 'calls';
/** Hops a first look and each further step go. */
export const STEP = 5;

/** sem's reason codes, in words; an unknown code shows as it is. */
const REASONS: Record<string, string> = {
  untyped_member_calls: 'called on a value of unknown type (an interface?)',
  value_refs: 'passed around as a value (a callback?)',
  string_keys: 'named in a string (a dispatch table?)',
  unresolved_calls: 'called by a name the index can’t trace',
  constructor: 'built as a constructor',
  alias: 'used through an alias',
};
const SITES: Record<string, string> = { call: 'call', member_call: 'method call', value_ref: 'used as a value' };

/** Why a caller set may be incomplete, most uses first. */
export function unprovenText(u: NonNullable<CallSide['unproven']>): string {
  if (!u.reasons.length) return 'The index can’t tell which declaration this is: its callers are unknown';
  const [top, ...rest] = [...u.reasons].sort((a: CallReason, b: CallReason) => b.count - a.count).map((r) => REASONS[r.code] ?? r.code);
  return 'May have more callers: ' + top + (rest.length ? `, and ${rest.length} more ${rest.length === 1 ? 'reason' : 'reasons'}` : '');
}

/** Graft a further answer's side onto the node it was rooted at. */
export function graft(node: CallNode, side: CallSide) {
  node.side = side;
  node.more = false;
}

const label = (n: Pick<CallNode, 'name' | 'container'>) => (n.container ? `${n.container}.${n.name}` : n.name);
const touched = (n: Pick<CallNode, 'changed' | 'change'>) => !!(n.changed || n.change);
/** Possible callers found beyond those listed. */
const morePossible = (s: CallSide) => (s.unproven ? s.unproven.possible - s.nodes.filter((n) => n.link === 'possible').length : 0);
const reasonsTitle = (u: NonNullable<CallSide['unproven']>) =>
  [unprovenText(u), ...u.reasons.map((r) => `${r.count} × ${REASONS[r.code] ?? r.code}`)].join('\n');

/** The diff gutter: + a call the diff adds, - one it removes, ± a declaration it changes. */
function diffMark(n: Pick<CallNode, 'changed' | 'change'>) {
  const [ch, cls, title] = n.change === 'added' ? ['+', 'is-added', 'The diff adds this call'] : n.change === 'removed' ? ['\u2212', 'is-removed', 'The diff removes this call'] : n.changed ? ['±', 'is-changed', 'The diff changes this declaration'] : ['', '', ''];
  return h('span', { class: `rr-calls__mark ${cls}`, ...(title && { title }) }, ch);
}

/** A quiet ? when callers may be missing and none are listed as possible. */
function unknownMark(s: CallSide) {
  return s.unproven && !s.unproven.possible ? h('span', { class: 'rr-calls__hint', title: reasonsTitle(s.unproven) }, '?') : null;
}

/** A muted line in the tree: what isn't listed, or that nothing is there. */
const leaf = (depth: number, text: string, title: string) => h('div', { class: 'rr-calls__leaf', style: `--depth: ${depth}`, title }, text);

type Dir = 'callers' | 'callees';

/** The call graph's rows, shared by the Calls panel and the report's `<rr-calls>`: a root line, then a quiet tree per
 *  side. Clicking a row opens its code; a node at the edge goes `STEP` hops further; `rerender` draws it again. */
export class CallTree {
  private folded = new WeakSet<CallNode>();
  constructor(private app: ReviewApp, private rerender: () => void) {}

  /** Five more hops past a node, on its side. */
  private async further(node: CallNode, dir: Dir, btn: HTMLButtonElement) {
    btn.disabled = true;
    btn.classList.add('is-busy');
    try {
      const g = await this.app.services.code.calls({ id: node.id, up: dir === 'callers' ? STEP : 0, down: dir === 'callees' ? STEP : 0 });
      if (g && !g.error) graft(node, g[dir]);
      this.rerender();
    } catch {
      btn.disabled = false;
      btn.classList.remove('is-busy');
      btn.title = 'Could not load: try again';
    }
  }

  reveal(n: Pick<CallNode, 'path' | 'line' | 'change'>) {
    const side = n.change === 'removed' ? 'base' : 'head';
    const view = this.app.files.some((f) => f.path === n.path) ? 'diff' : 'file';
    this.app.bus.emit('reveal-code', { path: n.path, side, start: n.line, end: n.line, view });
  }

  private row(n: CallNode, depth: number, dir: Dir): HTMLElement[] {
    const kids = n.side.nodes.length > 0 || !!n.side.hidden || morePossible(n.side) > 0;
    const open = kids && !this.folded.has(n);
    const toggle = kids
      ? h('button', { class: 'rr-calls__toggle', 'aria-expanded': String(open), title: open ? 'Collapse' : 'Expand', onclick: (e: Event) => { e.stopPropagation(); if (open) this.folded.add(n); else this.folded.delete(n); this.rerender(); } }, icon(open ? 'chevronDown' : 'chevron', 10))
      : h('span', { class: 'rr-calls__toggle' + (n.link === 'possible' ? ' is-possible' : '') });
    const why = n.link === 'possible' ? `possible: the index could not resolve this use (${(n.sites ?? []).map((s) => SITES[s] ?? s).join(', ')}), so it is not followed` : '';
    const more = n.more
      ? h('button', { class: 'rr-calls__more', title: `${STEP} more hops past ${label(n)}`, onclick: (e: Event) => { e.stopPropagation(); void this.further(n, dir, e.currentTarget as HTMLButtonElement); } }, `+${STEP}`)
      : null;
    const el = h(
      'div',
      {
        class: `rr-calls__row is-${n.link}` + (touched(n) ? ' is-touched' : '') + (n.change ? ` is-${n.change}` : ''),
        style: `--depth: ${depth}`,
        role: 'treeitem',
        'aria-level': String(depth + 1),
        ...(kids && { 'aria-expanded': String(open) }),
        title: [`${n.kind} · ${n.path}:${n.line}`, why].filter(Boolean).join('\n'),
        onclick: () => this.reveal(n),
      },
      diffMark(n),
      toggle,
      h('span', { class: 'rr-calls__name' }, label(n)),
      n.cycle ? h('span', { class: 'rr-calls__hint', title: 'Recursion: already further in on this branch, not followed again' }, '⇄') : null,
      unknownMark(n.side),
      h('span', { class: 'rr-calls__where' }, `${n.path.split('/').pop()}:${n.line}`),
      more,
    );
    return [el, ...(open ? this.side(n.side, depth + 1, dir) : [])];
  }

  private side(s: CallSide, depth: number, dir: Dir): HTMLElement[] {
    const extra = morePossible(s);
    return [
      ...s.nodes.flatMap((n) => this.row(n, depth, dir)),
      ...(s.hidden ? [leaf(depth, `${s.hidden} more`, 'Not listed: each node lists a few')] : []),
      ...(extra && s.unproven ? [leaf(depth, `${extra} more possible`, reasonsTitle(s.unproven))] : []),
    ];
  }

  /** One side under its title. */
  section(title: string, s: CallSide, dir: Dir) {
    const rows = this.side(s, 0, dir);
    return h(
      'section',
      { class: 'rr-calls__section' },
      h('div', { class: 'rr-group-label rr-calls__label' }, title),
      h('div', { role: 'tree', 'aria-label': title }, ...(rows.length ? rows : [leaf(0, 'None', dir === 'callers' ? 'Nothing in the repository calls it' : 'It calls nothing in the repository')])),
    );
  }

  /** The root's line: its diff mark, its name (opens its code), whether its callers may be incomplete, where it is. */
  head(g: CallGraph & { root: NonNullable<CallGraph['root']> }, ...extra: (Node | null)[]) {
    const r = g.root;
    return h('div', { class: 'rr-side-head__row' },
      diffMark(r),
      h('button', { class: 'rr-calls__root', title: `${r.kind} · go to ${r.path}:${r.line}`, onclick: () => this.reveal(r) }, label(r)),
      unknownMark(g.callers),
      h('span', { class: 'rr-calls__where rr-calls__where--head', title: `${r.path}:${r.line}` }, `${r.path.split('/').pop()}:${r.line}`),
      ...extra,
    );
  }
}

const failure = (e: unknown) => 'Could not load the call graph: ' + (e instanceof Error ? e.message : String(e));
const noGraph = (g: CallGraph | null) => (!g ? 'This review has no symbol index: call graphs need the local server' : (g.error ?? 'No declaration there'));

class CallsPanel implements PanelInstance {
  element: HTMLElement;
  private head = h('div', { class: 'rr-side-head rr-calls__head' });
  private body = h('div', { class: 'rr-scroll rr-calls' });
  private graph: CallGraph | null = null;
  private tree: CallTree;
  private ctl?: AbortController;

  constructor(private app: ReviewApp, query: CallQuery) {
    this.element = h('div', { class: 'rr-side' }, this.head, this.body);
    this.tree = new CallTree(app, () => this.render());
    void this.load(query);
  }

  /** Root the panel at a declaration. */
  async load(query: CallQuery) {
    this.ctl?.abort();
    const ctl = (this.ctl = new AbortController());
    this.tree = new CallTree(this.app, () => this.render());
    this.head.replaceChildren();
    this.body.replaceChildren(h('div', { class: 'rr-empty' }, 'Finding calls… the first look indexes the repository'));
    try {
      const g = await this.app.services.code.calls({ ...query, up: STEP, down: STEP }, { signal: ctl.signal });
      if (ctl.signal.aborted) return;
      this.graph = g;
      if (g?.root) setPanelTitle(this.app, PANEL, 'Calls · ' + g.root.name);
      this.render();
    } catch (e) {
      if (!ctl.signal.aborted) this.body.replaceChildren(h('div', { class: 'rr-empty' }, failure(e)));
    }
  }

  private render() {
    const g = this.graph;
    if (!g?.root) {
      this.body.replaceChildren(h('div', { class: 'rr-empty' }, noGraph(g)));
      return;
    }
    this.head.replaceChildren(this.tree.head({ ...g, root: g.root }));
    this.body.replaceChildren(this.tree.section('Callers', g.callers, 'callers'), this.tree.section('Callees', g.callees, 'callees'));
  }

  dispose() {
    this.ctl?.abort();
    live.delete(this.app);
  }
}

const hops = (v: string | null, fallback: number) => (v === null || v.trim() === '' || !Number.isFinite(+v) ? fallback : Math.min(Math.max(Math.trunc(+v), 0), STEP));

/** `<rr-calls ref="rr:sym/Owner.name" up="2" down="2">`: the call graph around a declaration in the report, drawn as
 *  the Calls panel draws it (up/down: hops of callers and callees, 0 to 5, default 2; 0 leaves that side out). Without
 *  a symbol index (a static or GitHub review) it shows the declaration's link alone. Exported for elements.ts. */
export class RRCalls extends HTMLElement {
  connectedCallback() {
    if (this.dataset.ready) return;
    this.dataset.ready = '1';
    this.classList.add('rr-calls-embed');
    this.render(h('div', { class: 'rr-calls-embed__note' }, 'Finding calls…'));
    RRCalls.withApp?.((app) => void this.mount(app));
  }
  /** Set by elements.ts: runs `fn` once the app is up. */
  static withApp?: (fn: (app: ReviewApp) => void) => void;

  private render(...body: Node[]) {
    this.replaceChildren(...body);
  }

  private async mount(app: ReviewApp) {
    const ref = parseRef(this.getAttribute('ref') ?? '');
    const up = hops(this.getAttribute('up'), 2), down = hops(this.getAttribute('down'), 2);
    if (ref?.type !== 'sym') return this.render(h('div', { class: 'rr-calls-embed__note' }, '<rr-calls> needs ref="rr:sym/<name>"'));
    const link = h('a', { href: `rr:sym/${ref.name}`, class: 'rr-calls-embed__link' }, ref.name);
    if (!app.services.code.hasCalls()) return this.render(h('div', { class: 'rr-calls-embed__note' }, 'Calls of ', link, ': the call graph needs the local server.'));
    let g: CallGraph | null;
    try {
      g = await app.services.code.calls({ name: ref.name, up, down });
    } catch (e) {
      return this.render(h('div', { class: 'rr-calls-embed__note' }, link, ' · ', failure(e)));
    }
    if (!g?.root) return this.render(h('div', { class: 'rr-calls-embed__note' }, link, ' · ', noGraph(g)));
    const graph = { ...g, root: g.root };
    const open = h('button', { class: 'rr-icon-btn rr-calls-embed__open', title: 'Open in the Calls panel: five hops each way', 'aria-label': 'Open in the Calls panel', onclick: () => openCalls(app, { id: graph.root.id }) }, icon('popout', 14));
    const draw = () => this.render(
      h('div', { class: 'rr-calls__head rr-calls-embed__head' }, tree.head(graph, open)),
      h('div', { class: 'rr-calls' },
        ...(up ? [tree.section('Callers', graph.callers, 'callers')] : []),
        ...(down ? [tree.section('Callees', graph.callees, 'callees')] : [])),
    );
    const tree = new CallTree(app, draw);
    draw();
  }
}

const live = new WeakMap<ReviewApp, CallsPanel>();

/** A symbol preview's footer: how many callers and callees it has, and the button that opens its call graph. Null when
 *  the review keeps no symbol index. `done`: the card closes. */
export function callsFooter(app: ReviewApp, name: string, done: () => void): HTMLElement | null {
  if (!app.services.code.hasCalls()) return null;
  let query: CallQuery | null = null;
  const counts = h('span', { class: 'rr-calls__counts' }, 'Counting calls…');
  const btn = h('button', { class: 'rr-btn rr-btn--ghost rr-btn--small', disabled: true, title: 'Open the call graph: who calls it and what it calls, five hops each way' }, 'Calls →');
  btn.onclick = () => {
    if (!query) return;
    done();
    openCalls(app, query);
  };
  void (async () => {
    const g = await app.services.code.calls({ name, up: 1, down: 1 }).catch(() => null);
    if (!g?.root) return void (counts.textContent = g?.error ?? 'No call graph for this symbol');
    query = { id: g.root.id };
    btn.disabled = false;
    const n = (s: CallSide, one: string) => {
      const k = s.nodes.filter((x) => x.link === 'proven').length + (s.hidden ?? 0);
      return `${k} ${one}${k === 1 ? '' : 's'}`;
    };
    const possible = g.callers.unproven?.possible ?? 0;
    counts.replaceChildren(
      '↑ ' + n(g.callers, 'caller'),
      ...(possible ? [h('span', { class: 'rr-calls__faint', title: `${possible} possible callers the index could not resolve` }, ` (${possible}?)`)] : []),
      ' · ↓ ' + n(g.callees, 'callee'),
    );
  })();
  return h('div', { class: 'rr-hovercard__foot' }, counts, btn);
}

/** Open the Calls panel rooted at a declaration (its id, or a head line inside it); an open one re-roots. */
export function openCalls(app: ReviewApp, query: CallQuery) {
  const panel = live.get(app);
  if (panel && showPanel(app, PANEL)) return void panel.load(query);
  addPanelAt(app, { id: PANEL, component: PANEL, title: 'Calls', params: { ...query } }, 'right');
  app.dock?.getPanel(PANEL)?.group.api.setSize({ width: 520 }); // room for names beside their tags
}

definePanel({
  id: PANEL,
  title: 'Calls',
  icon: 'symbol',
  onDemand: true,
  create: (app, params) => {
    const p = new CallsPanel(app, params);
    live.set(app, p);
    return p;
  },
});
