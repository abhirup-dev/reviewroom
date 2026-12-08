import { WALKTHROUGH_FILE } from '../kernel/state/files.shared';
// The guided walkthrough player: an overlay over the workbench (narration left, the step's code right), hidden while
// paused (the desktop's Contents card or the phone's play button carries on). walkthroughMachine and its paneMachine child (src/slides/player.machine.ts) own every state and transition;
// this file renders snapshots and implements the pane's actions (resolve links, mount, glide, settle, unmount); what the
// desktop and a phone do differently is in player.desktop.ts and player.phone.ts.
// A chunk is a code panel pinned to one file (the same CodeView setup as the dock); several stack, under one set of
// display toggles (split/unified, focus, whitespace, wrap, inline threads). Prose is the
// author's HTML, sanitized: a walkthrough can come from a PR.
import { canAnimate, grow, opener, shrink } from '../kernel/morph';
import { pendingArtifact } from '../kernel/state/progress.shared';
import { createActor, fromPromise, waitFor, type Actor } from 'xstate';
import { h, icon, onDrag } from '../kernel/dom';
import { proseRemoved, sanitizeProse } from '../kernel/markdown';
import { REF_ELEMENTS, refIcon } from '../kernel/refs/browser';
import { renderPreview, type PreviewOptions } from '../review/previews';
import { paneMachine, walkthroughMachine, type CodeAt, type PaneShown, type Slot } from './player.machine';
import type { AppEvents, ReviewApp } from '../app';
import { desktopPlayer } from './player.desktop';
import { loadJSON, saveLocal } from '../kernel/store';
import type { PanelInstance } from '../kernel/dock';
import { createCodePanel, litFor, type CodePanelOptions, type Fit } from '../review/code';
import { loadDiffs } from '../review/diff-source';
import type { ChangeBlock } from '../review/hunks';
import { codeWidth, fitDiff, foldedHeight, shapeOf, stackSize, viewOf } from './fit';
import { current, deepLink, isSnapshotStep, target, decodeWalkthrough, edgeBetween, inFocus, stepRefs, type SlideAuditOptions, type StepAudit, type Walkthrough } from './model.shared';
import { createSlideContext } from './context';
import type { PrereqAction } from './prerequisites.shared';
import type { ClarificationThread } from './prerequisites';
import { measure, settle } from './audit';
import { formatRef, parseRef, type Ref } from '../kernel/refs/refs.shared';

const typing = (t: EventTarget | null) => t instanceof HTMLElement && !!t.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]');

let panes = 0;

/** What the desktop and phone players (player.desktop.ts, player.phone.ts) do their own way. */
export type PlayerForm = {
  contents(): void;
  dismissible?: boolean;
  /** Step keys may move through pages owned by the surrounding presentation. */
  move?(direction: -1 | 1): void;
  paintNav(cur: ReturnType<typeof current>): void;
  /** each slide: fold the chapter intro its own way */
  foldLead?(): void;
  /** Scroll room and an optional covering edge for each code pane. */
  codeLayout?(): Pick<CodePanelOptions, 'padBottom' | 'cover'>;
  /** show a link's code its own way (a phone: one chunk at a time, nav.machine.ts); else the pane shows just it */
  focus?(ref: string): void;
  /** False where the sections always show open in the flow (the phone: no actions row for toggles). Default true. */
  foldsContext?: boolean;
  /** Put the presentation's file selection back at the start. */
  resetCode?(): void;
};

/** The skeleton shared by the player forms. */
export type PlayerParts = {
  app: ReviewApp;
  actor: Actor<typeof walkthroughMachine>;
  root: HTMLElement;
  player: HTMLElement;
  split: HTMLElement;
  left: HTMLElement;
  right: HTMLElement;
  pane: HTMLElement;
  /** where a link lands (codeAt) */
  codeAt: (ref: string) => Promise<CodeAt | null>;
  browseCode: (panel: string, code: CodeAt, original: CodeAt | null) => void;
  /** The form places the shared Reset code control. */
  reset: HTMLButtonElement;
  chapterHead: HTMLElement;
  /** The chapter arrows and "Chapter n of N" (in chapterHead until a form moves them) */
  chapterPrev: HTMLElement;
  chapterNext: HTMLElement;
  position: HTMLElement;
  /** The slide's threads, a count to open the first (in the divider row until a form moves it) */
  badge: HTMLElement | null;
  bottom: HTMLElement;
  progress: HTMLElement;
  lead: HTMLElement;
  leadToggle: HTMLElement;
  prev: HTMLElement;
  next: HTMLElement;
  comment: HTMLElement | null;
  close: HTMLElement;
  chapterBtn: HTMLElement;
  isClarification: (chapter: string, step: string) => boolean;
};

/** A player form, handed in by composition. */
export type PlayerFormFactory = (parts: PlayerParts) => PlayerForm;

/** Where a slide's link lands in the code pane; null for links that show no code. */
export async function codeAt(app: Pick<ReviewApp, 'files'> & Partial<Pick<ReviewApp, 'searchSymbol'>>, ref: string): Promise<CodeAt | null> {
  const r = parseRef(ref);
  if (r?.type === 'code' || r?.type === 'file') {
    const rev = /^(base|head)$/.test(r.rev) ? undefined : r.rev;
    return { path: r.path, side: r.rev === 'base' ? 'base' : 'head', start: r.start, end: r.end, rev, view: r.type === 'file' ? 'file' : 'diff' };
  }
  if (r?.type !== 'sym') return null;
  const hits = await app.searchSymbol?.(r.name).catch(() => []) ?? []; // definitions first, narrowed by an Owner. or path: qualifier
  const d = hits.find((x) => x.kind === 'definition') ?? hits[0];
  return d ? { path: d.path, side: 'head', start: d.line, end: d.line, view: app.files.some((f) => f.path === d.path) ? 'diff' : 'file' } : null;
}

type SlideAnchor = { kind: 'tour'; chapter: string; step: string };
type ThreadControls = {
  compose: (anchor: SlideAnchor) => void;
  onSlide: (chapter: string, step: string) => string[];
  open: (id: string) => void;
};
/** Slide clarification requests, backed by the review’s agent threads. */
export type PrereqControls = {
  available: () => boolean;
  requests: (chapter: string, step: string) => ClarificationThread[];
  trigger: (chapter: string, step: string, question: string, action: PrereqAction) => void;
  retry: (threadId: string) => void;
};
type Position = { chapter?: string; step?: string };
type PlayerOptions = {
  formFactory?: PlayerFormFactory;
  threads?: ThreadControls;
  prerequisites?: PrereqControls;
  resolveCode?: (ref: string) => Promise<CodeAt | null>;
  holdCommands?: (playing: () => boolean) => void;
  openLink?: (ref: string) => void;
  /** False in standalone HTML export, where there is no report to jump to. */
  hasReport?: boolean;
  codeOptions?: CodePanelOptions;
  /** null leaves location and initial navigation to the embedding form. */
  position?: { read: () => Position | null; write: (at: Position | null) => void } | null;
  splitKey?: string;
};

