// Review previews depend on review data, never on panels or optional feature implementations.
import { FileDiff, File as PierreFile, parseDiffFromFile } from '@pierre/diffs';
import { authorMark, authorName, h } from '../kernel/dom';
import { authorOf } from '../kernel/state/threads.shared';
import { plainExcerpt } from '../kernel/markdown';
import type { ReviewApp } from '../app';
import { parseRef, type Ref } from '../kernel/refs/refs.shared';


export type PreviewOptions = { compact?: boolean };

/** A hover card for an element that isn't an `rr:` link (a call stack's frame): the link cards show it, by the same rule. */
export interface CardContent {
  /** The card's head, before its buttons. */
  head: Node[];
  /** What the head's open button opens. */
  open: () => void;
  body: () => Promise<HTMLElement>;
  foot?: HTMLElement;
  /** A modifier class for the card (its width). */
  cls?: string;
}
const cards = new WeakMap<Element, () => CardContent>();
/** Elements given a card with withCard(). */
export const CARD_ELEMENTS = '[data-rr-card]';
export function withCard(el: HTMLElement, content: () => CardContent) {
  el.dataset.rrCard = '';
  cards.set(el, content);
}
export const cardOf = (el: Element) => cards.get(el)?.();
export type PreviewExtensions = {
  tour?: (app: ReviewApp, ref: Extract<Ref, { type: 'tour' }>, opts: PreviewOptions) => HTMLElement | Promise<HTMLElement>;
};
const extensions: PreviewExtensions = {};

/** Boot supplies optional feature rendering before mounting review elements. */
export function registerPreviewExtensions(next: PreviewExtensions) {
  Object.assign(extensions, next);
}

// ------------------------------------------------------------------ snippets
/** The code's own colours, in the two rules @pierre/diffs has no variable for (its tokens set their colours inline):
 *  - every token pushed --rr-code-contrast of the way from the surface, darker in light and lighter in dark, its hue
 *    and chroma kept (the themes' colours sit close to the paper);
 *  - the light theme's changed words: text in --_word-ink over their solid highlight (diffs.css), hence !important,
 *    and left as it is. */
const DARK_INK = 'oklch(from var(--diffs-token-dark,var(--diffs-dark)) calc(l + (1 - l) * var(--rr-code-contrast)) c h)';
export const CODE_CSS =
  `[data-line] span,[data-edit-prediction-suffix] span{color:light-dark(oklch(from var(--diffs-token-light,var(--diffs-light)) calc(l * (1 - var(--rr-code-contrast))) c h),${DARK_INK})}` +
  `[data-diff-span] span{--diffs-token-light:var(--_word-ink)!important;color:light-dark(var(--diffs-token-light),${DARK_INK})}` +
  // the unmodified-line rows between hunks (on the code's own surface, diffs.css): faint until pointed at
  `[data-separator-content],[data-expand-button]{opacity:0.6}[data-separator-content]:hover,[data-expand-button]:hover{opacity:1}` +
  // its horizontal bars as every other scrollbar (controls.css: --_thumb and --_thumb-inset inherit into the shadow root),
  // not its own grey on hover,
  `[data-code]::-webkit-scrollbar-thumb{border:var(--_thumb-inset) solid transparent;border-radius:var(--rr-radius-full);background:var(--_thumb) padding-box}` +
  // and firmer while they scroll (kernel/scrollbars.ts marks them here too; controls.css's .is-scrolling can't reach in)
  `[data-code].is-scrolling{--_thumb:var(--rr-thumb-scroll);--_thumb-inset:0.5px}` +
  // the walkthrough's quiet diff (diffs.css), each a no-op unless a surface sets its variable: a file's changes faded
  // (--_unlit-change; the code panel's lit-line CSS restores the slide's), and the revealed lines' numbers marked (a
  // split view's new side takes the rule; its old side only when nothing on the new side is revealed)
  `[data-line-type^="change"]{opacity:var(--_unlit-change,1)}` +
  `[data-column-number][data-selected-line]{color:var(--_lit-num,inherit);font-weight:var(--_lit-weight,inherit)}` +
  `[data-column-number][data-selected-line]:not([data-deletions] *),` +
  `[data-diff]:not(:has([data-additions] [data-column-number][data-selected-line])) [data-deletions] [data-column-number][data-selected-line]{box-shadow:var(--_lit-rule,none)}`;
