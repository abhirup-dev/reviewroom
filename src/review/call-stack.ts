// The call stack: the ONE renderer for call graphs across reviewroom (both embedded `<rr-calls>` in the report and the
// dockable Calls side panel). Upstream callers funnel down into the root, downstream callees branch below; a frame of
// the root's own struct reads `.name`. Per-stack switches leave tests out, pass through calls inside one struct, fold
// what the diff didn't touch, and group callers by file. Resting on a frame shows the code where its call happens. The
// rows themselves are worked out in call-stack.shared.ts.
import { h, icon, seg } from '../kernel/dom';
import { menuItem, popMenu } from '../kernel/menus';
import type { CallGraph, CallNode, CallReason, CallSide } from '../kernel/state/model.shared';
import type { ReviewApp } from '../app';
import { fileName, fullName, hasSelfCalls, mark, stackRows, type FrameRow, type Mark, type Site, type StackOptions, type StackRow } from './call-stack.shared';
import { symbolGlyph } from './palette';
import { callPreview, declarationPreview, withCard, type CardContent } from './previews';

type ResolvedGraph = CallGraph & { root: NonNullable<CallGraph['root']> };

/** Hops a first look in the panel and each further `+5` step go. */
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

/** Why a caller set may be incomplete, most uses first. */
function unprovenText(u: NonNullable<CallSide['unproven']>): string {
  if (!u.reasons.length) return 'The index can’t tell which declaration this is: its callers are unknown';
  const [top, ...rest] = [...u.reasons].sort((a: CallReason, b: CallReason) => b.count - a.count).map((r) => REASONS[r.code] ?? r.code);
  return 'May have more callers: ' + top + (rest.length ? `, and ${rest.length} more ${rest.length === 1 ? 'reason' : 'reasons'}` : '');
}

/** Short inline label for an incomplete caller set (`1 untyped`, `5 unresolved`, `unresolved`). */
function unprovenLabel(u: NonNullable<CallSide['unproven']>): string {
  const total = u.reasons.reduce((a, r) => a + r.count, 0);
  if (!total) return 'unresolved';
  if (u.reasons.length === 1 && u.reasons[0].code === 'untyped_member_calls') return `${total} untyped`;
  return `${total} unresolved`;
}

/** Nearest vertically scrollable ancestor (or the document scroller). */
function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const oy = getComputedStyle(p).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && p.scrollHeight > p.clientHeight) return p;
  }
  return document.scrollingElement instanceof HTMLElement ? document.scrollingElement : null;
}

/** Keep `el` pinned at the same viewport y across a redraw (even when sibling stacks above it resize). */
function keepInPlace(el: HTMLElement, fn: () => void) {
  const scroller = scrollParent(el);
  const top = scroller ? el.getBoundingClientRect().top : 0;
  fn();
  if (!scroller) return;
  const delta = el.getBoundingClientRect().top - top;
  if (delta) scroller.scrollTop += delta;
}

/** Downward flow connector between callers and the root band: aligns the arrowhead to the depth-0 guide. */
function flowConnector(): HTMLElement {
  const ns = 'http://www.w3.org/2000/svg';
  const head = document.createElementNS(ns, 'svg');
  head.setAttribute('viewBox', '0 0 9 6');
  head.setAttribute('width', '9');
  head.setAttribute('height', '6');
  head.setAttribute('aria-hidden', 'true');
  head.classList.add('rr-stack__flow-head');
  const tip = document.createElementNS(ns, 'path');
  tip.setAttribute('d', 'M1.5 1.2L4.5 4.8L7.5 1.2');
  head.appendChild(tip);
  return h('div', { class: 'rr-stack__flow', 'aria-hidden': 'true' }, head, h('span', { class: 'rr-stack__flow-label' }, 'calls'));
}

/** Graft a further answer's side onto the node it was rooted at. */
function graft(node: CallNode, side: CallSide) {
  node.side = side;
  node.more = false;
}

const MARKS: Record<Mark, [state: string, title: string]> = {
  '+': ['is-added', 'The diff adds this call'],
  '\u2212': ['is-removed', 'The diff removes this call'],
  '\u00b1': ['is-changed', 'The diff changes this declaration'],
  '': ['', ''],
};
/** The diff gutter: + a call the diff adds, - one it removes, ± a declaration it changes. */
function diffMark(m: Mark) {
  const [state, title] = MARKS[m];
  return h('span', { class: ['rr-stack__mark', state].filter(Boolean).join(' '), ...(title && { title }) }, m);
}

/** Open a line of a call graph in the code view: in the diff when the diff touches it (`changed`) and its file is in the
 *  diff, else in the read-only file (the base for a removed call). */
