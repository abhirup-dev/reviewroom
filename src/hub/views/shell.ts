// The page frame: header (mark, name, the two lists, sync state, the two settings pages), the error banner, and the
// current view. Routes are links, not tabs: each is a place with its own URL (#prs, #reviews, #track, #settings).
// The header is the same on every route: only aria-current moves, so nothing in it shifts when the route changes.
import { html, nothing } from 'lit-html';
import type { Actions } from '../app';
import type { Route, State } from '../store';
import { inbox } from './inbox';
import { reviews } from './reviews';
import { settings } from './settings';
import { track } from './track';
import { plural } from '../../kernel/dom';
import { ago, banner } from './bits';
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

/** The same line on every route: reviews running here, and when GitHub was last asked. */
function meta(s: State) {
  const t = s.tracker;
  const running = s.sessions?.sessions.filter((x) => !x.stopped && (s.reviews.allTools || x.tool === 'reviewroom')).length;
  return [
    running === undefined ? null : `${running} running`,
    !t ? null : t.syncing ? 'syncing…' : t.syncedAt ? `synced ${ago(t.syncedAt)}` : 'not synced yet',
  ]
    .filter(Boolean)
    .join(' · ');
}

function counts(s: State): Partial<Record<Route, [n: number, title: string]>> {
  const prs = s.tracker?.rows.length;
  const reviews = s.sessions?.sessions.filter((x) => s.reviews.allTools || x.tool === 'reviewroom').length;
  return {
    ...(prs ? { prs: [prs, `${plural(prs, 'open pull request')} in the repositories you track`] } : {}),
    ...(reviews ? { reviews: [reviews, plural(reviews, 'review') + ' on this machine'] } : {}),
  };
}

export function shell(s: State, a: Actions) {
  const t = s.tracker;
  const n = counts(s);
  const link = (x: Nav) => {
    const c = n[x.route];
    return html`<a class="rr-hbtn rr-hb-nav__link" href="#${x.route}" title=${x.title} aria-current=${s.route === x.route ? 'page' : 'false'}
      >${x.label}${c ? html`<span class="rr-hb-dim" title=${c[1]}>${c[0]}</span>` : nothing}</a
    >`;
  };
  const page = s.route === 'track' || s.route === 'settings';
  return html`
    <header class="rr-header">
      <div class="rr-header__id">
        <div class="rr-mark" aria-hidden="true">rr</div>
        <h1 class="rr-header__title">reviewroom</h1>
      </div>
      <nav class="rr-header__actions" aria-label="Lists">${LISTS.map(link)}</nav>
      <div class="rr-hb-dim rr-hb-header__meta">${meta(s)}</div>
      <nav class="rr-header__actions" aria-label="Setup">${SETUP.map(link)}</nav>
      ${install}
    </header>
    ${s.error ? banner(s.error, 'risk') : nothing}
    ${s.notice ? banner(html`${s.notice.text}${s.notice.link ? html` <a href=${s.notice.link} target="_blank" rel="noopener">open it</a>` : nothing}`, s.notice.risk ? 'risk' : 'info') : nothing}
    ${t?.configError && s.route !== 'reviews' ? banner(html`tracker.json can’t be read, so the hub won’t change it: ${t.configError}`, 'risk') : nothing}
    ${t?.identity?.error && s.route !== 'reviews'
      ? banner(html`GitHub: ${t.identity.error}. The tracker uses the GitHub CLI’s login: run <code>gh auth login</code>.`, 'risk')
      : nothing}
    <main class="rr-hb-main">${page ? html`<div class="rr-hb-scroll rr-hb-pagewrap">${VIEWS[s.route](s, a)}</div>` : VIEWS[s.route](s, a)}</main>
  `;
}
