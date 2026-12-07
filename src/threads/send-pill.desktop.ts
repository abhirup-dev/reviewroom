// Send, bottom right on the right of Threads: the threads pill's twin. It exists only while there is something to send (your replies this
// round, or your GitHub drafts in team review), shows how many, and glows; one click sends the round.
import { h, icon, plural } from '../kernel/dom';
import { AGENT } from '../kernel/agent';
import type { ReviewApp } from '../app';
import { finishRound, queuedReplies, replies, submitReviewDialog } from './controls';
import { pillDock } from './window.desktop';

export function mountSendPill(app: ReviewApp) {
  let sending = false;
  const el = h('button', {
    class: 'rr-tw-pill rr-send-pill',
    'data-keys': 'mod+shift+enter',
    onclick: async () => {
      if (app.services.threads.teamMode) return submitReviewDialog(app);
      if (sending) return;
      sending = true;
      paint();
      try {
        await finishRound(app, 'feedback');
      } finally {
        sending = false;
        paint();
      }
    },
  });
  const paint = () => {
    const team = app.services.threads.teamMode;
    const n = team ? (app.github?.pending?.drafts ?? 0) : queuedReplies(app);
    el.hidden = n === 0 && !sending;
    el.classList.toggle('is-sending', sending);
    // with no server to finish the round (a static report), the feedback goes to the clipboard: say so
    const live = !!app.backend.finish;
    el.title = team ? `Submit your review on GitHub with ${plural(n, 'draft comment')}` : live ? `Send ${replies(n)} to ${AGENT.name}: finishes round ${app.state.round}` : `Copy ${replies(n)} as feedback to paste to ${AGENT.name}`;
    el.replaceChildren(icon(team || live ? 'send' : 'copy', 14), h('span', { class: 'rr-tw-pill__label' }, team ? 'Submit review' : !live ? 'Export' : sending ? 'Sending' : 'Send'), h('span', { class: 'rr-badge' }, String(n)));
  };
  paint();
  pillDock().append(el); // on the right of Threads
  const offs = [app.bus.on('state', paint), app.bus.on('prefs', paint)];
  app.onDispose(() => { offs.forEach((f) => f()); el.remove(); });
}