export function mountWalkthrough(app: ReviewApp, opts: PlayerOptions = {}) {
  const resolveCode = opts.resolveCode ?? ((ref: string) => codeAt({ files: app.files }, ref));
  const threads = opts.threads;
  let disposed = false;
  let proseAudit = false;
  let audits = 0; // headless audits avoid speculative work and deferred focus painting
  const btn = (ic: Parameters<typeof icon>[0], title: string, onclick: () => void) =>
    h('button', { class: 'rr-icon-btn', title, 'aria-label': title, onclick }, icon(ic, 14));

  // ------------------------------------------------------------ the code pane (paneMachine's actions)
  const pane = h('div', { class: 'rr-tour__pane' });
  const split = h('div', { class: 'rr-tour__body' });
  // Code shown through the file band's controls or a jump within a phone's current chunk.
  const browsed = new Set<string>();
  /** per chunk on screen: its code panel (null: a preview) and its header (stacked only) */
  let views: { panel: PanelInstance | null; id: string; head: HTMLElement | null; el: HTMLElement }[] = [];
  const dispose = () => {
    views.forEach((v) => v.panel?.dispose?.());
    views = [];
  };
  // one layer of chunks per mount; the layer they replace stays over them, opaque, until they have landed (paneMachine's
  // settle), then fades: no blank pane, no code seen loading or scrolling into place
  let layer = h('div', { class: 'rr-tour__layer' });
  pane.append(layer);
  let old: { el: HTMLElement; views: typeof views } | null = null;
  const drop = (o: NonNullable<typeof old>) => { o.views.forEach((v) => v.panel?.dispose?.()); o.el.remove(); };
  const dropOld = () => {
    layer.classList.remove('is-entering');
    const o = old;
    if (!o) return;
    old = null;
    if (proseAudit) return drop(o);
    o.el.classList.add('is-gone');
    setTimeout(() => drop(o), 150);
  };
  // stacked chunks are named in their code panel's toolbar (one alone has only its file's band); clicking a name shows
  // only that one
  const nameHead = (head: HTMLElement, ref: string) => {
    const r = parseRef(ref);
    head.replaceChildren(...(r ? [refIcon(r)] : []), h('span', null, app.label(ref)));
    head.onclick = () => focus(ref);
  };
  // each link's drawing, planned once per walkthrough and set of files (one diff load for all of them), so a slide's
  // code is built drawn the right way: no render with the prefs, then another with the plan
  let plans: { doc: Walkthrough | null; files: unknown; view: string; done: Promise<void> } | null = null;
  // the change blocks each link's lines touch, the view they are drawn in, and how tall its file stands folded in it
  type Plan = { touched: ChangeBlock[]; diffStyle: Fit['diffStyle']; tall: number };
  let planned = new Map<string, Plan>();
  const planAll = () => {
    const doc = ctx().doc;
    const files0 = app.files;
    const view = app.prefs.tourView;
    if (plans?.doc === doc && plans.files === files0 && plans.view === view) return plans.done;
    const done = (async () => {
      if (!doc || proseAudit) return;
      const refs = [...new Set(doc.chapters.flatMap((c) => c.steps.flatMap(stepRefs)))];
      const lines = (await Promise.all(refs.map(async (ref) => [ref, await resolveCode(ref)] as const))).flatMap(([ref, c]) => (c?.view === 'diff' && c.start ? [{ ref, c, start: c.start }] : []));
      const files = app.files.filter((f) => lines.some((l) => l.c.path === f.path));
      const diffs = new Map((await loadDiffs(app, files)).map((d, i) => [files[i].path, d]));
      const out = new Map<string, Plan>();
      for (const { ref, c, start } of lines) {
        const diff = diffs.get(c.path);
        if (!diff) continue;
        const touched = litFor(diff, c.side, start, c.end ?? start);
        const diffStyle = viewOf(touched, view);
        out.set(ref, { touched, diffStyle, tall: foldedHeight(diff.hunks, diffStyle) });
      }
      if (plans?.doc === doc && plans.files === files0 && plans.view === view) planned = out; // still this walkthrough, these files and this view
    })().catch(() => {});
    plans = { doc, files: files0, view, done };
    return done;
  };
  // stacked files: more than FOLD fold to their hunks, each in a share of the pane by the height it shows (fit.ts); up
  // to FOLD are shown whole. The line between two drags; a drag holds while the slides show the same files
  const FOLD = 3;
  let dragged = false;
  const shareOf = (el: HTMLElement, slot: Slot, n: number) => Object.assign(el.style, stackSize(n > FOLD ? planned.get(slot.ref)?.tall : undefined, slot.code?.start ? (slot.code.end ?? slot.code.start) - slot.code.start + 1 : 1));
  const grip = (el: HTMLElement, next: HTMLElement) => {
    const g = h('div', { class: 'rr-tour__resize rr-tour__resize--row', title: 'Drag to resize', 'aria-hidden': 'true' });
    let a = 0, b = 0;
    onDrag(g, {
      start: () => ([a, b] = [el.offsetHeight, next.offsetHeight]),
      move: (_dx, dy) => {
        const d = Math.max(64 - a, Math.min(b - 64, dy)); // each keeps its band and a couple of rows
        dragged = true;
        Object.assign(el.style, { flex: `0 0 ${a + d}px`, minHeight: '0' });
        Object.assign(next.style, { flex: `0 0 ${b - d}px`, minHeight: '0' });
      },
    });
    return g;
  };
  const chunk = (slot: Slot, n: number): HTMLElement => {
    const many = n > 1;
    const id = `code:tour-${++panes}`;
    const head = many ? h('button', { class: 'rr-tour__chunk-head', title: 'Focus file' }) : null;
    if (head) nameHead(head, slot.ref);
    // the walkthrough draws each file by its fit rule (fit.ts), under Auto / Split / Unified as it was when built (a
    // switch rebuilds the slide; the code leaving doesn't redraw itself first), and centres what its slide is about
    const view = app.prefs.tourView;
    const fit = (blocks: ChangeBlock[], width: number) => fitDiff(blocks, width, view);
    const plan = planned.get(slot.ref);
    const ahead = plan && { touched: plan.touched, fitted: fit(plan.touched, pane.clientWidth) };
    const panel = slot.code ? createCodePanel(app, { ...slot.code, pin: slot.code.path, embedded: true, head, fit, planned: ahead, centre: true, whole: n <= FOLD, ...form.codeLayout?.(), ...opts.codeOptions, onBrowse: () => markBrowsed(id, true) }, id) : null;
    const body = panel?.element ?? h('div', { class: 'rr-tour__preview' });
    if (!panel) void renderPreview(app, slot.ref).then((el) => body.replaceChildren(el));
    const el = h('div', { class: 'rr-tour__chunk' + (many ? ' is-stacked' : ''), 'data-panel': id }, panel ? null : head, body);
    views.push({ panel, id, head, el });
    if (many) shareOf(el, slot, n);
    return el;
  };
  let shapedAs = '';
  const mount = (s: PaneShown) => {
    browsed.clear();
    paintReset();
    // the narration changed width since the last code (a new chapter's shape or code width): the code leaving would
    // reflow and re-centre under it, so it goes at once and the new code shows once it has landed (a cut)
    const width = `${player.dataset.shape} ${player.style.getPropertyValue('--_code')}`;
    const moved = width !== shapedAs;
    shapedAs = width;
    if (moved && old) {
      drop(old);
      old = null;
    }
    // what landed last stays over the new chunks; a layer replaced before it landed goes at once
    if (old || !views.length || moved) {
      dispose();
      layer.remove();
    } else {
      old = { el: layer, views };
      layer.classList.add('is-leaving');
    }
    views = [];
    dragged = false;
    layer = pane.appendChild(h('div', { class: 'rr-tour__layer' + (moved ? ' is-entering' : '') }));
    if (s.kind === 'refs' && !proseAudit) layer.append(...s.slots.map((slot) => chunk(slot, s.slots.length)));
    views.slice(0, -1).forEach((v, i) => v.el.append(grip(v.el, views[i + 1].el)));
    // no code: the narration takes the whole player, centred
    split.classList.toggle('is-solo', s.kind === 'empty');
    align();
  };
  const pane$ = paneMachine.provide({
    // Parallel pages can queue code reads behind other startup requests. Audits wait for the real render;
    // interactive playback retains its quicker fallback. This is a deadline, not an added delay.
    delays: { land: () => audits ? 10_000 : 4000 },
    // the first slide waits for the walkthrough's plan (it loads the diffs its panels would); the rest find it made
    actors: { resolve: fromPromise(async ({ input }) => (input.kind === 'refs' ? (await planAll(), { kind: 'refs', slots: await Promise.all(input.refs.map(async (ref) => ({ ref, code: proseAudit ? null : await resolveCode(ref) }))) }) : input)) },
    actions: {
      mount: ({ context }) => mount(context.next!),
      // same files: each view's highlight moves to its new lines
      glide: ({ context }) => {
        if (context.next!.kind !== 'refs') return;
        browsed.clear();
        paintReset();
        const slots = context.next!.slots;
        // the new lines' shares first: every chunk lands in its final size
        if (slots.length > 1 && !dragged) slots.forEach((s, i) => views[i] && shareOf(views[i].el, s, slots.length));
        slots.forEach((s, i) => {
          if (views[i]?.head) nameHead(views[i].head, s.ref);
          if (s.code) app.bus.emit('reveal-code', { ...s.code, panel: views[i].id });
        });
      },
      settle: dropOld,
      unmount: () => {
        browsed.clear();
        if (old) drop(old);
        old = null;
        dispose();
        layer.replaceChildren();
      },
    },
  });
  const actor = createActor(walkthroughMachine.provide({ actors: { pane: pane$ } })).start();

  // ------------------------------------------------------------ skeleton
  const chapterPrev = btn('chevron', 'Previous chapter', () => go(-1));
  const chapterNext = btn('chevron', 'Next chapter', () => go(1));
  chapterPrev.classList.add('rr-tour__flip');
  const chapterBtn = h('button', { class: 'rr-tour__chapter', onclick: () => form.contents() });
  const position = h('span', { class: 'rr-tour__pos' });
  const resetTitle = 'Restore this slide’s code view';
  const reset = h('button', {
    class: 'rr-icon-btn rr-icon-btn--label rr-tour__reset', hidden: true, title: resetTitle, 'aria-label': resetTitle, onclick: () => resetCode(),
  }, h('span', null, 'Reset code'));
  const lead = h('div', { class: 'rr-tour__lead rr-prose' });
  const divider = h('div', { class: 'rr-tour__divider' });
  // a big lead (a whole-system diagram) can be folded away for the rest of the walkthrough, and back (a phone folds it
  // its own way: form.foldLead)
  let leadOpen = true;
  const leadToggle = h('button', { class: 'rr-icon-btn rr-tour__lead-toggle', onclick: () => { leadOpen = !leadOpen; paintLead(); } }, icon('chevronDown', 14));
  const paintLead = () => {
    const has = !!current(ctx()).chapter.lead;
    lead.hidden = !has || !leadOpen;
    leadToggle.hidden = !has;
    leadToggle.classList.toggle('is-closed', !leadOpen);
    leadToggle.title = leadOpen ? 'Hide intro' : 'Show intro';
    leadToggle.setAttribute('aria-label', leadToggle.title);
    leadToggle.setAttribute('aria-expanded', String(leadOpen));
  };
  // the diagram nodes this slide is about light up (the rest dim); a frame later, so the change animates
  const paintFocus = () => {
    const c = ctx();
    if (!c.doc) return;
    const want = target(c);
    const refs = want.kind === 'refs' ? want.refs : [];
    const { focus } = current(c).step;
    // Mermaid nodes (rendered later: `rr-mermaid:ready` repaints) take their label from the text, their ref from a `click` link
    const paint = () => player.querySelectorAll('rr-mermaid').forEach((flow) => {
        let any = false;
        flow.querySelectorAll('.pele-node').forEach((n) => {
          const node = { label: n.querySelector('.pele-label')?.textContent ?? '', ref: n.querySelector('a')?.getAttribute('href') ?? null };
          const on = inFocus(node, focus, refs);
          n.classList.toggle('is-focus', on);
          any ||= on;
        });
        flow.classList.toggle('has-focus', any);
        // a Mermaid edge between two lit nodes flows
        const lit = [...flow.querySelectorAll('.pele-node.is-focus')].map((n) => n.getAttribute('data-id') ?? '');
        flow.querySelectorAll('.pele-edge').forEach((e) => e.classList.toggle('is-focus', edgeBetween(e.getAttribute('data-id') ?? '', lit)));
      });
    if (audits) paint();
    else requestAnimationFrame(paint);
  };
  const stepText = h('div', { class: 'rr-tour__text rr-prose' });
  const chips = h('div', { class: 'rr-tour__refs' });
  const stepBox = h('div', { class: 'rr-tour__step' }, stepText, chips);
  const anchor = () => {
    const { chapter, step } = current(ctx());
    return { kind: 'tour' as const, chapter: chapter.id, step: step.id };
  };
  const prereqs = opts.prerequisites;
  const openQuestion = (id: string) => {
    dismiss('pause');
    threads?.open(id);
  };
  const slideContext = createSlideContext({
    docLabel: (id) => app.docTitle(id) ?? app.describeDoc(id),
    hasReport: opts.hasReport !== false,
    jumpSlide: (chapter, step) => {
      const c = ctx();
      if (c.doc) {
        const cur = current(c);
        slideContext.pushReturn({ chapter: cur.chapter.id, step: cur.step.id, chapterIndex: c.chapter, stepIndex: c.step, chapterTitle: cur.chapter.title });
      }
      actor.send({ type: 'open', chapter, step });
    },
    openDoc: (ref) => {
      if (!opts.openLink) return;
      dismiss('pause');
      opts.openLink(ref);
    },
    returnTo: (dest) => actor.send({ type: 'open', chapter: dest.chapter, step: dest.step }),
    collapsible: () => form.foldsContext !== false,
    scroller: () => left,
    // not counting the text fading out over the new one (an audit leaves it out altogether: prose, below)
    overflows: () => {
      const leaving = [...stepText.querySelectorAll<HTMLElement>(':scope > .is-leaving')];
      leaving.forEach((el) => (el.hidden = true));
      const over = left.scrollHeight > left.clientHeight + 1;
      leaving.forEach((el) => (el.hidden = false));
      return over;
    },
    afterLayout: (run) => requestAnimationFrame(run),
    prerequisites: prereqs,
    openQuestion,
    reportHas: (id) => !!app.docElement(id),
  });
  app.onDispose(app.bus.on('doc-ready', () => slideContext.repaint()));
  // the step's threads go through the usual composer and thread popup (threadMachine), and the feedback round
  const comment = threads && h('button', { class: 'rr-btn rr-btn--small rr-tour__comment', title: 'Comment on slide', onclick: () => threads.compose(anchor()) }, icon('thread', 12), h('span', null, 'Comment'));
  const badge = threads && h('button', { class: 'rr-tour__badge', title: 'Open thread' });
  const questionLinks = h('div', { class: 'rr-tour__refs', hidden: true });
  const answersAt = (chapter: string, step: string) => {
    const ref = formatRef({ type: 'tour', chapter, step });
    return app.state.threads.filter((t) => t.clarification?.target === ref);
  };
  const paintQuestionLinks = (chapter: string, step: string) => {
    const answers = answersAt(chapter, step);
    questionLinks.hidden = !answers.length;
    questionLinks.replaceChildren(...answers.map((t) => h('button', {
      class: 'rr-link-btn', title: t.messages[0]?.body, onclick: () => openQuestion(t.id),
    }, 'Back to question')));
  };
  const paintThreads = () => {
    if (!ctx().doc) return;
    const { chapter, step } = anchor();
    paintQuestionLinks(chapter, step);
    if (!threads || !badge) return;
    const ts = threads.onSlide(chapter, step);
    badge.hidden = !ts.length;
    badge.replaceChildren(icon('thread', 12), String(ts.length));
    badge.onclick = () => ts[0] && threads.open(ts[0]);
  };
  const left = h('div', { class: 'rr-tour__left' }, slideContext.returnBar, lead, h('div', { class: 'rr-tour__divider-row' }, divider, badge ?? null, leadToggle), stepBox, questionLinks, slideContext.contextEl, h('div', { class: 'rr-tour__actions' }, comment ?? null, slideContext.toggles));
  // reading a long slide to its end opens the sections it folded, and brings them into view above the actions row
  left.addEventListener(
    'scroll',
    () => {
      if (left.scrollTop + left.clientHeight < left.scrollHeight - 4 || !slideContext.reachedEnd()) return;
      const smooth = typeof matchMedia === 'function' && !matchMedia('(prefers-reduced-motion: reduce)').matches;
      requestAnimationFrame(() => left.scrollTo({ top: left.scrollHeight, behavior: smooth ? 'smooth' : 'auto' }));
    },
    { passive: true },
  );
  // the boundary between the narration and the code drags to resize (side by side only: CSS hides it otherwise); the
  // share of the width is kept per device, a double-click goes back to the default
  const splitKey = opts.splitKey ?? 'reviewroom:tour-split';
  const splitAt = (f: unknown) => (typeof f === 'number' ? player.style.setProperty('--rr-tour-split', `clamp(240px, ${f * 100}%, calc(100% - 240px))`) : player.style.removeProperty('--rr-tour-split'));
  const resize = h('div', { class: 'rr-tour__resize', title: 'Drag to resize', 'aria-hidden': 'true', ondblclick: () => { saveLocal(splitKey, null); splitAt(null); } });
  let box: DOMRect, share = 0;
  onDrag(resize, {
    start: () => (box = player.getBoundingClientRect()), // the desktop's body is display: contents (no box of its own)
    move: (_dx, _dy, e) => splitAt((share = (e.clientX - box.left) / box.width)),
    end: (dx) => dx && saveLocal(splitKey, share),
  });
  const right = h('div', { class: 'rr-tour__right' }, resize, pane);
  const prev = btn('chevron', 'Previous slide', () => actor.send({ type: 'prev' }));
  prev.classList.add('rr-tour__flip');
  const next = h('button', { class: 'rr-btn rr-btn--primary rr-tour__next', onclick: () => {
    if (!current(ctx()).isLast) return actor.send({ type: 'next' });
    if (form.dismissible === false) return;
    dismiss('close');
    app.bus.emit('walkthrough-finished', undefined);
  } });
  const progress = h('div', { class: 'rr-tour__progress' });
  const bottom = h('div', { class: 'rr-tour__bottom' }, prev, progress, next);
  const dismiss = (type: 'pause' | 'close') => { if (form.dismissible !== false) actor.send({ type }); };
  const close = btn('close', 'Close the walkthrough', () => dismiss('close'));
  const chapterHead = h('div', { class: 'rr-tour__chapter-head' }, chapterPrev, chapterBtn, chapterNext, position);
  const player = h(
    'div',
    { class: 'rr-tour__player', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Walkthrough', tabindex: '-1' },
    chapterHead,
    (split.append(left, right), split),
    bottom,
  );
  splitAt(loadJSON(splitKey)); // on the player: on the desktop its grid holds the columns, so the chapter bar spans only the narration
  // slides' text rendered ahead (below: prose)
  const stash = h('div', { class: 'rr-tour__stash rr-prose', 'aria-hidden': 'true', inert: true });
  const root = h('div', { class: 'rr-tour', 'data-mode': 'closed' }, h('div', { class: 'rr-tour__scrim', onclick: () => dismiss('pause') }), player, stash);
  root.addEventListener('rr-mermaid:ready', () => { paintFocus(); slideContext.syncOverflow(); });
  if (typeof ResizeObserver !== 'undefined') {
    const leftResize = new ResizeObserver(() => { if (playing()) slideContext.syncOverflow(); });
    leftResize.observe(left);
    app.onDispose(() => leftResize.disconnect());
  }
  app.root.append(root);
  // the chapter button's list and the step buttons' faces differ: a phone's sheet and icons, the desktop's menu and labels.
  // The phone player goes by the device, either way up, under either shell: composition hands it in
  const form: PlayerForm = (opts.formFactory ?? desktopPlayer)({
    app, actor, root, player, split, left, right, pane, codeAt: resolveCode, browseCode, reset, chapterHead, chapterPrev, chapterNext, position, badge: badge ?? null,
    bottom, progress, lead, leadToggle, prev, next, comment: comment ?? null, close, chapterBtn,
    isClarification: (chapter, step) => answersAt(chapter, step).length > 0,
  });

  const ctx = () => actor.getSnapshot().context;
  const go = (d: number) => actor.send({ type: 'goto', chapter: ctx().chapter + d, step: 0 });
  const focus = (ref: string) => (form.focus ? form.focus(ref) : actor.send({ type: 'focus', refs: [ref] }));
  function resetCode() {
    if (document.activeElement === reset) player.focus({ preventScroll: true });
    form.resetCode?.();
    actor.send({ type: 'reset-code' });
  }
  function paintReset() {
    const snapshot = actor.getSnapshot();
    const want = snapshot.children.pane?.getSnapshot().context.want;
    const own = snapshot.context.doc && target(snapshot.context);
    const otherRefs = want?.kind === 'refs' && (own?.kind !== 'refs' ||
      want.refs.length !== own.refs.length || want.refs.some((ref, i) => ref !== own.refs[i]));
    reset.hidden = !snapshot.matches('open') || !(otherRefs || browsed.size);
  }
  function markBrowsed(panel: string, changed: boolean) {
    if (!views.some((v) => v.id === panel)) return;
    if (changed) browsed.add(panel);
    else browsed.delete(panel);
    paintReset();
  }
  function browseCode(panel: string, code: CodeAt, original: CodeAt | null) {
    markBrowsed(panel, code.start !== original?.start || (code.end ?? code.start) !== (original?.end ?? original?.start));
    app.bus.emit('reveal-code', { ...code, panel });
  }

  // links in the narration: code goes to the pane (the step stays); anything else pauses and opens in the workbench
  left.addEventListener(
    'click',
    (e) => {
      const link = (e.target as Element).closest(REF_ELEMENTS);
      if (!link) return;
      e.preventDefault();
      e.stopPropagation();
      const ref = link.getAttribute('href') ?? link.getAttribute('ref')!;
      const type = parseRef(ref)?.type;
      if (type === 'code' || type === 'file' || type === 'sym') focus(ref);
      else if (opts.openLink) {
        dismiss('pause');
        opts.openLink(ref);
      }
    },
    true,
  );

  // ------------------------------------------------------------ render the player's snapshot
  let last = { chapter: -1, step: -1, doc: null as Walkthrough | null };
  const textY = () => left.offsetTop + stepText.offsetTop - left.scrollTop; // in the player, as shown
  let dropped = 0; // the text's drop (align)
  // Each slide's text (and chapter intro) is rendered once and kept, its diagrams drawn: a slide change swaps it in
  // whole, nothing re-renders. The rest render in the background, nearest first, in a hidden stash beside the player
  // (in the page: a diagram moved out of it stays drawn)
  const rendered = new Map<string, HTMLElement>();
  let renderedFor: Walkthrough | null = null;
  const proseFor = (key: string, html: string) => {
    if (renderedFor !== ctx().doc) {
      rendered.clear();
      stash.replaceChildren();
      renderedFor = ctx().doc;
    }
    let el = rendered.get(key);
    if (!el) {
      el = h('div', { class: 'rr-tour__prose' });
      el.innerHTML = sanitizeProse(html);
      stash.append(el);
      rendered.set(key, el);
    }
    return el;
  };
  // a change crossfades: the old text stays where it was, fading out over the new one fading in (no blank frame)
  const leave = (el: HTMLElement) => { el.classList.remove('is-leaving'); el.style.removeProperty('--_shift'); stash.append(el); };
  const prose = (box: HTMLElement, key: string, html: string) => {
    const el = proseFor(key, html);
    box.querySelectorAll<HTMLElement>(':scope > .is-leaving').forEach(leave);
    const old = box.firstElementChild;
    if (old === el) return;
    // an audit measures the new text alone: the old one fading over it would count as overflow
    if (old instanceof HTMLElement && audits) leave(old);
    else if (old instanceof HTMLElement) {
      old.classList.add('is-leaving');
      // only while it is still fading out here: going back to it within the second puts it on screen again
      const gone = () => old.parentElement === box && old.classList.contains('is-leaving') && leave(old);
      const done = (e: Event) => e.target === old && (e as AnimationEvent).animationName === 'rr-tour-out' && (old.removeEventListener('animationend', done), gone());
      old.addEventListener('animationend', done);
      setTimeout(() => { old.removeEventListener('animationend', done); gone(); }, 1000); // no animation ran (reduced motion, hidden)
    }
    box.prepend(el);
    enter(el);
  };
  const idle = (f: () => void) => ('requestIdleCallback' in window ? requestIdleCallback(f, { timeout: 500 }) : setTimeout(f, 50));
  let preloading = false;
  const preload = () => {
    const { doc: d, chapter: at, step: on } = ctx();
    if (audits || preloading || !d) return;
    stash.style.width = `${stepText.clientWidth || 360}px`;
    const here = d.chapters.slice(0, at).reduce((a, c) => a + c.steps.length, 0) + on;
    let i = 0;
    const todo = d.chapters
      .flatMap((c, ci) => [...(c.lead ? [{ key: `lead/${ci}`, html: c.lead, i }] : []), ...c.steps.map((st, si) => ({ key: `${ci}/${si}`, html: st.text, i: i++ }))])
      .sort((a, b) => Math.abs(a.i - here - 0.5) - Math.abs(b.i - here - 0.5)); // ahead first, then behind
    preloading = true;
    const one = () => {
      const next = todo.shift();
      if (disposed || audits || !next || ctx().doc !== d || !actor.getSnapshot().matches('open')) {
        preloading = false;
        return;
      }
      proseFor(next.key, next.html);
      idle(one);
    };
    idle(one);
  };
  // new text: a CSS entrance (nothing to race)
  const enter = (el: HTMLElement) => {
    el.classList.remove('is-in');
    void el.offsetWidth;
    el.classList.add('is-in');
  };
  // playing, the player is modal: the workbench behind it can't be clicked, tabbed to or read out (paused, it's in use)
  let back: HTMLElement | null = null;
  const modal = (on: boolean) => {
    for (const el of app.root.children) if (el !== root) (el as HTMLElement).inert = on;
    if (on) {
      back = document.activeElement as HTMLElement | null;
      player.focus();
    } else if (player.contains(document.activeElement)) back?.focus();
  };
  // where the player is, for what shows it outside the player (the sidebar's walkthrough card), once per change
  let announced = 'null';
  const announce = (at: AppEvents['walkthrough-at']) => {
    if (JSON.stringify(at) === announced) return;
    announced = JSON.stringify(at);
    app.bus.emit('walkthrough-at', at);
  };
  let openedFrom: DOMRect | null = null;
  let requestedOrigin: DOMRect | undefined;
  actor.subscribe((s) => {
    paintReset();
    const mode = s.matches({ open: 'paused' }) ? 'paused' : s.matches('open') ? 'playing' : 'closed';
    const was = root.dataset.mode;
    // it grows out of what opened it (the walkthrough card) and, closed, shrinks back into it before it hides
    if (mode === 'closed' && was === 'playing' && canAnimate()) {
      root.dataset.mode = 'leaving';
      void shrink(player, openedFrom).then(() => { if (root.dataset.mode === 'leaving') root.dataset.mode = 'closed'; });
    } else root.dataset.mode = mode; // first: the player can't take focus while hidden
    if (mode === 'playing' && was !== 'playing') {
      // its box, not the element: the card repaints while the walkthrough plays
      openedFrom = requestedOrigin ?? (was === 'paused' ? openedFrom : opener()?.getBoundingClientRect() ?? null);
      grow(player, openedFrom);
    }
    if ((mode === 'playing') !== (was === 'playing')) {
      if (mode !== 'playing') slideContext.close();
      modal(mode === 'playing');
    }
    if (!s.matches('open')) {
      slideContext.clearReturn();
      last = { chapter: -1, step: -1, doc: null };
      announce(null);
      return;
    }
    const { chapter, step, doc: d } = s.context;
    const cur = current(s.context);
    announce({ chapter: cur.chapter.id, step: cur.step.id, paused: mode === 'paused' });
    if (chapter === last.chapter && step === last.step && d === last.doc) return;
    const prior = last;
    last = { chapter, step, doc: d };
    paint(prior);
    preload();
  });
  // how far the narration may widen: the chapter's widest code (fit.ts)
  const paintCodeWidth = (ch: Walkthrough['chapters'][number]) => {
    const ws = ch.steps.flatMap(stepRefs).flatMap((r) => { const p = planned.get(r); return p ? [codeWidth(p.touched, p.diffStyle)] : []; });
    if (ws.length) player.style.setProperty('--_code', `${Math.max(...ws)}px`);
    else player.style.removeProperty('--_code');
  };
  // Auto / Split / Unified changed: plan again and build the slide on screen anew, as any slide is built
  let viewWas = app.prefs.tourView;
  app.onDispose(app.bus.on('prefs', () => {
    if (app.prefs.tourView === viewWas) return;
    viewWas = app.prefs.tourView;
    void planAll().then(() => {
      const shown = actor.getSnapshot().children.pane?.getSnapshot().context.shown;
      if (!ctx().doc || shown?.kind !== 'refs') return;
      paintCodeWidth(current(ctx()).chapter);
      actor.getSnapshot().children.pane?.send({ type: 'rebuild' });
    });
  }));
  const paint = (prior: typeof last) => {
    const { chapter, step, doc: d } = ctx();
    if (!d) return;
    const was = textY(); // the text leaving, before anything moves it
    if (root.dataset.form === 'desktop') left.scrollTop = 0;
    const cur = current(ctx());
    const ch = cur.chapter;
    if (chapter !== prior.chapter || d !== prior.doc) {
      chapterBtn.replaceChildren(h('span', null, ch.title), icon('chevronDown', 12));
      chapterBtn.toggleAttribute('data-long-title', ch.title.length >= 75);
      prose(lead, `lead/${chapter}`, ch.lead ?? '');
      player.dataset.shape = shapeOf(ch);
      void planAll().then(() => current(ctx()).chapter === ch && paintCodeWidth(ch));
    }
    paintLead();
    form.foldLead?.();
    player.toggleAttribute('data-snapshot', cur.isSnapshot);
    position.textContent = cur.isSnapshot ? '' : `Chapter ${chapter + 1} of ${d.chapters.length}`;
    chapterPrev.hidden = cur.isSnapshot;
    chapterNext.hidden = cur.isSnapshot;
    position.hidden = cur.isSnapshot;
    chapterPrev.toggleAttribute('disabled', chapter === 0);
    chapterNext.toggleAttribute('disabled', chapter === d.chapters.length - 1);
    prose(stepText, `${chapter}/${step}`, cur.step.text);
    paintFocus();
    const refs = stepRefs(cur.step);
    chips.replaceChildren(
      ...refs.map((ref) => h('button', { class: 'rr-tour__ref', title: refs.length > 1 ? 'Focus code' : 'Show code', onclick: () => actor.send({ type: 'focus', refs: [ref] }) }, refIcon(parseRef(ref)!), h('span', null, app.label(ref)))),
      ...(refs.length > 1 ? [h('button', { class: 'rr-tour__ref', title: 'Show all code', onclick: resetCode }, icon('split', 12), h('span', null, `All ${refs.length}`))] : []),
    );
    slideContext.paint(d, chapter, step);
    prev.toggleAttribute('disabled', cur.isFirst);
    form.paintNav(cur);
    const hasCover = isSnapshotStep({ doc: d, chapter: 0, step: 0 }) && d.chapters[0].steps.length > 1;
    progress.replaceChildren(
      ...d.chapters.map((c, ci) => {
        const start = ci === 0 && hasCover ? 1 : 0;
        const steps = c.steps.slice(start);
        return h(
          'div',
          { class: 'rr-tour__seg' + (!cur.isSnapshot && ci === chapter ? ' is-on' : ''), style: `--rr-steps:${steps.length}` },
          h('span', { class: 'rr-tour__seg-label', 'aria-hidden': 'true' }, `${ci + 1} · ${c.title}`),
          h(
            'div',
            { class: 'rr-tour__ticks' },
            ...steps.map((st, idx) => {
              const si = idx + start;
              const at = cur.isSnapshot ? '' : ci < chapter || (ci === chapter && si < step) ? ' is-done' : ci === chapter && si === step ? ' is-on' : '';
              return h('button', { class: 'rr-tour__tick' + at, 'data-chapter': c.id, 'data-step': st.id, title: `${c.title} · slide ${idx + 1}`, 'aria-label': `${c.title}, slide ${idx + 1}`, onclick: () => actor.send({ type: 'goto', chapter: ci, step: si }) });
            }),
          ),
        );
      }),
    );
    paintThreads();
    if (left.offsetWidth > 0) slideContext.syncOverflow(); // fold before placing the text, not a frame later
    align(was);
  };
  // A slide's text sits centred on the code pane (where placement.ts centres its focus), or on the narration with no code;
  // lifted by a quarter of the prerequisites and covered under it, at most 48px. A chapter's intro and the text under
  // it centre as one block. The drop gives way before the text would scroll (slides.css). Offsets, not boxes: the
  // player's scale as it opens doesn't count.
  function align(was = textY()) {
    const text = stepText.querySelector<HTMLElement>(':scope > .rr-tour__prose:not(.is-leaving)');
    const spacer = getComputedStyle(left, '::before');
    const beside = right.offsetHeight > 0 && right.offsetLeft >= left.offsetLeft + left.offsetWidth - 1;
    let drop = 0;
    if (ctx().doc && text && spacer.display !== 'none' && (beside || split.classList.contains('is-solo'))) {
      const band = parseFloat(getComputedStyle(right).getPropertyValue('--rr-band-h')) || 0;
      const middle = beside ? right.offsetTop + (right.offsetHeight + band) / 2 - left.offsetTop : left.clientHeight / 2;
      const first = lead.hidden ? stepText : lead;
      const top = first.offsetTop - (parseFloat(spacer.height) || 0); // the block's top with no drop
      const height = stepText.offsetTop - first.offsetTop + text.offsetHeight;
      const c = slideContext.contextEl;
      const lift = c.hidden ? 0 : Math.min(48, Math.round((c.offsetHeight + (parseFloat(getComputedStyle(c).marginTop) || 0)) / 4));
      drop = Math.max(0, Math.round(middle - top - height / 2 - lift));
    }
    if (drop !== dropped) left.style.setProperty('--_drop', `${(dropped = drop)}px`);
    const moved = was - textY(); // the text fading out stays where it was
    if (moved) stepText.querySelectorAll<HTMLElement>(':scope > .is-leaving').forEach((el) => el.style.setProperty('--_shift', `${(parseFloat(el.style.getPropertyValue('--_shift')) || 0) + moved}px`));
  }
  if (root.dataset.form === 'desktop') {
    const sized = new ResizeObserver(() => align());
    [left, right, lead, stepText, slideContext.contextEl, slideContext.returnBar].forEach((el) => sized.observe(el));
    app.onDispose(() => sized.disconnect());
  }
  app.bus.on('state', () => {
    slideContext.repaint();
    paintThreads();
  });
  app.bus.on('code-landed', ({ panel }) => views.some((v) => v.id === panel) && actor.send({ type: 'landed' }));

  // ← → while playing (not while typing or in a menu or dialog; toasts and tooltips are manual popovers, never in the way);
  // Esc pauses. The workbench's own Esc is held meanwhile (⌘K / ⌘P still open the palette, above the player)
  const playing = () => actor.getSnapshot().matches({ open: 'playing' });
  opts.holdCommands?.(playing);
  app.listen(window, 
    'keydown',
    (e) => {
      if ((!playing() && !form.move) || typing(e.target) || e.metaKey || e.ctrlKey || e.altKey || document.querySelector('dialog[open], [popover=auto]:popover-open')) return;
      if (e.key === 'Escape' && playing() && slideContext.dismissPreview()) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      const keys = { ArrowRight: 'next', ArrowLeft: 'prev', Escape: 'pause' } as const;
      const type = keys[e.key as keyof typeof keys];
      if (type && (type !== 'pause' || form.dismissible !== false)) {
        e.preventDefault();
        e.stopPropagation();
        if (form.move && type !== 'pause') form.move(type === 'next' ? 1 : -1);
        else actor.send({ type });
      }
    },
    true,
  );

  app.bus.on('walkthrough-open', ({ chapter, step, origin }) => {
    if (!app.walkthrough) return app.toast('No walkthrough for this review');
    requestedOrigin = origin;
    actor.send({ type: 'open', chapter, step });
    requestedOrigin = undefined;
  });
  // An open the reader didn't ask for (generation's show, the boot's deep link) waits on a fetch: a close meanwhile
  // cancels it, so a late answer never undoes the close. `autoOpen()` before the fetch, its result after.
  let closes = 0;
  let wasOpen = false;
  actor.subscribe((s) => {
    if (wasOpen && !s.matches('open')) closes++;
    wasOpen = s.matches('open');
  });
  const autoOpen = () => {
    const asked = closes;
    // one play: the boot's deep link (or an earlier show) may have opened it, and the reader may have moved on
    return (at: { chapter?: string; step?: string } = {}) => void (closes === asked && !actor.getSnapshot().matches('open') && actor.send({ type: 'open', ...at }));
  };
  // generation (src/review/generation.ts) shows a walkthrough as soon as it is playable, or one still being written
  app.onDispose(app.bus.on('walkthrough-show', async () => {
    const open = autoOpen();
    const w = decodeWalkthrough(await app.backend.walkthrough?.().catch(() => null));
    if (disposed) return;
    if (!w || !('version' in w)) return app.toast('The walkthrough is not ready to show yet');
    app.walkthrough = w;
    app.bus.emit('walkthrough', w);
    actor.send({ type: 'load', doc: w });
    open();
  }));
  app.onDispose(app.bus.on('walkthrough-load', async () => {
    const w = decodeWalkthrough(await app.backend.walkthrough?.().catch(() => null));
    if (disposed || !w || !('version' in w)) return;
    app.walkthrough = w;
    app.walkthroughIssues = null;
    actor.send({ type: 'load', doc: app.walkthrough });
    app.bus.emit('walkthrough', app.walkthrough);
  }));
  const bootOpen = autoOpen();
  const loaded = app.backend.walkthrough?.().then(
    (input) => {
      if (disposed) return;
      const w = decodeWalkthrough(input);
      app.walkthrough = w && 'version' in w ? w : null;
      app.walkthroughIssues = w && 'issues' in w ? w.issues : null;
      const link = opts.position === undefined ? deepLink(location.search) : opts.position?.read(); // first: once loaded, the URL follows the player
      actor.send({ type: 'load', doc: app.walkthrough });
      app.bus.emit('walkthrough', app.walkthrough);
      if (link && app.walkthrough && !pendingArtifact(app.progress.walkthrough)) bootOpen(link);
    },
    () => {},
  );

  // The slide rides in the URL (?walkthrough=<chapter>/<step>), so a reload, or the macOS app reloading a tab it
  // unloaded, comes back to it. The app (app/src/main.rs) also hears the player's state, for its menu.
  const native = (window as { __TAURI_INTERNALS__?: { invoke(cmd: string, args: object): Promise<unknown> } }).__TAURI_INTERNALS__;
  let told = '';
  actor.subscribe((s) => {
    if (s.context.doc) {
      const { chapter, step } = current(s.context);
      const at = s.matches('open') ? { chapter: chapter.id, step: step.id } : null;
      if (opts.position) opts.position.write(at);
      else if (opts.position === undefined) {
        const u = new URL(location.href);
        if (at) u.searchParams.set('walkthrough', `${at.chapter}/${at.step}`);
        else u.searchParams.delete('walkthrough');
        if (u.href !== location.href) history.replaceState(history.state, '', u);
      }
    }
    const state = !s.context.doc ? 'none' : s.matches({ open: 'paused' }) ? 'paused' : s.matches('open') ? 'playing' : 'closed';
    if (native && state !== told) native.invoke('walkthrough_state', { state: (told = state) }).catch(() => {});
  });
  // the app's Reviews menu: play (or resume), next and previous slide
  if (native)
    (window as { reviewroomWalkthrough?: (cmd: 'play' | 'next' | 'prev') => void }).reviewroomWalkthrough = (cmd) => {
      const s = actor.getSnapshot();
      if (cmd === 'play') {
        if (s.matches({ open: 'paused' })) actor.send({ type: 'resume' });
        else if (!s.matches('open')) app.bus.emit('walkthrough-open', {});
      } else if (s.matches('open')) actor.send({ type: cmd });
    };

  /** For `reviewroom slide-lint`: open a step in a theme, wait until the pane shows it and its code has
   *  landed, measure what is on screen. */
  async function audit(chapter: string, step: string, theme?: 'light' | 'dark', options: SlideAuditOptions = {}): Promise<StepAudit> {
    await loaded;
    if (!ctx().doc) throw new Error(app.walkthroughIssues ? `${WALKTHROUGH_FILE} is invalid: ${app.walkthroughIssues[0]}` : `no ${WALKTHROUGH_FILE}`);
    const priorProse = proseAudit;
    proseAudit = !!options.proseOnly;
    audits++;
    try {
      if (theme) {
        app.prefs = { ...app.prefs, theme }; // for this page only: not saved, the reviewer's pref stays as it is
        app.applyTheme();
      }
      actor.send({ type: 'open', chapter, step });
      const want = JSON.stringify(target(ctx()));
      // showing: the code has landed (or landing gave up: late)
      const { shown, late } = (await waitFor(actor.getSnapshot().children.pane!, (s) => s.matches('showing') && JSON.stringify(s.context.want) === want, { timeout: 15_000 })).context;
      // Normal pages retain their animation-aware audit; the headless renderer disables CSS motion before opening slides.
      await Promise.race([Promise.all(left.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => {}))), new Promise((r) => setTimeout(r, 1000))]);
      const settled = (await settle(left)) && !late;
      paintFocus(); // settle may have refreshed and replaced Pele nodes
      slideContext.syncOverflow();
      align(); // measured now, not on the observer's next frame
      const { chapter: ch, step: st } = current(ctx());
      return measure({ left, lead, text: stepText, context: slideContext.contextEl, pane: layer }, proseAudit ? null : shown, { lead: proseRemoved(ch.lead ?? ''), text: proseRemoved(st.text) }, settled);
    } finally {
      audits--;
      proseAudit = priorProse;
    }
  }
  app.onDispose(() => { disposed = true; slideContext.dispose(); actor.stop(); dispose(); if (old) drop(old); root.remove(); });
  return { actor, audit };
}

