// The walkthrough's card at the top of the desktop sidebar (Contents): what it is, where the reader is in it, and one
// click to start or carry on. It plays through the app's bus ('walkthrough-open') and reads the player's place from
// 'walkthrough-at', so it never touches the player.
import { h, icon, plural } from '../kernel/dom';
import { WALKTHROUGH_FILE } from '../kernel/state/files.shared';
import type { AppEvents, ReviewApp } from '../app';

type Place = NonNullable<AppEvents['walkthrough-at']>;

/** The card's factory, for the Contents panel; call during boot so the reader's place is kept from the first play. */
export function walkthroughCards(app: ReviewApp) {
  let place: Place | null = null; // the last place the player was: kept after it closes, to carry on from
  let playing = false;
  const painters = new Set<() => void>();
  app.onDispose(app.bus.on('walkthrough-at', (at) => {
    if (at) place = at;
    playing = !!at && !at.paused;
    painters.forEach((p) => p());
  }));
  app.onDispose(app.bus.on('walkthrough', () => painters.forEach((p) => p())));

  return () => {
    const element = h('div', { class: 'rr-wt-card-slot' });
    const paint = () => {
      const doc = app.walkthrough;
      if (!doc) {
        element.replaceChildren(
          app.walkthroughIssues ? h('div', { class: 'rr-wt-card is-broken', title: app.walkthroughIssues.join('\n') }, h('span', { class: 'rr-wt-card__kicker' }, 'Walkthrough'), h('span', { class: 'rr-wt-card__note' }, `${WALKTHROUGH_FILE} is invalid: ${app.walkthroughIssues[0]}`)) : '',
        );
        return;
      }
      const total = doc.chapters.reduce((n, c) => n + c.steps.length, 0);
      const ci = place ? doc.chapters.findIndex((c) => c.id === place!.chapter) : -1;
      const ch = ci >= 0 ? doc.chapters[ci] : null;
      const si = ch ? Math.max(0, ch.steps.findIndex((s) => s.id === place!.step)) : -1;
      const seen = ch ? doc.chapters.slice(0, ci).reduce((n, c) => n + c.steps.length, 0) + si + 1 : 0;
      const title = !ch ? `Start: ${doc.chapters[0]?.title ?? doc.title}` : `${playing ? 'Playing' : 'Carry on'}: ${ch.title}`;
      // not started: no note (the kicker counts the slides, the track the chapters)
      const note = !ch ? null : `Slide ${seen} of ${total}` + (ch.steps.length > 1 ? ` · ${si + 1}/${ch.steps.length} in this chapter` : '');
      const card = h(
        'button',
        {
          class: 'rr-wt-card',
          title: ch ? 'Carry on with the walkthrough where you left it' : 'Play the walkthrough: the main story of this diff, slide by slide',
          onclick: () => app.bus.emit('walkthrough-open', ch ? { chapter: ch.id, step: ch.steps[si].id } : {}),
        },
        h('span', { class: 'rr-wt-card__head' }, h('span', { class: 'rr-wt-card__kicker' }, `Walkthrough · ${plural(total, 'slide')}`), h('span', { class: 'rr-wt-card__play', 'aria-hidden': 'true' }, icon('play', 12))),
        h('span', { class: 'rr-wt-card__title' }, title),
        // a segment per chapter, filled as far as the reader got
        h(
          'span',
          { class: 'rr-wt-card__track', 'aria-hidden': 'true' },
          ...doc.chapters.map((c, i) => h('span', { class: 'rr-wt-card__seg', style: `--_done:${i < ci ? 1 : i === ci ? (si + 1) / c.steps.length : 0}` })),
        ),
        note ? h('span', { class: 'rr-wt-card__note' }, note) : null,
      );
      element.replaceChildren(card);
    };
    painters.add(paint);
    paint();
    return { element, dispose: () => painters.delete(paint) };
  };
}
