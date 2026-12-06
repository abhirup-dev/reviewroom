// The page frame: header (mark, name, the two lists, the status bar, the two settings pages), the current view, and
// the toasts (what a click did, or that the hub isn't answering). Routes are links, not tabs: each is a place with its own URL (#prs, #reviews, #track, #settings).
// The header is the same on every route: only aria-current moves, so nothing in it shifts when the route changes.
import { html, nothing } from 'lit-html';
import { keyed } from 'lit-html/directives/keyed.js';
import { ref } from 'lit-html/directives/ref.js';
import type { Actions } from '../app';
import type { Route, State } from '../store';
import { inbox } from './inbox';
import { reviews } from './reviews';
import { settings } from './settings';
import { track } from './track';
import { icon, plural } from '../../kernel/dom';
import { status, type StatusItem } from '../status';
import { jobRunning } from '../tracker.shared';
import { ago, statusText } from './bits';
import { installButton } from '../../kernel/install';

/** Hidden unless the browser can install the page as an app (kernel/install.ts); one node, kept across renders. */
const install = installButton(true);

type Nav = { route: Route; label: string; title: string };
/** What the hub lists, left; how it is set up, right. */
const LISTS: Nav[] = [
  { route: 'prs', label: 'Open PRs', title: 'Open pull requests in the repositories you track' },
  { route: 'reviews', label: 'Active reviews', title: 'Reviews on this machine, running or stopped' },
];
const SETUP: Nav[] = [
  { route: 'track', label: 'Track repos', title: 'Find repositories and choose which to track' },
  { route: 'settings', label: 'Identity & teams', title: 'Your GitHub account, its access, and the teams that count as yours' },
];

const VIEWS: Record<Route, (s: State, a: Actions) => unknown> = { reviews, prs: inbox, track, settings };

/** The same line on every route: reviews running here, a review being set up from Open PRs, when GitHub was last asked. */
function meta(s: State) {
  const t = s.tracker;
  const running = s.sessions?.sessions.filter((x) => !x.stopped && (s.reviews.allTools || x.tool === 'reviewroom')).length;
  const jobs = t?.jobs.filter(jobRunning) ?? [];
  return [
    running === undefined ? null : `${running} running`,
    jobs.length > 1 ? `setting up ${jobs.length} reviews` : jobs[0] ? `${jobs[0].step} ${jobs[0].url.split('/').slice(-3).join(' ').replace(' pull ', '#')}` : null,
    !t ? null : t.syncing ? 'syncing…' : t.syncedAt ? `synced ${ago(t.syncedAt)}` : 'not synced yet',
  ]
    .filter(Boolean)
    .join(' · ');
}

/** The status bar's icon, tinted by the worst background problem, with their count; it opens their list. */
function statusButton(items: StatusItem[]) {
  const tone = items.some((i) => i.tone === 'risk') ? 'risk' : items.length ? 'warn' : 'calm';
  const title = items.length ? `${plural(items.length, 'problem')} in the background: click to see` : 'Nothing is wrong in the background';
  return html`<ui-popover><ui-popover-trigger><button class=${`rr-icon-btn rr-hb-status is-${tone}`} type="button" title=${title} aria-label=${title}>${icon('info', 14)}${items.length || nothing}</button></ui-popover-trigger>
    <ui-popover-content class="rr-menu rr-hb-statuslist" side="bottom" align="end"><ui-popover-title class="rr-hb-h2">Status</ui-popover-title>
      ${items.length ? items.map((i) => html`<p class=${`rr-hb-tone is-${i.tone}`}>${statusText(i)}</p>`) : html`<p class="rr-hb-dim">Nothing is wrong: GitHub, finding reviews and the review tools all answer.</p>`}
    </ui-popover-content></ui-popover>`;
}

/** Into the top layer, over any modal dialog open: lit sets the ref before the node is in the page. Each new toast is a
 *  new element (keyed), so it shows over a dialog opened since, as kernel/toasts.ts does. */
const raise = (el?: Element) => el instanceof HTMLElement && queueMicrotask(() => el.isConnected && el.showPopover());

/** A toast: the hub not answering (until it does), what a click did (4 s), or why it failed (until closed). */
const toast = (text: unknown, risk = false, close?: () => void) =>
  html`<div class=${risk ? 'rr-toast rr-toast--error' : 'rr-toast'} role=${risk ? 'alert' : 'status'}>${text}${close ? html`<button class="rr-toast__action" type="button" title="Close this message" @click=${close}>Close</button>` : nothing}</div>`;

function counts(s: State): Partial<Record<Route, [n: number, title: string]>> {
  const prs = s.tracker?.rows.length;
  const reviews = s.sessions?.sessions.filter((x) => s.reviews.allTools || x.tool === 'reviewroom').length;
  return {
    ...(prs ? { prs: [prs, `${plural(prs, 'open pull request')} in the repositories you track`] } : {}),
    ...(reviews ? { reviews: [reviews, plural(reviews, 'review') + ' on this machine'] } : {}),
  };
}

export function shell(s: State, a: Actions) {
  const c = counts(s);
  const n = s.notice;
  const err = s.error && s.error !== n?.text ? s.error : null; // a poll failing, unless the notice says the same
  const link = (x: Nav) => {
    const k = c[x.route];
    return html`<a class="rr-hbtn rr-hb-nav__link" href="#${x.route}" title=${x.title} aria-current=${s.route === x.route ? 'page' : 'false'}
      >${x.label}${k ? html`<span class="rr-hb-dim" title=${k[1]}>${k[0]}</span>` : nothing}</a
    >`;
  };
  const page = s.route === 'settings';
  return html`
    <header class="rr-header">
      <div class="rr-header__id">
        <div class="rr-mark" aria-hidden="true">rr</div>
        <h1 class="rr-header__title">reviewroom</h1>
      </div>
      <nav class="rr-header__actions" aria-label="Lists">${LISTS.map(link)}</nav>
      <div class="rr-hb-dim rr-hb-header__meta">${meta(s)}</div>
      ${statusButton(status(s).panel)}
      <nav class="rr-header__actions" aria-label="Setup">${SETUP.map(link)}</nav>
      ${install}
    </header>
    <main class="rr-hb-main">${page ? html`<div class="rr-hb-scroll rr-hb-pagewrap">${VIEWS[s.route](s, a)}</div>` : VIEWS[s.route](s, a)}</main>
    ${err || n
      ? keyed(`${err}|${n?.text}`, html`<div class="rr-toasts rr-hb-toasts" popover="manual" ${ref(raise)}>${err ? toast(err, true) : nothing}${n
          ? toast(html`${n.text}${n.link ? html`<a class="rr-toast__action" href=${n.link} target="_blank" rel="noopener">open it</a>` : nothing}`, n.risk, n.risk ? a.dismiss : undefined)
          : nothing}</div>`)
      : nothing}
  `;
}
