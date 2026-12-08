import type { ReviewApp } from '../app';
import { h, icon, uid } from '../kernel/dom';
import type { Thread } from '../kernel/state/model.shared';
import type { PrereqControls } from './player';
import type { Step, Walkthrough } from './model.shared';
import { parseRef } from '../kernel/refs/refs.shared';
import { PREREQ_ACTIONS } from './prerequisites.shared';

export type ClarificationThread = Thread & { clarification: NonNullable<Thread['clarification']> };

export function slideClarifications(step: Step, requests: ClarificationThread[]) {
  const asked = step.prerequisites ?? [];
  const covered = step.covered ?? [];
  const moved = new Set<string>();
  const open = requests.filter(({ clarification, messages }) => {
    const { status, target } = clarification;
    if (status !== 'ready' || !target || asked.includes(messages[0].body) || !covered.some((entry) => entry.ref === target)) return true;
    moved.add(target);
    return false;
  });
  return { covered, moved, open, questions: [...new Set([...asked, ...open.map((t) => t.messages[0].body)])] };
}

/** Animate live moves on the current slide, once per answer. */
export function trackClarificationMoves() {
  let previous: { slide: string; targets: ReadonlySet<string> } | undefined;
  return (slide: string, targets: ReadonlySet<string>) => {
    const before = previous?.slide === slide ? previous.targets : targets;
    previous = { slide, targets };
    return new Set([...targets].filter((target) => !before.has(target)));
  };
}

export function clarificationControls(app: ReviewApp): PrereqControls {
  return {
    available: () => !!app.meta.clarification,
    requests: (chapter, step) => app.state.threads.filter((t): t is ClarificationThread =>
      !!t.clarification && t.anchor.kind === 'tour' && t.anchor.chapter === chapter && t.anchor.step === step),
    trigger: (chapter, step, question, destination) => app.apply({
      op: 'createThread', id: uid('t_'), msgId: uid('m_'), anchor: { kind: 'tour', chapter, step },
      body: question, author: 'you', clarification: destination,
    }),
    retry: (threadId) => app.apply({ op: 'retryClarification', threadId }),
  };
}

type AnswerNavigation = {
  jumpSlide: (chapter: string, step: string) => void;
  openDoc: (ref: string) => void;
  reportHas?: (id: string) => boolean;
  openQuestion?: (thread: string) => void;
  prerequisites?: PrereqControls;
};

export function clarificationRow(thread: ClarificationThread, doc: Walkthrough, nav: AnswerNavigation) {
  const { status, destination, error } = thread.clarification;
  const where = PREREQ_ACTIONS[destination].where;
  const label = {
    queued: `Queued for ${where}`,
    working: `Working on ${where}…`,
    failed: error ?? 'Clarification failed',
    ready: '',
  }[status];
  return h('li', { class: 'rr-tour__prereq is-active' + (status === 'working' ? ' is-working' : '') },
    h('span', { class: 'rr-tour__prereq-mark' }, icon(status === 'working' ? 'round' : 'elbow', 14)),
    h('span', { class: 'rr-tour__prereq-q' }, thread.messages[0].body),
    h('span', null, label ? h('span', { role: 'status' }, label) : null, answerAction(thread, doc, nav)),
  );
}

function answerAction(thread: ClarificationThread, doc: Walkthrough, nav: AnswerNavigation) {
  const { id, clarification: { status, target } } = thread;
  const button = (label: string, onclick: () => void) => h('button', { class: 'rr-link-btn', onclick }, label);
  if (status === 'failed' && nav.prerequisites?.available()) return button('Retry', () => nav.prerequisites?.retry(id));
  if (status !== 'ready' || !target) return null;
  const ref = parseRef(target);
  if (ref?.type === 'tour' && doc.chapters.some((c) => c.id === ref.chapter && c.steps.some((step) => step.id === ref.step))) {
    return button('View clarification', () => nav.jumpSlide(ref.chapter, ref.step));
  }
  if (ref?.type === 'doc' && nav.reportHas?.(ref.id)) return button('View clarification', () => nav.openDoc(target));
  return button('Open question', () => nav.openQuestion?.(id));
}
