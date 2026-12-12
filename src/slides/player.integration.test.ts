import { afterEach, expect, test } from 'bun:test';
import type { SearchHit } from '../kernel/state/model.shared';
import { mountReview } from '../testing/mount-review';
import { fixture as scope } from '../testing/fixture';
import type { ReviewApp } from '../app';
import { clarificationControls } from './prerequisites';
import type { Walkthrough } from './model.shared';

let fixture: Awaited<ReturnType<typeof mountReview>> | undefined;
afterEach(() => { fixture?.dispose(); fixture = undefined; });

test("a slide's rr:sym link lands on the definition its qualifier names, like every other symbol link", async () => {
  const f = fixture = await mountReview('');
  const queries: string[] = [];
  const hits: SearchHit[] = [
    { path: 'pkg/cache.go', line: 3, text: 'func (c *Cache) Build() {', rev: 'head', kind: 'definition' },
    { path: 'pkg/builder.go', line: 9, text: 'func (b *Builder) Build() {', rev: 'head', kind: 'definition' },
  ];
  // a real symbol search knows words, not `Owner.Name`
  f.app.provider.search = async (q) => { queries.push(q); return q === 'Build' ? hits : []; };
  const { codeAt } = await import('./player');
  expect(await codeAt(f.app, 'rr:sym/Builder.Build')).toMatchObject({ path: 'pkg/builder.go', start: 9, end: 9, side: 'head' });
  expect(await codeAt(f.app, 'rr:sym/pkg/cache.go:Build')).toMatchObject({ path: 'pkg/cache.go', start: 3 });
  expect(queries.every((q) => q === 'Build')).toBe(true);
});

test('a close cancels an open the reader did not ask for: a late walkthrough answer never reopens the player', async () => {
  const f = fixture = await mountReview('');
  using t = scope();
  t.global('location', f.window.location);
  t.global('history', f.window.history);
  const doc = { version: 1, title: 'T', chapters: [{ id: 'a', title: 'A', steps: [{ id: 'a1', text: 'one' }] }] };
  const answers: ((d: unknown) => void)[] = [];
  f.app.backend.walkthrough = () => new Promise((r) => answers.push(r));
  const { mountWalkthrough } = await import('./player');
  mountWalkthrough(f.app);
  const mode = () => document.querySelector<HTMLElement>('.rr-tour')?.dataset.mode;
  const settle = () => new Promise((r) => setTimeout(r, 0));
  answers.shift()!(doc); // the boot's load
  f.app.bus.emit('walkthrough-show', undefined);
  answers.shift()!(doc);
  await settle();
  expect(mode()).toBe('playing');
  f.app.bus.emit('walkthrough-show', undefined); // generation shows it again; its fetch is slow
  document.querySelector<HTMLElement>('.rr-tour__top [title="Close the walkthrough"], .rr-tour__top [aria-label="Close the walkthrough"]')!.click();
  answers.shift()!(doc);
  await settle();
  expect([mode(), location.search.includes('walkthrough')]).toEqual(['closed', false]);
});

const contextWalkthrough: Walkthrough = {
  version: 1,
  title: 'Context demo',
  chapters: [
    { id: 'ch1', title: 'Setup', steps: [{ id: 's1', text: '<p>Token bucket explained.</p>' }] },
    {
      id: 'ch2',
      title: 'Handler',
      steps: [
        {
          id: 's1',
          text: '<p>The handler calls Take.</p>',
          prerequisites: ['How does auth attach the account plan?'],
          covered: [
            { label: 'Token bucket refill', ref: 'rr:tour/ch1/s1' },
            { label: 'Retry caveats', ref: 'rr:doc/retry-caveats' },
          ],
        },
        {
          id: 's2',
          text: `<p>${'word '.repeat(160)}</p>`,
          prerequisites: ['Why does a long slide fold its sections?'],
          covered: [{ label: 'Token bucket refill', ref: 'rr:tour/ch1/s1' }],
        },
      ],
    },
  ],
};

