// A slide's "Also in the walkthrough" (covered) and "Clarify" (prerequisites) sections, their toggles in the actions row,
// and the ← Return crumb for covered jumps. On the desktop and in standalone export the sections open under the prose on
// a slide that fits, with no toggles. A long slide (or one whose sections don't fit) folds them and shows the toggles
// (with counts): a toggle opens its section, a hover on it previews the list in a card, reading the prose to its end
// opens them, and the arrow on the open sections folds them away. The phone always shows them open.
import { h, icon } from '../kernel/dom';
import { menuItem, popMenu } from '../kernel/menus';
import { parseRef } from '../kernel/refs/refs.shared';
import type { Walkthrough } from './model.shared';
import { PREREQ_ACTIONS, type PrereqAction } from './prerequisites.shared';
import type { PrereqControls } from './player';
import { clarificationRow, slideClarifications, trackClarificationMoves } from './prerequisites';
import { LONG_WORDS, wordsOf } from './fit';

type ReturnTarget = {
  chapter: string;
  step: string;
  chapterIndex: number;
  stepIndex: number;
  chapterTitle: string;
};

type SlideContextDeps = {
  /** Human label for an rr:doc/<id> target. */
  docLabel: (id: string) => string;
  /** False in standalone HTML export, where there is no report to open. */
  hasReport: boolean;
  /** Jump to another walkthrough slide, recording the origin for ← Return. */
  jumpSlide: (chapter: string, step: string) => void;
  /** Open a report section (rr:doc/<id>). */
  openDoc: (ref: string) => void;
  /** Jump back to a saved ReturnTarget without pushing onto the return stack. */
  returnTo: (target: ReturnTarget) => void;
  prerequisites?: PrereqControls;
  reportHas?: (id: string) => boolean;
  openQuestion?: (thread: string) => void;
  /** False where the sections always show open (the phone): no toggles, no folding. Default true. */
  collapsible?: () => boolean;
  /** Narration scroll container (used to check visibility and scroll to open sections). */
  scroller?: () => HTMLElement | null;
  /** True when the narration overflows its column: a slide that would folds its sections. */
  overflows?: () => boolean;
  /** Runs once the slide has laid out (the overflow check). */
  afterLayout?: (run: () => void) => void;
};

const PREREQ_TIP_LIVE = 'What this slide assumes you know. Ask has the agent explain one in the report or weave it into the walkthrough.';
const PREREQ_TIP_READONLY = 'What this slide assumes you know.';

/** Short slide destination badge, e.g. `Ch 1 · s3`. */
function slideDest(chapterIndex: number, stepId: string, stepIndex: number): string {
  const stepLabel = stepId.length <= 10 ? stepId : `s${stepIndex + 1}`;
  return `Ch ${chapterIndex + 1} · ${stepLabel}`;
}

type ContextSection = 'prerequisites' | 'covered';
// shown in this order: where the slide's ideas go on first, then what it assumes
const SECTIONS: ContextSection[] = ['covered', 'prerequisites'];
const LABELS: Record<ContextSection, string> = { prerequisites: 'Clarify', covered: 'Also in the walkthrough' };
const CLARIFICATION_LABEL = { working: 'Working', queued: 'Queued', failed: 'Retry', ready: 'Ready' };
const clarificationStatus = (requests: ReturnType<PrereqControls['requests']>) => {
  const status = (['working', 'queued', 'failed', 'ready'] as const).find((value) => requests.some((thread) => thread.clarification.status === value));
  return status ? CLARIFICATION_LABEL[status] : '';
};

function paintToggle(button: HTMLButtonElement, section: ContextSection, open: boolean, count: number, status: string) {
  button.hidden = count === 0;
  button.setAttribute('aria-expanded', String(open));
  button.removeAttribute('title'); // a hover previews the list
  button.setAttribute('aria-label', `${open ? 'Hide' : 'Show'} “${LABELS[section]}” (${status || count})`);
  button.replaceChildren(h('span', null, LABELS[section]), h('span', { class: 'rr-tour__ctx-count' }, status || String(count)), icon('chevronDown', 12));
}
const COVERED_TIP = 'Where this slide\'s ideas come up elsewhere';
const HOVER_OPEN_MS = 150; // hover intent before a closed toggle previews its list
const HOVER_CLOSE_MS = 120; // grace to cross from the toggle to its card

