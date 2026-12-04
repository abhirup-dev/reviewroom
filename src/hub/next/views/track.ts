// Browse & track (mockup view 3): search the repos you can read in one of your orgs, most recently pushed first, and
// track one with a switch. Each tracked repo carries its rule (`show`): all its open PRs, only those asking you or your
// teams, or only yours, so noisy repos stay quiet. Tracked repos come first, then the search's results.
import { html, nothing } from 'lit-html';
import { repeat } from 'lit-html/directives/repeat.js';
import { icon } from '../../../kernel/dom';
import type { Actions } from '../app';
import type { State } from '../store';
import type { RepoInfo, RepoShow, TrackerConfig } from '../../tracker.shared';
import { ago, banner, plural, segmented, toggle } from './bits';

const SHOWS: { value: RepoShow; label: string; title: string }[] = [
  { value: 'all', label: 'All', title: 'Every open pull request' },
  { value: 'my-teams', label: 'My teams', title: 'Only pull requests that ask for review from you or your teams, or that you opened' },
  { value: 'mine', label: 'Mine', title: 'Only pull requests that ask for your review, or that you opened' },
];
const SORTS: { value: State['browse']['sort']; label: string; title: string }[] = [
  { value: 'activity', label: 'Activity', title: 'Most recently pushed first' },
  { value: 'prs', label: 'Open PRs', title: 'Most open pull requests first' },
  { value: 'name', label: 'Name', title: 'By name' },
];

type Repos = TrackerConfig['repos'];
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

function card(repo: string, info: RepoInfo | undefined, s: State, a: Actions) {
  const t = s.tracker!;
  const rule = t.config.repos.find((r) => same(r.repo, repo));
  const host = t.config.host;
  const asks = t.rows.filter((r) => same(r.pr.repo, repo) && r.tracking.some((w) => w.kind === 'me' || w.kind === 'team')).length;
  const setTracked = (on: boolean) =>
    void a.setConfig((c): { repos: Repos } => ({ repos: on ? [...c.repos.filter((r) => !same(r.repo, repo)), { repo, show: 'all' }] : c.repos.filter((r) => !same(r.repo, repo)) }));
  const setShow = (show: RepoShow) => void a.setConfig((c) => ({ repos: c.repos.map((r) => (same(r.repo, repo) ? { ...r, show } : r)) }));
  const [owner, name] = repo.split('/');
  return html`<li class=${rule ? 'rr-hb-repo is-tracked' : 'rr-hb-repo'}>
    <div class="rr-hb-repo__head">
      <a class="rr-hb-repo__name" href="https://${host}/${repo}/pulls" target="_blank" rel="noopener" title=${`${repo}: its pull requests on GitHub`}>${name}</a>
      ${toggle(html`<span class="rr-hb-dim">${rule ? 'Tracked' : 'Track'}</span>`, !!rule, setTracked, rule ? `Stop tracking ${repo}` : `Track ${repo}: its open pull requests show in the Open PRs tab`)}
    </div>
    ${info?.description ? html`<p class="rr-hb-repo__desc">${info.description}</p>` : nothing}
    <div class="rr-hb-repo__meta">
      <span class="rr-hb-chip">${owner}</span>
      ${info ? html`<span class="rr-hb-chip" title="Open pull requests">${plural(info.openPrs, 'open PR')}</span>` : nothing}
      ${asks ? html`<span class="rr-hb-chip is-accent" title="Open pull requests asking for review from you or a team you are in">${asks} ${asks === 1 ? 'asks' : 'ask'} you or your teams</span>` : nothing}
      ${info?.isPrivate ? html`<span class="rr-hb-chip">private</span>` : nothing}
      ${info?.pushedAt ? html`<span class="rr-hb-dim">pushed ${ago(info.pushedAt)}</span>` : nothing}
    </div>
    ${rule
      ? html`<div class="rr-hb-repo__rule"><span class="rr-hb-dim">Show</span>${segmented(`Which pull requests of ${repo} to show`, SHOWS, rule.show, setShow)}</div>`
      : nothing}
  </li>`;
}

export function track(s: State, a: Actions) {
  const t = s.tracker;
  if (!t) return html`<div class="rr-empty rr-hb-empty">Loading…</div>`;
  const b = s.browse;
  const orgs = t.identity?.orgs ?? [];
  const tracked = t.config.repos.map((r) => r.repo);
  const infos = new Map((b.results ?? []).map((r) => [r.repo.toLowerCase(), r]));
  const found = (b.results ?? [])
    .filter((r) => !tracked.some((x) => same(x, r.repo)) && (!b.withPrs || r.openPrs > 0))
    .sort((x, y) => (b.sort === 'name' ? x.repo.localeCompare(y.repo) : b.sort === 'prs' ? y.openPrs - x.openPrs : 0));
  return html`<section class="rr-hb-page">
    <p class="rr-hb-lede">Track a repository to list its open pull requests in the Open PRs tab, by a rule: all of them, only those asking you or your teams, or only yours.</p>
    <div class="rr-hb-track-bar">
      ${orgs.length > 1
        ? segmented('Organization', orgs.map((o) => ({ value: o, label: o })), b.org ?? orgs[0], (org) => a.browse({ org }))
        : orgs.length
          ? html`<span class="rr-hb-chip">${orgs[0]}</span>`
          : html`<span class="rr-hb-dim">${t.identity ? 'No organizations: the token may lack read:org (see Identity & teams).' : 'Asking GitHub who you are…'}</span>`}
      <label class="rr-hb-find">${icon('search', 14)}<input class="rr-input rr-hb-find__input" type="search" placeholder="Search repositories by name…" aria-label="Search repositories"
        .value=${b.query} ?disabled=${!b.org} @input=${(e: Event) => a.browse({ query: (e.target as HTMLInputElement).value })} /></label>
      <label class="rr-hb-rail__check" title="Show only repositories with open pull requests"><input type="checkbox" .checked=${b.withPrs} @change=${(e: Event) => a.update((st) => ({ browse: { ...st.browse, withPrs: (e.target as HTMLInputElement).checked } }))} />Has open PRs</label>
      <span class="rr-hb-spacer"></span>
      <span class="rr-hb-dim">Sort</span>
      ${segmented('Sort repositories', SORTS, b.sort, (sort) => a.update((st) => ({ browse: { ...st.browse, sort } })))}
    </div>
    ${b.error ? banner(`Could not search ${b.org}: ${b.error}`, 'warn') : nothing}
    <div>
      <h2 class="rr-hb-h2">Tracked <span class="rr-hb-dim">· ${tracked.length}</span></h2>
      ${tracked.length
        ? html`<ul class="rr-hb-repos">${repeat(tracked, (r) => r, (r) => card(r, infos.get(r.toLowerCase()), s, a))}</ul>`
        : html`<p class="rr-hb-dim">None yet. Switch one on below, or add <code>repos</code> to tracker.json.</p>`}
    </div>
    <div>
      <h2 class="rr-hb-h2">${b.org ? html`In ${b.org}` : 'Repositories'} <span class="rr-hb-dim">· ${b.loading ? 'searching…' : b.results ? `${found.length} shown, most recently pushed first` : ''}</span></h2>
      ${found.length
        ? html`<ul class="rr-hb-repos">${repeat(found, (r) => r.repo, (r) => card(r.repo, r, s, a))}</ul>`
        : html`<p class="rr-hb-dim">${b.loading || !b.results ? '' : b.query ? `No repository in ${b.org} matches “${b.query}”.` : 'Nothing more to show.'}</p>`}
    </div>
  </section>`;
}
