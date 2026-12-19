// Code panel: the whole diff as one virtualized @pierre/diffs CodeView (a file per item),
// or one full file at base/head/any sha. Supports several instances ("code", "code:2"...).
import { CodeView, type CodeViewItem, type CodeViewOptions, type DiffLineAnnotation, type FileDiffMetadata, type SelectedLineRange } from '@pierre/diffs';
import { authorName, copyText, diffstat, h, icon, onDrag, plural, seg, threadBadge, threadCounts } from '../kernel/dom';
import { authorOf } from '../kernel/state/threads.shared';
import { plainExcerpt } from '../kernel/markdown';
import { changeBlocks, counterpartLine, oldToNewLine, touchedBlocks, type ChangeBlock } from './hunks';
import { place } from './placement';
import type { ChangedFile, Thread } from '../kernel/state/model.shared';
import { addPanelAt, definePanel, setPanelTitle, type PanelInstance, type DockPlacement } from '../kernel/dock';
import { openCentered } from './focus';
import { popMenu, menuItem, menuLabel } from '../kernel/menus';
import type { ReviewApp } from '../app';
import type { CodeTarget } from './navigation.shared';
import { createActor, fromPromise, type Actor } from 'xstate';
import { revealMachine, type Prepared } from './reveal.machine';

type Meta = { threadId: string };
type Side = 'additions' | 'deletions';
/** A revision's column in a diff, and back. */
const sideOf = (rev: string | undefined): Side => (rev === 'base' ? 'deletions' : 'additions');
const revOf = (side: string | undefined) => (side === 'deletions' ? 'base' : 'head');
/** A selected range in the order it reads, whichever way it was dragged. */
const ordered = (r: SelectedLineRange) => (r.start <= r.end ? [r.start, r.end] : [r.end, r.start]);
const VIEW_LABEL = { diff: 'diff', base: 'before', head: 'after' } as const;
/** A code panel's title: the file's name and which view of it. */
const panelTitle = (path: string, view: PopoutView) => `${path.split('/').pop()} · ${VIEW_LABEL[view]}`;
/** What CodeView hands every callback as its last argument (file or diff item). */
type Ctx = { item: { id: string } };

// @pierre/diffs takes its colours and surface from diffs.css; CODE_CSS has the rules it has no variable for
import { fullName } from './call-stack.shared';
import { openCalls } from './calls';
import { CODE_CSS } from './previews';
import { loadDiffContext, loadDiffs } from './diff-source';
import { codeThreadsOn, defaultSide, openCodeThreadsOn } from './files.shared';
import { formatRef } from '../kernel/refs/refs.shared';
/** Lines a jump landed on glow a few times while the panel sets --rr-pulse (the reveal machine's glow). */
const PULSE_CSS = `@keyframes rr-pulse{50%{background-color:color-mix(in srgb,var(--rr-ink) 12%,transparent)}}[data-selected-line]{animation:var(--rr-pulse,none) 1s ease-in-out 3}@media (prefers-reduced-motion:reduce){[data-selected-line]{animation-iteration-count:1}}`;
/** .rr-file__head is 38px tall (border included); CodeView lays items out from this number. */
const HEADER_HEIGHT = 38;
/** Stands in for a file whose contents can't be shown (binary, unreadable): the header alone. */
const NO_DIFF = (name: string): FileDiffMetadata => ({ name, type: 'change', hunks: [], splitLineCount: 0, unifiedLineCount: 0, isPartial: false, deletionLines: [], additionLines: [] });

const STATUS: Record<string, string> = { added: 'A', modified: 'M', deleted: 'D', renamed: 'R' };
/** A file card names its change in a word; a modified file (most of them) says nothing. */
const STATUS_WORD: Record<string, string | undefined> = { added: 'Added', deleted: 'Deleted', renamed: 'Renamed' };

/** How a thread draws under its lines; the presentation may hand in its own (the desktop's conversation card). */
const inlineByApp = new WeakMap<ReviewApp, (app: ReviewApp, t: Thread) => HTMLElement>();
/** Compose once during boot, before code panels render. */
export function provideInlineThread(app: ReviewApp, render: (app: ReviewApp, t: Thread) => HTMLElement) {
  inlineByApp.set(app, render);
}

/** The compact thread under its lines: who, how many, its start and its latest; a tap opens it. */
export function inlineThread(app: ReviewApp, t: Thread): HTMLElement {
  const last = t.messages[t.messages.length - 1];
  const first = t.messages[0];
  const button = h(
    'button',
    {
      class: 'rr-inline-thread' + (t.status === 'resolved' ? ' is-resolved' : '') + (app.services.threads.hasReply(t) ? ' has-reply' : ''),
      'data-thread': t.id,
      title: `Open thread · ${plural(t.messages.length, 'message')}${t.status === 'resolved' ? ' · resolved' : ''}`,
      onclick: (e: Event) => {
        e.stopPropagation();
        app.bus.emit('open-thread', { id: t.id });
      },
    },
    threadBadge(t, app.services.threads.hasReply(t)),
    h('span', { class: 'rr-inline-thread__text' }, plainExcerpt(first?.body ?? '', 110)),
    last && last !== first ? h('span', { class: 'rr-inline-thread__last' }, authorName(authorOf(last)) + ': ' + plainExcerpt(last.body, 60)) : null,
    t.status === 'resolved' ? h('span', { class: 'rr-pill rr-pill--ok' }, 'resolved') : null,
  );
  return h('div', { class: 'rr-inline-thread-wrap' }, button);
}

// GitHub threads whose code moved on (outdated) or that are about the whole file have no line here
const onLine = (t: Thread) => !t.gh?.outdated && !t.gh?.file;

const tog = (ic: Parameters<typeof icon>[0] | null, title: string, on: boolean, fn: () => void, text?: string) =>
  h('button', { class: 'rr-tool' + (on ? ' is-on' : ''), title, 'aria-label': title, 'aria-pressed': String(on), onclick: fn }, ic ? icon(ic, 14) : null, text ? h('span', null, text) : null);
/** One set of a toolbar's tools (view, lines shown, toggles, navigation); sets are split by a hairline. */
const set = (...kids: (HTMLElement | null)[]) => h('div', { class: 'rr-toolbar__set' }, ...kids);

const FOCUS = {
  all: ['All lines', 'Show added and removed lines', undefined],
  additions: ['New code', 'Hide removed lines', '+'],
  deletions: ['Old code', 'Hide added lines', '-'],
} as const;
/** Which lines a diff shows, as one menu: all of them, or only the new or only the old code. */
const focusMenu = (app: ReviewApp) =>
  h(
    'button',
    {
      class: 'rr-btn rr-btn--small rr-btn--ghost rr-toolbar__menu',
      'aria-haspopup': 'menu',
      title: 'Lines shown: ' + FOCUS[app.prefs.focus][1].toLowerCase(),
      onclick: (e: MouseEvent) =>
        popMenu(e.currentTarget as HTMLElement, (close) => [
          menuLabel('Lines shown'),
          ...(['all', 'additions', 'deletions'] as const).map((f) => menuItem(FOCUS[f][0] + ' · ' + FOCUS[f][1].toLowerCase(), () => { close(); app.setPref('focus', f); }, { checked: app.prefs.focus === f, hint: FOCUS[f][2] })),
        ]),
    },
    FOCUS[app.prefs.focus][0],
    icon('chevronDown', 12),
  );

/** How diffs are drawn (prefs: every code panel follows them). A code panel's toolbar has them; the walkthrough's
 *  fit rule decides them per slide instead. */
export function displayTools(app: ReviewApp, mode: 'diff' | 'file'): HTMLElement[] {
  const p = app.prefs;
  const sets = [
    mode === 'diff'
      ? seg([
          { label: 'Split', title: 'Side-by-side diff', on: p.diffStyle === 'split', onclick: () => app.setPref('diffStyle', 'split') },
          { label: 'Unified', title: 'Single-column diff', on: p.diffStyle === 'unified', onclick: () => app.setPref('diffStyle', 'unified') },
        ])
      : null,
    mode === 'diff' ? focusMenu(app) : null,
    set(
    mode === 'diff' ? tog(null, 'Ignore whitespace-only changes', p.ignoreWhitespace, () => app.setPref('ignoreWhitespace', !p.ignoreWhitespace), 'ws') : null,
    tog('wrap', 'Wrap long lines instead of scrolling sideways', p.wrap, () => app.setPref('wrap', !p.wrap)),
    mode === 'diff' ? tog('thread', 'Show comment threads inside the diff, under the lines they are on', p.inlineThreads, () => app.setPref('inlineThreads', !p.inlineThreads)) : null,
    ),
  ];
  return sets.filter((x) => x !== null).map((x) => (x.classList.contains('rr-toolbar__set') ? x : set(x)));
}

