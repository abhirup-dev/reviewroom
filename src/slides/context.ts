// Quiet slide context footer (Prerequisites + Covered links) and ← Return crumb for Covered jumps.
// Rendered inside the walkthrough player's narration column on desktop, phone, and standalone export.
import { h, icon } from '../kernel/dom';
import { parseRef } from '../kernel/refs/refs.shared';
import type { Walkthrough } from './model.shared';
import type { PrereqAction, PrereqMatch } from './prerequisites.shared';

export type ReturnTarget = {
  chapter: string;
  step: string;
  chapterIndex: number;
  stepIndex: number;
  chapterTitle: string;
};

export type SlideContextDeps = {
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
  /** Optional prerequisite action handler (currently built-in assistant only; absent/unavailable = read-only). */
  prerequisites?: {
    available: () => boolean;
    state: (chapter: string, step: string, question: string) => PrereqMatch | null;
    trigger: (chapter: string, step: string, question: string, action: PrereqAction) => void;
  };
};

const PREREQ_TIP_LIVE = 'Concepts this slide assumes. Ask agent explains one in the report; Add to walkthrough weaves it into the slides.';
const PREREQ_TIP_READONLY = 'Concepts this slide assumes.';

/** Short slide destination badge, e.g. `Ch 1 · s3`. */
export function slideDest(chapterIndex: number, stepId: string, stepIndex: number): string {
  const stepLabel = stepId.length <= 10 ? stepId : `s${stepIndex + 1}`;
  return `Ch ${chapterIndex + 1} · ${stepLabel}`;
}

export type ContextSection = 'prerequisites' | 'covered';

