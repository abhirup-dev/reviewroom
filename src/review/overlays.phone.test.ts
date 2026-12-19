// The phone's search: what it leads with, its chips, the way on when nothing matched, and that the shared palette's
// contracts (keys, typed modes, link picking, recents) hold around it.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { installDOM } from '../testing/dom';
import { tick, until } from '../testing/wait';
import type { ReviewApp } from '../app';
import type { PaletteItem } from './overlays';
import { chipCount, searchEmpty, searchGroups } from './overlays.phone';

const item = (kind: PaletteItem['kind'], label: string, extra: Partial<PaletteItem> = {}): PaletteItem => ({ kind, label, score: 1, run() {}, ...extra });
const many = (kind: PaletteItem['kind'], n: number) => Array.from({ length: n }, (_, i) => item(kind, `${kind} ${i}`, kind === 'command' ? { cmd: `c${i}` } : { ref: `rr:${kind}/${i}` }));
// as the palette hands them over before typing: commands first
const ALL = [...many('command', 9), ...many('file', 7), ...many('section', 8), ...many('thread', 2)];
const shape = (groups: ReturnType<typeof searchGroups>) => groups.map(([label, g]) => [label, g.length]);

describe('what the search lists', () => {
  test('before typing it leads with sections and files, then a few actions', () => {
    const groups = searchGroups(ALL, 'all', false, []);
    expect(shape(groups)).toEqual([['Sections', 5], ['Files', 5], ['Actions', 6]]);
    expect(groups[0][1][0].kind).toBe('section'); // Go opens a section, never the first command
  });

  test('a group with nothing in it is left out', () => {
    expect(shape(searchGroups(ALL.filter((i) => i.kind !== 'section'), 'all', false, []))).toEqual([['Files', 5], ['Actions', 6]]);
    expect(searchGroups([], 'all', false, [])).toEqual([]);
  });

  test('with recents: the newest six, then six actions not among them', () => {
    const recent = [item('command', 'command 0', { cmd: 'c0' }), ...many('file', 7)];
    const groups = searchGroups(ALL, 'all', false, recent);
    expect(shape(groups)).toEqual([['Recent', 6], ['Actions', 6]]);
    expect(groups[0][2]).toBe('history');
    expect(groups[1][1].map((i) => i.cmd)).toEqual(['c1', 'c2', 'c3', 'c4', 'c5', 'c6']);
  });

  test('the Actions chip has every command; counts are of everything', () => {
    expect(shape(searchGroups(ALL, 'command', false, []))).toEqual([['Actions', 9]]);
    expect(chipCount(ALL, 'command')).toBe(9);
    expect(chipCount(ALL, 'all')).toBe(26);
    expect(chipCount([...ALL, ...many('file', 60)], 'file')).toBe(67); // more than the list shows
  });

  test('symbols are unknown until the repo search finds some', () => {
    expect(chipCount(ALL, 'symbol')).toBeNull();
    expect(chipCount([...ALL, item('symbol', 'Parse')], 'symbol')).toBe(1);
    expect(chipCount([], 'thread')).toBe(0);
  });

  test('typed: results by kind, a chip narrowing them to its own', () => {
    expect(shape(searchGroups(ALL, 'all', true, many('file', 2)))).toEqual([['Files', 7], ['Sections', 8], ['Threads', 2], ['Actions', 9]]);
    expect(shape(searchGroups(ALL, 'thread', true, []))).toEqual([['Threads', 2]]);
  });
});

describe('nothing matched', () => {
  test('a typed query offers the code search, quoted short', () => {
    expect(searchEmpty([], 'all', '  zzzz ')).toEqual({ title: 'No results for “zzzz”', all: undefined, code: 'zzzz' });
    const long = 'a very long query that would not fit on one row of a phone';
    expect(searchEmpty([], 'all', long).title).toBe('No results for “a very long query that…”');
    expect(searchEmpty([], 'all', long).code).toBe(long);
    expect(searchEmpty([], 'all', 'z').code).toBeUndefined(); // the repo search takes two characters
  });

  test('a chip that hid the matches offers them all', () => {
    expect(searchEmpty(many('file', 3), 'thread', 'parse')).toEqual({ title: 'No threads match “parse”', all: 3, code: 'parse' });
    expect(searchEmpty(ALL, 'symbol', '')).toEqual({ title: 'Type to search symbols', all: 26, code: undefined });
  });
});

