// Tiny DOM helpers. No framework on purpose: author content is plain HTML and
// every shell part is a plain element you can restyle or replace.
import { computePosition, flip, offset, shift, type Placement, type VirtualElement } from '@floating-ui/dom';
import { AGENT, codexPath } from './agent';
import { authorLabel, type MessageAuthor } from './state/threads.shared';
import { tablerIcons } from './tabler-icons';

type Child = Node | string | number | null | undefined | false | Child[];
export type Attrs = Record<string, unknown> & { class?: string; style?: string | Partial<CSSStyleDeclaration> };

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs?: Attrs | null, ...children: Child[]): HTMLElementTagNameMap[K];
export function h(tag: string, attrs?: Attrs | null, ...children: Child[]): HTMLElement;
export function h(tag: string, attrs?: Attrs | null, ...children: Child[]): HTMLElement {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
      else if (k === 'html') el.innerHTML = String(v);
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, String(v));
    }
  }
  append(el, children);
  return el;
}

/** One choice of a segmented control: `on` is the one chosen. */
export type Segment = { label: Child; title?: string; on: boolean; onclick: () => void; disabled?: boolean };
/** A segmented control (`.rr-seg`): a group of buttons, one of them on. */
export const seg = (segments: Segment[], attrs?: Attrs) =>
  h('div', { class: 'rr-seg', role: 'group', ...attrs }, ...segments.map(({ label, on, ...b }) => h('button', { ...b, class: on ? 'is-on' : '', 'aria-pressed': String(on) }, label)));

