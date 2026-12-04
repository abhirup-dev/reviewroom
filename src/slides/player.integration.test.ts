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

async function mountPlayer(
  html = '<section id="retry-caveats"><h2>Retry caveats</h2></section>',
  walkthrough: unknown = contextWalkthrough,
  opts: Parameters<(typeof import('./player'))['mountWalkthrough']>[1] = {},
) {
  const f = fixture = await mountReview(html);
  const t = scope();
  t.global('location', f.window.location);
  t.global('history', f.window.history);
  f.app.onDispose(() => t[Symbol.dispose]());
  f.app.backend.walkthrough = async () => walkthrough;
  const { mountWalkthrough } = await import('./player');
  const tour = mountWalkthrough(f.app, opts);
  await new Promise((r) => setTimeout(r, 0));
  return { f, tour };
}

test('built-in assistant player: prerequisites dispatch/stage/switch/undo via assistant seam and covered links jump with ← Return', async () => {
  const f = fixture = await mountReview('<section id="retry-caveats"><h2>Retry caveats</h2></section>');
  using t = scope();
  t.global('location', f.window.location);
  t.global('history', f.window.history);
  f.app.backend.walkthrough = async () => contextWalkthrough;
  const opened: string[] = [];
  const toasts: string[] = [];
  const assistantCalls: { ref: string; draft?: string; prompt?: string; send?: boolean }[] = [];
  let assistantOpenCount = 0;
  let assistantState: { messages: { role: string; text: string; ref?: string }[]; activeStreamId: string | null; staged?: { ref: string; text: string } } = {
    messages: [],
    activeStreamId: 'busy-turn',
  };
  const { mountWalkthrough } = await import('./player');
  const { assistantPrereqControls } = await import('./prerequisites');

  // Register assistant commands + listeners as panel.ts does when the built-in assistant is active.
  f.app.onDispose(f.app.bus.on('toast', (m) => toasts.push(m.text)));
  f.app.onDispose(f.app.commands.register(
    { id: 'assistant.open', title: 'Ask the assistant', group: 'Panels', run: () => { assistantOpenCount++; } },
    { id: 'assistant.ask', title: 'Ask the assistant about the selection', group: 'Panels', run: () => {} },
  ));
  f.app.onDispose(f.app.bus.on('assistant-clear-draft', () => {
    assistantState = { ...assistantState, staged: undefined };
    f.app.bus.emit('assistant-state', assistantState);
  }));
  f.app.onDispose(f.app.bus.on('ask-assistant', ({ anchor, draft, prompt, send, onResult }) => {
    const ref = anchor.kind === 'tour' ? `rr:tour/${anchor.chapter}/${anchor.step}` : '';
    assistantCalls.push({ ref, draft, prompt, send });
    if (assistantState.activeStreamId) {
      assistantState = { ...assistantState, staged: draft ? { ref, text: draft } : undefined };
      f.app.bus.emit('assistant-state', assistantState);
      onResult?.('staged');
      return;
    }
    assistantState = { ...assistantState, staged: undefined, messages: [...assistantState.messages, { role: 'user', text: draft ?? '', ref }] };
    f.app.bus.emit('assistant-state', assistantState);
    onResult?.('sent');
  }));

  const tour = mountWalkthrough(f.app, {
    openLink: (ref) => opened.push(ref),
    prerequisites: assistantPrereqControls(f.app),
  });
  await new Promise((r) => setTimeout(r, 0));

  // Slide without prerequisites/covered hides the footer.
  tour.actor.send({ type: 'open', chapter: 'ch1', step: 's1' });
  const ctxEl = document.querySelector<HTMLElement>('.rr-tour__context')!;
  expect(ctxEl.hidden).toBe(true);

  // A slide that fits shows both sections open, outside .rr-tour__text, with no toggles in the actions row.
  tour.actor.send({ type: 'open', chapter: 'ch2', step: 's1' });
  expect(ctxEl.hidden).toBe(false);
  expect(document.querySelector('.rr-tour__text')?.contains(ctxEl)).toBe(false);
  expect([...ctxEl.querySelectorAll<HTMLElement>('.rr-tour__ctx-section')].map((s) => s.dataset.section)).toEqual(['covered', 'prerequisites']);
  expect(document.querySelector<HTMLElement>('.rr-tour__actions .rr-tour__ctx-toggles')!.hidden).toBe(true);

  // One Ask button per question, laid out from the start (a hover only fades it in, so nothing shifts under the
  // pointer); its shared popMenu names both actions.
  const ask = () => ctxEl.querySelector<HTMLButtonElement>('.rr-tour__prereq-actions .rr-tour__prereq-ask')!;
  const menuItems = () => [...document.querySelectorAll<HTMLButtonElement>('.rr-menu[popover=auto] [role=menuitem]')];
  ask().click();
  expect(ask().getAttribute('aria-expanded')).toBe('true');
  expect(menuItems().map((b) => b.textContent)).toEqual(['Explain in the report', 'Add to the walkthrough']);
  // Switching slides closes the open Ask menu so it cannot dispatch a stale slide's question.
  tour.actor.send({ type: 'open', chapter: 'ch1', step: 's1' });
  expect(menuItems()).toHaveLength(0);
  tour.actor.send({ type: 'open', chapter: 'ch2', step: 's1' });
  ask().click();
  // Opening another popMenu (e.g. chapter picker) dismisses the Ask popover cleanly without throwing.
  document.querySelector<HTMLButtonElement>('.rr-tour__chapter')!.click();
  expect(ask().getAttribute('aria-expanded')).toBe('false');
  document.querySelectorAll<HTMLElement>('.rr-menu').forEach((m) => m.hidePopover());
  ask().click();
  expect(menuItems()).toHaveLength(2);
  ask().click();
  expect(menuItems()).toHaveLength(0);
  const pick = (label: string) => {
    ask().click();
    menuItems().find((b) => b.textContent === label)!.click();
  };

  // While assistant is busy, "Explain in the report" stages without pausing or creating threads, and toasts.
  pick('Explain in the report');
  expect(f.app.state.threads).toHaveLength(0);
  expect(document.querySelector<HTMLElement>('.rr-tour')?.dataset.mode).toBe('playing');
  expect(menuItems()).toHaveLength(0);
  expect(ask().dataset.active).toBe('report');
  expect(ctxEl.querySelector('.rr-tour__prereq')?.classList.contains('is-active')).toBe(true);
  expect(assistantCalls.at(-1)).toMatchObject({ ref: 'rr:tour/ch2/s1', prompt: 'Explain in report: How does auth attach the account plan?', send: true });
  expect(assistantCalls.at(-1)?.draft).toContain('Prerequisite (add to report):');
  expect(toasts.at(-1)).toContain('staged in Claude panel');

  // Switching to "Add to the walkthrough" while busy replaces the staged draft cleanly.
  pick('Add to the walkthrough');
  expect(ask().dataset.active).toBe('walkthrough');
  expect(assistantState.staged?.text).toContain('Prerequisite (add to walkthrough):');

  // Clicking the active staged action again clears/undoes it cleanly.
  pick('Add to the walkthrough');
  expect(assistantState.staged).toBeUndefined();
  expect(ctxEl.querySelector('.rr-tour__prereq')?.classList.contains('is-active')).toBe(false);

  // When assistant is idle, picking "Explain in the report" dispatches, pauses the walkthrough, and marks it sent.
  assistantState = { ...assistantState, activeStreamId: null };
  pick('Explain in the report');
  expect(assistantState.messages).toHaveLength(1);
  expect(document.querySelector<HTMLElement>('.rr-tour')?.dataset.mode).toBe('paused');
  tour.actor.send({ type: 'resume' });
  expect(ask().dataset.active).toBe('report');
  // Clicking the already-sent action opens the assistant panel rather than resending.
  pick('Explain in the report');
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

test('the sections fold only on a long slide: it starts folded with toggles, opens at the end of the prose, and the toggles, Escape and fold arrow control them', async () => {
  const { f, tour } = await mountPlayer();
  tour.actor.send({ type: 'open', chapter: 'ch2', step: 's1' });
  const ctxEl = document.querySelector<HTMLElement>('.rr-tour__context')!;
  const sections = () => (ctxEl.hidden ? [] : [...ctxEl.querySelectorAll<HTMLElement>('.rr-tour__ctx-section')].map((s) => s.dataset.section));
  const toggle = (s: string) => document.querySelector<HTMLButtonElement>(`.rr-tour__ctx-toggle[data-section="${s}"]`)!;

  // a slide that fits shows its sections open, with no toggles and no fold arrow
  expect(sections()).toEqual(['covered', 'prerequisites']);
  expect(document.querySelector<HTMLElement>('.rr-tour__ctx-toggles')!.hidden).toBe(true);
  expect(ctxEl.querySelector('.rr-tour__ctx-fold')).toBeNull();

  // dynamic overflow (e.g. a diagram finishing render after initial layout) folds the sections cleanly
  const left = document.querySelector<HTMLElement>('.rr-tour__left')!;
  Object.defineProperty(left, 'clientHeight', { configurable: true, value: 400 });
  Object.defineProperty(left, 'scrollHeight', { configurable: true, value: 520 });
  document.querySelector('.rr-tour')!.dispatchEvent(new f.window.Event('rr-mermaid:ready'));
  expect(sections()).toEqual([]);
  expect(document.querySelector<HTMLElement>('.rr-tour__ctx-toggles')!.hidden).toBe(false);
  Object.defineProperty(left, 'scrollHeight', { configurable: true, value: 400 });

  // a long slide (over 150 words) starts folded, with toggles (and counts); reaching the end of the prose opens what
  // the reader left alone
  tour.actor.send({ type: 'open', chapter: 'ch2', step: 's2' });
  expect(sections()).toEqual([]);
  expect([toggle('covered'), toggle('prerequisites')].map((b) => [b.hidden, b.textContent])).toEqual([[false, 'Also in the walkthrough1'], [false, 'Clarify1']]);
  left.dispatchEvent(new f.window.Event('scroll'));
  expect(sections()).toEqual(['covered', 'prerequisites']);

  // a toggle closes and reopens its own section; the arrow on the open sections folds both
  toggle('covered').click();
  expect(sections()).toEqual(['prerequisites']);
  expect(toggle('covered').getAttribute('aria-expanded')).toBe('false');
  toggle('covered').click();
  expect(sections()).toEqual(['covered', 'prerequisites']);
  ctxEl.querySelector<HTMLButtonElement>('.rr-tour__ctx-fold')!.click();
  expect(sections()).toEqual([]);
  expect([toggle('prerequisites'), toggle('covered')].map((b) => b.getAttribute('aria-expanded'))).toEqual(['false', 'false']);

  // ...but reaching the end leaves alone a section the reader opened and closed again themselves
  tour.actor.send({ type: 'open', chapter: 'ch2', step: 's1' });
  tour.actor.send({ type: 'open', chapter: 'ch2', step: 's2' });
  toggle('covered').click();
  toggle('covered').click();
  left.dispatchEvent(new f.window.Event('scroll'));
  expect(sections()).toEqual(['prerequisites']);

  // a hover previews a list in the card when it isn't on screen; Escape dismisses the preview before pausing the player
  const card = document.querySelector<HTMLElement>('.rr-tour__ctx-card')!;
  const hover = async (s: string) => {
    const e = new f.window.Event('pointerover', { bubbles: true });
    Object.defineProperty(e, 'pointerType', { value: 'mouse' });
    toggle(s).dispatchEvent(e);
    await new Promise((r) => setTimeout(r, 200));
  };
  await hover('covered');
  expect(card.hidden).toBe(false);
  expect(card.querySelector('.rr-tour__ctx-section')?.getAttribute('data-section')).toBe('covered');
  window.dispatchEvent(new f.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  expect(card.hidden).toBe(true);
  expect(document.querySelector<HTMLElement>('.rr-tour')?.dataset.mode).toBe('playing');

  await hover('covered');
  expect(card.hidden).toBe(false);
  toggle('covered').click();
  expect(card.hidden).toBe(true);
  expect(sections()).toEqual(['covered', 'prerequisites']);
  const prereq = ctxEl.querySelector<HTMLElement>('.rr-tour__ctx-section[data-section="prerequisites"]')!;
  prereq.getBoundingClientRect = () => ({ top: 500, bottom: 600 }) as DOMRect;
  await hover('prerequisites');
  expect(card.hidden).toBe(false);
  expect(card.querySelector('.rr-tour__ctx-hint')?.textContent).toBe('Click to scroll to it');
  toggle('prerequisites').click();
  expect(card.hidden).toBe(true);
  expect(sections()).toEqual(['covered', 'prerequisites']);
});

test('without built-in assistant (external agent) and in standalone export: prerequisites are read-only while covered links work', async () => {
  const { assistantPrereqControls } = await import('./prerequisites');
  const { f, tour } = await mountPlayer(undefined, contextWalkthrough, { hasReport: false });
  // External-agent mode: assistantPrereqControls is inactive without assistant.ask registered.
  expect(assistantPrereqControls(f.app).available()).toBe(false);
  tour.actor.send({ type: 'open', chapter: 'ch2', step: 's1' });

  const ctxEl = document.querySelector<HTMLElement>('.rr-tour__context')!;
  expect(ctxEl.querySelector('.rr-tour__prereq')?.classList.contains('is-readonly')).toBe(true);
  expect(ctxEl.querySelectorAll('.rr-tour__prereq-ask')).toHaveLength(0);

  // Tour covered link is clickable and jumps with ← Return; doc covered link is static text when hasReport=false.
  const tourBtn = ctxEl.querySelector<HTMLButtonElement>('button.rr-tour__covered-btn')!;
  const staticDoc = ctxEl.querySelector<HTMLElement>('.rr-tour__covered-btn.is-static')!;
  expect(staticDoc.textContent).toContain('Retry caveats');
  tourBtn.click();
  expect(tour.actor.getSnapshot().context).toMatchObject({ chapter: 0, step: 0 });
  expect(document.querySelector<HTMLElement>('.rr-tour__return')?.hidden).toBe(false);
});