describe('in the palette', () => {
  let dom: ReturnType<typeof installDOM>;
  let app: ReviewApp;
  let events: [string, unknown][];
  let ran: string[];
  let dispose: (() => void)[];
  let threads: { id: string; anchor: object; messages: { body: string }[] }[];
  let pending: Promise<typeof hits> | undefined;
  let hits: { path: string; line: number; text: string; kind?: string }[];
  const globals = ['Event', 'KeyboardEvent'] as const;
  const kept = globals.map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)] as const);

  const $ = (sel: string) => document.querySelector<HTMLElement>(sel)!;
  const $$ = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)];
  const input = () => document.querySelector<HTMLInputElement>('.rr-palette__input')!;
  const type = (q: string) => {
    input().value = q;
    input().dispatchEvent(new Event('input'));
  };
  const key = (k: string) => input().dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
  const chip = (label: string) => $$('.rr-palette__chip').find((b) => b.textContent.startsWith(label)) as HTMLButtonElement;
  const groups = () => $$('.rr-palette__group').map((g) => g.textContent);
  const rows = () => $$('.rr-palette__item').map((r) => r.querySelector('.rr-palette__label')!.textContent);
  const none = () => $('.rr-palette__none');

  beforeEach(async () => {
    dom = installDOM();
    for (const k of globals) Object.defineProperty(globalThis, k, { configurable: true, writable: true, value: dom.window[k] });
    // JSDOM has no modal dialogs
    const dialog = dom.window.HTMLDialogElement.prototype;
    dialog.showModal = function () { this.setAttribute('open', ''); };
    dialog.close = function () { this.removeAttribute('open'); };
    events = [];
    ran = [];
    dispose = [];
    threads = [];
    pending = undefined;
    hits = [];
    const doc = document.createElement('div');
    doc.innerHTML = '<section id="why"></section><section id="risk"></section>';
    const titles: Record<string, string> = { why: 'Why this change', risk: 'Risks' };
    app = {
      meta: { routeId: 'r1' },
      doc,
      docTitle: (id: string) => titles[id],
      files: [{ path: 'internal/upload/handler.go', status: 'modified' }, { path: 'internal/upload/limit.go', status: 'added' }],
      commands: {
        all: () => [{ id: 'palette', title: 'Search', run() {} }, ...['Generate walkthrough', 'Toggle theme'].map((title) => ({ id: title, title, group: 'View', run: () => ran.push(title) }))],
        run: (id: string) => ran.push('again:' + id),
      },
      services: { threads: { threads: () => threads }, code: { search: async () => pending ?? hits } },
      label: (ref: string) => ref,
      anchorLabel: () => 'General',
      bus: { emit: (name: string, payload: unknown) => events.push([name, payload]) },
      open: (ref: string) => events.push(['open', ref]),
      onDispose: (fn: () => void) => dispose.push(fn),
    } as unknown as ReviewApp;
    const [{ mountPalette }, { phonePalette }] = await Promise.all([import('./overlays'), import('./overlays.phone')]);
    mountPalette(app, phonePalette);
  });

  afterEach(async () => {
    await tick(170); // the palette's debounced repo search (160 ms) repaints: let it land while there is a document
    dispose.forEach((fn) => fn());
    for (const [k, d] of kept) {
      if (d) Object.defineProperty(globalThis, k, d);
      else Reflect.deleteProperty(globalThis, k);
    }
    dom.restore();
  });

  test('opens as a named search whose keyboard says Go, leading with a section', () => {
    app.openPalette('');
    expect($('.rr-palette').getAttribute('aria-label')).toBe('Search this review');
    expect(Object.fromEntries(['aria-label', 'enterkeyhint', 'autocapitalize', 'autocorrect', 'placeholder'].map((a) => [a, input().getAttribute(a)]))).toEqual({
      'aria-label': 'Search this review', enterkeyhint: 'go', autocapitalize: 'off', autocorrect: 'off', placeholder: 'Search this review',
    });
    expect(groups()).toEqual(['Sections', 'Files', 'Actions']);
    expect($('.rr-palette__item.is-sel .rr-palette__label').textContent).toBe('Why this change');
    key('Enter');
    expect(events).toEqual([['reveal-doc', { id: 'why' }]]);
    expect($('.rr-palette').hasAttribute('open')).toBe(false);
  });

  test('chips say their counts, and one with nothing in it is off', () => {
    app.openPalette('');
    const facts = $$('.rr-palette__chip').map((b) => [b.getAttribute('aria-label'), b.getAttribute('aria-pressed'), (b as HTMLButtonElement).disabled]);
    expect(facts).toEqual([
      ['All, 6 results', 'true', false],
      ['Files, 2 results', 'false', false],
      ['Sections, 2 results', 'false', false],
      ['Symbols', 'false', false], // not searched: unknown, not none
      ['Threads, no results', 'false', true],
      ['Actions, 2 results', 'false', false],
    ]);
    expect(chip('Symbols').querySelector('.rr-palette__count')!.textContent).toBe('');
    const all = chip('All');
    chip('Actions').click();
    expect(chip('All')).toBe(all); // updated in place: the row keeps its scroll
    expect([chip('Actions').getAttribute('aria-pressed'), all.getAttribute('aria-pressed')]).toEqual(['true', 'false']);
    expect(groups()).toEqual(['Actions']);
    expect(rows()).toEqual(['Generate walkthrough', 'Toggle theme']);
    type('zz');
    expect([chip('All').disabled, chip('All').getAttribute('aria-label')]).toEqual([false, 'All, no results']); // All stays usable
    expect(chip('Actions').disabled).toBe(false); // the chosen chip stays as it is
    expect(chip('Files').disabled).toBe(true);
  });

  test('symbols are counted once the repo search answers', async () => {
    hits = [{ path: 'internal/upload/handler.go', line: 12, text: 'func handleUpload()', kind: 'definition' }];
    app.openPalette('');
    type('handle');
    expect(chip('Symbols').getAttribute('aria-label')).toBe('Symbols');
    await until(() => chip('Symbols').getAttribute('aria-label') === 'Symbols, 1 result');
    expect(groups()).toContain('Symbols');
  });

  test('confirming keyboard composition does not choose a result', () => {
    app.openPalette('');
    input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true }));
    expect(events).toEqual([]);
    expect($('.rr-palette').hasAttribute('open')).toBe(true);
  });

  test('Go cannot open the previous query’s symbol during debounce', async () => {
    hits = [{ path: 'handler.go', line: 12, text: 'func handleUpload()' }];
    app.openPalette('');
    type('handle');
    await until(() => groups().includes('Symbols'));
    type('zzzzz');
    key('Enter');
    expect(input().value).toBe('/zzzzz');
    expect(events).toEqual([]);
  });

  test('a deferred response preserves focus on an unchanged action and ignores obsolete hits', async () => {
    const first = Promise.withResolvers<typeof hits>();
    pending = first.promise;
    app.openPalette('');
    type('zzzzz');
    await tick(200);
    const action = $('.rr-palette__act');
    action.focus();
    first.resolve([]);
    await tick();
    expect(document.activeElement).toBe(action);

    const second = Promise.withResolvers<typeof hits>();
    pending = second.promise;
    type('yyyyy');
    await tick(200);
    type('xxxxx');
    pending = undefined;
    second.resolve([{ path: 'stale.go', line: 1, text: 'stale' }]);
    await tick();
    expect(rows()).toEqual([]);
    expect(none().hidden).toBe(false);
  });

  test('a late symbol hit updates All without moving focus off Search code', async () => {
    const symbols = Promise.withResolvers<typeof hits>();
    pending = symbols.promise;
    threads = [{ id: 't1', anchor: { kind: 'general' }, messages: [{ body: 'Why retry here?' }] }];
    app.openPalette('');
    chip('Threads').click();
    type('handler');
    const search = $$('.rr-palette__act')[1];
    expect(search.textContent).toBe('Search code for “handler”');
    expect(chip('All').getAttribute('aria-label')).toBe('All, 1 result');
    search.focus();
    symbols.resolve([{ path: 'handler.go', line: 1, text: 'handler' }]);
    await until(() => chip('All').getAttribute('aria-label') === 'All, 2 results');
    expect(document.activeElement).toBe(search);
  });

  test('nothing matched: Go searches the code for the query, and the palette stays open', async () => {
    app.openPalette('');
    type('qqqq');
    expect(none().hidden).toBe(false);
    expect(none().querySelector('p')!.textContent).toBe('No results for “qqqq”');
    expect($$('.rr-palette__act').map((b) => [b.textContent, b.classList.contains('is-sel')])).toEqual([['Search code for “qqqq”', true]]);
    await until(() => $('[role="status"]').textContent === 'No results for “qqqq”');
    key('Enter');
    expect(input().value).toBe('/qqqq');
    expect($('.rr-palette').hasAttribute('open')).toBe(true);
    // a typed mode: the palette's own list, no chips, no second empty state
    expect([none().hidden, $('.rr-palette__chips').hidden]).toEqual([true, true]);
    expect($$('.rr-palette__list .rr-empty')).toHaveLength(1);
    await until(() => $('[role="status"]').textContent === '');
  });

  test('a chip hid the matches: Go shows them all, and runs none of them', () => {
    threads = [{ id: 't1', anchor: { kind: 'general' }, messages: [{ body: 'Why retry here?' }] }];
    app.openPalette('');
    chip('Threads').click();
    expect(rows()).toEqual(['Why retry here?']);
    type('handler');
    expect(none().querySelector('p')!.textContent).toBe('No threads match “handler”');
    expect($$('.rr-palette__act').map((b) => b.textContent)).toEqual(['Switch to All', 'Search code for “handler”']);
    key('Enter');
    expect([chip('All').getAttribute('aria-pressed'), none().hidden]).toEqual(['true', true]);
    expect(rows()).toEqual(['handler.go']);
    expect([events, $('.rr-palette').hasAttribute('open'), input().value]).toEqual([[], true, 'handler']);
    $$('.rr-palette__act').forEach((b) => expect(b.isConnected).toBe(false));
  });

  test('typed modes and link picking keep the palette\'s own list', async () => {
    app.openPalette('');
    type('>zzzz');
    expect([$('.rr-palette__chips').hidden, none().hidden]).toEqual([true, true]);
    expect($('.rr-palette__list .rr-empty').textContent).toBe('No matches');
    key('Enter'); // nothing to run, and no way on to take
    expect([input().value, $('.rr-palette').hasAttribute('open')]).toEqual(['>zzzz', true]);
    type('>theme');
    expect(rows()).toEqual(['Toggle theme']);
    for (const mode of ['#', '/']) {
      type(mode);
      expect([$('.rr-palette__chips').hidden, none().hidden, $('.rr-palette__list .rr-empty').textContent]).toEqual([true, true, 'Type to search the repo…']);
    }
    key('Escape');
    $('.rr-palette').dispatchEvent(new Event('close'));

    const picked = app.pickRef();
    expect($('.rr-palette').getAttribute('aria-label')).toBe(input().placeholder);
    expect(input().placeholder).toStartWith('Link to');
    expect([$('.rr-palette__chips').hidden, none().hidden]).toEqual([true, true]);
    expect(rows()).toEqual(['handler.go', 'limit.go', 'Why this change', 'Risks']); // no commands: nothing to link
    key('ArrowDown');
    key('Enter');
    expect(await picked).toBe('rr:code/internal/upload/limit.go');
    app.openPalette('');
    expect($('.rr-palette').getAttribute('aria-label')).toBe('Search this review');
  });

  test('the keys move the selection; the palette opened again keeps the query', () => {
    app.openPalette('');
    type('upload');
    const [first, second] = rows(); // as ranked
    expect([first, second].sort()).toEqual(['handler.go', 'limit.go']);
    key('ArrowDown');
    expect($('.rr-palette__item.is-sel .rr-palette__label').textContent).toBe(second);
    app.openPalette(''); // its chord again: up one
    expect([input().value, $('.rr-palette__item.is-sel .rr-palette__label').textContent]).toEqual(['upload', first]);
  });

  test('a pick is remembered under the review\'s key, and leads the next search', () => {
    app.openPalette('');
    type('theme');
    key('Enter');
    expect(ran).toEqual(['Toggle theme']);
    expect(JSON.parse(localStorage.getItem('reviewroom:recent:r1')!)).toEqual([{ kind: 'command', label: 'Toggle theme', detail: 'View', cmd: 'Toggle theme' }]);
    app.openPalette('');
    expect(groups()).toEqual(['Recent', 'Actions']);
    expect(rows()).toEqual(['Toggle theme', 'Generate walkthrough']);
    key('Enter');
    expect(ran).toEqual(['Toggle theme', 'again:Toggle theme']);
  });

  test('the search opens under All each time', async () => {
    app.openPalette('');
    chip('Files').click();
    expect(groups()).toEqual(['Files']);
    key('Escape');
    $('.rr-palette').dispatchEvent(new Event('close'));
    app.openPalette('');
    expect(chip('All').getAttribute('aria-pressed')).toBe('true');
    expect(groups()).toEqual(['Sections', 'Files', 'Actions']);
    await tick();
  });
});
