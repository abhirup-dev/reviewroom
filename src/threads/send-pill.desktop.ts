// Send, bottom right on the right of Threads: the threads pill's twin. It exists only while there is something to send (your replies this
// round, or your GitHub drafts in team review), shows how many, and glows; one click sends the round.
import { h } from '../kernel/dom';
import type { ReviewApp } from '../app';
import { sendAction } from './controls';
import { pillDock } from './window.desktop';

export function mountSendPill(app: ReviewApp) {
  let sending = false;
  const el = h('button', {
    class: 'rr-tw-pill rr-send-pill',
    onclick: async () => {
      if (sending) return;
      sending = true;
      paint();
      try {
        await sendAction(app).run(false); // one click sends: the palette command asks first
      } finally {
        sending = false;
        paint();
      }
    },
  });
  const paint = () => {
    const a = sendAction(app);
    el.hidden = a.count === 0 && !sending;
    el.classList.toggle('is-sending', sending);
    el.classList.toggle('is-github', a.github);
    el.title = a.title;
    el.replaceChildren(a.mark(14), h('span', { class: 'rr-tw-pill__label' }, sending ? 'Sending' : a.label), h('span', { class: 'rr-badge' }, String(a.count)));
  };
  paint();
  pillDock().append(el); // on the right of Threads
  const offs = [app.bus.on('state', paint), app.bus.on('prefs', paint)];
  app.onDispose(() => { offs.forEach((f) => f()); el.remove(); });
}