/** The ← Return crumb: where a Covered jump came from, popped by Return or by navigating back there. */
function createReturnCrumb(returnTo: (target: ReturnTarget) => void) {
  const returnStack: ReturnTarget[] = [];
  const returnBar = h('div', { class: 'rr-tour__return', hidden: true });

  const paintReturn = () => {
    const top = returnStack.at(-1);
    returnBar.hidden = !top;
    if (!top) {
      returnBar.replaceChildren();
      return;
    }
    const dest = slideDest(top.chapterIndex, top.step, top.stepIndex);
    returnBar.replaceChildren(
      h(
        'button',
        {
          type: 'button',
          class: 'rr-tour__return-btn',
          title: `Return to ${top.chapterTitle} · slide ${top.stepIndex + 1}`,
          onclick: () => {
            const target = returnStack.pop();
            paintReturn();
            if (target) returnTo(target);
          },
        },
        icon('back', 12),
        h('span', null, `Return to ${dest}`),
      ),
      h(
        'button',
        {
          type: 'button',
          class: 'rr-icon-btn rr-tour__return-dismiss',
          title: 'Dismiss return link',
          'aria-label': 'Dismiss return link',
          onclick: () => clearReturn(),
        },
        icon('close', 12),
      ),
    );
  };

  const pushReturn = (from: ReturnTarget) => {
    const prev = returnStack.at(-1);
    if (!prev || prev.chapter !== from.chapter || prev.step !== from.step) returnStack.push(from);
    paintReturn();
  };

  const syncPosition = (chapter: string, step: string) => {
    const top = returnStack.at(-1);
    if (top && top.chapter === chapter && top.step === step) {
      returnStack.pop();
      paintReturn();
    }
  };

  const clearReturn = () => {
    if (!returnStack.length) return;
    returnStack.length = 0;
    paintReturn();
  };

  return { returnBar, pushReturn, syncPosition, clearReturn };
}

type ToggleHooks = {
  /** Open and wholly on screen: a hover has nothing to show. */
  inView: (s: ContextSection) => boolean;
  /** True while a top-layer Ask menu opened from the preview card is active: hold the card open. */
  hold: () => boolean;
  toggle: (s: ContextSection) => void;
  previewing: () => ContextSection | null;
  preview: (s: ContextSection | null) => void;
};

/** The sections' toggles in the actions row, and the card a hover previews a list in when it isn't on screen. */
function createToggles(hooks: ToggleHooks) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const card = h('div', { class: 'rr-tour__ctx-card', hidden: true });
  const buttons = Object.fromEntries(
    SECTIONS.map((s) => [
      s,
      h('button', {
        type: 'button',
        class: 'rr-btn rr-btn--small rr-tour__ctx-toggle',
        'data-section': s,
        hidden: true,
        onclick: () => {
          clearTimeout(timer);
          hooks.toggle(s);
        },
      }),
    ]),
  ) as Record<ContextSection, HTMLButtonElement>;
  const toggles = h('div', { class: 'rr-tour__ctx-toggles', hidden: true }, buttons.covered, buttons.prerequisites, card);
  // a mouse resting on a toggle previews its list above the row unless it is already on screen; the card stays while the
  // pointer is in it
  toggles.addEventListener('pointerover', (e) => {
    if (e.pointerType !== 'mouse') return;
    clearTimeout(timer);
    const s = (e.target as Element).closest<HTMLElement>('.rr-tour__ctx-toggle')?.dataset.section as ContextSection | undefined;
    if (!s) return;
    if (hooks.inView(s)) hooks.preview(null);
    else if (hooks.previewing()) hooks.preview(s);
    else timer = setTimeout(() => hooks.preview(s), HOVER_OPEN_MS);
  });
  toggles.addEventListener('pointerleave', () => {
    if (hooks.hold()) return;
    clearTimeout(timer);
    timer = setTimeout(() => hooks.preview(null), HOVER_CLOSE_MS);
  });
  toggles.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && hooks.previewing()) {
      e.stopPropagation();
      hooks.preview(null);
    }
  });
  return { toggles, card, buttons, cancel: () => clearTimeout(timer), scheduleClose: () => { clearTimeout(timer); timer = setTimeout(() => hooks.preview(null), HOVER_CLOSE_MS); } };
}

