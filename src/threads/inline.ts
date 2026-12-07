// A thread inside the code, under the lines it is on: the conversation itself, a Reply field that opens the thread's
// composer, and a tick that resolves it. One card for the review's diff and the walkthrough's code (both are the code
// view, review/code.ts, which takes it through provideInlineThread). A resolved thread folds to one line.
import { h, icon, plural } from '../kernel/dom';
import { plainExcerpt } from '../kernel/markdown';
import type { Thread } from '../kernel/state/model.shared';
import type { ReviewApp } from '../app';
import { messageList } from './messages';

/** The most messages a card shows; the rest are a click away, in the thread itself. */
const SHOWN = 4;

export function inlineThreadCard(app: ReviewApp, t: Thread): HTMLElement {
  const threads = app.services.threads;
  const open = (focusComposer = false) => app.bus.emit('open-thread', { id: t.id, focusComposer });
  const canResolve = !t.gh || (t.status === 'open' ? t.gh.canResolve : t.gh.canUnresolve);
  const resolve = canResolve
    ? h(
        'button',
        {
          class: 'rr-ithread__resolve' + (t.status === 'resolved' ? ' is-on' : ''),
          title: t.status === 'open' ? 'Mark resolved: hides the highlight and margin chip' : 'Reopen this thread',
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

  const hidden = Math.max(0, t.messages.length - SHOWN);
  const unread = threads.unreadAgent(t);
  const reply = h('input', {
    class: 'rr-ithread__field',
    placeholder: t.gh ? (t.gh.canReply ? 'Reply on GitHub…' : 'Replies are closed on GitHub') : 'Reply…',
    'aria-label': 'Reply',
    readonly: true, // the thread's own composer takes the words (editor, drafts, links)
    disabled: !!t.gh && !t.gh.canReply,
    onfocus: () => open(true),
    onclick: () => open(true),
  });
  return h(
    'div',
    { class: 'rr-inline-thread-wrap' },
    h(
      'div',
      { class: 'rr-ithread' + (unread ? ' has-new' : ''), 'data-thread': t.id },
      h(
        'div',
        { class: 'rr-ithread__head' },
        h('span', null, t.title ?? app.anchorLabel(t.anchor)),
        unread ? h('span', { class: 'rr-ithread__new' }, 'new reply') : null,
        h('span', { class: 'rr-toolbar__spacer' }),
        h('button', { class: 'rr-icon-btn', title: 'Open this thread', 'aria-label': 'Open this thread', onclick: () => open() }, icon('maximize', 12)),
      ),
      hidden ? h('button', { class: 'rr-link-btn rr-ithread__earlier', onclick: () => open() }, plural(hidden, 'earlier message')) : null,
      messageList(app, t.messages.slice(hidden)),
      h('div', { class: 'rr-ithread__reply' }, reply, resolve),
    ),
  );
}
