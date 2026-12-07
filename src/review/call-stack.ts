// `<rr-calls>`: the call graph around one declaration in the report, drawn as a call stack. Callers hang above the root,
// callees below, as indented frames with tree guides; a frame of the root's own struct reads `.name`. The reader's
// switches (kept as prefs, so every stack in the report follows them) leave tests out, pass through calls inside one
// struct, fold what the diff didn't touch, and group callers by file. Resting on a frame shows the code where its call
// happens. The rows themselves are worked out in call-stack.shared.ts.
import { h, icon, placeNear, seg } from '../kernel/dom';
import { parseRef } from '../kernel/refs/refs.shared';
import type { CallGraph, CallNode } from '../kernel/state/model.shared';
import type { ReviewApp } from '../app';
import { failure, graft, noGraph, revealNode, STEP, unprovenText } from './calls';
import { hasSelfCalls, mark, stackRows, type FrameRow, type Mark, type Site, type StackOptions, type StackRow } from './call-stack.shared';
import { symbolGlyph } from './palette';
import { callPreview, declarationPreview, PREVIEW_CLOSE_MS, PREVIEW_OPEN_MS } from './previews';

const MARK: Record<Mark, string> = { '+': 'is-added', '\u2212': 'is-removed', '±': 'is-changed', '': '' };
const MARK_TITLE: Record<Mark, string> = { '+': 'The diff adds this call', '\u2212': 'The diff removes this call', '±': 'The diff changes this declaration', '': '' };
type Graph = CallGraph & { root: NonNullable<CallGraph['root']> };

const hops = (v: string | null, fallback: number) => (v === null || v.trim() === '' || !Number.isFinite(+v) ? fallback : Math.min(Math.max(Math.trunc(+v), 0), STEP));
const markEl = (m: Mark) => h('span', { class: `rr-stack__mark ${MARK[m]}`, ...(m && { title: MARK_TITLE[m] }) }, m);
const kindEl = (kind: string) => {
  const [g, fam] = symbolGlyph(kind);
  return h('span', { class: `rr-stack__kind is-${fam}`, title: kind }, g);
};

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
    this.classList.add('rr-calls-embed');
    this.note('Finding calls…');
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
      return this.note(link, ' · ', failure(e));
    }
    if (!g?.root) return this.note(link, ' · ', noGraph(g));
    this.stack = new CallStack(app, this, { ...g, root: g.root }, up > 0, down > 0);
    this.stack.listen();
    this.stack.draw();
  }
}

class CallStack {
  /** What the reader opened or folded, by row key. */
  private opened = new Map<string, boolean>();
  private card = h('div', { class: 'rr-hovercard rr-stack__card', popover: 'manual', role: 'dialog', 'aria-label': 'Call site' });
  private timer?: ReturnType<typeof setTimeout>;
  private closing?: ReturnType<typeof setTimeout>;
  private showing: Element | null = null;
  private off?: () => void;
  private self: boolean;

  constructor(private app: ReviewApp, private host: HTMLElement, private g: Graph, private up: boolean, private down: boolean) {
    this.self = hasSelfCalls(g);
  }

  /** Follow the prefs: a switch flipped in one stack redraws every stack. */
  listen() {
    this.off ??= this.app.bus.on('prefs', () => this.draw());
  }
  stop() {
    this.off?.();
    this.off = undefined;
    this.hide();
    this.card.remove();
  }

  private get options(): StackOptions {
    const p = this.app.prefs;
    return { skipTests: p.callsSkipTests, skipSelf: p.callsSkipSelf, onlyChanged: p.callsOnlyChanged, byFile: p.callsByFile };
  }

  draw() {
    this.hide();
    const o = this.options, s = stackRows(this.g, o, this.opened);
    const pref = (k: 'callsSkipTests' | 'callsSkipSelf' | 'callsOnlyChanged', label: string, title: string) =>
      h('label', { class: 'rr-stack__switch', title }, h('input', { type: 'checkbox', checked: this.app.prefs[k], onchange: () => this.app.setPref(k, !this.app.prefs[k]) }), label);
    const bar = h('div', { class: 'rr-stack__bar' },
      this.up ? this.count('Called by', s.upCount, s.upNew ? `· ${s.upNew} new` : '', '') : null,
      h('span', { class: 'rr-stack__switches' },
        pref('callsSkipTests', 'Skip tests', 'Leave callers and calls in test files out; the count says how many'),
        this.self ? pref('callsSkipSelf', 'Skip self calls', 'Pass through unchanged calls between methods of one struct or class, to what they reach') : null,
        pref('callsOnlyChanged', 'Only changed', 'List only what the diff touches; fold the rest'),
        s.groupable
          ? seg([
              { label: 'By file', title: 'Put the frames from one file under that file', on: o.byFile, onclick: () => this.app.setPref('callsByFile', true) },
              { label: 'By frame', title: 'One row per frame', on: !o.byFile, onclick: () => this.app.setPref('callsByFile', false) },
            ], { class: 'rr-seg rr-seg--small', 'aria-label': 'Group callers' })
          : null,
      ),
    );
    this.host.replaceChildren(
      bar,
      ...(this.up ? [this.tree('Callers', s.up)] : []),
      this.rootBand(),
      ...(this.down ? [this.tree('Callees', s.down), this.count('Calls', s.downCount, s.downNew ? `· ${s.downNew} new` : '', s.downChangedBelow ? `· ${s.downChangedBelow} changed below` : '')] : []),
    );
  }

