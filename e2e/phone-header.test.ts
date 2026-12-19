// The phone's status bar and menu drawer laid out by a browser at the two narrow widths (360 and 411 CSS px): what
// fits, which status shows and what gives way to it, and how the drawer opens and closes. What each state puts in
// them is src/phone.test.ts.
import { describe, expect, test } from 'bun:test';
import { openPage, type Page } from '../cli/lib/render.ts';
import { until } from '../src/testing/wait.ts';
import { slideCases, writeSlideCase } from '../testing/slides/cases.ts';
import { browser, setup } from './fixture.ts';

const LONG = 'Rate limit uploads per account with a sliding window, a burst allowance for trusted clients and a retry-after header';
/** The bar as laid out: its controls left to right, what of its line under the title shows, and anything cut or small. */
const BAR = `JSON.stringify((() => {
  const bar = document.querySelector('.rr-phonebar'), titles = bar.querySelector('.rr-phonebar__titles');
  const box = (el) => el.getBoundingClientRect();
  const shown = (el) => getComputedStyle(el).display !== 'none';
  const name = (el) => el === titles ? 'title' : el.matches('.rr-send-btn, .rr-send-destinations') ? 'send' : (el.getAttribute('aria-label') || el.textContent.trim());
  const title = bar.querySelector('.rr-phonebar__title'), lead = bar.querySelector('.rr-phonebar__round, .rr-phonebar__hint');
  const repo = bar.querySelector('.rr-phonebar__repo'), status = bar.querySelector('.rr-phonebar__status');
  const pills = [...status.children].filter(shown);
  // the line's room, and what the round, the repo and the status would each take of it
  const room = titles.clientWidth - parseFloat(getComputedStyle(titles).paddingLeft) - parseFloat(getComputedStyle(titles).paddingRight);
  const leadW = box(lead).width + parseFloat(getComputedStyle(lead).marginRight), repoW = repo ? box(repo.firstElementChild).width : 0, statusW = box(status).width;
  const repoShown = !!repo && box(repo).width > 1 && box(repo.firstElementChild).top < box(repo).bottom - 1;
  const statusBelow = pills.length > 0 && box(status).top > box(lead).bottom - 2;
  return {
    controls: [...bar.children].map(name),
    rows: new Set([...bar.children].map((el) => Math.round(box(el).top + box(el).height / 2))).size,
    titleLines: Math.round(box(title).height / parseFloat(getComputedStyle(title).lineHeight)),
    titleCut: title.scrollWidth > title.clientWidth,
    lead: lead.textContent,
    repo: repoShown,
    status: pills.map((el) => el.textContent),
    // the repo is whole or gone, and gone only for want of room; the status takes a line only when the round leaves it none
    inOrder: (repoShown || !repo || leadW + repoW + (statusBelow ? 0 : statusW) > room + 0.5) && (!statusBelow || leadW + statusW > room + 0.5),
    // nothing past the screen's edge, under a neighbour, or out of the bar
    cut: [...bar.children].some((el, i, all) => box(el).left < 0 || box(el).right > innerWidth + 0.5 || (all[i + 1] && Math.abs(box(all[i + 1]).top - box(el).top) < box(el).height / 2 && box(el).right > box(all[i + 1]).left + 0.5))
      || [title, lead, ...pills].some((el) => box(el).right > box(titles).right + 0.5 || box(el).bottom > box(bar).bottom + 0.5 || box(el).top < box(bar).top - 0.5),
    small: [...bar.querySelectorAll('button')].filter((el) => box(el).height < 47.5 || box(el).width < 47.5).map(name),
  };
})())`;
const DRAWER = `JSON.stringify((() => {
  const d = document.querySelector('dialog.rr-drawer'), box = (el) => el.getBoundingClientRect();
  const rows = [...d.querySelectorAll('.rr-drawer__item, .rr-drawer__row')];
  return {
    width: Math.round(box(d).width),
    heading: document.getElementById(d.getAttribute('aria-labelledby')).tagName,
    titleWraps: box(d.querySelector('h2')).height > 1.5 * parseFloat(getComputedStyle(d.querySelector('h2')).lineHeight),
    status: [...d.querySelectorAll('.rr-drawer__status > *')].filter((el) => getComputedStyle(el).display !== 'none').map((el) => el.textContent),
    list: [...d.querySelectorAll('.rr-drawer__label, .rr-drawer__item, .rr-drawer__row')].map((el) => el.matches('.rr-drawer__label') ? '[' + el.textContent + ']' : el.querySelector('.rr-drawer__text > span').textContent),
    short: rows.filter((el) => box(el).height < 56).length,
    icons: [...new Set(rows.map((el) => box(el.querySelector('svg')).width))],
    // a hint, or a segmented button, sits under its label; nothing runs past the drawer's edge
    under: rows.every((el) => { const [label, below] = el.querySelector('.rr-drawer__text').children; return !below || box(below).top >= box(label).bottom - 1; }),
    cut: [...d.querySelectorAll('.rr-seg, .rr-seg > button, .rr-drawer__text, .rr-drawer__facts, h2')].filter((el) => el.scrollWidth > el.clientWidth + 1 || box(el).right > box(d).right + 0.5).length,
    focus: document.activeElement === d,
  };
})())`;
// every type token 1.3 times its size: the largest text the bar and the drawer are laid out for
const LARGER = `(() => {
  const cs = getComputedStyle(document.documentElement), s = document.createElement('style');
  s.textContent = ':root:root:root{' + ['-2xs', '-xs', '-sm', '', '-md', '-lg'].map((n) => '--rr-text' + n + ':' + parseFloat(cs.getPropertyValue('--rr-text' + n)) * 1.3 + 'px').join(';') + '}';
  document.head.append(s);
  return true;
})()`;