/** How a fit rule draws a file: its view and whether its lines wrap. */
export type Fit = { diffStyle: 'split' | 'unified'; wrap: boolean };

/** Optional code-panel layout and navigation controls, supplied by its host. */
export type CodePanelOptions = {
  /** Keep navigation and highlights, without selection actions or review state controls. */
  readOnly?: boolean;
  /** A reader used the file band's controls to browse away from its reveal. */
  onBrowse?: () => void;
  /** Pixels of scroll room at the foot (default 16). */
  padBottom?: number;
  /** What covers the pane's foot (a phone's slide card): its height, and a way to hear that it changed. Lines land
   *  centred above it, and land again once it changes. */
  cover?: { px: () => number; onChange: (fn: () => void) => () => void };
  /** Show the file scrubber and file-position menus in diff headers. */
  rail?: boolean;
  /** How to draw a reveal's lines, from the change blocks they touch and the pane's width (the walkthrough's rule); the
   *  user's Split/Unified and Wrap otherwise. Its blocks stay in full colour, the file's other changes take
   *  --_unlit-change (diffs.css). */
  fit?: (touched: ChangeBlock[], width: number) => Fit;
  /** Revealed lines and the change blocks they touch land centred in the code (default: the lines, 30% down); code
   *  that fits is centred whole (placement.ts). */
  centre?: boolean;
  /** Every line of the file, unchanged ones unfolded (default: the diff's hunks, the rest folded). */
  whole?: boolean;
  /** `fit` worked out ahead for the first reveal (litFor, then fit): the panel is built drawn that way. */
  planned?: { fitted: Fit; touched: ChangeBlock[] };
};

const fitKeyOf = (t: CodeTarget) => `${t.path}@${t.side}#${t.start}-${t.end ?? t.start}`;

/** What a reveal lights: the change blocks its lines touch, whole. */
export function litFor(diff: FileDiffMetadata, rev: 'base' | 'head', start: number, end: number) {
  return touchedBlocks(changeBlocks(diff), sideOf(rev), start, end);
}

/** A reveal's blocks back in full colour where a surface fades a file's changes (CODE_CSS, --_unlit-change). Pierre marks
 *  each row and number with its line and type. */
function litCSS(touched: ChangeBlock[]) {
  const rows = (type: string, r: [number, number] | null) => (r ? Array.from({ length: r[1] - r[0] + 1 }, (_, i) => `[data-line-type="change-${type}"]:is([data-line="${r[0] + i}"],[data-column-number="${r[0] + i}"])`) : []);
  const lit = touched.flatMap((b) => [...rows('deletion', b.del), ...rows('addition', b.add)]);
  return lit.length ? `:is(${lit.join()}){opacity:1}` : '';
}

class CodePanel implements PanelInstance {
  element: HTMLElement;
  private toolbar: HTMLElement;
  private scroller: HTMLElement;
  private empty: HTMLElement;
  private cv: CodeView<Meta>;
  private mode: 'diff' | 'file' = 'diff';
  /** Diff mode: the files shown, in order, with their parsed diff (null: nothing to show) and collapsed state. */
  private files = new Map<string, { file: ChangedFile; diff: FileDiffMetadata | null; collapsed: boolean }>();
  private fileView?: { path: string; side: 'base' | 'head'; rev?: string; text?: string };
  private ready: Promise<void> = Promise.resolve();
  private closeContextMenu?: () => void;
  private drawWaiters = new Set<() => void>();
  private loadToken = 0;
  private rangeKey = '';
  private version = 0;
  private versions = new Map<string, { sig: string; v: number }>();
  private lastPointer = { x: 0, y: 0 };
  private offs: (() => void)[] = [];
  private isPrimary: boolean;
  /** Single-file panel (opened via "open in new panel"): shows only this path as diff, before or after. */
  private pin?: string;
  private optionsKey?: string;
  private optionsInit = false;
  /** The walkthrough's code pane: revealed lines stay highlighted, and it never moves the workbench's active file. */
  private embedded: boolean;
  private readOnly: boolean;
  private onBrowse?: () => void;
  private padBottom?: number;
  /** Centred code: blank room above and below it, so its focus can reach the pane's middle near a file's ends. */
  private room = { above: 0, below: 0 };
  private cover?: CodePanelOptions['cover'];
  private withRail: boolean;
  /** The cover's height when lines last landed (revealMachine's settle compares). */
  private landedAt = 0;
  /** Embedded: the walkthrough's name for this chunk, first in the toolbar (its own path label is left out). */
  private head?: HTMLElement;
  /** Reveals (src/review/reveal.machine.ts): a new one cancels the last one's wait, unfold and glow. */
  private revealer: Actor<typeof revealMachine>;
  /** A segment per file down the right edge (drag it to scrub) and where the view is on it. */
  private rail?: { el: HTMLElement; thumb: HTMLElement; sig: string };
  private fit?: CodePanelOptions['fit'];
  private centre: boolean;
  private whole: boolean;
  /** The last reveal's fit (over the prefs), the change blocks its lines touch and their CSS. */
  private fitted?: Fit;
  private touched: ChangeBlock[] = [];
  private litCSS = '';
  /** The lines it was last fitted to (or planned for): a reveal of the same lines lands again without refitting. */
  private fitKey = '';
  /** The next frame (CodeView draws on one). */
  private frame = () => new Promise((r) => requestAnimationFrame(r));