  private count(title: string, n: string, added: string, changed: string) {
    return h('div', { class: 'rr-stack__count' }, h('span', { class: 'rr-stack__title' }, title), h('span', null, n), added ? h('span', { class: 'is-added' }, added) : null, changed ? h('span', { class: 'is-changed' }, changed) : null);
  }

  private tree(label: string, rows: StackRow[]) {
    return h('div', { class: 'rr-stack__tree', role: 'tree', 'aria-label': label }, ...rows.map((r) => this.row(r)));
  }

  private toggle(key: string, open: boolean) {
    this.opened.set(key, !open);
    this.draw();
  }

  /** A row's place in the tree: its depth, and the guides of the ancestors that run on past it. */
  private placed(r: StackRow, cls: string, ...kids: (Node | null)[]) {
    const lines = r.guides.flatMap((on, d) => (on ? [d] : []));
    const style = `--depth: ${r.depth}` + (lines.length
      ? `; background-image: ${lines.map(() => 'linear-gradient(var(--rr-line-strong), var(--rr-line-strong))').join(', ')}; background-position: ${lines.map((d) => `calc(var(--_x0) + ${d} * var(--_step)) 0`).join(', ')}`
      : '');
    return h('div', { class: `rr-stack__row ${cls}` + (r.last ? '' : ' is-cont'), style, role: 'treeitem', 'aria-level': String(r.depth + 1) }, ...kids);
  }

  private row(r: StackRow): HTMLElement {
    if (r.type === 'leaf') return this.placed(r, 'is-leaf', h('span', { class: 'rr-stack__text' }, r.text));
    if (r.type === 'fold')
      return this.placed(r, 'is-fold', h('button', { class: 'rr-stack__hit', title: 'Show them', onclick: () => this.toggle(r.key, false) }, h('span', { class: 'rr-stack__text' }, r.text)));
    if (r.type === 'group') {
      const el = this.placed(r, 'is-group',
        markEl(r.mark),
        h('button', { class: 'rr-stack__hit', title: r.path, 'aria-expanded': String(r.open), onclick: () => this.toggle(r.key, r.open) },
          h('span', { class: 'rr-stack__toggle' + (r.open ? ' is-open' : '') }, icon('chevron', 10)),
          icon('files', 12),
          h('span', { class: 'rr-stack__file' }, r.path.split('/').pop()),
          h('span', { class: 'rr-stack__dir' }, r.where),
          h('span', { class: 'rr-stack__note' + (r.noteTone ? ` is-${r.noteTone}` : '') }, r.note)));
      el.setAttribute('aria-expanded', String(r.open));
      return el;
    }
    return this.frame(r);
  }

  private frame(r: FrameRow) {
    const n = r.node, m = mark(n);
    const unknown = n.side.unproven && !n.side.unproven.possible ? h('span', { class: 'rr-stack__hint', title: unprovenText(n.side.unproven) }, '?') : null;
    const el = this.placed(r, 'is-frame' + (n.link === 'possible' ? ' is-possible' : '') + (n.change ? ` is-${n.change}` : '') + (r.touched ? ' is-touched' : ''),
      markEl(m),
      r.kids
        ? h('button', { class: 'rr-stack__toggle' + (r.open ? ' is-open' : ''), 'aria-label': r.open ? 'Collapse' : 'Expand', onclick: () => this.toggle(r.key, r.open) }, icon('chevron', 10))
        : null,
      kindEl(n.kind),
      // no title: resting on the frame shows its call site instead
      h('button', { class: 'rr-stack__name', ...(n.link === 'possible' && { title: 'Possible: the index could not resolve this use, so it is not followed' }), onclick: () => revealNode(this.app, n) }, r.name),
      r.kept || r.via.length
        ? h('span', { class: 'rr-stack__via' + (r.via.some((v) => v.mark) ? ' is-changed' : '') },
            [r.kept && `self, ${r.kept}`, r.via.length && 'via ' + r.via.map((v) => v.mark + v.name).join(' › ')].filter(Boolean).join(' · '))
        : null,
      r.hint ? h('button', { class: 'rr-stack__badge' + (r.hint.changed ? ' is-changed' : ''), onclick: () => this.toggle(r.key, r.open) }, r.hint.text) : null,
      unknown,
      n.more ? h('button', { class: 'rr-stack__more', title: `${STEP} more hops past ${r.name}`, onclick: (e: Event) => void this.further(n, r.side, e.currentTarget as HTMLButtonElement) }, `+${STEP}`) : null,
      h('span', { class: 'rr-stack__where' }, r.file ?? '', h('span', { class: 'rr-stack__line' }, `:${n.line}`)),
    );
    if (r.kids) el.setAttribute('aria-expanded', String(r.open));
    this.hoverable(el, r.site);
    return el;
  }

