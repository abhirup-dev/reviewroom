// The walkthrough card in Contents starts, resumes or restarts the player through the app's bus.
import { h, icon, plural } from '../kernel/dom';
import { sanitizeProse } from '../kernel/markdown';
import { WALKTHROUGH_FILE } from '../kernel/state/files.shared';
import type { AppEvents, ReviewApp } from '../app';
import type { Walkthrough } from './model.shared';

type Place = NonNullable<AppEvents['walkthrough-at']>;

/** Slides contain prose HTML, so use its heading or opening paragraph as the card's label. */
function slideLabel(html: string, index: number) {
  const prose = h('template', { html: sanitizeProse(html) }).content;
  prose.querySelectorAll('pre, rr-mermaid, rr-code, rr-embed').forEach((el) => el.remove());
  const lead = prose.querySelector('h1, h2, h3, h4, h5, h6') ?? prose.querySelector('p');
  return (lead?.textContent ?? prose.textContent ?? '').replace(/\s+/g, ' ').trim() || `Slide ${index + 1}`;
}

/** The card's factory, for the Contents panel; call during boot so the reader's place is kept from the first play. */
export function walkthroughCards(app: ReviewApp) {
  let place: Place | null = null; // kept after the player closes
  let finished: Walkthrough | null = null;
  const painters = new Set<() => void>();
  app.onDispose(app.bus.on('walkthrough-at', (at) => {
    if (!at) return;
    place = at;
    finished = null;
    painters.forEach((p) => p());
  }));
  app.onDispose(app.bus.on('walkthrough-finished', () => {
    finished = app.walkthrough;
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
      const ci = doc.chapters.findIndex((c) => c.id === place?.chapter);
      const chapter = doc.chapters[Math.max(0, ci)];
      const si = Math.max(0, chapter.steps.findIndex((s) => s.id === place?.step));
      const done = finished === doc;
      const action = ci < 0 ? 'Start' : 'Resume';
      const remaining = plural(doc.chapters.length - Math.max(0, ci), 'chapter');
      const step = chapter.steps[si];
      const card = h(
        'button',
        {
          class: 'rr-wt-card' + (done ? ' is-finished' : ''),
          title: `${done ? 'Restart' : action} the walkthrough`,
          onclick: (e: MouseEvent) => app.bus.emit('walkthrough-open', {
            ...(!done && ci >= 0 ? { chapter: chapter.id, step: step.id } : {}),
            origin: (e.currentTarget as HTMLButtonElement).getBoundingClientRect(),
          }),
        },
        h('span', { class: 'rr-wt-card__head' },
          h('span', { class: 'rr-wt-card__kicker' }, h('strong', null, done ? 'Finished.' : action), done ? null : `: ${remaining} ${ci < 0 ? 'ready' : 'left'}`),
          h('span', { class: 'rr-wt-card__play' }, icon(done ? 'round' : 'play', 12), done ? 'Restart' : null),
        ),
        done ? null : h('span', { class: 'rr-wt-card__title' }, chapter.title),
        done ? null : h('span', { class: 'rr-wt-card__note' }, slideLabel(step.text, si)),
        // a segment per chapter, filled as far as the reader got
        h(
          'span',
          { class: 'rr-wt-card__track', 'aria-hidden': 'true' },
          ...doc.chapters.map((c, i) => h('span', { class: 'rr-wt-card__seg', style: `--_done:${done || i < ci ? 1 : i === ci ? (si + 1) / c.steps.length : 0}` })),
        ),
      );
      element.replaceChildren(card);
    };
    painters.add(paint);
    paint();
    return { element, dispose: () => painters.delete(paint) };
  };
}
