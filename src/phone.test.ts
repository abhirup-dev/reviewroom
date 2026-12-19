// The phone's status bar and menu drawer over a real app: what each state puts in the bar, and what the drawer keeps.
// How it lays out (what gives way at 360px, which status shows) is the browser's: e2e/phone-header.test.ts.
import { expect, test } from 'bun:test';
import { createActor } from 'xstate';
import type { ReviewApp } from './app';
import type { ArtifactProgress, Progress } from './kernel/state/progress.shared';
import { generateOffered, generationMachine, indicatorShown, type GenerationSnapshot } from './review/generation.machine';
import { fixture, type Fixture } from './testing/fixture';
import { tick } from './testing/wait';

const PHONE: string = './phone';
const TITLE ='Rate limit uploads per account, with a sliding window and a burst allowance for trusted clients';
const hash = 'a'.repeat(64);
const doc = (state: ArtifactProgress['state'], extra: Partial<ArtifactProgress> = {}): ArtifactProgress => ({ state, ...(state === 'idle' ? {} : { by: 'assistant' as const, request: 'r1' }), ...extra });
/** Where generation stands after these progress snapshots (review/generation.machine.ts). */
function generation(f: Fixture, ...steps: Progress[]): GenerationSnapshot {
  const actor = f.actor(createActor(generationMachine, { input: { canGenerate: true } }).start());
  for (const progress of steps) actor.send({ type: 'progress', progress });
  return actor.getSnapshot();
}
const IDLE: Progress = { walkthrough: doc('idle'), report: doc('idle') };
const WRITING: Progress = { walkthrough: doc('writing', { hash, read: true }), report: doc('requested') };
const PLAYABLE: Progress = { walkthrough: doc('validated', { hash, read: true }), report: doc('writing', { hash }) };
const REPORT_STOPPED: Progress = { walkthrough: doc('validated', { hash }), report: doc('stopped', { reason: 'failed' }) };

/** The phone's header over a mounted review, with the commands main.ts and generation.ts register stood in for. */
async function phoneHeader(f: Fixture, set: (app: ReviewApp) => void = () => {}) {
  const dom = f.dom();
  const { app } = await f.mount();
  f.global('__RR_BUILD__', 'abcdef1234567');
  // JSDOM has no modal dialogs: open and close as the platform does (the close event comes later)
  const dialog = dom.window.HTMLDialogElement.prototype;
  if (!('showModal' in dialog)) {
    Object.assign(dialog, {
      showModal(this: HTMLDialogElement) { this.setAttribute('open', ''); },
      close(this: HTMLDialogElement) {
        if (!this.hasAttribute('open')) return;
        this.removeAttribute('open');
        queueMicrotask(() => this.dispatchEvent(new dom.window.Event('close')));
      },
    });
    f.defer(() => { Reflect.deleteProperty(dialog, 'showModal'); Reflect.deleteProperty(dialog, 'close'); });
  }
  const ran: string[] = [];
  /** Each menu opened: its rows, and whether a drawer was still open under it. They stay open until the test ends. */
  const menus: { rows: string[]; underDrawer: boolean }[] = [];
  const held = Promise.withResolvers<null>();
  Object.defineProperty(window, '__TAURI_INTERNALS__', { configurable: true, value: { invoke: (_command: string, args: { rows: { label: string }[] }) => {
    menus.push({ rows: args.rows.map((row) => row.label), underDrawer: !!document.querySelector('dialog.rr-drawer[open]') });
    return held.promise;
  } } });
  f.defer(() => { held.resolve(null); Reflect.deleteProperty(window, '__TAURI_INTERNALS__'); });
  app.meta = { ...app.meta, title: TITLE, repo: 'acme/uploads' };
  app.openPalette = (initial) => void ran.push(`palette:${initial}`);
  app.bus.on('picker', (on) => { app.picking = on; }); // as main.ts does, before the header hears of it
  const command = (id: string, when?: () => boolean) => ({ id, title: id, when, run: () => void ran.push(id) });
  app.commands.register(
    command('palette'), command('hub'), command('walkthrough.play'), command('github.refresh'),
    { ...command('pick'), run: () => app.bus.emit('picker', !app.picking) },
    command('generation.generate', () => !!app.generation && generateOffered(app.generation)),
    command('generation.show', () => !!app.generation && indicatorShown(app.generation)),
  );
  set(app);
  // by a name the compiler doesn't follow: the presentation's types reach the assistant's JSX, which the tests'
  // project (scripts/tsconfig.json) isn't set up to read
  const { phone } = (await import(PHONE)) as { phone: { header(app: ReviewApp): HTMLElement } };
  const bar = phone.header(app);
  app.root.append(bar);
  const q = (selector: string) => bar.querySelector<HTMLElement>(selector);
  return {
    app, bar, ran, q, menus,
    /** What the bar holds, in order. */
    controls: () => [...bar.children].map((el) => (el.classList.contains('rr-phonebar__titles') ? 'title' : el.classList.contains('rr-send-btn') || el.classList.contains('rr-send-destinations') ? 'send' : el.getAttribute('aria-label') ?? el.textContent)),
    drawer() {
      q('[aria-label="Menu"]')!.click();
      const box = document.querySelector<HTMLDialogElement>('dialog.rr-drawer')!;
      const entries = () => [...box.querySelectorAll<HTMLElement>('.rr-drawer__label, .rr-drawer__item, .rr-drawer__row')];
      return {
        box,
        /** Section labels in brackets, then each entry's label. */
        list: () => entries().map((el) => (el.matches('.rr-drawer__label') ? `[${el.textContent}]` : el.querySelector('.rr-drawer__text > span')!.textContent)),
        entry: (label: string) => entries().find((el) => el.querySelector('.rr-drawer__text > span')?.textContent === label)!,
      };
    },
  };
}
const walkthrough = (app: ReviewApp) => { app.walkthrough = { chapters: [{}, {}] } as ReviewApp['walkthrough']; };
const twoRounds = (app: ReviewApp) => { app.viewRound = 2; app.state = { ...app.state, round: 2, rounds: [{ ...app.state.rounds[0], n: 1, status: 'feedback' }, { ...app.state.rounds[0], n: 2, status: 'open' }] } as ReviewApp['state']; };
const onGitHub = (app: ReviewApp, mode: 'agent' | 'team') => {
  app.services.github.set({ ok: true, url: 'https://github.com/acme/uploads/pull/7', threads: [], pending: null });
  app.setPref('reviewMode', mode);
};

