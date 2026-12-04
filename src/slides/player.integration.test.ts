import { afterEach, expect, test } from 'bun:test';
import type { SearchHit } from '../kernel/state/model.shared';
import { mountReview } from '../testing/mount-review';
import { fixture as scope } from '../testing/fixture';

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
      ],
    },
  ],
};

test('built-in assistant player: prerequisites dispatch/stage/switch/undo via assistant seam and covered links jump with ← Return', async () => {
  const f = fixture = await mountReview('<section id="retry-caveats"><h2>Retry caveats</h2></section>');
  using t = scope();
  t.global('location', f.window.location);
  t.global('history', f.window.history);
  f.app.backend.walkthrough = async () => contextWalkthrough;
  const opened: string[] = [];
  const assistantCalls: { ref: string; draft?: string; send?: boolean }[] = [];
  let assistantOpenCount = 0;
  let assistantState: { messages: { role: string; text: string; ref?: string }[]; activeStreamId: string | null; draft?: string; quoteRef?: string } = {
    messages: [],
    activeStreamId: 'busy-turn',
  };
  const { mountWalkthrough } = await import('./player');
  const { findAssistantPrereq, formatPrereqPrompt } = await import('./prerequisites.shared');

  // Register assistant commands + listeners as panel.ts does when the built-in assistant is active.
  f.app.onDispose(f.app.commands.register(
    { id: 'assistant.open', title: 'Ask the assistant', group: 'Panels', run: () => { assistantOpenCount++; } },
    { id: 'assistant.ask', title: 'Ask the assistant about the selection', group: 'Panels', run: () => {} },
  ));
  f.app.onDispose(f.app.bus.on('assistant-clear-draft', () => {
    assistantState = { ...assistantState, draft: undefined, quoteRef: undefined };
    f.app.bus.emit('assistant-state', assistantState);
  }));
  f.app.onDispose(f.app.bus.on('ask-assistant', ({ anchor, draft, send, onResult }) => {
    const ref = anchor.kind === 'tour' ? `rr:tour/${anchor.chapter}/${anchor.step}` : '';
    assistantCalls.push({ ref, draft, send });
    if (assistantState.activeStreamId) {
      assistantState = { ...assistantState, draft, quoteRef: ref };
      f.app.bus.emit('assistant-state', assistantState);
      onResult?.('staged');
      return;
    }
    assistantState = { ...assistantState, draft: undefined, quoteRef: undefined, messages: [...assistantState.messages, { role: 'user', text: draft ?? '', ref }] };
    f.app.bus.emit('assistant-state', assistantState);
    onResult?.('sent');
  }));

  const tour = mountWalkthrough(f.app, {
    openLink: (ref) => opened.push(ref),
    prerequisites: {
      available: () => !!f.app.commands.get('assistant.ask'),
      state: (chapter, step, q) => findAssistantPrereq(assistantState, chapter, step, q),
      trigger: (anchor, q, action, { pause }) => {
        const match = findAssistantPrereq(assistantState, anchor.chapter, anchor.step, q);
        if (match?.action === action) {
          if (match.status === 'staged') {
            f.app.bus.emit('assistant-clear-draft', undefined);
            return;
          }
          pause();
          f.app.commands.run('assistant.open');
          return;
        }
        f.app.bus.emit('ask-assistant', {
          anchor,
          quote: q,
          draft: formatPrereqPrompt(q, action),
          send: true,
          onResult: (outcome) => { if (outcome === 'sent') pause(); },
        });
      },
      subscribe: (repaint) => f.app.bus.on('assistant-state', repaint),
    },
  });
  await new Promise((r) => setTimeout(r, 0));

  // Slide without prerequisites/covered hides the footer.
  tour.actor.send({ type: 'open', chapter: 'ch1', step: 's1' });
  const ctxEl = document.querySelector<HTMLElement>('.rr-tour__context')!;
  expect(ctxEl.hidden).toBe(true);

  // Slide with prerequisites/covered shows both sections open by default, outside .rr-tour__text.
  tour.actor.send({ type: 'open', chapter: 'ch2', step: 's1' });
  expect(ctxEl.hidden).toBe(false);
  expect(document.querySelector('.rr-tour__text')?.contains(ctxEl)).toBe(false);
  const sections = [...ctxEl.querySelectorAll<HTMLDetailsElement>('details.rr-tour__ctx-section')];
  expect(sections.map((s) => [s.dataset.section, s.open])).toEqual([['prerequisites', true], ['covered', true]]);

  // Clicking the question toggles .is-open (touch/click reveal).
  ctxEl.querySelector<HTMLButtonElement>('.rr-tour__prereq-q')!.click();
  expect(ctxEl.querySelector('.rr-tour__prereq')?.classList.contains('is-open')).toBe(true);

  // While assistant is busy, clicking "Ask agent" stages without pausing or creating threads.
  const btnByLabel = (label: string) => [...ctxEl.querySelectorAll<HTMLButtonElement>('.rr-tour__prereq-btn')].find((b) => b.textContent?.trim() === label)!;
  btnByLabel('Ask agent').click();
  expect(f.app.state.threads).toHaveLength(0);
  expect(document.querySelector<HTMLElement>('.rr-tour')?.dataset.mode).toBe('playing');
  expect(btnByLabel('Ask agent').classList.contains('is-on')).toBe(true);
  expect(ctxEl.querySelector('.rr-tour__prereq')?.classList.contains('is-active')).toBe(true);
  expect(assistantCalls.at(-1)).toMatchObject({ ref: 'rr:tour/ch2/s1', send: true });
  expect(assistantCalls.at(-1)?.draft).toContain('Prerequisite (add to report):');

  // Switching to "Add to walkthrough" while busy replaces the staged draft cleanly.
  btnByLabel('Add to walkthrough').click();
  expect(btnByLabel('Ask agent').classList.contains('is-on')).toBe(false);
  expect(btnByLabel('Add to walkthrough').classList.contains('is-on')).toBe(true);
  expect(assistantState.draft).toContain('Prerequisite (add to walkthrough):');

  // Clicking the active staged action again clears/undoes it cleanly.
  btnByLabel('Add to walkthrough').click();
  expect(assistantState.draft).toBeUndefined();
  expect(ctxEl.querySelector('.rr-tour__prereq')?.classList.contains('is-active')).toBe(false);

  // When assistant is idle, clicking "Ask agent" dispatches, pauses the walkthrough, and marks it sent.
  assistantState = { ...assistantState, activeStreamId: null };
  btnByLabel('Ask agent').click();
  expect(assistantState.messages).toHaveLength(1);
  expect(document.querySelector<HTMLElement>('.rr-tour')?.dataset.mode).toBe('paused');
  tour.actor.send({ type: 'resume' });
  expect(btnByLabel('Ask agent').classList.contains('is-on')).toBe(true);
  // Clicking the already-sent action opens the assistant panel rather than resending.
  btnByLabel('Ask agent').click();
  expect(assistantOpenCount).toBe(1);
  expect(assistantState.messages).toHaveLength(1);
  tour.actor.send({ type: 'resume' });

  // Clicking a Covered tour link jumps to ch1/s1 and reveals ← Return; clicking Return bounces back.
  const coveredBtns = [...ctxEl.querySelectorAll<HTMLButtonElement>('.rr-tour__covered-btn')];
  expect(coveredBtns.map((b) => b.querySelector('.rr-tour__covered-dest')?.textContent)).toEqual(['Ch 1 · s1', 'Retry caveats']);
  coveredBtns[0].click();
  expect(tour.actor.getSnapshot().context).toMatchObject({ chapter: 0, step: 0 });
  const returnBar = document.querySelector<HTMLElement>('.rr-tour__return')!;
  expect(returnBar.hidden).toBe(false);
  expect(returnBar.textContent).toContain('Return to Ch 2 · s1');
  returnBar.querySelector<HTMLButtonElement>('.rr-tour__return-btn')!.click();
  expect(tour.actor.getSnapshot().context).toMatchObject({ chapter: 1, step: 0 });
  expect(returnBar.hidden).toBe(true);

  // Clicking a Covered doc link pauses the walkthrough and opens the report section.
  ctxEl.querySelectorAll<HTMLButtonElement>('.rr-tour__covered-btn')[1].click();
  expect(opened).toEqual(['rr:doc/retry-caveats']);
  expect(document.querySelector<HTMLElement>('.rr-tour')?.dataset.mode).toBe('paused');
});

