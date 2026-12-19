// The phone's header: a status bar and a menu drawer instead of the desktop header (header.ts). Phone code: only
// src/phone.ts wires it.
import { append, backdropCloses, h, icon } from './dom';
import type { ReviewApp } from '../app';
import { updateReady } from './pwa';
import { repaintOn, shellStatus } from './header';

type IconName = Parameters<typeof icon>[0];
/** A drawer entry: closes the drawer, then runs `run`, a command's id (shown while its `when` holds; see commands.ts)
 *  or, for what no command does, a function. `hint` sits under the label; `on` marks a mode that is on. */
type DrawerItem = (label: string, ic: IconName, run: string | (() => void), opts?: { title?: string; hint?: string; on?: boolean }) => HTMLElement | null;
/** A drawer row for a control that needs a line of its own (a segmented button), under its label. */
type DrawerRow = (label: string, ic: IconName, control: HTMLElement) => HTMLElement;
/** Live feature controls in the phone's status bar and menu drawer. */
export interface PhoneBarContributions {
  /** Under the title, before the repo: "Round 2", "Team review"; `past` while an earlier round is shown ("Round 1 of 2"). */
  sub: () => { label: string; past?: boolean };
  /** A tap on the title (the rounds menu); null: the title only shows. */
  titleMenu: () => ((anchor: HTMLElement) => void) | null;
  status: () => HTMLElement[];
  /** What the bar's one slot before send can hold, first first: the first there is shows (the rest stay in the drawer). */
  actions: () => (HTMLElement | null)[];
  send: () => HTMLElement;
  /** The drawer's facts line, after the repo. */
  facts: () => string[];
  /** Drawer entries: this review's (before its rounds and the picker), and GitHub's (none: no such section). */
  drawer: (item: DrawerItem, row: DrawerRow) => { review: (HTMLElement | null)[]; github: (HTMLElement | null)[] };
  subscribe?: (paint: () => void) => void;
}

const ROUNDS_TITLE = 'Review rounds: view the report as it was at the end of an earlier round';

/** The phone's status bar: menu, the review's title over "Round N · repo" (tap: rounds), search, one more action (the
 *  first of the features' there is), send. While picking: what to do, Cancel and send. */
export function buildPhoneBar(app: ReviewApp, features: PhoneBarContributions): HTMLElement {
  const bar = h('header', { class: 'rr-header rr-phonebar' });
  // the menu button and, while they say the same, the titles stay in the page over a repaint: taken out, the one
  // would lose the focus the drawer returned to it, the other the rounds menu open from it
  const menuBtn = h('button', { class: 'rr-hbtn rr-hbtn--icon', 'aria-label': 'Menu', title: 'Menu', 'aria-haspopup': 'dialog' }, icon('menu', 24));
  let titles: HTMLElement = h('div'), said = '';
  bar.append(menuBtn, titles);
  // what the rounds menu opens from: the titles (none while picking, or without rounds)
  let roundsAnchor: HTMLElement | null = null;
  menuBtn.onclick = () => openDrawer(app, features, menuBtn, () => roundsAnchor);
  /** One of them shows (phone.css: disconnected, else not saved, else approved); the drawer shows each. */
  const status = () => h('span', { class: 'rr-phonebar__status' }, ...shellStatus(), ...features.status());
  const paintTitles = (rounds: boolean) => {
    // no Esc key on a phone: the bar says what a tap does, and Cancel stands in for search
    if (app.picking)
      return h(
        'div',
        { class: 'rr-phonebar__titles rr-phonebar__titles--pick' },
        h('span', { class: 'rr-phonebar__title' }, 'Pick an element'),
        h('span', { class: 'rr-phonebar__sub' }, h('span', { class: 'rr-phonebar__hint' }, 'Tap what to comment on'), status()),
      );
    const m = app.meta, sub = features.sub(), repo = m.repo?.split('/').pop();
    const el = h(
      rounds ? 'button' : 'div',
      { class: 'rr-phonebar__titles', 'aria-haspopup': rounds ? 'menu' : null, title: rounds ? `${m.title} · ${ROUNDS_TITLE}` : m.title },
      // one line, cut short with an ellipsis: its text is whole for a screen reader, and in the tooltip
      h('span', { class: 'rr-phonebar__title' }, m.title),
      h(
        'span',
        { class: 'rr-phonebar__sub' },
        h('span', { class: 'rr-phonebar__round' + (sub.past ? ' is-past' : '') }, sub.label, rounds ? icon('chevronDown', 14) : null),
        repo ? h('span', { class: 'rr-phonebar__repo' }, h('span', null, repo)) : null,
        status(),
      ),
    );
    if (rounds) el.onclick = () => features.titleMenu()?.(el);
    return el;
  };
  const paint = () => {
    const rounds = !app.picking && !!features.titleMenu();
    const says = JSON.stringify(app.picking ? null : [rounds, app.meta.title, app.meta.repo, features.sub()]);
    if (says !== said) {
      const next = paintTitles(rounds);
      titles.replaceWith(next);
      [titles, said] = [next, says];
    }
    roundsAnchor = rounds ? titles : null;
    while (titles.nextSibling) titles.nextSibling.remove();
    append(bar, [
      ...(app.picking
        ? [h('button', { class: 'rr-hbtn is-on rr-phonebar__cancel', title: 'Stop picking', onclick: () => app.bus.emit('picker', false) }, icon('target', 16), h('span', null, 'Cancel'))]
        : [
            h('button', { class: 'rr-hbtn rr-hbtn--icon', 'aria-label': 'Search', title: 'Search review', onclick: () => app.openPalette('') }, icon('search', 24)),
            features.actions().find((a) => a) ?? null,
          ]),
      features.send(),
    ]);
  };
  repaintOn(app, paint, features.subscribe);
  return bar;
}