export function append(el: Node, children: Child[]) {
  for (const c of children.flat(Infinity as 1)) {
    if (c === null || c === undefined || c === false) continue;
    el.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export const svg = (d: string, size = 16, viewBox = '0 0 16 16') => {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', viewBox);
  s.setAttribute('width', String(size));
  s.setAttribute('height', String(size));
  s.setAttribute('aria-hidden', 'true');
  s.innerHTML = d;
  s.classList.add('rr-icon');
  return s;
};

export const icons = {
  ...tablerIcons,
  codex: codexPath,
  // Embed preview: the arrows open space around the line where the link will be inserted.
  expand: '<path d="M8 2v4M6 4l2-2 2 2M8 14v-4M6 12l2 2 2-2M3 8h10" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>',
  // GitHub's mark (octicons, MIT): a thread on the PR
  github:
    '<path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0 0 16 8c0-4.42-3.58-8-8-8z"/>',
};

export function icon(name: keyof typeof icons, size = 16) {
  const tabler = Object.hasOwn(tablerIcons, name);
  const el = svg(icons[name], size, tabler || name === 'codex' ? '0 0 24 24' : '0 0 16 16');
  if (tabler) {
    el.setAttribute('fill', 'none');
    el.setAttribute('stroke', 'currentColor');
    el.setAttribute('stroke-width', '2');
    el.setAttribute('stroke-linecap', 'round');
    el.setAttribute('stroke-linejoin', 'round');
  }
  return el;
}

/** The agent's mark (kernel/agent.ts): greyed once its thread is resolved, animated while it works. */
export const agentMark = (size: number, o: { resolved?: boolean; working?: boolean } = {}) =>
  h('img', { class: 'rr-agent-mark' + (o.working ? ' is-working' : ''), src: o.resolved ? AGENT.markDone : AGENT.mark, width: size, height: size, alt: '' });
const clawd = (resolved: boolean, size: number) => agentMark(size, { resolved });

/** A message author's name (state/threads.shared authorOf): the agent's, a GitHub login, or You. */
export const authorName = (a: MessageAuthor) => authorLabel(a, AGENT.name);
/** Their mark at `size`: the agent's, a GitHub avatar, else an initial. */
export const authorMark = (a: MessageAuthor, size: number) =>
  a.kind === 'agent' ? agentMark(size)
  : a.avatar ? h('img', { class: 'rr-author-avatar', src: avatarUrl(a.avatar, size * 2), width: size, height: size, alt: '', loading: 'lazy' })
  : h('span', { class: 'rr-author-initial', 'aria-hidden': 'true' }, authorName(a)[0].toUpperCase());

/** A thread's marker: GitHub's mark (on the PR) or Clawd (with the agent) and its message count, in the chip
 *  threadCounts uses too, sized by where it sits (markers.css); greyed out once resolved. */
export function threadBadge(t: { gh?: { conversation?: boolean }; status: string; messages: { gh?: { login: string; avatar?: string } }[] }, replied = false) {
  const resolved = t.status === 'resolved';
  // a GitHub thread shows who started it; the PR conversation (everyone's) keeps GitHub's mark
  const starter = t.gh && !t.gh.conversation ? t.messages[0]?.gh : undefined;
  return h(
    'span',
    { class: 'rr-tbadge ' + (t.gh ? 'is-gh' : 'is-agent') + (resolved ? ' is-resolved' : replied ? ' has-reply' : '') },
    starter?.avatar
      ? h('img', { class: 'rr-tbadge__avatar', src: avatarUrl(starter.avatar, 40), alt: '', title: starter.login, loading: 'lazy' })
      : t.gh ? icon('github', 18) : clawd(resolved, 18), // sized by markers.css
    h('span', { class: 'rr-tbadge__n' }, String(t.messages.length)),
  );
}

/** The size of a change (one file, or several summed): +added \u2212removed, zeros left out, then five squares split as
 *  their share. `counts: false` keeps only the squares, `bars: false` only the counts. */
export const diffstat = (files: readonly { additions: number; deletions: number }[], opts: { counts?: boolean; bars?: boolean; small?: boolean; title?: string } = {}) => {
  const adds = files.reduce((n, f) => n + f.additions, 0), dels = files.reduce((n, f) => n + f.deletions, 0);
  const total = adds + dels;
  const add = total ? Math.round((adds / total) * 5) : 0;
  const del = total ? Math.min(5 - add, Math.round((dels / total) * 5)) : 0;
  const counts = opts.counts !== false;
  return h(
    'span',
    { class: 'rr-delta' + (opts.small ? ' rr-delta--small' : ''), title: (opts.title ? opts.title + ': ' : '') + `${adds} lines added, ${dels} removed` },
    counts && adds ? h('span', { class: 'rr-add' }, '+' + adds) : null,
    counts && dels ? h('span', { class: 'rr-del' }, '\u2212' + dels) : null,
    opts.bars === false ? null : h('span', { class: 'rr-diffstat', 'aria-hidden': 'true' }, ...Array.from({ length: 5 }, (_, i) => h('span', { class: i < add ? 'is-add' : i < add + del ? 'is-del' : '' }))),
  );
};

/** `1 file`, `3 files`. */
export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Open-thread buttons for a file, one per source. */
export function threadCounts<T extends { gh?: unknown }>(threads: T[], open: (thread: T) => void) {
  const chip = (group: T[], github: boolean) => {
    const count = group.length;
    if (!count) return null;
    const summary = (github ? plural(count, 'open GitHub thread') : `${plural(count, 'open thread')} with the agent`) + ' in this file';
    const action = threads.length === 1 ? 'Open thread' : threads.length === 2 ? 'Open both threads in this file' : `Open all ${threads.length} threads in this file`;
    return h('button', {
      type: 'button',
      class: github ? 'rr-count-chip is-gh' : 'rr-count-chip',
      title: action,
      'aria-label': `${action} · ${summary}`,
      onclick: () => open(group[0]),
    }, github ? icon('github', 18) : clawd(false, 18), String(count));
  };
  return [chip(threads.filter((t) => t.gh), true), chip(threads.filter((t) => !t.gh), false)];
}

/** Open threads on a contents entry or a file, as one quiet mark in the talk colour: a ring, filled when the agent
 *  answered one of them this round. No agent or GitHub mark: the Threads window and the code have those. */
export function threadDot(ts: { gh?: unknown }[], where: string, unread: number) {
  if (!ts.length) return null;
  const gh = ts.filter((t) => t.gh).length, agent = ts.length - gh;
  const title = [agent ? `${plural(agent, 'open thread')} with the agent` : '', gh ? plural(gh, 'open GitHub thread') : ''].filter(Boolean).join(' and ') + ` ${where}` + (unread ? ` · ${unread} answered this round` : '');
  return h('span', { class: 'rr-talk-dot' + (unread ? ' is-new' : ''), title, role: 'img', 'aria-label': title });
}

export function debounce<A extends unknown[]>(fn: (...a: A) => void, ms: number): (...a: A) => void {
  let t: ReturnType<typeof setTimeout> | undefined;
  return (...a: A) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...a), ms);
  };
}

/** A GitHub avatar URL asking for a `px`-wide image. */
export const avatarUrl = (url: string, px: number) => url + (url.includes('?') ? '&' : '?') + 's=' + px;

/** How long a touch holds still to be a long press. */
const LONG_PRESS_MS = 450;

/** Touch has no hover: a finger held still LONG_PRESS_MS stands in for it. `fn` gets the press's composed path and returns
 *  true if it used the press; then the browser's own long-press menu and any click that follows are swallowed.
 *  Returns what removes its listeners. */
