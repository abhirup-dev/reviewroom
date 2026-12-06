// The Calls panel: the call graph around one declaration, opened on demand (a symbol's preview card). Callers above,
// callees below, five hops each way; a node at the edge goes five further when asked. Links the index resolved are
// solid and walked; uses it could not resolve are dashed, listed, and never walked past, with sem's reasons in words.
import { h, icon } from '../kernel/dom';
import { addPanelAt, definePanel, setPanelTitle, showPanel, type PanelInstance } from '../kernel/dock';
import type { CallGraph, CallNode, CallQuery, CallReason, CallSide } from '../kernel/state/model.shared';
import type { ReviewApp } from '../app';
import { symbolGlyph } from './palette';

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

class CallsPanel implements PanelInstance {
  element: HTMLElement;
  private head = h('div', { class: 'rr-side-head rr-calls__head' });
  private body = h('div', { class: 'rr-scroll rr-calls' });
  private graph: CallGraph | null = null;
  private folded = new WeakSet<CallNode>();
  private ctl?: AbortController;

  constructor(private app: ReviewApp, query: CallQuery) {
    this.element = h('div', { class: 'rr-side' }, this.head, this.body);
    void this.load(query);
  }

  /** Root the panel at a declaration. */
  async load(query: CallQuery) {
    this.ctl?.abort();
    const ctl = (this.ctl = new AbortController());
    this.head.replaceChildren();
    this.body.replaceChildren(h('div', { class: 'rr-empty' }, 'Finding calls… the first look indexes the repository'));
    try {
      const g = await this.app.services.code.calls({ ...query, up: STEP, down: STEP }, { signal: ctl.signal });
      if (ctl.signal.aborted) return;
      this.graph = g;
      if (g?.root) setPanelTitle(this.app, PANEL, 'Calls · ' + g.root.name);
      this.render();
    } catch (e) {
      if (!ctl.signal.aborted) this.body.replaceChildren(h('div', { class: 'rr-empty' }, 'Could not load the call graph: ' + (e instanceof Error ? e.message : String(e))));
    }
  }

  /** Five more hops past a node, on its side. */
  private async further(node: CallNode, dir: 'callers' | 'callees', btn: HTMLButtonElement) {
    btn.disabled = true;
    btn.classList.add('is-busy');
    try {
      const g = await this.app.services.code.calls({ id: node.id, up: dir === 'callers' ? STEP : 0, down: dir === 'callees' ? STEP : 0 });
      if (g && !g.error) graft(node, g[dir]);
      this.render();
    } catch {
      btn.disabled = false;
      btn.classList.remove('is-busy');
      btn.title = 'Could not load: try again';
    }
  }

  private reveal(n: Pick<CallNode, 'path' | 'line' | 'change'>) {
    const side = n.change === 'removed' ? 'base' : 'head';
    const view = this.app.files.some((f) => f.path === n.path) ? 'diff' : 'file';
    this.app.bus.emit('reveal-code', { path: n.path, side, start: n.line, end: n.line, view });
  }

  private mark(kind: string) {
    const [g, fam] = symbolGlyph(kind);
    return h('span', { class: `rr-calls__kind rr-calls__kind--${fam}`, title: kind }, g);
  }

  private row(n: CallNode, depth: number, dir: 'callers' | 'callees'): HTMLElement[] {
    const kids = n.side.nodes.length > 0 || !!n.side.hidden || !!n.side.unproven;
    const open = kids && !this.folded.has(n);
    const toggle = kids
      ? h('button', { class: 'rr-calls__toggle', 'aria-expanded': String(open), title: open ? 'Collapse' : 'Expand', onclick: (e: Event) => { e.stopPropagation(); if (open) this.folded.add(n); else this.folded.delete(n); this.render(); } }, icon(open ? 'chevronDown' : 'chevron', 10))
      : h('span', { class: 'rr-calls__toggle' });
    const tags = [
      n.changed && h('span', { class: 'rr-calls__tag rr-calls__tag--changed' }, 'changed'),
      n.change === 'added' && h('span', { class: 'rr-calls__tag rr-calls__tag--added', title: 'This change adds the call' }, 'new call'),
      n.change === 'removed' && h('span', { class: 'rr-calls__tag rr-calls__tag--removed', title: 'This change removes the call' }, 'call removed'),
      n.link === 'possible' && h('span', { class: 'rr-calls__tag', title: `The index could not resolve this use (${(n.sites ?? []).map((s) => SITES[s] ?? s).join(', ')}): shown, not followed` }, 'possible'),
      n.cycle && h('span', { class: 'rr-calls__tag', title: 'Already further in on this branch: not followed again' }, '⇄ recursion'),
    ].filter((x): x is HTMLElement => !!x);
    const more = n.more
      ? h('button', { class: 'rr-calls__more', title: `${STEP} more hops past ${label(n)}`, onclick: (e: Event) => { e.stopPropagation(); void this.further(n, dir, e.currentTarget as HTMLButtonElement); } }, icon('plus', 10), String(STEP))
      : null;
    const el = h(
      'div',
      {
        class: `rr-calls__row is-${n.link}` + (n.change ? ` is-${n.change}` : ''),
        style: `--depth: ${depth}`,
        role: 'treeitem',
        'aria-level': String(depth + 1),
        ...(kids && { 'aria-expanded': String(open) }),
        title: `${n.path}:${n.line}`,
        onclick: () => this.reveal(n),
      },
      toggle,
      h('span', { class: 'rr-calls__edge' }),
      this.mark(n.kind),
      h('span', { class: 'rr-calls__name' }, label(n)),
      ...tags,
      h('span', { class: 'rr-calls__where' }, `${n.path.split('/').pop()}:${n.line}`),
      more,
    );
    return [el, ...(open ? this.side(n.side, depth + 1, dir) : [])];
  }