  private rootBand() {
    const r = this.g.root, m = mark(r);
    const el = h('div', { class: 'rr-stack__root' },
      markEl(m),
      kindEl(r.kind),
      h('button', { class: 'rr-stack__name', onclick: () => revealNode(this.app, r) }, r.container ? `${r.container}.${r.name}` : r.name),
      h('span', { class: 'rr-stack__note' }, r.changed ? 'changed in this diff' : 'unchanged in this diff'),
      h('span', { class: 'rr-stack__where' }, `${r.path.split('/').pop()}:${r.line}`),
    );
    const name = r.container ? `${r.container}.${r.name}` : r.name;
    this.hoverable(el, { path: r.path, line: r.line, caller: name, callee: name, declaration: true, changed: !!r.changed });
    return el;
  }

  /** Five more hops past a node, on its side. */
  private async further(node: CallNode, side: 'up' | 'down', btn: HTMLButtonElement) {
    btn.disabled = true;
    btn.classList.add('is-busy');
    try {
      const g = await this.app.services.code.calls({ id: node.id, up: side === 'up' ? STEP : 0, down: side === 'down' ? STEP : 0 });
      if (g && !g.error) graft(node, g[side === 'up' ? 'callers' : 'callees']);
      this.draw();
    } catch {
      btn.disabled = false;
      btn.classList.remove('is-busy');
      btn.title = 'Could not load: try again';
    }
  }

  // ------------------------------------------------------------ the call site on hover
  /** The link previews' rule: open after resting on the frame, close a moment after leaving it and its card (the card's
   *  open button needs the pointer to get there). */
  private hoverable(el: HTMLElement, site: Site) {
    el.addEventListener('pointerenter', (e) => {
      if (e.pointerType === 'touch') return;
      clearTimeout(this.closing);
      if (this.showing === el) return;
      clearTimeout(this.timer);
      this.timer = setTimeout(() => void this.show(el, site), PREVIEW_OPEN_MS);
    });
    el.addEventListener('pointerleave', () => this.leave());
  }

  private leave() {
    clearTimeout(this.timer);
    clearTimeout(this.closing);
    this.closing = setTimeout(() => {
      if (!this.card.matches(':hover') && !this.showing?.matches(':hover')) this.hide();
    }, PREVIEW_CLOSE_MS);
  }

  private hide() {
    clearTimeout(this.timer);
    clearTimeout(this.closing);
    this.showing = null;
    if (this.card.isConnected && this.card.matches(':popover-open')) this.card.hidePopover();
  }

  private async show(el: HTMLElement, site: Site) {
    this.showing = el;
    const card = this.card;
    card.onpointerenter = () => clearTimeout(this.closing);
    card.onpointerleave = () => this.leave();
    const who = site.declaration
      ? [h('span', { class: 'rr-stack__card-name' }, site.callee), ' declaration']
      : [h('span', { class: 'rr-stack__card-name' }, site.caller), ' calls ', h('span', { class: 'rr-stack__card-name' }, site.callee)];
    // the full code view, at this line: the diff when the diff touches it, else the read-only file
    const open = h('button', { class: 'rr-icon-btn', title: 'Open in the code view', 'aria-label': 'Open in the code view', onclick: () => { this.hide(); revealNode(this.app, site); } }, icon('popout', 14));
    card.replaceChildren(
      h('div', { class: 'rr-hovercard__head' }, h('span', { class: 'rr-hovercard__title' }, ...who), h('span', { class: 'rr-stack__where' }, `${site.path.split('/').pop()}:${site.line}`), open),
      h('div', { class: 'rr-skeleton' }),
    );
    const host = el.closest('dialog') ?? document.body;
    if (card.parentElement !== host) host.append(card);
    if (!card.matches(':popover-open')) card.showPopover();
    const place = () => void placeNear(el, card, 'bottom-start', 4, 10);
    place();
    const body = await (site.declaration ? declarationPreview(this.app, site.path, site.line) : callPreview(this.app, site.path, site.line));
    if (this.showing !== el) return;
    card.lastElementChild!.replaceWith(h('div', { class: 'rr-hovercard__body' }, body));
    if (site.declaration && site.caller !== site.callee)
      card.append(h('div', { class: 'rr-stack__card-foot' }, `No call to it in ${site.caller}'s code: the index links them through a type or an interface.`));
    place();
  }
}