  constructor(private app: ReviewApp, private panelId: string, params: Record<string, unknown> & CodePanelOptions) {
    this.onBrowse = params.onBrowse;
    this.isPrimary = panelId === 'code';
    this.pin = (params.pin as string) || undefined;
    this.embedded = !!params.embedded;
    this.readOnly = !!params.readOnly;
    this.padBottom = params.padBottom;
    this.cover = params.cover;
    this.withRail = !!params.rail;
    this.head = params.head as HTMLElement | undefined;
    this.fit = params.fit;
    this.centre = !!params.centre;
    this.whole = !!params.whole;
    // a plan made ahead (the walkthrough's): built drawn the right way, no second render once it lands
    if (params.planned) {
      this.fitKey = fitKeyOf(params as unknown as CodeTarget);
      this.fitted = params.planned.fitted;
      this.touched = params.planned.touched;
      this.litCSS = litCSS(this.touched);
    }
    this.toolbar = h('div', { class: 'rr-toolbar' });
    this.empty = h('div', { class: 'rr-empty', hidden: true });
    this.scroller = h('div', { class: 'rr-scroll rr-code-scroll', tabindex: '0' });
    this.element = h('div', { class: this.embedded ? 'rr-code-panel' : 'rr-code-panel rr-code-panel--review' }, this.toolbar, this.empty, this.scroller);
    if (this.fitted) this.element.dataset.diffStyle = this.fitted.diffStyle; // the fitted view, for its host (tests read it)
    this.scroller.addEventListener('pointerup', (e) => (this.lastPointer = { x: e.clientX, y: e.clientY }), true);
    if (!this.embedded) this.scroller.addEventListener('contextmenu', (e) => this.onContextMenu(e));
    this.cv = new CodeView<Meta>(this.options());
    this.cv.setup(this.scroller);
    this.revealer = createActor(
      revealMachine.provide({
        actors: { prepare: fromPromise(({ input, signal }) => this.prepare(input, signal)), unfold: fromPromise(({ input, signal }) => this.unfoldAround(input, signal, this.frame)), settle: fromPromise(({ signal }) => this.settle(signal)) },
        actions: {
          land: ({ context }) => this.land(context.target!),
          recentre: ({ context }) => this.land(context.target!, matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'),
          // restart the pulse: it runs while --rr-pulse names it. The walkthrough's pane doesn't pulse: it snaps to the
          // lines and keeps them highlighted
          glow: ({ context }) => {
            if (this.embedded || context.target?.scrollOnly) return;
            this.scroller.style.removeProperty('--rr-pulse');
            requestAnimationFrame(() => this.revealer.getSnapshot().matches('glowing') && this.scroller.style.setProperty('--rr-pulse', 'rr-pulse'));
          },
          unglow: () => this.scroller.style.removeProperty('--rr-pulse'),
          clear: () => !this.embedded && this.cv.clearSelectedLines({ notify: false }),
          landed: () => this.app.bus.emit('code-landed', { panel: this.panelId }),
        },
      }),
    ).start();
    // read the position once CodeView's frame has settled it (mid-jump it rebases its paged scroll)
    this.scroller.addEventListener('scroll', () => requestAnimationFrame(() => { this.trackActive(); this.paintRail(); }), { passive: true });
    if (this.withRail) this.mountRail();

    this.offs.push(
      app.bus.on('files', () => this.rebuild()),
      app.bus.on('prefs', () => this.refreshOptions(true)),
      app.bus.on('theme', () => this.cv.setOptions(this.options())),
      app.bus.on('state', () => { this.refreshItems(); if (this.embedded) this.renderToolbar(); }), // the walkthrough's toolbar holds Viewed
      app.bus.on('reveal-code', (t) => {
        if ((t.panel ?? 'code') === this.panelId) this.reveal(t);
      }),
      app.bus.on('selection', (sel) => {
        // Esc / clearing the selection also clears the highlighted line range; the walkthrough's highlight is its own
        if (!sel && !this.embedded) this.cv.clearSelectedLines({ notify: false });
      }),
    );
    this.element.addEventListener('rr-code-cmd', (e) => {
      const c = (e as CustomEvent).detail;
      if (c === 'next') this.jumpChange(1);
      else if (c === 'prev') this.jumpChange(-1);
      else if (c === 'nextFile') this.jumpFile(1);
      else if (c === 'prevFile') this.jumpFile(-1);
    });
    void this.rebuild();
    if (this.pin && (params.view === 'base' || params.view === 'head')) {
      const path = this.pin, side = params.view;
      const at = params as unknown as CodeTarget;
      queueMicrotask(() => at.start ? this.reveal({ ...at, path, side, view: 'file', panel: this.panelId }) : this.openFile(path, side));
    }
    else if (params.path) queueMicrotask(() => this.reveal({ ...(params as unknown as CodeTarget), panel: this.panelId }));
  }

  // ------------------------------------------------------------ toolbar
  private renderToolbar() {
    const band = !!(this.embedded && this.pin);
    this.toolbar.classList.toggle('rr-file__head', band);
    const left: (HTMLElement | null)[] = [];
    let right: (HTMLElement | null)[] = this.embedded ? [] : [...displayTools(this.app, this.mode), ...(this.mode === 'diff' ? [this.changeNav()] : [])];
    if (this.pin) {
      const f = this.app.files.find((x) => x.path === this.pin);
      const view = this.mode === 'diff' ? 'diff' : this.fileView?.rev ? undefined : this.fileView?.side;
      if (band) {
        const b = this.walkthroughBand(this.pin, view);
        left.push(...b.left);
        right = b.right;
      } else left.push(h('span', { class: 'rr-toolbar__path', title: this.pin }, this.pin.split('/').pop()), this.viewSeg(f, view));
      setPanelTitle(this.app, this.panelId, panelTitle(this.pin, view ?? 'head'));
    } else if (this.mode === 'file' && this.fileView) {
      const fv = this.fileView;
      left.push(
        h('button', { class: 'rr-tool rr-tool--back', title: 'Back to diff', onclick: () => this.setMode('diff') }, icon('chevron', 14), h('span', null, 'Diff')),
        h('span', { class: 'rr-toolbar__path', title: fv.path }, fv.path),
        seg([
          { label: 'base', title: 'Original file', on: !fv.rev && fv.side === 'base', onclick: () => this.openFile(fv.path, 'base') },
          { label: 'head', title: 'Updated file', on: !fv.rev && fv.side === 'head', onclick: () => this.openFile(fv.path, 'head') },
        ]),
        fv.rev ? h('span', { class: 'rr-pill' }, '@' + fv.rev.slice(0, 7)) : null,
      );
    } else left.push(...(this.embedded ? [this.head ?? null] : this.summary()));
    // a file band carries its own spacer (fileTrail); other toolbars put their tools after one
    this.toolbar.replaceChildren(
      h('div', { class: 'rr-toolbar__group' }, ...left),
      ...(band ? right.filter((x): x is HTMLElement => !!x) : [h('div', { class: 'rr-toolbar__spacer' }), h('div', { class: 'rr-toolbar__group' }, ...right)]),
    );
  }

  /** The workbench diff's summary: its files and line counts, and the commit when one is picked. */
  private summary() {
    const vis = this.app.visibleFiles();
    return [
      h('span', { class: 'rr-toolbar__title', title: vis.length === this.app.files.length ? 'Changed files' : `${vis.length} shown, ${this.app.files.length - vis.length} hidden by the Files filters` }, plural(vis.length, 'file')),
      diffstat(vis),
      this.app.range && this.app.range.key !== 'all' ? h('span', { class: 'rr-pill rr-pill--accent', title: 'Showing one commit: ' + this.app.range.label + '. Pick “All changes” in Files to see the whole PR.' }, this.app.range.label.split(' · ')[0]) : null,
    ];
  }

  /** Previous / next change, across files. */
  private changeNav() {
    return h('div', { class: 'rr-toolbar__set rr-change-nav' },
      h('button', { class: 'rr-tool', title: 'Previous change', 'aria-label': 'Previous change', onclick: () => this.jumpChange(-1) }, icon('arrowUp', 14)),
      h('button', { class: 'rr-tool', title: 'Next change', 'aria-label': 'Next change', onclick: () => this.jumpChange(1) }, icon('arrowDown', 14)),
    );
  }

  /** What identifies a file in its band (the code panel's file header, the walkthrough's code row): its status as a
   *  word when not just modified, then its path, the folder muted and the name bold. */
  private fileLead(f: ChangedFile, path: Record<string, unknown>) {
    const dir = f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/') + 1) : '';
    return [
      STATUS_WORD[f.status] ? h('span', { class: `rr-status rr-status--word rr-status--${f.status}`, title: { added: 'Added in this PR', deleted: 'Deleted in this PR', renamed: 'Renamed from ' + (f.prevPath ?? '') }[f.status as 'added'] }, STATUS_WORD[f.status]) : null,
      h(
        'button',
        { class: 'rr-file__path', ...path },
        f.prevPath && f.prevPath !== f.path ? h('span', { class: 'rr-muted' }, f.prevPath + ' \u2192 ') : null,
        h('span', { class: 'rr-muted' }, dir),
        h('strong', null, f.path.slice(dir.length)),
      ),
    ];
  }

  /** A file band's right side: open threads, its size, a link to it (`link`), Viewed. */
  private fileTrail(f: ChangedFile, cb: HTMLElement, extra: HTMLElement | null, viewedTitle: string, link = true) {
    const threads = openCodeThreadsOn(this.app.services.threads.threads(), f.path);
    return [
      h('span', { class: 'rr-toolbar__spacer' }),
      ...threadCounts(threads, (t) => this.app.bus.emit('open-thread', { id: t.id, file: threads.length > 1 ? f.path : undefined })),
      diffstat([f]),
      link ? h('button', { class: 'rr-icon-btn', title: 'Copy file link', 'aria-label': 'Copy link to file', onclick: () => { void copyText(formatRef({ type: 'code', path: f.path, rev: 'head' })); this.app.toast(`Link to ${f.path.split('/').pop()} copied \u2014 paste it into any comment`); } }, icon('link', 14)) : null,
      extra,
      h('label', { class: 'rr-viewed', title: viewedTitle }, cb, 'Viewed'),
    ];
  }

  /** The walkthrough's code has no file headers: its toolbar is the file's band, built from the same pieces, with the
   *  Diff / Before / After switch after the path. Stacked chunks keep their name, which shows only that one. Marking
   *  it viewed leaves it open (the workbench folds it). */
  private walkthroughBand(path: string, view: string | undefined) {
    const f = this.app.files.find((x) => x.path === path);
    const trail = () => {
      if (!f) return [];
      if (this.readOnly) return [h('span', { class: 'rr-toolbar__spacer' }), diffstat([f]), view === 'diff' ? this.tourViewSeg() : null];
      const cb = h('input', { type: 'checkbox', checked: this.app.state.viewed[path] !== undefined, 'aria-label': 'Mark file as viewed' });
      cb.addEventListener('change', () => this.app.setViewed(path, cb.checked));
      return this.fileTrail(f, cb, view === 'diff' ? this.tourViewSeg() : null, 'Mark this file as viewed', false);
    };
    const lead = f ? this.fileLead(f, { title: 'Open whole file', onclick: () => this.browseView(view, defaultSide(f)) }) : [h('span', { class: 'rr-file__path' }, path)];
    return {
      left: [...lead, this.head ?? null, this.viewSeg(f, view)],
      // quiet: the slide decides how the diff is drawn unless the reader picks a view; no link (the slide's ref is one)
      right: trail(),
    };
  }

  /** The walkthrough's Auto / Split / Unified: one pref for every slide (Auto: the slide's fit rule decides). */
  private tourViewSeg() {
    const v = this.app.prefs.tourView;
    return seg([
      { label: 'Auto', title: 'Automatic diff layout', on: v === 'auto', onclick: () => this.app.setPref('tourView', 'auto') },
      { label: 'Split', title: 'Side-by-side diff', on: v === 'split', onclick: () => this.app.setPref('tourView', 'split') },
      { label: 'Unified', title: 'Single-column diff', on: v === 'unified', onclick: () => this.app.setPref('tourView', 'unified') },
    ], { class: 'rr-seg rr-tour__view' });
  }

  private browseView(current: string | undefined, view: 'diff' | 'base' | 'head') {
    if (this.onBrowse && current === view) return;
    this.onBrowse?.();
    if (view === 'diff') this.setMode('diff');
    else void this.openFile(this.pin!, view);
  }

  private viewSeg(f: ChangedFile | undefined, view: string | undefined) {
    return seg(
      [
        { label: 'Diff', title: 'File diff', on: view === 'diff', disabled: !f, onclick: () => this.browseView(view, 'diff') },
        { label: 'Before', title: 'Original file', on: view === 'base', disabled: f?.status === 'added', onclick: () => this.browseView(view, 'base') },
        { label: 'After', title: 'Updated file', on: view === 'head', disabled: f?.status === 'deleted', onclick: () => this.browseView(view, 'head') },
      ],
      { 'aria-label': 'View' },
    );
  }

  private setMode(m: 'diff' | 'file') {
    this.mode = m;
    if (m === 'diff') {
      this.fileView = undefined;
      this.cv.setOptions(this.options());
      void this.rebuild();
    }
  }

  private showEmpty(text = '') {
    this.empty.textContent = text;
    this.empty.hidden = !text;
  }

  // ------------------------------------------------------------ diff
  private rebuild(): Promise<void> {
    if (this.mode !== 'diff') return Promise.resolve(this.renderToolbar());
    const token = ++this.loadToken;
    const files = this.pin ? this.app.files.filter((f) => f.path === this.pin) : this.app.visibleFiles();
    const r = this.app.range;
    this.renderToolbar();
    this.showEmpty(files.length ? '' : this.app.files.length ? 'All files are hidden by the current filters.' : 'No changes in this range.');
    // a new range: drop the old one's lines rather than leave them clickable while the new one loads
    const key = `${r.base}..${r.head}`;
    if (key !== this.rangeKey) {
      this.rangeKey = key;
      this.files = new Map();
      this.cv.setItems([]);
    }
    return (this.ready = (async () => {
      const diffs = await loadDiffs(this.app, files);
      if (token !== this.loadToken) return;
      this.files = new Map(files.map((f, i) => [f.path, { file: f, diff: diffs[i], collapsed: this.app.state.viewed[f.path] !== undefined }]));
      this.refreshItems();
    })());
  }

  /** Hand CodeView the current items; it re-renders only those whose version changed (threads, header, collapse). */
  private refreshItems() {
    const items: CodeViewItem<Meta>[] = [];
    const fv = this.fileView;
    if (this.mode === 'file') {
      if (fv?.text !== undefined) items.push({ id: fv.path, type: 'file', file: { name: fv.path, contents: fv.text }, annotations: this.fileAnnotations(fv.path, fv.side), version: this.versionOf(fv.path) });
    } else {
      for (const [path, f] of this.files) items.push({ id: path, type: 'diff', fileDiff: f.diff ?? NO_DIFF(path), annotations: this.annotations(path), collapsed: f.collapsed, version: this.versionOf(path, f.collapsed) });
    }
    this.cv.setItems(items);
  }

  /** A new version only when what the item draws changed, so a state update elsewhere doesn't repaint every diff. */
  private versionOf(path: string, ...extra: unknown[]) {
    const s = this.readOnly ? null : this.app.services.threads;
    const threads = s ? codeThreadsOn(s.threads(), path).map((t) => [t, s.hasReply(t)]) : [];
    const sig = JSON.stringify([this.loadToken, this.mode, this.app.prefs, this.app.state.viewed[path], threads, ...extra]);
    const was = this.versions.get(path);
    if (was?.sig === sig) return was.v;
    this.versions.set(path, { sig, v: ++this.version });
    return this.version;
  }

  private fileHeader(path: string) {
    const app = this.app;
    const entry = this.files.get(path);
    if (!entry) return undefined;
    const f = entry.file;
    const viewed = app.state.viewed[f.path] !== undefined;
    // With a scrubber, the header names its position ("2 / 5") and its path opens the file list.
    const list = this.withRail;
    const cb = h('input', { type: 'checkbox', checked: viewed, 'aria-label': 'Mark file as viewed' });
    cb.addEventListener('change', () => {
      this.toggleCollapse(f.path, cb.checked);
      app.setViewed(f.path, cb.checked);
    });
    return h(
      'header',
      {
        class: 'rr-file__head' + (entry.collapsed ? ' is-collapsed' : ''),
        // double-click the bar (not its buttons) to open this file big
        ondblclick: (e: MouseEvent) => !(e.target as Element).closest('button, input, a') && !this.pin && openCentered(app, { type: 'file', path: f.path, rev: 'head' }),
      },
      h('button', { class: 'rr-icon-btn rr-file__chev', 'aria-label': 'Collapse file', title: 'Toggle file', onclick: () => this.toggleCollapse(f.path) }, icon('chevronDown', 14)),
      ...this.fileLead(f, list
        ? { title: 'Jump to file', 'aria-haspopup': 'menu', onclick: (e: Event) => this.fileList(e.currentTarget as HTMLElement, f.path) }
        : { title: 'Open whole file', onclick: () => this.openFile(f.path, defaultSide(f)) }),
      list ? h('button', { class: 'rr-file__pos', title: 'Jump to file', 'aria-haspopup': 'menu', onclick: (e: Event) => this.fileList(e.currentTarget as HTMLElement, f.path) }, `${[...this.files.keys()].indexOf(f.path) + 1} / ${this.files.size}`, icon('chevronDown', 12)) : null,
      entry.diff ? null : h('span', { class: 'rr-pill' }, f.binary ? 'Binary file' : 'Could not load file contents'),
      // what identifies the file on the left; its threads, size and actions on the right
      ...this.fileTrail(f, cb, this.pin ? null : popoutButton(app, f, this.panelId, this.scroller, () => this.popoutPosition(f.path)), 'Mark as viewed: collapses the file and counts toward your progress'),
    );
  }

  /** The top visible row beneath the file header, with the new side preferred when both columns share it. */
  private popoutPosition(path: string) {
    const item = this.cv.getRenderedItems().find((it) => it.id === path);
    const root = item?.element?.shadowRoot;
    const diff = this.files.get(path)?.diff;
    if (!root || !diff || item?.type !== 'diff' || item.item.collapsed) return;
    const viewport = this.scroller.getBoundingClientRect();
    const header = item.element?.querySelector('.rr-file__head')?.getBoundingClientRect();
    const top = Math.max(viewport.top, header?.bottom ?? 0);
    let first: { line: number; side: Side; top: number } | undefined;
    for (const el of root.querySelectorAll('[data-line][data-line-type]')) {
      const row = el.getBoundingClientRect();
      if (!row.height || row.bottom <= top || row.top >= viewport.bottom) continue;
      const side = el.getAttribute('data-line-type') === 'change-deletion' || el.closest('[data-deletions]') ? 'deletions' : 'additions';
      if (!first || row.top < first.top || (row.top === first.top && side === 'additions')) first = { line: Number(el.getAttribute('data-line')), side, top: row.top };
    }
    if (!first?.line) return;
    const { line, side } = first;
    return (view: PopoutView): CodeTarget => {
      const targetSide = view === 'diff' ? side : sideOf(view);
      const start = targetSide === side ? line : counterpartLine(changeBlocks(diff), side, line);
      return { path, side: revOf(targetSide), start, scrollOnly: true };
    };
  }

  private toggleCollapse(path: string, force?: boolean) {
    const f = this.files.get(path);
    if (!f) return;
    f.collapsed = force ?? !f.collapsed;
    this.refreshItems();
  }

  private options(): CodeViewOptions<Meta, undefined> {
    const p = this.app.prefs;
    const fv = this.fileView;
    const focusCSS =
      this.mode === 'file' ? '' : p.focus === 'additions'
        ? `[data-line-type="change-deletion"]{display:none!important}`
        : p.focus === 'deletions'
          ? `[data-line-type="change-addition"]{display:none!important}`
          : '';
    // a whole file has no sides of its own: its lines are the base or head side of the diff
    const side = (r: SelectedLineRange): SelectedLineRange => (fv ? { ...r, side: sideOf(fv.side) } : r);
    return {
      theme: { dark: 'pierre-dark', light: 'pierre-light' },
      themeType: this.app.resolvedTheme(),
      diffStyle: this.fitted?.diffStyle ?? p.diffStyle,
      overflow: (this.fitted?.wrap ?? p.wrap) ? 'wrap' : 'scroll',
      lineDiffType: p.lineDiff,
      diffIndicators: 'none', // no bar at a changed line's number: its wash says it
      hunkSeparators: 'line-info',
      expandUnchanged: this.whole,
      expansionLineCount: 20,
      stickyHeaders: true,
      disableFileHeader: this.mode === 'file' || this.embedded, // the walkthrough names the file in its toolbar
      // diffs.css sets no gap around hunks or files (--diffs-gap-block): its layout counts none either, or its line
      // positions (scrolls, the walkthrough's centring) run 8px a fold and a file low
      itemMetrics: { diffHeaderHeight: HEADER_HEIGHT, spacing: 0 },
      // Extra scroll room lets the last lines rise above a covering element.
      // CodeView items still use the full width and meet without a gap.
      layout: { paddingTop: this.room.above, paddingBottom: (this.padBottom ?? 16) + this.room.below, gap: 0 },
      lineHoverHighlight: 'number',
      enableLineSelection: true,
      enableGutterUtility: !this.readOnly && !fv?.rev,
      unsafeCSS: CODE_CSS + PULSE_CSS + focusCSS + this.litCSS,
      renderCustomHeader: (_: unknown, ctx: Ctx) => this.fileHeader(ctx.item.id),
      // Item callbacks run inside CodeView's render; its scroll and selection managers flush afterwards.
      onPostRender: (_node, instance, phase) => {
        if (phase === 'unmount') return;
        // a diff from the patch knows only its hunks, so its folds can't say how many lines they hide ("more unchanged
        // context may be available"): load the whole file once it is drawn, and they count them (a no-op once loaded)
        if ('prepareForEditing' in instance && !this.embedded) instance.prepareForEditing().catch(() => {});
        if (this.drawWaiters.size) queueMicrotask(() => this.drawWaiters.forEach((check) => check()));
      },
      renderAnnotation: (a: { metadata: Meta }) => {
        const t = this.app.services.threads.thread(a.metadata.threadId);
        return t ? (inlineByApp.get(this.app) ?? inlineThread)(this.app, t) : undefined;
      },
      onLineSelected: (r: SelectedLineRange | null, ctx: Ctx) => !this.readOnly && !fv?.rev && (r ? this.onSelect(ctx.item.id, side(r)) : this.onDeselect(ctx.item.id)),
      onGutterUtilityClick: (r: SelectedLineRange, ctx: Ctx) => !this.readOnly && !fv?.rev && this.onGutter(ctx.item.id, side(r)),
      loadDiffFiles: loadDiffContext,
    };
  }

  private annotations(path: string): DiffLineAnnotation<Meta>[] {
    if (this.readOnly || !this.app.prefs.inlineThreads) return [];
    return codeThreadsOn(this.app.services.threads.threads(), path)
      .filter(onLine)
      .map((t) => {
        const a = t.anchor;
        const across = a.rev === 'base' ? this.pairedNewLine(path, a.end) : undefined;
        return across ? { side: 'additions', lineNumber: across, metadata: { threadId: t.id } } : ({ side: sideOf(a.rev), lineNumber: a.end, metadata: { threadId: t.id } });
      });
  }

  /** Split view: the new line drawn across from an old line, so threads on either side share one row's annotation instead of two half-width ones. */
  private pairedNewLine(path: string, oldLine: number): number | undefined {
    const d = this.files.get(path)?.diff;
    if (!d || (this.fitted?.diffStyle ?? this.app.prefs.diffStyle) !== 'split') return;
    for (const hunk of d.hunks)
      for (const c of hunk.hunkContent) {
        const i = oldLine - 1 - c.deletionLineIndex;
        if (c.type === 'change' && i >= 0 && i < c.deletions) return i < c.additions ? c.additionLineIndex + i + 1 : undefined;
      }
  }

  private refreshOptions(structural: boolean) {
    this.renderToolbar();
    const p = this.app.prefs;
    const key = `${p.ignoreWhitespace}|${p.lineDiff}|${p.hideTests}|${p.hiddenTypes.join()}`;
    this.cv.setOptions(this.options());
    if (structural && key !== this.optionsKey) {
      this.optionsKey = key;
      if (this.optionsInit) return void this.rebuild();
      this.optionsInit = true;
    }
    this.refreshItems();
  }

  // ------------------------------------------------------------ full file view
  private fileAnnotations(path: string, side: 'base' | 'head') {
    if (this.readOnly) return [];
    return codeThreadsOn(this.app.services.threads.threads(), path)
      .filter((t) => t.anchor.rev === side && onLine(t))
      .map((t) => ({ lineNumber: t.anchor.end, metadata: { threadId: t.id } }));
  }

  /** The whole file at a side or sha; true once it is on screen (false: gone, or another view replaced it). */
  async openFile(path: string, side: 'base' | 'head', rev?: string) {
    this.mode = 'file';
    this.loadToken++;
    const fv = (this.fileView = { path, side, rev } as NonNullable<CodePanel['fileView']>);
    this.renderToolbar();
    this.showEmpty();
    this.cv.setOptions(this.options());
    this.cv.setItems([]);
    const sourcePath = !rev && side === 'base' ? this.app.files.find((f) => f.path === path)?.prevPath ?? path : path;
    const text = await this.app.services.code.read(sourcePath, rev ?? this.app.services.code.revFor(side));
    if (this.fileView !== fv) return false;
    if (text === null) return (this.showEmpty(`${path} does not exist at ${rev ?? side}.`), false);
    fv.text = text;
    this.refreshItems();
    return true;
  }

  // ------------------------------------------------------------ navigation
  reveal(target: CodeTarget) {
    this.revealer.send({ type: 'reveal', target });
  }

  /** Resolves once the newest rebuild is done, including any started while waiting. */
  private async settled() {
    let r;
    do await (r = this.ready);
    while (r !== this.ready);
  }

  /** revealMachine's `prepare`: the panel ready for `t` (its file shown and mounted); 'lines' when there are lines to
   *  highlight. `signal`: a newer reveal took over, leave the view alone. */
  private async prepare(t: CodeTarget, signal: AbortSignal): Promise<Prepared> {
    this.app.showPanel(this.panelId);
    if (t.view === 'file' || t.rev || !this.app.files.some((f) => f.path === t.path)) return (await this.openFile(t.path, t.side, t.rev)) && t.start && !signal.aborted ? 'lines' : 'nothing';
    if (this.mode !== 'diff') this.setMode('diff');
    if (!this.pin && !this.app.visibleFiles().some((f) => f.path === t.path)) {
      // hidden by a filter: lift the filter so the link works
      if (this.app.prefs.hideTests) this.app.setPref('hideTests', false);
      if (this.app.prefs.hiddenTypes.length) this.app.setPref('hiddenTypes', []);
    }
    await this.settled(); // lifting a filter or leaving the file view starts a rebuild
    const f = this.files.get(t.path);
    if (signal.aborted || !f) return 'nothing';
    if (f.collapsed) this.toggleCollapse(t.path, false);
    // other lines (a glide) fit here; the lines it was planned or fitted for are drawn already
    if (this.fit && f.diff && t.start && fitKeyOf(t) !== this.fitKey) this.fitTo(f.diff, t);
    // a whole file from the patch knows only its hunks: load the rest before its lines land, or they land on the hunks
    if (this.whole && f.diff?.isPartial) {
      await this.draw(t.path, signal);
      if (!signal.aborted) await this.loadPartial(t.path).then(this.frame).then(this.frame);
    }
    if (!this.embedded) {
      this.app.activeFile = t.path;
      this.app.bus.emit('active-file', t.path);
    }
    if (t.start) return 'lines';
    this.cv.scrollTo({ type: 'item', id: t.path, align: 'start' });
    return 'nothing';
  }

  /** A file the patch gave only hunks of: load the rest (CodeView then draws it in full on its next frame). */
  private async loadPartial(path: string) {
    const it = this.cv.getRenderedItems().find((x) => x.id === path);
    if (it?.type === 'diff' && this.files.get(path)?.diff?.isPartial) await it.instance.prepareForEditing().catch(() => {});
  }

  /** Draw the file the way `fit` says for the change blocks the target touches, and light those blocks. */
  private fitTo(diff: FileDiffMetadata, t: CodeTarget) {
    this.touched = litFor(diff, t.side, t.start!, t.end ?? t.start!);
    this.fitKey = fitKeyOf(t);
    this.fitted = this.fit!(this.touched, this.scroller.clientWidth);
    this.element.dataset.diffStyle = this.fitted.diffStyle;
    this.litCSS = litCSS(this.touched);
    this.cv.setOptions(this.options());
  }

  /** revealMachine's `unfold`: lines the PR didn't touch sit in folded context; once the file is mounted, unfold around
   *  them. True: it did, and CodeView has applied it (land again). */
  private async unfoldAround(t: CodeTarget, signal: AbortSignal, frame: () => Promise<unknown>) {
    await this.draw(t.path, signal);
    if (signal.aborted) return false;
    const f = this.files.get(t.path);
    // centred code lands again once CodeView has drawn it (its first draw places lines by estimated heights, and a
    // partial diff loaded below changes them): true, as an unfold
    const again = async () => this.centre && !this.cover && (await frame(), await frame(), !signal.aborted);
    if (this.mode !== 'diff' || !f?.diff) return again();
    await frame();
    if (signal.aborted) return false; // before loading a partial diff for a reveal that is over
    // a file from the patch knows only its hunks: load it, then look again (revealLine refuses partial diffs)
    if (f.diff.isPartial) await this.loadPartial(t.path).then(frame);
    const it = this.cv.getRenderedItems().find((x) => x.id === t.path);
    if (signal.aborted) return false;
    if (it?.type !== 'diff' || !f.diff) return again();
    const side = sideOf(t.side);
    if (!unfold(it.instance, f.diff, side, t.start!, t.end ?? t.start!)) return again();
    // CodeView applies the unfold on its next frame
    await frame();
    await frame();
    return !signal.aborted;
  }

  /** Commit the queued scroll/selection, or wait for the highlighter's actual render. File mode does not unfold,
   *  but still must draw before `code-landed`; an empty virtualized view is not ready to measure. */
  private draw(path: string, signal: AbortSignal) {
    return new Promise<void>((done) => {
      const check = () => {
        const item = this.cv.getRenderedItems().find((it) => it.id === path);
        if (!signal.aborted && !item?.element?.shadowRoot?.querySelector('[data-line]')) return;
        this.drawWaiters.delete(check);
        signal.removeEventListener('abort', check);
        done();
      };
      this.drawWaiters.add(check);
      signal.addEventListener('abort', check, { once: true });
      this.cv.render(true);
      check();
    });
  }

  /** Highlight the target's lines and scroll them to 30% from the top (`centre`: placement.ts; a covering element:
   *  centred above it). */
  private land(t: CodeTarget, behavior: 'instant' | 'smooth' = 'instant') {
    const side = sideOf(t.side);
    if (t.scrollOnly) {
      this.cv.scrollTo({ type: 'line', id: t.path, lineNumber: t.start!, side, align: 'start', behavior });
      this.cv.render(true);
      return;
    }
    const lines = { start: t.start!, end: t.end ?? t.start! };
    const range = this.mode === 'file' ? lines : { ...lines, side, endSide: side };
    this.cv.setSelectedLines({ id: t.path, range }, { notify: false });
    this.landedAt = this.cover?.px() ?? 0;
    // centred: set directly, no scroll queued in CodeView that it could apply after this one
    if (this.centre && !this.cover) return this.centreOn(t.path, lines, side);
    // Centre in the uncovered code, or 8px from the top when the lines do not fit there.
    const offset = this.cover ? this.centredAbove(t.path, lines, side, this.cover.px()) : this.scroller.clientHeight * 0.3;
    this.cv.scrollTo({ type: 'range', id: t.path, range, align: 'start', offset, behavior });
    this.cv.render(true); // `instant` scrolls are queued by CodeView too; land only after they are applied.
  }

  /** Centre the code (placement.ts) by CodeView's own layout: its height, its scroll (CodeView pages a long scroll)
   *  and its padding (the blank room near a file's ends). */
  private centreOn(path: string, lines: { start: number; end: number }, side: Side) {
    const p = place(this.scroller.clientHeight, this.cv.getScrollHeight(), this.focusSpans(path, lines, side));
    if (p.above !== this.room.above || p.below !== this.room.below) {
      this.room = { above: p.above, below: p.below };
      this.cv.setOptions(this.options());
    }
    if (p.scroll !== null) this.cv.scrollTo({ type: 'position', position: p.scroll });
    this.cv.render(true);
  }

  /** What a slide is about, top and bottom in the code (px from its first line), from CodeView's own layout (measured
   *  rows where drawn, its estimate elsewhere): its lines and the change blocks they touch, then its lines alone. */
  private focusSpans(path: string, lines: { start: number; end: number }, side: Side): [number, number][] {
    type At = { top: number; height: number } | undefined;
    const it = this.cv.getRenderedItems().find((x) => x.id === path)?.instance as { getLinePosition(n: number, side?: Side): At } | undefined;
    const top = this.cv.getTopForItem(path), first = this.cv.getTopForItem(this.mode === 'file' ? path : [...this.files.keys()][0]);
    if (!it || top === undefined || first === undefined) return [];
    const base = top - first; // past the layout's padding
    const span = (ends: [number, Side][]): [number, number][] => {
      const at = ends.map(([n, s]) => (this.mode === 'file' ? it.getLinePosition(n) : it.getLinePosition(n, s))).filter((x): x is NonNullable<At> => !!x);
      return at.length ? [[base + Math.min(...at.map((x) => x.top)), base + Math.max(...at.map((x) => x.top + x.height))]] : [];
    };
    const own: [number, Side][] = [[lines.start, side], [lines.end, side]];
    const blocks = this.touched.flatMap((b): [number, Side][] => [...(b.del ? b.del.map((n): [number, Side] => [n, 'deletions']) : []), ...(b.add ? b.add.map((n): [number, Side] => [n, 'additions']) : [])]);
    return [...(blocks.length ? span([...own, ...blocks]) : []), ...span(own)];
  }

  /** The cover may still be sizing when lines land: true once it has changed from what they landed against (the
   *  cover says when: no polling), false if the reader scrolled meanwhile or the reveal is over (`signal`). */
  private settle(signal: AbortSignal) {
    const cover = this.cover;
    if (!cover) return Promise.resolve(false);
    const at = this.landedAt;
    return new Promise<boolean>((done) => {
      let top = -1;
      requestAnimationFrame(() => (top = this.cv.getScrollTop())); // where land() left the view, once CodeView has it
      const off = cover.onChange(() => {
        if (Math.abs(cover.px() - at) <= 4) return;
        off();
        done(top < 0 || Math.abs(this.cv.getScrollTop() - top) <= 2);
      });
      signal.addEventListener('abort', () => {
        off();
        done(false);
      }, { once: true });
    });
  }

  /** The offset from the top that centres these lines between the pane's top and the cover, `cover` px up from the
   *  viewport's foot (the pane may run on under it). */
  private centredAbove(path: string, lines: { start: number; end: number }, side: Side, cover: number) {
    const open = innerHeight - cover - this.scroller.getBoundingClientRect().top;
    type Lines = { getLinePosition(n: number, side?: Side): { top: number; height: number } | undefined };
    const it = this.cv.getRenderedItems().find((x) => x.id === path)?.instance as Lines | undefined;
    const [a, b] = [it?.getLinePosition(lines.start, side), it?.getLinePosition(lines.end, side)];
    // lines not rendered yet (off screen): Pierre's own estimate, 20px a line (wrapped lines run taller)
    const tall = a && b ? b.top + b.height - a.top : (lines.end - lines.start + 1) * 20;
    return Math.max(8, (open - tall) / 2);
  }

  /** The first line of every run of changed lines in the files on screen, top to bottom. */
  private changeStops() {
    return this.cv.getRenderedItems().flatMap((it) => {
      if (it.type !== 'diff' || it.item.collapsed) return [];
      const top = this.cv.getTopForItem(it.id) ?? 0;
      return it.item.fileDiff.hunks.flatMap((hunk) =>
        hunk.hunkContent.flatMap((c) => {
          if (c.type !== 'change') return [];
          const [lineNumber, side]: [number, Side] = c.additions ? [c.additionLineIndex + 1, 'additions'] : [c.deletionLineIndex + 1, 'deletions'];
          const pos = it.instance.getLinePosition(lineNumber, side);
          return pos ? [{ id: it.id, lineNumber, side, top: top + pos.top }] : [];
        }),
      );
    });
  }

  jumpChange(dir: 1 | -1) {
    const offset = this.scroller.clientHeight * 0.3;
    // where scrollTo puts a line: below the sticky file header, `offset` down
    const cur = this.cv.getScrollTop() + HEADER_HEIGHT + offset;
    const stops = this.changeStops();
    const next = dir > 0 ? stops.find((s) => s.top > cur + 2) : stops.filter((s) => s.top < cur - 6).pop();
    if (next) this.cv.scrollTo({ type: 'line', id: next.id, lineNumber: next.lineNumber, side: next.side, align: 'start', offset, behavior: 'smooth' });
    // past the files on screen (CodeView only mounts those near the viewport)
    else this.jumpFile(dir);
  }

  /** Index of the file at the top of the view (tops only grow down the list). */
  private fileAt(slack: number) {
    const top = this.cv.getScrollTop() + slack;
    return [...this.files.keys()].findLastIndex((id) => (this.cv.getTopForItem(id) ?? 0) <= top);
  }

  jumpFile(dir: 1 | -1) {
    const ids = [...this.files.keys()];
    const next = ids[Math.max(0, Math.min(ids.length - 1, this.fileAt(8) + dir))];
    if (next) this.reveal({ path: next, side: 'head' });
  }

  private trackActive() {
    if (this.mode !== 'diff' || !this.isPrimary) return;
    const path = [...this.files.keys()][Math.max(0, this.fileAt(40))];
    if (path && this.app.activeFile !== path) {
      this.app.activeFile = path;
      this.app.bus.emit('active-file', path);
    }
  }

  // ------------------------------------------------------------ selection -> comments
  private onSelect(path: string, r: SelectedLineRange) {
    const [start, end] = ordered(r);
    // the user's own selection: a pending jump must not glow or clear it
    this.revealer.send({ type: 'select' });
    this.app.selection = { kind: 'code', path, side: revOf(r.side), start, end, ...this.lastPointer };
    this.app.bus.emit('selection', this.app.selection);
  }
  /** Tapping the selected line again unselects it: let go of it, so Comment doesn't act on what isn't shown. */
  private onDeselect(path: string) {
    if (this.app.selection?.kind !== 'code' || this.app.selection.path !== path) return;
    this.app.selection = null;
    this.app.bus.emit('selection', null);
  }
  private onGutter(path: string, r: SelectedLineRange) {
    const [start, end] = ordered(r);
    this.app.compose({ kind: 'code', path, rev: revOf(r.side), start, end });
  }

  // ------------------------------------------------------------ context menu (right-click -> call stack, comment, copy)
  private onContextMenu(e: MouseEvent) {
    if (e.shiftKey || !this.app.services.code.hasCalls()) return;
    const sel = document.getSelection();
    if (sel && !sel.isCollapsed) return;
    const path = e.composedPath();
    // ignore clicks on headers, buttons, annotations, or gutter line numbers
    if (path.some((n) => n instanceof Element && (n.matches('header, button, a, input, textarea, select, [contenteditable], [data-column-number], [data-gutter-utility-slot], .rr-inline-thread-wrap')))) return;
    const lineEl = path.find((n): n is Element => n instanceof Element && n.hasAttribute('data-line'));
    if (!lineEl) return;
    const line = Number(lineEl.getAttribute('data-line'));
    if (!Number.isFinite(line) || line < 1) return;
    const item = this.cv.getRenderedItems().find((it) => path.includes(it.element));
    if (!item) return;
    const filePath = item.id;
    const isDeletion = this.mode === 'file'
      ? this.fileView?.side === 'base' || !!this.fileView?.rev
      : lineEl.getAttribute('data-line-type') === 'change-deletion' || path.some((n) => n instanceof Element && n.hasAttribute('data-deletions'));
    if (isDeletion) return;

    e.preventDefault();
    this.closeContextMenu?.();
    const point = { x: e.clientX, y: e.clientY };
    const word = wordAtPoint(e.clientX, e.clientY, item.element.shadowRoot, path[0] instanceof Element ? path[0] : null);
    const ctl = new AbortController();
    const slot = h('div', null, menuLabel('Looking up symbol\u2026'));
    const canComment = !this.readOnly && !this.fileView?.rev;
    const ref = formatRef({ type: this.app.files.some((f) => f.path === filePath) ? 'code' : 'file', path: filePath, rev: 'head', start: line, end: line });
    let close: () => void;
    let keepLookup = false;
    const onClose = () => {
      if (this.closeContextMenu === close) this.closeContextMenu = undefined;
      if (!keepLookup) ctl.abort();
    };
    const lookup = (async () => {
      const [symRes, encRes] = await Promise.all([
        word ? this.app.services.code.symbols(word, { limit: 20, signal: ctl.signal }).catch(() => null) : Promise.resolve(null),
        this.app.services.code.calls({ path: filePath, line, up: 0, down: 0 }, { signal: ctl.signal }).catch(() => null),
      ]);
      if (ctl.signal.aborted) return;
      const items: HTMLElement[] = [];
      const seen = new Set<string>();
      const addEntry = (label: string, hint: string | undefined, nativeHint: string, query: { id?: string; path?: string; line?: number }) => {
        items.push(menuItem(`View call stack \u00b7 ${label}`, () => { close(); openCalls(this.app, query); }, { icon: 'symbol', hint, nativeHint }));
      };
      if (word && symRes?.symbols.length) {
        const exact = symRes.symbols
          .filter((s) => s.name === word)
          .sort((a, b) => Number(b.path === filePath) - Number(a.path === filePath));
        for (const s of exact.slice(0, 3)) {
          const k = `${s.path}:${s.line}`;
          if (seen.has(k)) continue;
          seen.add(k);
          addEntry(fullName(s), s.path === filePath ? undefined : s.path.split('/').pop(), k, { path: s.path, line: s.line });
        }
      }
      if (encRes?.root) {
        const r = encRes.root;
        const k = `${r.path}:${r.line}`;
        if (!seen.has(k)) {
          seen.add(k);
          addEntry(fullName(r), items.length ? 'enclosing' : undefined, `enclosing · ${k}`, { id: r.id });
        }
      }
      slot.replaceChildren(...(items.length ? items : [menuLabel(`${filePath.split('/').pop()}:${line}`)]));
    })();
    // File actions stay available when the symbol index takes time to respond.
    let deadline: ReturnType<typeof setTimeout>;
    const ready = Promise.race([
      lookup,
      new Promise<void>((resolve) => { deadline = setTimeout(() => {
        if (ctl.signal.aborted) { resolve(); return; }
        slot.replaceChildren(menuItem('Look up call stack…', () => {
          keepLookup = true;
          close();
          keepLookup = false;
          this.closeContextMenu = close = popMenu(this.scroller, () => [slot], { point, ready: lookup, onClose });
        }));
        resolve();
      }, 200); }),
    ]).finally(() => clearTimeout(deadline));
    this.closeContextMenu = close = popMenu(this.scroller, (done) => [
      slot,
      canComment ? menuItem(`Comment on line ${line}`, () => { done(); this.app.compose({ kind: 'code', path: filePath, rev: 'head', start: line, end: line }); }, { icon: 'thread' }) : null,
      menuItem(`Copy link to line ${line}`, () => { done(); void copyText(ref); this.app.toast(`Link to ${filePath.split('/').pop()}:${line} copied`); }, { icon: 'link' }),
    ], { point, onClose, ready });
  }

  // ------------------------------------------------------------ the file rail
  private mountRail() {
    // a slider (focusable): a finger's touch lands on it, not on the code beside it
    const el = h('div', { class: 'rr-code-rail', role: 'slider', tabindex: '-1', 'aria-label': 'Files: drag to scrub through them', 'aria-orientation': 'vertical', title: 'Scrub files' });
    const thumb = h('div', { class: 'rr-code-rail__thumb' });
    this.rail = { el, thumb, sig: '' };
    this.element.append(el);
    const scrub = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      const f = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
      this.cv.scrollTo({ type: 'position', position: f * Math.max(0, this.cv.getScrollHeight() - this.cv.getHeight()) });
    };
    onDrag(el, { start: (e) => { el.classList.add('is-dragging'); scrub(e); }, move: (_, __, e) => scrub(e), end: () => el.classList.remove('is-dragging') });
  }

