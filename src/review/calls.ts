// Call stacks in two hosts — the dockable Calls side panel and `<rr-calls>` in the report — both rendered by the single
// CallStack component (call-stack.ts). Opened on demand from symbol hover cards, right-click menus in the report or
// code view, or an embedded stack's popout button.
import { h } from '../kernel/dom';
import { addPanelAt, definePanel, setPanelTitle, showPanel, type PanelInstance } from '../kernel/dock';
import { parseRef } from '../kernel/refs/refs.shared';
import type { CallGraph, CallQuery, CallSide } from '../kernel/state/model.shared';
import type { ReviewApp } from '../app';
import { CallStack, failure, noGraph, STEP } from './call-stack';

const PANEL = 'calls';
const hops = (v: string | null, fallback: number) => (v === null || v.trim() === '' || !Number.isFinite(+v) ? fallback : Math.min(Math.max(Math.trunc(+v), 0), STEP));

/** `<rr-calls ref="rr:sym/Owner.name" up="2" down="2">` (up/down: hops of callers and callees, 0 to 5, default 2; 0
 *  leaves that side out). Without a symbol index (a static or GitHub review) it shows the declaration's link alone.
 *  Exported for elements.ts. */
export class RRCalls extends HTMLElement {
  private stack?: CallStack;
  /** Set by elements.ts: runs `fn` once the app is up. */
  static withApp?: (fn: (app: ReviewApp) => void) => void;

  connectedCallback() {
    if (this.dataset.ready) {
      this.stack?.listen();
      return;
    }
    this.dataset.ready = '1';
    this.classList.add('rr-stack', 'rr-calls-embed');
    this.note('Finding calls\u2026');
    RRCalls.withApp?.((app) => void this.mount(app));
  }
  disconnectedCallback() {
    this.stack?.stop();
  }

  private note(...body: (Node | string)[]) {
    this.replaceChildren(h('div', { class: 'rr-calls-embed__note' }, ...body));
  }

  private async mount(app: ReviewApp) {
    const ref = parseRef(this.getAttribute('ref') ?? '');
    const up = hops(this.getAttribute('up'), 2), down = hops(this.getAttribute('down'), 2);
    if (ref?.type !== 'sym') return this.note('<rr-calls> needs ref="rr:sym/<name>"');
    const link = h('a', { href: `rr:sym/${ref.name}`, class: 'rr-calls-embed__link' }, ref.name);
    if (!app.services.code.hasCalls()) return this.note('Calls of ', link, ': the call graph needs the local server.');
    let g: CallGraph | null;
    try {
      g = await app.services.code.calls({ name: ref.name, up, down });
    } catch (e) {
      return this.note(link, ' \u00b7 ', failure(e));
    }
    if (!g?.root) return this.note(link, ' \u00b7 ', noGraph(g));
    const root = g.root;
    this.stack = new CallStack(app, this, { ...g, root }, {
      up: up > 0,
      down: down > 0,
      onPopout: () => openCalls(app, { id: root.id }),
      onFocus: (id) => openCalls(app, { id }),
    });
    this.stack.listen();
    this.stack.draw();
  }
}

class CallsPanel implements PanelInstance {
  element: HTMLElement;
  private body = h('div', { class: 'rr-scroll rr-calls' });
  private host = h('div', { class: 'rr-stack' });
  private stack?: CallStack;
  private ctl?: AbortController;

  constructor(private app: ReviewApp, query: CallQuery) {
    this.element = h('div', { class: 'rr-side' }, this.body);
    void this.load(query);
  }

  /** Root the panel at a declaration. */
  async load(query: CallQuery) {
    this.ctl?.abort();
    this.stack?.stop();
    this.stack = undefined;
    const ctl = (this.ctl = new AbortController());
    this.body.replaceChildren(h('div', { class: 'rr-empty' }, 'Finding calls\u2026 the first look indexes the repository'));
    try {
      const g = await this.app.services.code.calls({ ...query, up: STEP, down: STEP }, { signal: ctl.signal });
      if (ctl.signal.aborted) return;
      if (!g?.root) {
        this.body.replaceChildren(h('div', { class: 'rr-empty' }, noGraph(g)));
        return;
      }
      setPanelTitle(this.app, PANEL, 'Calls \u00b7 ' + g.root.name);
      this.body.replaceChildren(this.host);
      this.stack = new CallStack(this.app, this.host, { ...g, root: g.root }, {
        onFocus: (id) => void this.load({ id }),
      });
      this.stack.listen();
      this.stack.draw();
    } catch (e) {
      if (!ctl.signal.aborted) this.body.replaceChildren(h('div', { class: 'rr-empty' }, failure(e)));
    }
  }

  dispose() {
    this.ctl?.abort();
    this.stack?.stop();
    live.delete(this.app);
  }
}

const live = new WeakMap<ReviewApp, CallsPanel>();

/** A symbol preview's footer: how many callers and callees it has, and the button that opens its call graph. Null when
 *  the review keeps no symbol index. `done`: the card closes. */
export function callsFooter(app: ReviewApp, name: string, done: () => void): HTMLElement | null {
  if (!app.services.code.hasCalls()) return null;
  let query: CallQuery | null = null;
  const counts = h('span', { class: 'rr-calls__counts' }, 'Counting calls\u2026');
  const btn = h('button', { class: 'rr-btn rr-btn--ghost rr-btn--small', disabled: true, title: 'Open the call stack: who calls it and what it calls, five hops each way' }, 'Calls \u2192');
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
      '\u2191 ' + n(g.callers, 'caller'),
      ...(possible ? [h('span', { class: 'rr-calls__faint', title: `${possible} possible callers the index could not resolve` }, ` (${possible}?)`)] : []),
      ' \u00b7 \u2193 ' + n(g.callees, 'callee'),
    );
  })();
  return h('div', { class: 'rr-hovercard__foot' }, counts, btn);
}

/** Open the Calls panel rooted at a declaration (its id, name, or a head line inside it); an open one re-roots. */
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