test('the Contents card starts, resumes, and restarts a finished walkthrough', async () => {
  const f = fixture = await mountReview('');
  using t = scope();
  t.global('location', f.window.location);
  t.global('history', f.window.history);
  f.app.backend.walkthrough = async () => contextWalkthrough;
  const { walkthroughCards } = await import('./card');
  const { mountWalkthrough } = await import('./player');
  const card = walkthroughCards(f.app)();
  f.app.onDispose(card.dispose);
  f.app.root.append(card.element);
  const tour = mountWalkthrough(f.app);
  await new Promise((r) => setTimeout(r, 0));
  const button = () => card.element.querySelector('button')!;
  const status = () => button().querySelector('.rr-wt-card__kicker')?.textContent;
  expect(status()).toBe('Start: 2 chapters ready');
  expect(button().querySelector('.rr-wt-card__note')?.textContent).toBe('Token bucket explained.');
  button().click();
  tour.actor.send({ type: 'goto', chapter: 1, step: 1 });
  tour.actor.send({ type: 'close' });
  expect(status()).toBe('Resume: 1 chapter left');
  button().click();
  expect(tour.actor.getSnapshot().context).toMatchObject({ chapter: 1, step: 1 });
  document.querySelector<HTMLButtonElement>('.rr-tour__next')!.click();
  expect(tour.actor.getSnapshot().matches('closed')).toBe(true);
  expect(status()).toBe('Finished.');
  expect(button().querySelector('.rr-wt-card__title, .rr-wt-card__note')).toBeNull();
  expect(button().querySelector('.rr-wt-card__play')?.textContent).toBe('Restart');
  expect([...button().querySelectorAll<HTMLElement>('.rr-wt-card__seg')].map((segment) => segment.style.getPropertyValue('--_done'))).toEqual(['1', '1']);
  button().click();
  expect(tour.actor.getSnapshot().context).toMatchObject({ chapter: 0, step: 0 });
  expect(status()).toBe('Resume: 2 chapters left');
});

type PlayerOpts = Parameters<(typeof import('./player'))['mountWalkthrough']>[1];

async function mountPlayer(opts: (app: ReviewApp) => PlayerOpts = () => ({})) {
  const f = fixture = await mountReview('<section id="retry-caveats"><h2>Retry caveats</h2></section>');
  const t = scope();
  t.global('location', f.window.location);
  t.global('history', f.window.history);
  f.app.onDispose(() => t[Symbol.dispose]());
  f.app.backend.walkthrough = async () => contextWalkthrough;
  const { mountWalkthrough } = await import('./player');
  const tour = mountWalkthrough(f.app, opts(f.app));
  await new Promise((r) => setTimeout(r, 0));
  tour.actor.send({ type: 'open', chapter: 'ch2', step: 's1' });
  const ctx = document.querySelector<HTMLElement>('.rr-tour__context')!;
  return { f, tour, ctx, mode: () => document.querySelector<HTMLElement>('.rr-tour')?.dataset.mode };
}

test('Clarify stays on the slide and follows the saved answer with Return', async () => {
  const { f, tour, ctx, mode } = await mountPlayer((app) => {
    app.meta.clarification = true;
    return { prerequisites: clarificationControls(app) };
  });
  ctx.querySelector<HTMLButtonElement>('.rr-tour__prereq-ask')!.click();
  await import('@ui-sdk/web/menu');
  await new Promise((resolve) => setTimeout(resolve, 0));
  const items = [...document.querySelectorAll<HTMLElement>('.rr-menu ui-menu-item')];
  items.find((item) => item.textContent === 'Add to the walkthrough')!.click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  const thread = f.app.state.threads[0];
  expect([mode(), thread.clarification?.status]).toEqual(['playing', 'queued']);
  expect(ctx.querySelector('.rr-tour__prereq.is-active')?.textContent).toContain('Queued for the walkthrough');
  f.app.apply({ op: 'claimClarification', threadId: thread.id, attempt: 'a1' });
  expect(ctx.textContent).toContain('Working on the walkthrough');
  f.app.apply({ op: 'answerClarification', threadId: thread.id, attempt: 'a1', target: 'rr:tour/ch1/s1', body: 'See the explanation.' });
  expect(ctx.querySelector('.rr-tour__prereqs')?.textContent).toContain('View clarification');

  const revised = structuredClone(contextWalkthrough);
  delete revised.chapters[1].steps[0].prerequisites;
  tour.actor.send({ type: 'load', doc: revised });
  expect(ctx.querySelector('.rr-tour__prereqs')).toBeNull();
  const view = ctx.querySelector<HTMLButtonElement>('.rr-tour__covered-row.is-arriving .rr-tour__covered-btn')!;
  expect(view.textContent).toBe('Token bucket refill');
  expect(view.classList.contains('is-active')).toBe(false);
  view.click();
  expect(tour.actor.getSnapshot().context.chapter).toBe(0);
  document.querySelector<HTMLButtonElement>('.rr-tour__return-btn')!.click();
  expect(tour.actor.getSnapshot().context.chapter).toBe(1);
  expect(ctx.querySelector('.rr-tour__covered-row.is-arriving')).toBeNull();
});