  /** Each file's share of the scroll and its viewed mark; the thumb where the view is. */
  private paintRail() {
    const rail = this.rail;
    if (!rail || this.mode !== 'diff') return void (rail && (rail.el.hidden = true));
    const total = this.cv.getScrollHeight();
    const ids = [...this.files.keys()];
    rail.el.hidden = ids.length < 2 || !total;
    if (rail.el.hidden) return;
    const tops = ids.map((id) => this.cv.getTopForItem(id) ?? 0);
    const cur = this.fileAt(40);
    const sig = JSON.stringify([total, tops, cur, ids.map((id) => this.app.state.viewed[id] !== undefined)]);
    if (sig !== rail.sig) {
      rail.sig = sig;
      rail.el.replaceChildren(
        ...ids.map((id, i) =>
          h('div', {
            class: 'rr-code-rail__seg' + (i === cur ? ' is-current' : '') + (this.app.state.viewed[id] !== undefined ? ' is-viewed' : ''),
            style: { flexGrow: String(Math.max(1, (tops[i + 1] ?? total) - tops[i])) },
          }),
        ),
        rail.thumb,
      );
    }
    rail.el.setAttribute('aria-valuetext', `File ${cur + 1} of ${ids.length}: ${ids[cur] ?? ''}`);
    rail.thumb.style.top = `${(this.cv.getScrollTop() / total) * 100}%`;
    rail.thumb.style.height = `${(this.cv.getHeight() / total) * 100}%`;
  }