export function createSlideContext(deps: SlideContextDeps) {
  const returnStack: ReturnTarget[] = [];
  const openRows = new Set<string>();
  const sectionOpen: Record<ContextSection, boolean> = { prerequisites: true, covered: true };
  let currentSlide: { doc: Walkthrough; chapter: number; step: number } | null = null;
  let lastKey = '';

  const returnBar = h('div', { class: 'rr-tour__return', hidden: true });
  const contextEl = h('div', { class: 'rr-tour__context', hidden: true });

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
            if (target) deps.returnTo(target);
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

  const renderSection = (section: ContextSection, title: string, body: HTMLElement, tip?: string, showInfo = false) => {
    const summary = h(
      'summary',
      { class: 'rr-tour__ctx-head', title: tip },
      icon('chevronDown', 12),
      h('span', { class: 'rr-tour__ctx-title' }, title),
      showInfo ? h('span', { class: 'rr-tour__ctx-info', 'aria-hidden': 'true' }, icon('info', 11)) : null,
    );
    const details = h('details', { class: 'rr-tour__ctx-section', 'data-section': section, open: sectionOpen[section] || undefined }, summary, body);
    details.addEventListener('toggle', () => { sectionOpen[section] = details.open; });
    return details;
  };

  const renderPrereq = (chapterId: string, stepId: string, question: string, interactive: boolean) => {
    const match = interactive ? (deps.prerequisites?.state(chapterId, stepId, question) ?? null) : null;
    const active = match?.action ?? null;
    const isOpen = openRows.has(question);
    const rowClass = 'rr-tour__prereq' + (active ? ' is-active' : '') + (isOpen ? ' is-open' : '') + (interactive ? '' : ' is-readonly');

    if (!interactive) {
      return h('li', { class: rowClass }, h('span', { class: 'rr-tour__prereq-q', title: question }, question));
    }

    const actionBtn = (action: PrereqAction, label: string, idleTip: string, stagedTip: string, sentTip: string) => {
      const on = active === action;
      const tip = on ? (match?.status === 'staged' ? stagedTip : sentTip) : idleTip;
      return h(
        'button',
        {
          type: 'button',
          class: 'rr-tour__prereq-btn' + (on ? ' is-on' : ''),
          'aria-pressed': String(on),
          title: tip,
          onclick: (e: MouseEvent) => {
            e.stopPropagation();
            if (on && match?.status === 'staged') openRows.delete(question);
            deps.prerequisites?.trigger(chapterId, stepId, question, action);
          },
        },
        on ? icon('check', 11) : null,
        h('span', null, label),
      );
    };

    const toggleRow = () => {
      if (openRows.has(question)) openRows.delete(question);
      else openRows.add(question);
      repaint();
    };

    return h(
      'li',
      { class: rowClass },
      h(
        'button',
        {
          type: 'button',
          class: 'rr-tour__prereq-q',
          title: question,
          'aria-expanded': String(isOpen || !!active),
          onclick: toggleRow,
        },
        question,
      ),
      h(
        'div',
        { class: 'rr-tour__prereq-actions' },
        actionBtn(
          'report',
          'Ask agent',
          'Ask the assistant to explain this prerequisite and add it to the report',
          'Staged for the report in Claude panel - click to undo',
          'Sent to the assistant for the report - click to open Claude panel',
        ),
        actionBtn(
          'walkthrough',
          'Add to walkthrough',
          'Ask the assistant to weave this prerequisite into the walkthrough slides',
          'Staged for the walkthrough in Claude panel - click to undo',
          'Sent to the assistant for the walkthrough - click to open Claude panel',
        ),
      ),
    );
  };

  const renderCovered = (doc: Walkthrough, label: string, ref: string) => {
    const r = parseRef(ref);
    if (r?.type === 'tour') {
      const ci = doc.chapters.findIndex((c) => c.id === r.chapter);
      const si = ci >= 0 ? doc.chapters[ci].steps.findIndex((s) => s.id === r.step) : -1;
      const dest = ci >= 0 && si >= 0 ? slideDest(ci, r.step, si) : `${r.chapter}/${r.step}`;
      const tip = ci >= 0 && si >= 0 ? `Jump to ${doc.chapters[ci].title} · slide ${si + 1}` : 'Jump to slide';
      return h(
        'li',
        { class: 'rr-tour__covered-row' },
        h(
          'button',
          {
            type: 'button',
            class: 'rr-tour__covered-btn',
            title: tip,
            onclick: () => deps.jumpSlide(r.chapter, r.step),
          },
          h('span', { class: 'rr-tour__covered-label' }, label),
          h('span', { class: 'rr-tour__covered-dest is-mono' }, dest),
        ),
      );
    }
    const docId = r?.type === 'doc' ? r.id : '';
    const dest = deps.hasReport && docId ? deps.docLabel(docId) : 'Report';
    if (!deps.hasReport) {
      return h(
        'li',
        { class: 'rr-tour__covered-row' },
        h(
          'span',
          { class: 'rr-tour__covered-btn is-static', title: 'Available in the full review report' },
          h('span', { class: 'rr-tour__covered-label' }, label),
          h('span', { class: 'rr-tour__covered-dest' }, dest),
        ),
      );
    }
    return h(
      'li',
      { class: 'rr-tour__covered-row' },
      h(
        'button',
        {
          type: 'button',
          class: 'rr-tour__covered-btn',
          title: `Open "${dest}" in the report`,
          onclick: () => deps.openDoc(ref),
        },
        h('span', { class: 'rr-tour__covered-label' }, label),
        h('span', { class: 'rr-tour__covered-dest' }, dest),
      ),
    );
  };

  const repaint = () => {
    if (!currentSlide) return;
    const { doc, chapter, step } = currentSlide;
    const ch = doc.chapters[chapter];
    const st = ch?.steps[step];
    const prereqs = st?.prerequisites ?? [];
    const covered = st?.covered ?? [];
    contextEl.hidden = !prereqs.length && !covered.length;
    if (contextEl.hidden) {
      contextEl.replaceChildren();
      return;
    }
    const sections: HTMLElement[] = [];
    if (prereqs.length) {
      const interactive = !!deps.prerequisites?.available();
      const list = h('ul', { class: 'rr-tour__prereqs' }, ...prereqs.map((q) => renderPrereq(ch.id, st.id, q, interactive)));
      sections.push(
        renderSection(
          'prerequisites',
          'Prerequisites',
          list,
          interactive ? PREREQ_TIP_LIVE : PREREQ_TIP_READONLY,
          interactive,
        ),
      );
    }
    if (covered.length) {
      const list = h('ul', { class: 'rr-tour__covered' }, ...covered.map((c) => renderCovered(doc, c.label, c.ref)));
      sections.push(renderSection('covered', 'Covered', list));
    }
    contextEl.replaceChildren(...sections);
  };

  const setSectionOpen = (section: ContextSection, open: boolean) => {
    sectionOpen[section] = open;
    const el = contextEl.querySelector<HTMLDetailsElement>(`details[data-section="${section}"]`);
    if (el) el.open = open;
  };

  const paint = (doc: Walkthrough, chapter: number, step: number) => {
    const ch = doc.chapters[chapter];
    const st = ch?.steps[step];
    const key = ch && st ? `${ch.id}/${st.id}` : '';
    if (key !== lastKey) {
      openRows.clear();
      lastKey = key;
    }
    currentSlide = { doc, chapter, step };
    if (ch && st) syncPosition(ch.id, st.id);
    repaint();
  };

  return { returnBar, contextEl, paint, repaint, pushReturn, clearReturn, setSectionOpen, sectionOpen: () => ({ ...sectionOpen }) };
}