/** The phone's menu: a drawer from the left with the review's facts and what the desktop header has that a phone
 *  still needs (no layouts: a phone has none), everything the bar has no room for included. A modal dialog, so Esc, a
 *  tap outside and Back close it; focus goes back to the menu button. */
function openDrawer(app: ReviewApp, features: PhoneBarContributions, opener: HTMLElement, roundsAnchor: () => HTMLElement | null) {
  const m = app.meta;
  const refocus = () => opener.focus({ preventScroll: true });
  // an entry closes it before it runs, focus back first: what it opens (search, a menu) may take the focus itself
  let byEntry = false;
  const close = () => {
    byEntry = true;
    box.close();
    refocus();
  };
  const text = (label: string, below: HTMLElement | null) => h('span', { class: 'rr-drawer__text' }, h('span', null, label), below);
  const item: DrawerItem = (label, ic, run, opts = {}) => {
    const c = typeof run === 'string' ? app.commands.get(run) : null;
    if (c === undefined || (c?.when && !c.when())) return null;
    return h(
      'button',
      { class: 'rr-drawer__item', title: opts.title, 'aria-pressed': opts.on === undefined ? null : String(opts.on), onclick: () => { close(); if (typeof run === 'string') app.commands.run(run); else run(); } },
      icon(ic, 24),
      text(label, opts.hint ? h('small', null, opts.hint) : null),
    );
  };
  const row: DrawerRow = (label, ic, control) => h('div', { class: 'rr-drawer__row' }, icon(ic, 24), text(label, control));
  const section = (label: string, entries: (HTMLElement | null)[]) => (entries.some((e) => e) ? [h('div', { class: 'rr-drawer__sep', role: 'separator' }), h('h3', { class: 'rr-drawer__label' }, label), ...entries] : []);
  const more = features.drawer(item, row);
  // the rounds menu opens from the bar's title, once the drawer is gone; nowhere to open from (picking, a team review): no entry
  const rounds = roundsAnchor() ? item('Review rounds', 'history', () => { const anchor = roundsAnchor(); if (anchor) features.titleMenu()?.(anchor); }, { hint: features.sub().label, title: ROUNDS_TITLE }) : null;
  const picker = app.picking
    ? item('Stop picking', 'target', () => app.bus.emit('picker', false), { hint: 'Tap what to comment on, or stop here', on: true })
    : item('Comment on an element', 'target', 'pick', { title: 'Pick element' });
  // a segmented button: light, auto (the system's), dark
  const theme = h(
    'div',
    { class: 'rr-seg rr-drawer__theme', role: 'group', 'aria-label': 'Theme' },
    ...(['light', 'system', 'dark'] as const).map((t) =>
      h(
        'button',
        { class: app.prefs.theme === t ? 'is-on' : '', title: { light: 'Light', system: 'Auto: follow the system', dark: 'Dark' }[t], 'aria-label': { light: 'Light', system: 'Auto', dark: 'Dark' }[t], 'aria-pressed': String(app.prefs.theme === t), onclick: (e: Event) => {
          app.setPref('theme', t);
          (e.currentTarget as HTMLElement).parentElement!.querySelectorAll('button').forEach((b) => { b.className = b === e.currentTarget ? 'is-on' : ''; b.setAttribute('aria-pressed', String(b === e.currentTarget)); });
        } },
        t === 'system' ? 'Auto' : icon(t === 'light' ? 'sun' : 'moon', 16),
      ),
    ),
  );
  const update = updateReady();
  const version = `reviewroom ${__RR_BUILD__.slice(0, 7)}`;
  const box = h(
    'dialog',
    {
      class: 'rr-drawer',
      'aria-labelledby': 'rr-drawer-title',
      tabindex: '-1',
      onmousedown: backdropCloses,
      // Esc, Back, a tap outside: the browser's own close returns focus to where it was, which is the menu button only
      // where a tap focuses a button
      onclose: () => {
        box.remove();
        opener.setAttribute('aria-expanded', 'false');
        if (!byEntry) refocus();
      },
    },
    h(
      'header',
      { class: 'rr-drawer__head' },
      h('h2', { class: 'rr-drawer__title', id: 'rr-drawer-title' }, m.title),
      h('div', { class: 'rr-drawer__facts' }, [m.repo, m.number ? `PR #${m.number}` : null, ...features.facts()].filter(Boolean).join(' · ')),
      h('div', { class: 'rr-drawer__status' }, ...shellStatus(), ...features.status()),
    ),
    h(
      'nav',
      { class: 'rr-drawer__list', 'aria-label': 'Menu' },
      item('All reviews', 'home', 'hub'),
      item('Search', 'search', 'palette'),
      ...section('This review', [...more.review, rounds, picker]),
      ...section('GitHub', more.github),
      ...section('App', [
        row('Theme', 'theme', theme),
        item('Install app', 'install', 'app.install'),
        update
          ? item(version, 'info', update, { hint: 'Update ready: reload', title: 'Reload to update' })
          : h('div', { class: 'rr-drawer__row rr-drawer__version' }, icon('info', 24), text(version, h('small', null, 'Up to date'))),
      ]),
    ),
  );
  document.body.append(box);
  box.showModal();
  opener.setAttribute('aria-expanded', 'true');
  box.focus(); // the drawer, not its first item: no ring or tooltip on open
}