  /** The file list, from a file's header: that file ticked; jump to any, its open threads or viewed mark beside it. */
  private fileList(anchor: HTMLElement, at: string) {
    const threads = this.app.services.threads.threads();
    popMenu(anchor, (close) => [
      menuLabel(`${this.files.size} files`),
      ...[...this.files.values()].map(({ file: f }) => {
        const open = openCodeThreadsOn(threads, f.path).length;
        const hint = open ? `${open} open` : this.app.state.viewed[f.path] !== undefined ? 'viewed' : STATUS[f.status];
        return menuItem(f.path.split('/').pop()!, () => { close(); this.reveal({ path: f.path, side: defaultSide(f) }); }, {
          checked: f.path === at,
          hint,
          nativeHint: `${f.path} · ${hint}`,
        });
      }),
    ], { owner: this.scroller });
  }

  onShow() {
    this.trackActive();
    this.paintRail();
  }
  dispose() {
    this.closeContextMenu?.();
    this.revealer.stop();
    this.offs.forEach((f) => f());
    this.cv.cleanUp();
  }
}

/** Identifier under (x, y) inside a Shadow DOM code line; null on whitespace or punctuation. */
function wordAtPoint(x: number, y: number, root: ShadowRoot | null, fallbackEl: Element | null): string | null {
  const doc = document as Document & {
    caretPositionFromPoint?: (x: number, y: number, opts?: { shadowRoots?: ShadowRoot[] }) => { offsetNode: Node; offset: number } | null;
  };
  let text = '', offset = -1;
  const pos = root && doc.caretPositionFromPoint?.(x, y, { shadowRoots: [root] });
  if (pos?.offsetNode?.nodeType === Node.TEXT_NODE) {
    text = pos.offsetNode.textContent ?? '';
    offset = pos.offset;
  } else if (fallbackEl?.childNodes.length === 1 && fallbackEl.firstChild?.nodeType === Node.TEXT_NODE) {
    text = fallbackEl.textContent ?? '';
    offset = Math.floor(text.length / 2);
  }
  if (!text || offset < 0) return null;
  const id = /[A-Za-z0-9_$]/;
  let s = offset;
  if (s > 0 && !id.test(text[s] ?? '') && id.test(text[s - 1])) s--;
  if (!id.test(text[s] ?? '')) return null;
  let e = s;
  while (s > 0 && id.test(text[s - 1])) s--;
  while (e < text.length && id.test(text[e])) e++;
  const w = text.slice(s, e);
  return /^[A-Za-z_][\w$]*$/.test(w) ? w : null;
}