test.each<[string, (f: Fixture) => (app: ReviewApp) => void, string | null, string[]]>([
  ['nothing to offer: no slot', () => () => {}, null, []],
  ['a walkthrough: Play', () => walkthrough, 'Play the walkthrough', ['Play the walkthrough']],
  ['Generate offered wins over Play', (f) => (app) => { walkthrough(app); app.generation = generation(f, IDLE); }, 'Generate', ['Play the walkthrough', 'Generate review']],
  ['generation under way wins over Play', (f) => (app) => { walkthrough(app); app.generation = generation(f, WRITING, PLAYABLE); }, 'Writing the report', ['Play the walkthrough', 'Writing the report']],
  ['the indicator wins over Generate and Play', (f) => (app) => { walkthrough(app); app.generation = generation(f, WRITING, PLAYABLE, REPORT_STOPPED); }, 'Report not finished', ['Play the walkthrough', 'Report not finished', 'Generate review']],
])('the bar holds menu, title, search, one action and send: %s', async (_name, state, slot, offered) => {
  using f = fixture();
  const t = await phoneHeader(f, state(f));
  expect(t.controls()).toEqual(['Menu', 'title', 'Search', ...(slot ? [slot] : []), 'send']);
  // one tap searches, as the desktop's search button does
  t.q('[aria-label="Search"]')!.click();
  expect(t.ran).toEqual(['palette:']);
  // the drawer keeps every action on offer, the ones the bar had no room for included
  expect(t.drawer().list()).toEqual(['All reviews', 'Search', '[This review]', ...offered, 'Review rounds', 'Comment on an element', '[App]', 'Theme', 'reviewroom abcdef1']);
});

