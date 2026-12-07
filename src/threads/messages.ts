// A thread's messages, one after another: the thread popup's, the recap's and the inline card's.
import { agentMark, avatarUrl, h, relTime } from '../kernel/dom';
import { AGENT } from '../kernel/agent';
import { renderMarkdown } from '../kernel/markdown';
import type { Thread } from '../kernel/state/model.shared';
import { currentRound } from '../kernel/state/ops.shared';
import type { ReviewApp } from '../app';

/** Yours this round, not sent yet: it goes to the agent with the round. */
const queued = (app: ReviewApp, m: Thread['messages'][number]) =>
  m.author === 'you' && !m.gh && m.round === app.state.round && currentRound(app.state)?.status === 'open';

/** `actions` adds a message's own controls (given its body, for editing in place). */
export function messageList(app: ReviewApp, msgs: Thread['messages'], actions?: (m: Thread['messages'][number], body: HTMLElement) => HTMLElement | null) {
  const list = h('div', { class: 'rr-thread__msgs' });
  for (const m of msgs) {
    const body = h('div', { class: 'rr-msg__body rr-prose', html: renderMarkdown(m.body) });
    // a link to another comment on this PR opens its thread here instead of on github.com
    body.addEventListener('click', (e) => {
      const a = (e.target as Element).closest('a[href]') as HTMLAnchorElement | null;
      const id = a && !e.metaKey && !e.ctrlKey && app.services.threads.githubThreadFor(a.href);
      if (id) {
        e.preventDefault();
        app.bus.emit('open-thread', { id });
      }
    });
    list.append(
      h(
        'article',
        { class: `rr-msg rr-msg--${m.author}` },
        m.gh?.avatar
          ? h('img', { class: 'rr-avatar rr-avatar--gh', src: avatarUrl(m.gh.avatar, 48), alt: '', loading: 'lazy' })
          : m.author === 'agent' && !m.gh
            ? h('div', { class: 'rr-avatar rr-avatar--agent', 'aria-hidden': 'true' }, agentMark(16))
            : h('div', { class: 'rr-avatar', 'aria-hidden': 'true' }, m.gh ? m.gh.login[0].toUpperCase() : 'Y'),
        h(
          'div',
          { class: 'rr-msg__main' },
          h(
            'div',
            { class: 'rr-msg__meta' },
            h('strong', null, m.gh ? m.gh.login : m.author === 'agent' ? AGENT.name : 'You'),
            m.gh ? h('a', { class: 'rr-muted', href: m.gh.url, target: '_blank', rel: 'noopener', title: 'Open on GitHub' }, relTime(m.at)) : h('span', { class: 'rr-muted' }, relTime(m.at)),
            m.gh?.pending ? h('span', { class: 'rr-pill rr-pill--draft', title: 'Private until review submission' }, 'draft') : null,
            queued(app, m) ? h('span', { class: 'rr-pill rr-pill--queued', title: `Goes to ${AGENT.name} when you send this round` }, 'queued') : null,
            actions?.(m, body),
          ),
          body,
        ),
      ),
    );
  }
  return list;
}