function revealNode(app: ReviewApp, n: Pick<CallNode, 'path' | 'line' | 'change' | 'changed'>) {
  const side = n.change === 'removed' ? 'base' : 'head';
  const view = (n.changed || n.change) && app.files.some((f) => f.path === n.path) ? 'diff' : 'file';
  app.bus.emit('reveal-code', { path: n.path, side, start: n.line, end: n.line, view });
}

export const failure = (e: unknown) => 'Could not load the call graph: ' + (e instanceof Error ? e.message : String(e));
export const noGraph = (g: CallGraph | null) => (!g ? 'This review has no symbol index: call graphs need the local server' : (g.error ?? 'No declaration there'));

const kindEl = (kind: string) => {
  const [g, fam] = symbolGlyph(kind);
  return h('span', { class: `rr-palette__kind rr-palette__kind--sym rr-palette__kind--${fam} rr-stack__kind`, title: kind }, g);
};

interface CallStackOptions {
  /** Show callers above the root (default true). */
  up?: boolean;
  /** Show callees below the root (default true). */
  down?: boolean;
  /** Shown on embedded report stacks to open the full graph in the side panel. */
  onPopout?: () => void;
  /** Re-root the Calls side panel at a frame (right-click menu). */
  onFocus?: (id: string) => void;
}

export class CallStack {
  /** What the reader opened or folded, by row key. */
  private opened = new Map<string, boolean>();
  private state: StackOptions = { skipTests: true, skipSelf: false, onlyChanged: false, byFile: true };
  private self: boolean;
  private up: boolean;
  private down: boolean;

  constructor(
    private app: ReviewApp,
    private host: HTMLElement,
    private g: ResolvedGraph,
    private opts: CallStackOptions = {},
  ) {
    this.self = hasSelfCalls(g);
    this.up = opts.up ?? true;
    this.down = opts.down ?? true;
  }

  private setOption<K extends keyof StackOptions>(k: K, v: StackOptions[K]) {
    if (this.state[k] === v) return;
    keepInPlace(this.host, () => {
      this.state[k] = v;
      this.draw();
    });
  }

  draw() {
    // keep keyboard focus across redraws (toggling a switch, folding a group or frame)
    const active = document.activeElement instanceof HTMLElement && this.host.contains(document.activeElement) ? document.activeElement.dataset.rrFk : undefined;
    const o = this.state, s = stackRows(this.g, o, this.opened);
    const pref = (k: 'skipTests' | 'skipSelf' | 'onlyChanged', label: string, title: string) =>
      h('label', { class: 'rr-stack__switch', title }, h('input', { type: 'checkbox', checked: o[k], 'data-rr-fk': `pref:${k}`, onchange: () => this.setOption(k, !o[k]) }), label);
    const groupSeg = s.groupable
      ? seg([
          { label: 'By file', title: 'Put the frames from one file under that file', on: o.byFile, onclick: () => this.setOption('byFile', true) },
          { label: 'By frame', title: 'One row per frame', on: !o.byFile, onclick: () => this.setOption('byFile', false) },
        ], { class: 'rr-seg rr-seg--small', 'aria-label': 'Group callers' })
      : null;
    if (groupSeg) {
      const btns = groupSeg.querySelectorAll('button');
      btns[0]?.setAttribute('data-rr-fk', 'seg:file');
      btns[1]?.setAttribute('data-rr-fk', 'seg:frame');
    }
    const unprovenBtn = s.upUnproven && this.g.callers.unproven
      ? h('button', {
          class: 'rr-stack__unproven',
          title: unprovenText(this.g.callers.unproven) + ' \u2014 click to search in repo',
          'data-rr-fk': 'unproven:root',
          onclick: () => this.app.openPalette('/' + this.g.root.name),
        }, (s.upCount ? '\u00b7 ' : '') + unprovenLabel(this.g.callers.unproven), icon('search', 10))
      : null;
    const bar = h('div', { class: 'rr-stack__bar' },
      pref('skipTests', 'Skip tests', 'Leave callers and calls in test files out; the count says how many'),
      this.self ? pref('skipSelf', 'Skip self calls', 'Pass through unchanged calls between methods of one struct or class, to what they reach') : null,
      pref('onlyChanged', 'Only changed', 'List only what the diff touches; fold the rest'),
      groupSeg || this.opts.onPopout
        ? h('span', { class: 'rr-stack__tools' },
            groupSeg,
            this.opts.onPopout
              ? h('button', { class: 'rr-icon-btn rr-stack__popout', title: 'Open in Calls panel', 'aria-label': 'Open in Calls panel', 'data-rr-fk': 'popout', onclick: this.opts.onPopout }, icon('popout', 13))
              : null,
          )
        : null,
    );
    const upHead = this.up
      ? this.count(
          'Upstream',
          s.upCount,
          unprovenBtn,
          s.upNew ? `\u00b7 ${s.upNew} new` : '',
          '',
        )
      : null;
    this.host.replaceChildren(
      bar,
      ...(this.up ? [upHead!, this.tree('Upstream', s.up), ...(s.upHasCallers ? [flowConnector()] : [])] : []),
      this.rootBand(),
      ...(this.down ? [this.tree('Downstream', s.down), this.count('Downstream', s.downCount, null, s.downNew ? `\u00b7 ${s.downNew} new` : '', s.downChanged ? `\u00b7 ${s.downChanged} changed` : '')] : []),
    );
    if (active) this.host.querySelector<HTMLElement>(`[data-rr-fk="${CSS.escape(active)}"]`)?.focus({ preventScroll: true });
  }