export function onLongPress(fn: (path: EventTarget[]) => boolean): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let x = 0;
  let y = 0;
  let used = false;
  const cancel = () => clearTimeout(timer);
  const swallow = (e: Event) => used && (e.preventDefault(), e.stopPropagation(), e.type === 'click' && (used = false));
  const down = (e: PointerEvent) => {
    cancel();
    used = false;
    if (e.pointerType !== 'touch') return;
    ({ clientX: x, clientY: y } = e);
    const path = e.composedPath();
    timer = setTimeout(() => (used = fn(path)), LONG_PRESS_MS);
  };
  const move = (e: PointerEvent) => Math.hypot(e.clientX - x, e.clientY - y) > 10 && cancel();
  const on: [string, EventListener][] = [
    ['pointerdown', down as EventListener],
    ['pointermove', move as EventListener],
    ...['pointerup', 'pointercancel', 'scroll'].map((t) => [t, cancel] as [string, EventListener]),
    ...['contextmenu', 'mousedown', 'click'].map((t) => [t, swallow] as [string, EventListener]),
  ];
  for (const [t, f] of on) document.addEventListener(t, f, true);
  return () => {
    cancel();
    for (const [t, f] of on) document.removeEventListener(t, f, true);
  };
}

/** A finger (or mouse) dragging `el`, a handle: `move` and `end` get how far it went from where it started. Presses on
 *  a button inside it stay clicks. */
export function onDrag(el: HTMLElement, on: { start?(e: PointerEvent): void; move(dx: number, dy: number, e: PointerEvent): void; end?(dx: number, dy: number, e: PointerEvent): void }) {
  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || (e.target as Element).closest('button')) return;
    const { clientX: x, clientY: y } = e;
    el.setPointerCapture(e.pointerId);
    on.start?.(e);
    const move = (m: PointerEvent) => on.move(m.clientX - x, m.clientY - y, m);
    const up = (u: PointerEvent) => {
      for (const [t, f] of [['pointermove', move], ['pointerup', up], ['pointercancel', up]] as const) el.removeEventListener(t, f as EventListener);
      on.end?.(u.clientX - x, u.clientY - y, u);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  });
}

export const uid = (p = '') => p + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-3);

const rtf = new Intl.RelativeTimeFormat(undefined, { style: 'narrow', numeric: 'auto' });
/** "just now", "5m ago", "3h ago", "yesterday", "4d ago"; a date after a week. */
export function relTime(iso: string): string {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return rtf.format(-Math.floor(s / 60), 'minute');
  if (s < 86400) return rtf.format(-Math.floor(s / 3600), 'hour');
  if (s < 7 * 86400) return rtf.format(-Math.floor(s / 86400), 'day');
  return new Date(iso).toLocaleDateString();
}

/** AppKit selections arrive through IPC. Navigate in the app so its router can handle the link. */
export function openActionLink(url: string | undefined) {
  if (!url) return;
  if ((window as { reviewroomApp?: boolean }).reviewroomApp) window.location.assign(url);
  else window.open(url, '_blank', 'noopener');
}

export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = h('textarea', { style: 'position:fixed;opacity:0' }, text);
    document.body.append(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
}

const placing = new WeakMap<HTMLElement, number>();
/** Put a position:fixed overlay `gap` px from `ref`, on the other side if it doesn't fit, `pad` px inside the viewport.
 *  If neither side fits it stays on `placement`'s side, shifted as far as it must. The latest call per overlay wins. */
export function placeNear(ref: Element | VirtualElement, el: HTMLElement, placement: Placement, gap: number, pad: number) {
  const id = (placing.get(el) ?? 0) + 1;
  placing.set(el, id);
  const middleware = [offset(gap), flip({ padding: pad, fallbackStrategy: 'initialPlacement' }), shift({ padding: pad, crossAxis: true })];
  return computePosition(ref, el, { strategy: 'fixed', placement, middleware }).then(({ x, y }) => {
    if (placing.get(el) === id) Object.assign(el.style, { left: x + 'px', top: y + 'px' });
  });
}

/** mousedown on a modal <dialog>: a press on its backdrop (the dialog itself, not its content) closes it,
 *  leaving focus where the dialog returned it. */
export function backdropCloses(e: MouseEvent) {
  if (e.target !== e.currentTarget) return;
  e.preventDefault();
  (e.currentTarget as HTMLDialogElement).close();
}

/** The browser's chrome (the PWA's title bar, Safari's tint) in the page's paper, once the theme resolves: the
 *  server's <meta name="theme-color"> (cli/lib/pwa.ts) only guesses it from the system's mode. */
export function syncThemeColor() {
  const paper = getComputedStyle(document.documentElement).getPropertyValue('--rr-surface-paper').trim();
  if (paper) document.head.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((m) => (m.content = paper));
}
