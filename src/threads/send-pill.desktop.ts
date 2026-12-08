// Send, to the right of Threads: one named action for a single queue, or two destinations in one pill.
import { h } from '../kernel/dom';
import type { ReviewApp } from '../app';
import { pendingSendActions, sendDestinations } from './controls';
import { pillDock } from './window.desktop';

export function mountSendPill(app: ReviewApp) {
  const el = h('div');
  const single = h('button', {
    class: 'rr-tw-pill rr-send-pill',
    onclick: () => pendingSendActions(app)[0]?.run(),
  });

  function paint() {
    const pending = pendingSendActions(app);
    el.hidden = !pending.length;
    const focused = el.contains(document.activeElement) ? document.activeElement : null;
    if (pending.length === 2) {
      const group = sendDestinations(pending, 14, (action) => action.run());
      const destination = focused?.getAttribute('data-send-destination');
      el.replaceChildren(group);
      if (focused) {
        const choices = [...group.querySelectorAll('button')];
        (choices.find((button) => button.dataset.sendDestination === destination) ?? choices[0])?.focus();
      }
      return;
    }
    const a = pending[0];
    if (!a) return;
    if (el.firstChild !== single) el.replaceChildren(single);
    single.classList.toggle('is-github', a.github);
    single.dataset.sendDestination = a.github ? 'github' : 'agent';
    single.title = a.title;
    single.replaceChildren(a.mark(14), h('span', { class: 'rr-tw-pill__label' }, a.label), h('span', { class: 'rr-badge' }, String(a.count)));
    if (focused && focused !== single) single.focus();
  }
  paint();
  pillDock().append(el); // on the right of Threads
  const offs = [app.bus.on('state', paint), app.bus.on('prefs', paint)];
  app.onDispose(() => { offs.forEach((f) => f()); el.remove(); });
}