/** @pierre/diffs options for code in the review: our colours and surface from diffs.css, light/dark following the page. */
export function codeOptions() {
  return {
    theme: { dark: 'pierre-dark', light: 'pierre-light' },
    themeType: 'system' as const,
    disableFileHeader: true,
    diffIndicators: 'none' as const, // no bar at a changed line's number: its wash says it
    overflow: 'scroll' as const,
    // inherit the page's color-scheme (tokens.css) so pierre's light-dark() colours follow the review theme; --_wrap: hover card's wrap toggle
    unsafeCSS: CODE_CSS + ':host{color-scheme:inherit}[data-line]{white-space:var(--_wrap,pre);word-break:break-word}',
  };
}
// pierre holds every instance in a static resize map until cleanUp(): release the previews that have left the page
const live = new Map<HTMLElement, [{ cleanUp(): void }, number]>();
const track = (box: HTMLElement, inst: { cleanUp(): void }) => {
  for (const [b, [i, t]] of live) {
    if (b.isConnected || Date.now() - t < 5000) continue;
    i.cleanUp();
    live.delete(b);
  }
  live.set(box, [inst, Date.now()]);
};
export const range = (start: number, end: number) => ({ startingLine: start - 1, totalLines: end - start + 1, bufferBefore: 0, bufferAfter: 0 });

async function snippet(app: ReviewApp, r: Extract<Ref, { type: 'code' | 'file' }>, context = 2, opts: { endAt?: number } = {}): Promise<HTMLElement> {
  const rev = app.services.code.revOf(r.rev);
  const text = await app.services.code.read(r.path, rev);
  if (text === null) return h('div', { class: 'rr-empty' }, `${r.path.split('/').pop()} isn't in this version`);
  const box = h('div', { class: 'rr-snippet', 'aria-busy': 'true' });
  const onPostRender = () => box.setAttribute('aria-busy', 'false');
  // a changed file without lines: its hunks
  const diff = !r.start && r.type === 'code' && r.rev === 'head' ? await changedDiff(app, r.path, text) : null;
  if (diff?.hunks.length) {
    const fd = new FileDiff({ ...codeOptions(), diffStyle: 'unified', hunkSeparators: 'simple', onPostRender });
    fd.render({ fileDiff: diff, containerWrapper: box });
    track(box, fd);
    return box;
  }
  const lines = text.split('\n').length;
  const file = new PierreFile({ ...codeOptions(), onPostRender });
  const [s, e] = r.start ? [Math.max(1, r.start - context), Math.min(lines, (opts.endAt ?? r.end ?? r.start) + context)] : [1, Math.min(lines, 25)];
  file.render({ file: { name: r.path, contents: text }, containerWrapper: box, renderRange: range(s, e) });
  track(box, file);
  if (r.start) file.setSelectedLines({ start: r.start, end: r.end ?? r.start }, { notify: false });
  return box;
}

/** The diff of a changed file against the base. */
async function changedDiff(app: ReviewApp, path: string, head: string) {
  const f = app.files.find((x) => x.path === path);
  if (!f || (f.status !== 'modified' && f.status !== 'renamed')) return null;
  const base = await app.services.code.read(f.prevPath ?? path, app.services.code.revFor('base'));
  if (base === null) return null;
  return parseDiffFromFile({ name: f.prevPath ?? path, contents: base }, { name: path, contents: head });
}

