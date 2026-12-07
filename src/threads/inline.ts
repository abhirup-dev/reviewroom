// A thread inside the code, under the lines it is on: its latest message, Open (the thread, to read and reply) and a
// tick that resolves it. One card for the review's diff and the walkthrough's code (both are the code
// view, review/code.ts, which takes it through provideInlineThread). A resolved thread folds to one line.
import { authorMark, authorName, h, icon, plural } from '../kernel/dom';
import { authorOf, threadAccess } from '../kernel/state/threads.shared';
import { plainExcerpt } from '../kernel/markdown';
import type { Thread } from '../kernel/state/model.shared';
import type { ReviewApp } from '../app';

export function inlineThreadCard(app: ReviewApp, t: Thread): HTMLElement {
  const threads = app.services.threads;
  const open = (focusComposer = false) => app.bus.emit('open-thread', { id: t.id, focusComposer });
  const canResolve = threadAccess(t).toggle;
  const resolve = canResolve
    ? h(
        'button',
        {
          class: 'rr-ithread__resolve' + (t.status === 'resolved' ? ' is-on' : ''),
          title: t.status === 'open' ? 'Resolve thread' : 'Reopen thread',
          'aria-label': t.status === 'open' ? 'Resolve' : 'Reopen',
          onclick: (e: Event) => { e.stopPropagation(); void threads.setStatus(t.id, t.status === 'open' ? 'resolved' : 'open'); },
        },
        icon('check', 16),
      )
    : null;

  if (t.status === 'resolved') {
    const first = t.messages[0];
    return h(
      'div',
      { class: 'rr-inline-thread-wrap' },
      h(
        'div',
        { class: 'rr-ithread is-resolved', 'data-thread': t.id },
        h('button', { class: 'rr-ithread__folded', title: `Open thread · ${plural(t.messages.length, 'message')} · resolved`, onclick: () => open() }, h('span', { class: 'rr-ithread__state' }, 'Resolved'), h('span', { class: 'rr-ithread__excerpt' }, plainExcerpt(first?.body ?? '', 110))),
        resolve,
      ),
    );
  }

  // the latest word only: the whole conversation is one click away, in the Threads window
  const last = t.messages[t.messages.length - 1];
  const unread = threads.hasReply(t);
  const by = last && authorOf(last);
  return h(
    'div',
    { class: 'rr-inline-thread-wrap' },
    h(
      'div',
      { class: 'rr-ithread is-row' + (unread ? ' has-new' : ''), 'data-thread': t.id },
      h('span', { class: 'rr-tw-item__dot' + (unread ? ' is-on' : ''), 'aria-hidden': 'true' }),
      h(
        'button',
        { class: 'rr-ithread__latest', title: `Open thread · ${plural(t.messages.length, 'message')}`, onclick: () => open() },
        // the agent by its mark alone, as in the Threads list; anyone else by name
        by?.kind === 'agent' ? authorMark(by, 14) : h('b', null, by ? authorName(by) : 'You'),
        ' ',
        plainExcerpt(last?.body ?? '', 160),
      ),
      h('button', { class: 'rr-btn rr-btn--small', title: 'Open thread', onclick: () => open(true) }, 'Open'),
      resolve,
    ),
  );
}