describe('the phone header', () => {
  const { serve, dir } = setup();
  writeSlideCase(dir, slideCases.demo); // a walkthrough: the bar's one action is Play
  const run = <T>(page: Page, body: string) => page.evaluate<T>(`(async () => { ${body} })()`);
  const bar = async (page: Page) => JSON.parse(await page.evaluate<string>(BAR));
  const drawer = async (page: Page) => JSON.parse(await page.evaluate<string>(DRAWER));
  const status = (page: Page, ...classes: string[]) => run(page, `const r = document.querySelector('.rr-root'); r.classList.remove('is-offline', 'is-unsaved', 'is-approved'); r.classList.add(...${JSON.stringify(classes)}); return true;`);
  const menu = `document.querySelector('.rr-phonebar [aria-label="Menu"]')`;
  const settle = `await new Promise((r) => setTimeout(r, 150));`;

  test.skipIf(!browser).each([[360, 740], [411, 891]])('fits at %i px: one row, one action, one status, nothing cut', async (width, height) => {
    const page = await openPage((await serve('shared')) + '?phone', { width, height }, 1, { animations: false });
    try {
      await until(() => page.evaluate<boolean>(`!!document.querySelector('.rr-phonebar .rr-tour-btn')`)); // the walkthrough has loaded
      await run(page, `rr.app.meta.title = ${JSON.stringify(LONG)}; rr.app.bus.emit('meta', rr.app.meta); return true;`);
      const fits = { rows: 1, titleLines: 1, titleCut: true, cut: false, small: [], inOrder: true };
      expect(await bar(page)).toMatchObject({ ...fits, controls: ['Menu', 'title', 'Search', 'Play the walkthrough', 'send'], lead: 'Round 1', repo: true, status: [] });

      // one status: disconnected, else not saved yet, else approved; the repo gives way to it before it takes a line
      const one = async (...classes: string[]) => {
        await status(page, ...classes);
        const { status: shown, cut, inOrder } = await bar(page);
        expect({ cut, inOrder }).toEqual({ cut: false, inOrder: true });
        return shown;
      };
      expect(await one('is-approved')).toEqual(['Approved']);
      expect(await one('is-unsaved')).toEqual(['Not saved yet']);
      expect(await one('is-offline')).toEqual(['Disconnected']);
      expect(await one('is-unsaved', 'is-approved')).toEqual(['Not saved yet']);
      expect(await one('is-offline', 'is-unsaved')).toEqual(['Disconnected']);
      expect(await one('is-offline', 'is-unsaved', 'is-approved')).toEqual(['Disconnected']);

      // the drawer: every status, the whole title, each entry at height with nothing cut
      await status(page, 'is-offline', 'is-unsaved');
      await run(page, `${menu}.click(); return true;`);
      const open = await drawer(page);
      expect(open).toMatchObject({ width: Math.min(320, Math.round(width * 0.86)), heading: 'H2', titleWraps: true, status: ['Disconnected', 'Not saved yet'], short: 0, icons: [24], under: true, cut: 0, focus: true });
      // Install app: only where the browser offers it
      expect(open.list.filter((entry: string) => entry !== 'Install app')).toEqual(['All reviews', 'Search', '[This review]', 'Play the walkthrough', 'Review rounds', 'Comment on an element', '[App]', 'Theme', expect.stringMatching(/^reviewroom /)]);
      // Esc and Back are a close request: the drawer goes, focus returns to the menu button
      await run(page, `const d = document.querySelector('dialog.rr-drawer'); if (d.requestClose) d.requestClose(); else d.close(); ${settle} return true;`);
      expect(await run(page, `return [!!document.querySelector('dialog.rr-drawer'), document.activeElement === ${menu}, ${menu}.getAttribute('aria-expanded')].join()`)).toBe('false,true,false');
      // and keeps it over a repaint of the bar
      expect(await run(page, `rr.app.bus.emit('state', rr.app.state); return document.activeElement === ${menu};`)).toBe(true);
      // Review rounds: the drawer closes, then the rounds open from the bar's title
      await run(page, `${menu}.click(); [...document.querySelectorAll('.rr-drawer__item')].find((el) => el.textContent.startsWith('Review rounds')).click(); await new Promise((r) => setTimeout(r, 800)); return true;`);
      expect(await run(page, `const m = document.querySelector('.rr-menu')?.getBoundingClientRect(), t = document.querySelector('.rr-phonebar__titles').getBoundingClientRect(); return [!!document.querySelector('dialog.rr-drawer'), !!m && m.top >= t.bottom && m.top < t.bottom + 16 && m.right > t.left && m.left < t.right].join()`)).toBe('false,true');
      await run(page, `document.querySelector('.rr-menu [role^="menuitem"]').click(); ${settle} return true;`);

      // picking: what to do, Cancel and send; the drawer's entry stops it
      await status(page);
      await run(page, `rr.app.commands.run('pick'); return true;`);
      expect(await bar(page)).toMatchObject({ rows: 1, cut: false, small: [], controls: ['Menu', 'title', 'Cancel', 'send'], lead: 'Tap what to comment on' });
      await run(page, `${menu}.click(); return true;`);
      expect((await drawer(page)).list.slice(2, 5)).toEqual(['[This review]', 'Play the walkthrough', 'Stop picking']);
      await run(page, `[...document.querySelectorAll('.rr-drawer__item')].find((el) => el.getAttribute('aria-pressed') === 'true').click(); ${settle} return true;`);
      expect((await bar(page)).controls).toEqual(['Menu', 'title', 'Search', 'Play the walkthrough', 'send']);

      // an earlier round and a status at larger text: the bar grows, nothing is cut
      await run(page, `const s = rr.app.state; rr.app.state = { ...s, round: 2, rounds: [{ ...s.rounds[0], status: 'feedback' }, { ...s.rounds[0], n: 2 }] }; rr.app.bus.emit('state', rr.app.state); rr.app.bus.emit('round-view', 1); ${settle} return true;`);
      await page.evaluate(LARGER);
      await status(page, 'is-offline');
      expect(await bar(page)).toMatchObject({ rows: 1, titleLines: 1, cut: false, small: [], inOrder: true, lead: 'Round 1 of 2', status: ['Disconnected'] });
      await run(page, `${menu}.click(); return true;`);
      expect(await drawer(page)).toMatchObject({ short: 0, under: true, cut: 0 });
      await run(page, `document.querySelector('dialog.rr-drawer').close(); ${settle} return true;`);

      // both queues: Send is one pill on a row of its own under 430px, the rest as it was
      await run(page, `rr.app.bus.emit('round-view', 0); rr.app.services.github.set({ ok: true, threads: [], pending: { id: 'draft', drafts: 3 } }); await rr.app.services.threads.createThread({ kind: 'general' }, 'A comment'); ${settle} return true;`);
      expect(await bar(page)).toMatchObject({ rows: 2, cut: false, small: [], controls: ['Menu', 'title', 'Search', 'Play the walkthrough', 'send'] });
      // In landscape a long heading must scroll away so every drawer action remains reachable.
      await page.resize(740, 360);
      await run(page, `rr.app.meta.title = 'Review notification preferences for existing workspaces '.repeat(5); ${menu}.click(); ${settle} return true;`);
      expect(await run(page, `
        const drawer = document.querySelector('.rr-drawer'), last = drawer.querySelector('.rr-drawer__list').lastElementChild;
        drawer.scrollTop = drawer.scrollHeight;
        const r = last.getBoundingClientRect();
        return drawer.scrollTop > 0 && r.top >= 0 && r.bottom <= innerHeight && last.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      `)).toBe(true);
      expect(page.errors()).toEqual([]);
    } finally {
      await page.close();
    }
  }, 60_000);
});