// shortcut: bracket/indent heuristic, not a parser (braces in strings can end it early); swap for a provider symbol range if that lands.
/** Last line of the declaration starting at `start`: to its closing bracket, or through its indented body. */
function declEnd(lines: string[], start: number, max = 40): number {
  const last = Math.min(lines.length, start + max - 1);
  const indent = (s: string) => s.length - s.trimStart().length;
  let depth = 0;
  let opened = false;
  for (let i = start; i <= last; i++) {
    for (const c of lines[i - 1]) {
      if (c === '{' || c === '(' || c === '[') {
        depth++;
        opened = true;
      } else if (c === '}' || c === ')' || c === ']') depth--;
    }
    if (i === start && depth <= 0) break; // one-liner or indent-scoped (Python, YAML): fall through
    if (opened && depth <= 0) return i;
  }
  let end = start;
  for (let i = start + 1; i <= last; i++) {
    if (!lines[i - 1].trim()) continue;
    if (indent(lines[i - 1]) <= indent(lines[start - 1])) break;
    end = i;
  }
  return end;
}

/** A declaration from its first line to its end (as a symbol's preview shows it), at `rev` (a revision or a side). */
export async function declarationPreview(app: ReviewApp, path: string, line: number, rev = 'head'): Promise<HTMLElement> {
  const text = await app.services.code.read(path, app.services.code.revOf(rev));
  const endAt = text === null ? line : declEnd(text.split('\n'), line);
  return snippet(app, { type: 'file', path, rev, start: line, end: line }, 1, { endAt });
}

/** Where a call happens: the call's line with enough around it to read (CALL_CONTEXT lines each way). */
export function callPreview(app: ReviewApp, path: string, line: number): Promise<HTMLElement> {
  return snippet(app, { type: 'code', path, rev: 'head', start: line, end: line }, CALL_CONTEXT);
}
const CALL_CONTEXT = 6;

export async function renderPreview(app: ReviewApp, ref: string, opts: PreviewOptions = {}): Promise<HTMLElement> {
  const r = parseRef(ref);
  if (!r) return h('div', { class: 'rr-empty' }, 'This link is broken');
  switch (r.type) {
    case 'doc': {
      const el = app.docElement(r.id, r.path);
      if (!el) return h('div', { class: 'rr-empty' }, 'This part of the review no longer exists');
      const clone = el.cloneNode(true) as HTMLElement;
      for (const n of [clone, ...clone.querySelectorAll('[id]')]) n.removeAttribute('id');
      clone.querySelectorAll('script').forEach((n) => n.remove());
      // widgets that render into shadow DOM don't survive cloneNode: re-run them from source
      for (const w of [clone, ...clone.querySelectorAll<HTMLElement>('*')].filter((n) => n.matches('rr-code, rr-embed, rr-mermaid'))) {
        if (w.dataset.src === undefined) continue;
        delete w.dataset.ready;
        w.replaceChildren(w.dataset.src);
      }
      return h('div', { class: 'rr-embed__doc rr-prose' }, clone);
    }
    case 'code':
    case 'file':
      return snippet(app, r, opts.compact ? 1 : 2);
    case 'sym': {
      const hits = await app.searchSymbol(r.name);
      const d = hits.find((x) => x.kind === 'definition') ?? hits[0];
      if (!d) return h('div', { class: 'rr-empty' }, `No definition of ${r.name}`);
      return h('div', null, h('div', { class: 'rr-embed__sub' }, `${d.path}:${d.line}`), await declarationPreview(app, d.path, d.line, d.rev));
    }
    case 'thread': {
      const t = app.services.threads.thread(r.id);
      if (!t) return h('div', { class: 'rr-empty' }, 'Thread not found');
      return h(
        'div',
        { class: 'rr-embed__thread' },
        // GitHub comments are a colleague's (or yours): their login and avatar, not "you"
        ...t.messages.slice(-2).map((m) =>
          h(
            'div',
            { class: 'rr-embed__msg' },
            authorMark(authorOf(m), 16),
            h('strong', null, authorName(authorOf(m))),
            ' ',
            plainExcerpt(m.body, 160),
          ),
        ),
      );
    }
    case 'round':
      return h('div', null, `Round ${r.n}`);
    case 'tour':
      return extensions.tour?.(app, r, opts) ?? h('div', { class: 'rr-empty' }, 'Walkthrough previews are unavailable');
  }
}