test('without built-in assistant (external agent) and in standalone export: prerequisites are read-only while covered links work', async () => {
  const f = fixture = await mountReview('<section id="retry-caveats"><h2>Retry caveats</h2></section>');
  using t = scope();
  t.global('location', f.window.location);
  t.global('history', f.window.history);
  f.app.backend.walkthrough = async () => contextWalkthrough;
  const { mountWalkthrough } = await import('./player');

  // External-agent mode: prerequisites handler exists, but available() is false (no assistant.ask command).
  const tour = mountWalkthrough(f.app, {
    hasReport: false,
    prerequisites: {
      available: () => !!f.app.commands.get('assistant.ask'),
      state: () => null,
      trigger: () => {},
    },
  });
  await new Promise((r) => setTimeout(r, 0));
  tour.actor.send({ type: 'open', chapter: 'ch2', step: 's1' });

  const ctxEl = document.querySelector<HTMLElement>('.rr-tour__context')!;
  expect(ctxEl.querySelector('.rr-tour__prereq')?.classList.contains('is-readonly')).toBe(true);
  expect(ctxEl.querySelectorAll('.rr-tour__prereq-btn')).toHaveLength(0);

  // Tour covered link is clickable and jumps with ← Return; doc covered link is static text when hasReport=false.
  const tourBtn = ctxEl.querySelector<HTMLButtonElement>('button.rr-tour__covered-btn')!;
  const staticDoc = ctxEl.querySelector<HTMLElement>('.rr-tour__covered-btn.is-static')!;
  expect(staticDoc.textContent).toContain('Retry caveats');
  tourBtn.click();
  expect(tour.actor.getSnapshot().context).toMatchObject({ chapter: 0, step: 0 });
  expect(document.querySelector<HTMLElement>('.rr-tour__return')?.hidden).toBe(false);
});