  private count(title: string, n: string, extra: HTMLElement | null, added: string, changed: string) {
    return h('div', { class: 'rr-stack__count' },
      h('span', { class: 'rr-stack__title' }, title),
      n ? h('span', null, n) : null,
      extra,
      added ? h('span', { class: 'is-added' }, added) : null,
      changed ? h('span', { class: 'is-changed' }, changed) : null,
    );
  }

  private tree(label: string, rows: StackRow[]) {
    return h('div', { class: 'rr-stack__tree', role: 'tree', 'aria-label': label }, ...rows.map((r) => this.row(r)));
  }

  private toggle(key: string, open: boolean) {
    keepInPlace(this.host, () => {
      this.opened.set(key, !open);
      this.draw();
    });
  }

  /** A row's place in the tree: its depth, its elbow direction, and the guides of the ancestors that run through it. */
  private placed(r: StackRow, cls: string, ...kids: (Node | null)[]) {
    const lines = r.guides.flatMap((on, d) => (on ? [d] : []));
    const style = `--depth: ${r.depth}` + (lines.length
      ? `; background-image: ${lines.map(() => 'linear-gradient(var(--_guide), var(--_guide))').join(', ')}; background-position: ${lines.map((d) => `calc(var(--_x0) + ${d} * var(--_step)) 0`).join(', ')}`
      : '');
    const dir = r.dir === 'up' ? 'is-up' + (r.stem ? ' has-above' : '') : 'is-down' + (r.stem ? ' is-cont' : '');
    return h('div', { class: `rr-stack__row ${dir} ${cls}`, style, role: 'treeitem', 'aria-level': String(r.depth + 1) }, ...kids);
  }

  private row(r: StackRow): HTMLElement {
    if (r.type === 'leaf') return this.placed(r, 'is-leaf', h('span', { class: 'rr-stack__text' }, r.text));
    if (r.type === 'fold') {
      const title = r.unproven ? unprovenText(r.unproven) + ' \u2014 click to show' : r.open ? 'Hide ambiguous cases' : 'Show them';
      return this.placed(r, 'is-fold' + (r.possible ? ' is-possible' : ''),
        h('button', { class: 'rr-stack__hit', title, 'data-rr-fk': `fold:${r.key}`, onclick: () => this.toggle(r.key, r.open) },
          h('span', { class: 'rr-stack__text' }, r.text)));
    }
    if (r.type === 'search') {
      const title = (r.unproven ? unprovenText(r.unproven) + ' \u2014 ' : '') + `Search for ${r.query} in the repository`;
      return this.placed(r, 'is-search',
        h('button', { class: 'rr-stack__hit', title, 'data-rr-fk': `search:${r.key}`, onclick: () => this.app.openPalette('/' + r.query) },
          h('span', { class: 'rr-stack__text' }, r.text),
          icon('search', 10)));
    }
    if (r.type === 'group') {
      const toggleCls = 'rr-stack__toggle' + (r.open ? (r.dir === 'up' ? ' is-open-up' : ' is-open') : '');
      const el = this.placed(r, 'is-group has-toggle',
        diffMark(r.mark),
        h('button', { class: 'rr-stack__hit', title: r.path, 'aria-expanded': String(r.open), 'data-rr-fk': `grp:${r.key}`, onclick: () => this.toggle(r.key, r.open) },
          h('span', { class: toggleCls }, icon('chevron', 10)),
          icon('files', 12),
          h('span', { class: 'rr-stack__file' }, fileName(r.path)),
          h('span', { class: 'rr-stack__dir' }, r.where),
          h('span', { class: 'rr-stack__note' + (r.noteTone ? ` is-${r.noteTone}` : '') }, r.note)));
      el.setAttribute('aria-expanded', String(r.open));
      return el;
    }
    return this.frame(r);
  }