/** A walkthrough step as a card: where it is, its text, its code (compact: the links only), and a way to play the
 *  walkthrough from it. A walkthrough section that expands on a step embeds it like this. */
export async function renderWalkthroughPreview(app: ReviewApp, r: Extract<Ref, { type: 'tour' }>, opts: PreviewOptions) {
  // the page may not have loaded walkthrough.json yet
  const loaded = app.walkthrough ?? decodeWalkthrough(await app.backend.walkthrough?.().catch(() => null));
  const w = loaded && 'version' in loaded ? loaded : null;
  const ch = w?.chapters.find((c) => c.id === r.chapter);
  const i = ch?.steps.findIndex((s) => s.id === r.step) ?? -1;
  if (!ch || i < 0) return h('div', { class: 'rr-empty' }, 'This walkthrough slide no longer exists');
  const step = ch.steps[i];
  const text = h('div', { class: 'rr-prose rr-slide__text' });
  text.innerHTML = sanitizeProse(step.text); // a walkthrough can come from a PR
  const refs = stepRefs(step);
  const code = opts.compact
    ? refs.length ? [h('div', { class: 'rr-slide__refs' }, ...refs.map((x) => h('span', { class: 'rr-slide__ref' }, refIcon(parseRef(x)!), app.label(x))))] : []
    : await Promise.all(refs.map((x) => renderPreview(app, x, { compact: true })));
  const title = 'Play from here';
  const play = h('button', {
    class: 'rr-icon-btn',
    title,
    'aria-label': title,
    onclick: (e: MouseEvent) => {
      // from inside a thread popup: the player opens under the page, not behind the modal
      (e.currentTarget as Element).closest('dialog')?.close();
      app.bus.emit('walkthrough-open', { chapter: r.chapter, step: r.step });
    },
  }, icon('play', 14));
  // the play button sits on top: an embed shows a preview's first lines only
  return h('div', { class: 'rr-slide' }, h('div', { class: 'rr-slide__where' }, h('span', null, `${ch.title} · slide ${i + 1} of ${ch.steps.length}`), play), text, ...code);
}