test('the title is one button to the rounds, whole for a screen reader; the round leads its line', async () => {
  using f = fixture();
  const t = await phoneHeader(f);
  const titles = t.q('.rr-phonebar__titles')!;
  expect(titles.tagName).toBe('BUTTON');
  expect(titles.getAttribute('aria-haspopup')).toBe('menu');
  expect(titles.hasAttribute('aria-label')).toBe(false); // its name is its text: the whole title, the round, the repo, the status
  expect(t.q('.rr-phonebar__title')!.textContent).toBe(TITLE);
  expect(titles.title).toStartWith(TITLE);
  expect([...t.q('.rr-phonebar__sub')!.children].map((el) => el.className)).toEqual(['rr-phonebar__round', 'rr-phonebar__repo', 'rr-phonebar__status']);
  expect(t.q('.rr-phonebar__round')!.textContent).toBe('Round 1');
  expect(t.q('.rr-phonebar__round svg')).not.toBeNull();
  expect(t.q('.rr-phonebar__repo')!.textContent).toBe('uploads');
  titles.click();
  await tick();
  expect(titles.getAttribute('aria-expanded')).toBe('true');
  expect(t.menus).toHaveLength(1);
  expect(t.menus[0].rows.slice(0, 2)).toEqual(['Review rounds', 'Round 1 (current)']);
});

test('an earlier round on show reads "Round 1 of 2", marked as not the latest', async () => {
  using f = fixture();
  const t = await phoneHeader(f, twoRounds);
  expect(t.q('.rr-phonebar__round')!.textContent).toBe('Round 2');
  expect(t.q('.rr-phonebar__round')!.classList.contains('is-past')).toBe(false);
  t.app.viewRound = 1;
  t.app.bus.emit('state', t.app.state);
  expect(t.q('.rr-phonebar__round')!.textContent).toBe('Round 1 of 2');
  expect(t.q('.rr-phonebar__round')!.classList.contains('is-past')).toBe(true);
  expect(t.drawer().entry('Review rounds').textContent).toContain('Round 1 of 2');
});

test('a team review: the title only shows, and nothing offers rounds', async () => {
  using f = fixture();
  const t = await phoneHeader(f, (app) => onGitHub(app, 'team'));
  const titles = t.q('.rr-phonebar__titles')!;
  expect(titles.tagName).toBe('DIV');
  expect(titles.hasAttribute('aria-haspopup')).toBe(false);
  expect(t.q('.rr-phonebar__round')!.textContent).toBe('Team review');
  expect(t.q('.rr-phonebar__round svg')).toBeNull();
  expect(t.q('.rr-phonebar__title')!.textContent).toBe(TITLE);
  expect(t.drawer().list()).toEqual(['All reviews', 'Search', '[This review]', 'Comment on an element', '[GitHub]', 'Open PR on GitHub', 'Refresh comments', 'Review mode', '[App]', 'Theme', 'reviewroom abcdef1']);
});

test('the bar and the drawer carry each status; the root picks which show', async () => {
  using f = fixture();
  const t = await phoneHeader(f);
  const words = (host: Element) => [...host.children].map((el) => el.textContent);
  expect(words(t.q('.rr-phonebar__status')!)).toEqual(['Disconnected', 'Not saved yet', 'Approved']);
  expect(t.bar.querySelectorAll('.rr-phonebar__status')).toHaveLength(1);
  expect(words(t.drawer().box.querySelector('.rr-drawer__status')!)).toEqual(['Disconnected', 'Not saved yet', 'Approved']);
});

test('picking: the bar says what a tap does, with Cancel and send; search, the action and rounds step aside', async () => {
  using f = fixture();
  const t = await phoneHeader(f, walkthrough);
  t.drawer().entry('Comment on an element').click();
  expect(t.app.picking).toBe(true);
  expect(t.controls()).toEqual(['Menu', 'title', 'Cancel', 'send']);
  const titles = t.q('.rr-phonebar__titles')!;
  expect(titles.tagName).toBe('DIV');
  expect(t.q('.rr-phonebar__title')!.textContent).toBe('Pick an element');
  expect(t.q('.rr-phonebar__hint')!.textContent).toBe('Tap what to comment on');
  expect(t.q('.rr-phonebar__status')).not.toBeNull();
  await tick(); // the first drawer's close
  const drawer = t.drawer();
  expect(drawer.list()).toEqual(['All reviews', 'Search', '[This review]', 'Play the walkthrough', 'Stop picking', '[App]', 'Theme', 'reviewroom abcdef1']);
  expect(drawer.entry('Stop picking').getAttribute('aria-pressed')).toBe('true');
  drawer.entry('Stop picking').click();
  expect(t.app.picking).toBe(false);
  expect(t.controls()).toEqual(['Menu', 'title', 'Search', 'Play the walkthrough', 'send']);
  t.app.bus.emit('picker', true);
  t.q('.rr-phonebar__cancel')!.click();
  expect(t.app.picking).toBe(false);
  await tick();
});