/** Unfold the context around lines the PR didn't touch so a link to them shows something; true if anything opened. */
function unfold(inst: { revealLine(line: number): boolean }, diff: FileDiffMetadata, side: Side, start: number, end: number) {
  let opened = false;
  for (const l of new Set([start, end])) {
    // revealLine speaks new-file numbers
    const n = side === 'additions' ? l : oldToNewLine(diff.hunks, l);
    if (n && inst.revealLine(n)) opened = true;
  }
  return opened;
}

let counter = 1;
export type PopoutView = 'diff' | 'base' | 'head';

/** Open one file in its own code panel: as a diff (optionally at some lines), or the whole file before/after the change. */
export function openInNewPanel(app: ReviewApp, path: string, view: PopoutView = 'diff', placement: DockPlacement = 'right', near?: string, at?: CodeTarget) {
  const id = `code:${++counter}`;
  addPanelAt(app, { id, component: 'code', title: panelTitle(path, view), params: { ...at, pin: path, view } }, placement, near);
  return id;
}

function popoutButton(app: ReviewApp, f: ChangedFile, panelId: string, owner: HTMLElement, position: () => ((view: PopoutView) => CodeTarget) | undefined) {
  const b = h('button', { class: 'rr-icon-btn', title: 'Open in panel', 'aria-label': 'Open this file in a new panel', 'aria-haspopup': 'menu' }, icon('popout', 14));
  const openMenu = () =>
    popMenu(b, (close) => {
      const at = position();
      const open = (view: PopoutView) => () => {
        close();
        openInNewPanel(app, f.path, view, app.prefs.popoutPlacement, panelId, at?.(view));
      };
      return [
        menuLabel(`Open ${f.path.split('/').pop()} in a new panel`),
        menuItem('Diff', open('diff'), { icon: 'changes' }),
        f.status !== 'added' ? menuItem('Before', open('base'), { icon: 'doc', hint: 'whole file @base' }) : null,
        f.status !== 'deleted' ? menuItem('After', open('head'), { icon: 'doc', hint: 'whole file @head' }) : null,
        menuLabel('Place'),
        ...(['right', 'below', 'float'] as const).map((placement) => menuItem(
          placement === 'right' ? 'Right' : placement === 'below' ? 'Below' : 'Floating',
          () => { close(); app.setPref('popoutPlacement', placement); openMenu(); },
          { checked: app.prefs.popoutPlacement === placement },
        )),
      ];
    }, { owner });
  b.onclick = openMenu;
  return b;
}

export const createCodePanel = (app: ReviewApp, params: Record<string, unknown> & CodePanelOptions, id: string): PanelInstance => new CodePanel(app, id, params);

definePanel({ id: 'code', title: 'Code', icon: 'code', create: createCodePanel });