const renderSection = (section: ContextSection, body: HTMLElement, tip: string) =>
  h(
    'div',
    { class: 'rr-tour__ctx-section', 'data-section': section },
    h('div', { class: 'rr-tour__ctx-head' }, h('span', { class: 'rr-tour__ctx-title', title: tip }, LABELS[section])),
    body,
  );

/** True when `el` sits wholly below the top of `top` and above the top of `bottom`. */
function whollyBetween(el: Element, top: Element | null, bottom: Element): boolean {
  const r = el.getBoundingClientRect();
  return r.top >= (top?.getBoundingClientRect().top ?? 0) - 1 && r.bottom <= bottom.getBoundingClientRect().top + 1;
}

const ASK_ITEMS = (['report', 'walkthrough'] as const).map((action) => ({
  action, ...PREREQ_ACTIONS[action],
}));

type MenuHooks = { open: (close: () => void) => void; close: (close: () => void) => void };

/** A prerequisite: an elbow (it follows from the slide), the question in quotes and, with the assistant there, one Ask
 *  button at the right whose popover menu says what each action does. The button holds its column whether shown or not:
 *  a hover only fades it in, so nothing moves under the pointer. */
function renderPrereq(question: string, interactive: boolean, trigger: (a: PrereqAction) => void, menu: MenuHooks) {
  const rowClass = 'rr-tour__prereq' + (interactive ? '' : ' is-readonly');
  const mark = h('span', { class: 'rr-tour__prereq-mark' }, icon('elbow', 14));
  const q = h('span', { class: 'rr-tour__prereq-q' }, question);
  if (!interactive) return h('li', { class: rowClass }, mark, q);

  const wrap = h('div', { class: 'rr-tour__prereq-actions' });
  let closeMenu: (() => void) | null = null;
  let closedBySelf = false;
  const ask = h(
    'button',
    {
      type: 'button',
      class: 'rr-tour__prereq-ask',
      'aria-haspopup': 'menu',
      'aria-expanded': 'false',
      title: 'Ask the agent about this prerequisite',
      // popover light-dismiss fires on pointerdown before click; remember it so clicking Ask toggles closed
      onpointerdown: () => { closedBySelf = !!closeMenu; },
      onclick: (e: MouseEvent) => {
        e.stopPropagation();
        if (closedBySelf || closeMenu) {
          closedBySelf = false;
          closeMenu?.();
          return;
        }
        wrap.classList.add('is-open');
        let closeThis: (() => void) | null = null;
        closeMenu = closeThis = popMenu(
          ask,
          (close) => ASK_ITEMS.map((it) => menuItem(it.menu, () => { close(); trigger(it.action); }, { icon: it.icon, title: `Ask the agent to ${it.what}` })),
          {
            placement: 'top-end',
            onClose: () => {
              closeMenu = null;
              wrap.classList.remove('is-open');
              if (closeThis) menu.close(closeThis);
            },
          },
        );
        menu.open(closeThis);
      },
    },
    icon('sparkle', 12),
    h('span', null, 'Ask'),
    icon('chevronDown', 10),
  );
  wrap.append(ask);
  return h('li', { class: rowClass }, mark, q, wrap);
}