  private frame(r: FrameRow) {
    const n = r.node, m = mark(n);
    const unknown = n.side.unproven && !n.side.unproven.possible
      ? h('button', {
          class: 'rr-stack__hint',
          title: unprovenText(n.side.unproven) + ' \u2014 click to search in repo',
          'data-rr-fk': `unk:${r.key}`,
          onclick: () => this.app.openPalette('/' + n.name),
        }, '?')
      : null;
    const toggleCls = 'rr-stack__toggle' + (r.open ? (r.side === 'up' ? ' is-open-up' : ' is-open') : '');
    const el = this.placed(r, 'is-frame' + (r.kids ? ' has-toggle' : '') + (n.link === 'possible' ? ' is-possible' : '') + (n.change ? ` is-${n.change}` : '') + (r.touched ? ' is-touched' : ''),
      diffMark(m),
      r.kids
        ? h('button', { class: toggleCls, 'aria-label': r.open ? 'Collapse' : 'Expand', 'data-rr-fk': `tog:${r.key}`, onclick: () => this.toggle(r.key, r.open) }, icon('chevron', 10))
        : null,
      kindEl(n.kind),
      // no title: resting on the frame shows its call site instead
      h('button', { class: 'rr-stack__name', 'data-rr-fk': `name:${r.key}`, ...(n.link === 'possible' && { title: 'Possible: the index could not resolve this use, so it is not followed' }), onclick: () => revealNode(this.app, n) }, r.name),
      r.kept || r.via.length
        ? h('span', { class: 'rr-stack__via' + (r.via.some((v) => v.mark) ? ' is-changed' : '') },
            [r.kept && `self, ${r.kept}`, r.via.length && 'via ' + r.via.map((v) => v.mark + v.name).join(' \u203a ')].filter(Boolean).join(' \u00b7 '))
        : null,
      r.hint ? h('button', { class: 'rr-stack__badge' + (r.hint.changed ? ' is-changed' : ''), 'data-rr-fk': `hint:${r.key}`, onclick: () => this.toggle(r.key, r.open) }, r.hint.text) : null,
      unknown,
      n.more ? h('button', { class: 'rr-stack__more', title: `${STEP} more hops past ${r.name}`, 'data-rr-fk': `more:${r.key}`, onclick: (e: Event) => void this.further(n, r.side, e.currentTarget as HTMLButtonElement) }, `+${STEP}`) : null,
      h('span', { class: 'rr-stack__where' }, r.file ?? '', h('span', { class: 'rr-stack__line' }, `:${n.line}`)),
    );
    if (r.kids) el.setAttribute('aria-expanded', String(r.open));
    if (this.opts.onFocus) {
      el.addEventListener('contextmenu', (e) => {
        if (e.shiftKey) return;
        e.preventDefault();
        e.stopPropagation();
        popMenu(el, (close) => [
          menuItem(`View call stack \u00b7 ${fullName(n)}`, () => { close(); this.opts.onFocus!(n.id); }, { icon: 'symbol' }),
          menuItem('Open code', () => { close(); revealNode(this.app, n); }, { icon: 'code' }),
        ], { point: { x: e.clientX, y: e.clientY } });
      });
    }
    withCard(el, () => this.card(r.site));
    return el;
  }

  private rootBand() {
    const r = this.g.root, name = fullName(r);
    const el = h('div', { class: 'rr-stack__root' },
      diffMark(mark(r)),
      kindEl(r.kind),
      h('button', { class: 'rr-stack__name', 'data-rr-fk': 'root', onclick: () => revealNode(this.app, r) }, name),
      h('span', { class: 'rr-stack__note' }, r.changed ? 'changed in this diff' : 'unchanged in this diff'),
      h('span', { class: 'rr-stack__where' }, `${fileName(r.path)}:${r.line}`),
    );
    withCard(el, () => this.card({ path: r.path, line: r.line, caller: name, callee: name, declaration: true, changed: !!r.changed }));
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

  /** The hover card: who calls whom, and the code around the call (or the declaration, when the caller never names it).
   *  Its open button goes to the diff when the diff touches that line, else to the read-only file. */
  private card(site: Site): CardContent {
    const name = (t: string) => h('span', { class: 'rr-stack__card-name' }, t);
    const who = site.declaration ? [name(site.callee), ' declaration'] : [name(site.caller), ' calls ', name(site.callee)];
    const fullTitle = site.declaration ? `${site.callee} declaration` : `${site.caller} calls ${site.callee}`;
    return {
      head: [h('span', { class: 'rr-hovercard__title', title: fullTitle }, ...who), h('span', { class: 'rr-stack__where' }, `${fileName(site.path)}:${site.line}`)],
      open: () => revealNode(this.app, site),
      body: () => (site.declaration ? declarationPreview(this.app, site.path, site.line) : callPreview(this.app, site.path, site.line)),
      ...(site.declaration && site.caller !== site.callee && {
        foot: h('div', { class: 'rr-stack__card-foot' }, `No call to it in ${site.caller}'s code: the index links them through a type or an interface.`),
      }),
      cls: 'rr-stack__card',
    };
  }
}
