import { afterEach, expect, test } from 'bun:test';
import type { SearchHit } from '../kernel/state/model.shared';
import { mountReview } from '../testing/mount-review';
import { fixture as scope } from '../testing/fixture';
import type { ReviewApp } from '../app';
import { assistantPrereqControls } from './prerequisites';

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

const contextWalkthrough = {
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

/** The built-in assistant's side of the bus, as its panel wires it: busy stages the draft, idle sends it. */
function fakeAssistant(app: ReviewApp) {
  const a = {
    busy: true,
    opened: 0,
    last: undefined as { ref: string; prompt?: string } | undefined,
    state: { messages: [] as { role: string; text: string; ref?: string }[], activeStreamId: null, staged: undefined as { ref: string; text: string } | undefined },
  };
  const set = (s: Partial<typeof a.state>) => app.bus.emit('assistant-state', (a.state = { ...a.state, ...s }));
  app.onDispose(app.commands.register(
    { id: 'assistant.open', title: 'Open', group: 'Panels', run: () => { a.opened++; } },
    { id: 'assistant.ask', title: 'Ask', group: 'Panels', run: () => {} },
  ));
  app.onDispose(app.bus.on('assistant-clear-draft', () => set({ staged: undefined })));
  app.onDispose(app.bus.on('ask-assistant', ({ anchor, draft = '', prompt, onResult }) => {
    const ref = anchor.kind === 'tour' ? `rr:tour/${anchor.chapter}/${anchor.step}` : '';
    a.last = { ref, prompt };
    set(a.busy ? { staged: { ref, text: draft } } : { staged: undefined, messages: [...a.state.messages, { role: 'user', text: draft, ref }] });
    onResult?.(a.busy ? 'staged' : 'sent');
  }));
  return a;
}

test('Ask on a question: busy stages, the other action replaces, the same one undoes; idle sends and pauses, then reopens the panel', async () => {
  let a!: ReturnType<typeof fakeAssistant>;
  const { f, tour, ctx, mode } = await mountPlayer((app) => { a = fakeAssistant(app); return { prerequisites: assistantPrereqControls(app) }; });
  const ask = () => ctx.querySelector<HTMLButtonElement>('.rr-tour__prereq-ask')!;
  const active = () => ctx.querySelector('.rr-tour__prereq')!.classList.contains('is-active') && ask().dataset.active;
  const items = () => [...document.querySelectorAll<HTMLButtonElement>('.rr-menu[popover=auto] [role=menuitem]')];
  const pick = (label: string) => { ask().click(); items().find((b) => b.textContent === label)!.click(); };

  ask().click();
  // a busy turn streaming leaves the open menu alone
  f.app.bus.emit('assistant-state', { ...a.state, activeStreamId: 'turn' });
  expect(items()).toHaveLength(2);
  // leaving the slide closes the menu, so it can't send the old slide's question
  tour.actor.send({ type: 'open', chapter: 'ch1', step: 's1' });
  expect(items()).toHaveLength(0);
  tour.actor.send({ type: 'open', chapter: 'ch2', step: 's1' });

  pick('Explain in the report');
  expect(a.last).toEqual({ ref: 'rr:tour/ch2/s1', prompt: 'Explain in report: How does auth attach the account plan?' });
  expect([mode(), active(), f.app.state.threads.length]).toEqual(['playing', 'report', 0]);
  pick('Add to the walkthrough');
  expect([active(), a.state.staged?.text]).toEqual(['walkthrough', expect.stringContaining('add to walkthrough')]);
  pick('Add to the walkthrough');
  expect([active(), a.state.staged]).toEqual([false, undefined]);

  a.busy = false;
  pick('Explain in the report');
  expect([mode(), a.state.messages.length]).toEqual(['paused', 1]);
  tour.actor.send({ type: 'resume' });
  pick('Explain in the report'); // already sent: opens the panel rather than sending it again
  expect([a.opened, a.state.messages.length]).toEqual([1, 1]);
});