export function createSlideContext(deps: SlideContextDeps) {
  // per slide: which sections are open, and which the reader opened or closed themselves (those the slide's own rules
  // leave alone)
  const sectionOpen: Record<ContextSection, boolean> = { prerequisites: true, covered: true };
  const touched: Record<ContextSection, boolean> = { prerequisites: false, covered: false };
  let preview: ContextSection | null = null;
  // active top-layer Ask menu: holds the hover preview card open while interacted with, and closes on repaint/hide/dispose
  let openMenus = 0;
  let activeMenu: (() => void) | null = null;
  const closeMenus = () => {
    const close = activeMenu;
    activeMenu = null;
    close?.();
  };
  // the slide is long, or its sections don't fit: only then do they fold, with toggles to bring them back
  let crowded = false;
  const collapsible = () => deps.collapsible?.() ?? true;
  let currentSlide: { doc: Walkthrough; chapter: number; step: number } | null = null;
  let lastKey = '';

  const { returnBar, pushReturn, syncPosition, clearReturn } = createReturnCrumb((target) => deps.returnTo(target));
  const contextEl = h('div', { class: 'rr-tour__context', hidden: true });
  const fold = h(
    'button',
    {
      type: 'button',
      class: 'rr-icon-btn rr-tour__ctx-fold',
      title: 'Hide these sections',
      'aria-label': 'Hide these sections',
      onclick: () => {
        for (const s of SECTIONS) {
          sectionOpen[s] = false;
          touched[s] = true;
        }
        preview = null;
        repaint();
      },
    },
    icon('chevronDown', 12),
  );
  const showPreview = (s: ContextSection | null) => {
    if (preview === s) return;
    preview = s;
    repaint();
  };
  const scroller = () => deps.scroller?.() ?? contextEl.parentElement;
  // an open section sits wholly in the narration's scroller, above the sticky actions row
  const inView = (s: ContextSection) => {
    const el = contextEl.querySelector(`.rr-tour__ctx-section[data-section="${s}"]`);
    return sectionOpen[s] && !!el && whollyBetween(el, scroller(), toggles);
  };
  const { toggles, card, buttons: toggleBtns, cancel: cancelHover, scheduleClose } = createToggles({
    inView,
    hold: () => openMenus > 0,
    toggle: (s) => {
      // an open section scrolled out of view: a click takes the reader to it (the sections close the narration)
      if (sectionOpen[s] && preview === s) {
        preview = null;
        repaint();
        const sc = scroller();
        const smooth = !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        sc?.scrollTo?.({ top: sc.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
        return;
      }
      preview = null;
      sectionOpen[s] = !sectionOpen[s];
      touched[s] = true;
      repaint();
    },
    previewing: () => preview,
    preview: showPreview,
  });
  const menuHooks: MenuHooks = {
    open: (close) => {
      activeMenu = close;
      openMenus++;
    },
    close: (close) => {
      if (activeMenu === close) activeMenu = null;
      openMenus = Math.max(0, openMenus - 1);
      if (openMenus === 0 && preview && !toggles.matches(':hover')) scheduleClose();
      if (deferred) repaint();
    },
  };
  let deferred = false;
  const refresh = () => {
    if (activeMenu) deferred = true;
    else repaint();
  };

  const trackMoves = trackClarificationMoves();
  const renderCovered = (doc: Walkthrough, label: string, ref: string, clarified: boolean, arriving: boolean) => {
    const r = parseRef(ref);
    const row = (tag: 'button' | 'span', attrs: Record<string, unknown>, dest: string, mono = false) =>
      h('li', { class: 'rr-tour__covered-row' + (arriving ? ' is-arriving' : '') }, h(tag, attrs, h('span', { class: 'rr-tour__covered-mark' }, icon('arrowRight', 12)), h('span', { class: 'rr-tour__covered-label' }, label), clarified ? null : h('span', { class: 'rr-tour__covered-dest' + (mono ? ' is-mono' : '') }, dest)));
    if (r?.type === 'tour') {
      const ci = doc.chapters.findIndex((c) => c.id === r.chapter);
      const si = ci >= 0 ? doc.chapters[ci].steps.findIndex((s) => s.id === r.step) : -1;
      const dest = ci >= 0 && si >= 0 ? slideDest(ci, r.step, si) : `${r.chapter}/${r.step}`;
      const tip = ci >= 0 && si >= 0 ? `Jump to ${doc.chapters[ci].title} · slide ${si + 1}` : 'Jump to slide';
      return row('button', { type: 'button', class: 'rr-tour__covered-btn', title: tip, onclick: () => deps.jumpSlide(r.chapter, r.step) }, dest, true);
    }
    const docId = r?.type === 'doc' ? r.id : '';
    const dest = deps.hasReport && docId ? deps.docLabel(docId) : 'Report';
    if (!deps.hasReport) return row('span', { class: 'rr-tour__covered-btn is-static', title: 'In full report' }, dest);
    return row('button', { type: 'button', class: 'rr-tour__covered-btn', title: `Open "${dest}" in the report`, onclick: () => deps.openDoc(ref) }, dest);
  };

  const repaint = () => {
    deferred = false;
    closeMenus();
    if (!currentSlide) return;
    const { doc, chapter, step } = currentSlide;
    const ch = doc.chapters[chapter];
    const st = ch?.steps[step];
    const { covered, moved, open: requests, questions: prereqs } = slideClarifications(st, deps.prerequisites?.requests(ch.id, st.id) ?? []);
    const arriving = trackMoves(lastKey, moved);
    const interactive = !!deps.prerequisites?.available();
    const row = (question: string) => {
      const thread = requests.find((t) => t.messages[0].body === question);
      if (!thread) return renderPrereq(question, interactive, (action) => { preview = null; deps.prerequisites?.trigger(ch.id, st.id, question, action); }, menuHooks);
      return clarificationRow(thread, doc, deps);
    };
    const present = SECTIONS.filter((s) => (s === 'prerequisites' ? prereqs : covered).length > 0);
    const folds = collapsible() && crowded;
    const body = (s: ContextSection) =>
      s === 'prerequisites'
        ? renderSection(
            s,
            h('ul', { class: 'rr-tour__prereqs' }, ...prereqs.map(row)),
            interactive ? PREREQ_TIP_LIVE : PREREQ_TIP_READONLY,
          )
        : renderSection(s, h('ul', { class: 'rr-tour__covered' }, ...covered.map((c) => renderCovered(doc, c.label, c.ref, moved.has(c.ref), arriving.has(c.ref)))), COVERED_TIP);

    const shown = present.filter((s) => !folds || sectionOpen[s]);
    contextEl.hidden = !shown.length;
    contextEl.replaceChildren(...(shown.length && folds ? [fold] : []), ...shown.map(body));

    if (preview && (!folds || !present.includes(preview))) preview = null;
    card.hidden = !preview;
    const hint = preview && sectionOpen[preview] ? 'Click to scroll to it' : 'Click to keep it open';
    card.replaceChildren(...(preview ? [body(preview), h('div', { class: 'rr-tour__ctx-hint' }, hint)] : []));

    toggles.hidden = !folds || !present.length;
    paintToggle(toggleBtns.covered, 'covered', sectionOpen.covered, covered.length, '');
    paintToggle(toggleBtns.prerequisites, 'prerequisites', sectionOpen.prerequisites, prereqs.length, sectionOpen.prerequisites ? '' : clarificationStatus(requests));
  };

  /** The reader reached the end of the prose: open what the slide folded and the reader left alone. True if any opened. */
  const reachedEnd = () => {
    if (!currentSlide || !collapsible() || !crowded) return false;
    const closed = SECTIONS.filter((s) => !sectionOpen[s] && !touched[s] && toggleBtns[s].hidden === false);
    if (!closed.length) return false;
    for (const s of closed) sectionOpen[s] = true;
    repaint();
    return true;
  };

  /** Re-check overflow synchronously after layout settles (used by afterLayout, resize/mermaid, and slide-lint audit). */
  const syncOverflow = () => {
    if (!currentSlide || crowded || !collapsible() || contextEl.hidden || !deps.overflows?.()) return;
    crowded = true;
    for (const s of SECTIONS) if (!touched[s]) sectionOpen[s] = false;
    repaint();
  };

  /** Close an active hover preview card (and cancel any pending hover timer). True if a preview was open. */
  const dismissPreview = () => {
    cancelHover();
    if (!preview) return false;
    preview = null;
    repaint();
    return true;
  };

  /** Dismiss transient UI (open Ask menus, hover preview and timers) when hiding or disposing the player. */
  const close = () => {
    cancelHover();
    closeMenus();
    if (preview) {
      preview = null;
      card.hidden = true;
      card.replaceChildren();
    }
  };

  const paint = (doc: Walkthrough, chapter: number, step: number) => {
    const ch = doc.chapters[chapter];
    const st = ch?.steps[step];
    const key = ch && st ? `${ch.id}/${st.id}` : '';
    const fresh = key !== lastKey;
    if (fresh) {
      lastKey = key;
      cancelHover();
      preview = null;
      // a long slide starts folded; one that fits starts open with no toggles, and folds once laid out if it overflows
      // after all
      crowded = !!st && wordsOf(st.text) > LONG_WORDS;
      for (const s of SECTIONS) {
        sectionOpen[s] = !crowded;
        touched[s] = false;
      }
    }
    currentSlide = { doc, chapter, step };
    if (ch && st) syncPosition(ch.id, st.id);
    repaint();
    if (!crowded && collapsible() && !contextEl.hidden && deps.overflows) {
      const check = () => { if (lastKey === key) syncOverflow(); };
      if (deps.afterLayout) deps.afterLayout(check);
      else check();
    }
  };

  return {
    returnBar,
    contextEl,
    toggles,
    paint,
    repaint: refresh,
    syncOverflow,
    reachedEnd,
    dismissPreview,
    close,
    pushReturn,
    clearReturn,
    dispose: close,
  };
}