  private side(s: CallSide, depth: number, dir: 'callers' | 'callees'): HTMLElement[] {
    return [
      ...s.nodes.flatMap((n) => this.row(n, depth, dir)),
      ...(s.hidden ? [h('div', { class: 'rr-calls__note', style: `--depth: ${depth}` }, `+${s.hidden} more not listed`)] : []),
      ...(s.unproven
        ? [h('div', { class: 'rr-calls__note rr-calls__note--unproven' + (depth ? ' is-nested' : ''), style: `--depth: ${depth}`, title: s.unproven.reasons.map((r) => `${r.count} × ${REASONS[r.code] ?? r.code}`).join('\n') },
            (s.unproven.possible ? `${s.unproven.possible} possible · ` : '') + unprovenText(s.unproven))]
        : []),
    ];
  }

  private section(title: string, s: CallSide, dir: 'callers' | 'callees', hops: number) {
    const rows = this.side(s, 0, dir);
    return h(
      'section',
      { class: 'rr-calls__section' },
      h('div', { class: 'rr-group-label rr-calls__label' }, title, h('span', { class: 'rr-calls__hops' }, `up to ${hops} hops`)),
      h('div', { role: 'tree', 'aria-label': title }, ...(rows.length ? rows : [h('div', { class: 'rr-calls__note', style: '--depth: 0' }, dir === 'callers' ? 'Nothing in the repository calls it' : 'It calls nothing in the repository')])),
    );
  }

  private render() {
    const g = this.graph;
    if (!g?.root) {
      this.body.replaceChildren(h('div', { class: 'rr-empty' }, !g ? 'This review has no symbol index: call graphs need the local server' : (g.error ?? 'No declaration there')));
      return;
    }
    const r = g.root;
    this.head.replaceChildren(
      h('div', { class: 'rr-side-head__row' },
        this.mark(r.kind),
        h('button', { class: 'rr-calls__root', title: `Go to ${r.path}:${r.line}`, onclick: () => this.reveal(r) }, label(r)),
        r.changed ? h('span', { class: 'rr-calls__tag rr-calls__tag--changed' }, 'changed') : null,
        h('span', { class: 'rr-calls__where rr-calls__where--head', title: `${r.path}:${r.line}` }, `${r.path.split('/').pop()}:${r.line}`),
      ),
    );
    this.body.replaceChildren(
      this.section('Callers', g.callers, 'callers', g.up),
      this.section('Callees', g.callees, 'callees', g.down),
      h('div', { class: 'rr-calls__legend' },
        h('span', null, h('i', { class: 'rr-calls__swatch' }), 'resolved call'),
        h('span', null, h('i', { class: 'rr-calls__swatch is-possible' }), 'possible: not followed'),
        h('span', null, h('i', { class: 'rr-calls__swatch is-added' }), 'added'),
        h('span', null, h('i', { class: 'rr-calls__swatch is-removed' }), 'removed'),
      ),
    );
  }

  dispose() {
    this.ctl?.abort();
    live.delete(this.app);
  }
}

const live = new WeakMap<ReviewApp, CallsPanel>();

/** A symbol preview's footer: how many callers and callees it has, and the button that opens its call graph. Null when
 *  the review keeps no symbol index. `done`: the card closes. */
export function callsFooter(app: ReviewApp, name: string, done: () => void): HTMLElement | null {
  if (!app.services.code.hasCalls()) return null;
  let query: CallQuery | null = null;
  const counts = h('span', { class: 'rr-calls__counts' }, 'Counting calls…');
  const btn = h('button', { class: 'rr-btn rr-btn--small', disabled: true, title: 'Who calls it and what it calls, five hops each way' }, 'Call graph');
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
    counts.replaceChildren(h('span', null, '↑ ' + n(g.callers, 'caller')), h('span', null, '↓ ' + n(g.callees, 'callee')), ...(possible ? [h('span', { class: 'rr-calls__faint' }, `${possible} possible`)] : []));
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