test('send is the feedback button, untouched: its exact count, and both queues as one pill', async () => {
  using f = fixture();
  const t = await phoneHeader(f, (app) => onGitHub(app, 'agent'));
  for (let i = 0; i < 12; i++) await t.app.services.threads.createThread({ kind: 'general' }, `Comment ${i}`);
  t.app.bus.emit('state', t.app.state);
  expect(t.q('.rr-send-btn .rr-badge')!.textContent).toBe('12');
  t.app.services.github.set({ ok: true, threads: [], pending: { id: 'draft', drafts: 3 } });
  t.app.bus.emit('state', t.app.state);
  expect(t.controls()).toEqual(['Menu', 'title', 'Search', 'send']);
  expect([...t.bar.querySelectorAll('.rr-send-destinations .rr-send-choice')].map((el) => el.getAttribute('data-send-destination'))).toEqual(['agent', 'github']);
});

test('the drawer is a labelled dialog: its heading the whole title, its facts under it', async () => {
  using f = fixture();
  const t = await phoneHeader(f, (app) => { app.meta = { ...app.meta, number: 7 }; });
  const menu = t.q('[aria-label="Menu"]')!;
  const { box, entry } = t.drawer();
  const heading = box.querySelector('h2')!;
  expect(heading.textContent).toBe(TITLE);
  expect(box.getAttribute('aria-labelledby')).toBe(heading.id);
  expect(box.querySelector('.rr-drawer__facts')!.textContent).toBe('acme/uploads · PR #7 · Round 1 · 0 open threads');
  expect(menu.getAttribute('aria-expanded')).toBe('true');
  // each entry: a 24px icon, then its label over what goes with it
  const play = entry('Theme');
  expect(play.firstElementChild!.getAttribute('width')).toBe('24');
  expect([...play.querySelector('.rr-drawer__text')!.children].map((el) => el.tagName)).toEqual(['SPAN', 'DIV']);
  expect([...entry('reviewroom abcdef1').querySelector('.rr-drawer__text')!.children].map((el) => el.textContent)).toEqual(['reviewroom abcdef1', 'Up to date']);
});

test('closing the drawer returns focus to the menu button, which outlives a repaint; an entry runs after it closed', async () => {
  using f = fixture();
  const t = await phoneHeader(f);
  const menu = t.q('[aria-label="Menu"]')!;
  // closed as Esc, Back or a tap outside closes it
  let drawer = t.drawer();
  drawer.entry('Theme').querySelector<HTMLElement>('[aria-label="Dark"]')!.click(); // repaints the bar under the drawer
  expect(t.app.prefs.theme).toBe('dark');
  expect(t.q('[aria-label="Menu"]')).toBe(menu);
  drawer.box.close();
  await tick();
  expect(document.querySelector('dialog.rr-drawer')).toBeNull();
  expect(document.activeElement).toBe(menu);
  expect(menu.getAttribute('aria-expanded')).toBe('false');
  t.app.bus.emit('state', t.app.state); // a repaint leaves the button, and the focus, where they are
  expect(document.activeElement).toBe(menu);
  // an entry: the drawer is closed by the time it runs, and what it focuses keeps the focus
  const input = document.body.appendChild(document.createElement('input'));
  let open = null as boolean | null;
  t.app.openPalette = () => { open = drawer.box.open; input.focus(); };
  t.app.commands.register({ id: 'palette', title: 'Search', run: () => t.app.openPalette('') });
  drawer = t.drawer();
  drawer.entry('Search').click();
  await tick();
  expect(open).toBe(false);
  expect(document.activeElement).toBe(input);
});

test('Review rounds closes the drawer, then opens the rounds from the title as it is now', async () => {
  using f = fixture();
  const t = await phoneHeader(f, twoRounds);
  const drawer = t.drawer();
  const titles = t.q('.rr-phonebar__titles')!;
  t.app.bus.emit('state', t.app.state); // a repaint that changes nothing in it leaves the title where it is, an open menu with it
  expect(t.q('.rr-phonebar__titles')).toBe(titles);
  drawer.entry('Review rounds').click();
  await tick();
  expect(t.menus).toHaveLength(1);
  expect(t.menus[0].underDrawer).toBe(false);
  expect(t.menus[0].rows.slice(0, 3)).toEqual(['Review rounds', 'Round 2 (current)', 'Round 1 (feedback)']);
  expect(t.q('.rr-phonebar__titles')!.getAttribute('aria-expanded')).toBe('true');
});
