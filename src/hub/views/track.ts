// Track repos: add one by typing owner/repo (or pasting its GitHub URL; the hub checks it exists first), and the
// tracked list. Each tracked repo carries its rule (`show`): all its open PRs, only those asking you or your teams, or
// only yours, so noisy repos stay quiet.
import { html, nothing } from 'lit-html';
import { repeat } from 'lit-html/directives/repeat.js';
import type { Actions } from '../app';
import type { State } from '../store';
import type { RepoShow } from '../tracker.shared';
import { banner, segmented } from './bits';

const SHOWS: { value: RepoShow; label: string; title: string }[] = [
  { value: 'all', label: 'All', title: 'Every open pull request' },
  { value: 'my-teams', label: 'My teams', title: 'Only pull requests that ask for review from you or your teams, or that you opened' },
  { value: 'mine', label: 'Mine', title: 'Only pull requests that ask for your review, or that you opened' },
];

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

function card(repo: string, show: RepoShow, s: State, a: Actions) {
  const t = s.tracker!;
  const asks = t.rows.filter((r) => same(r.pr.repo, repo) && r.tracking.some((w) => w.kind === 'me' || w.kind === 'team' || w.kind === 'via-team')).length;
  const setShow = (next: RepoShow) => void a.setConfig((c) => ({ repos: c.repos.map((r) => (same(r.repo, repo) ? { ...r, show: next } : r)) }));
  return html`<li class="rr-hb-repo">
    <div class="rr-hb-repo__head">
      <a class="rr-hb-repo__name" href="https://${t.config.host}/${repo}/pulls" target="_blank" rel="noopener" title=${`${repo}: its pull requests on GitHub`}>${repo}</a>
      ${asks ? html`<span class="rr-hb-chip is-accent" title="Open pull requests asking for review from you or a team you are in">${asks} ${asks === 1 ? 'asks' : 'ask'} you or your teams</span>` : nothing}
      <button class="rr-btn rr-btn--small" type="button" title=${`Stop tracking ${repo}`} @click=${() => void a.setConfig((c) => ({ repos: c.repos.filter((r) => !same(r.repo, repo)) }))}>Untrack</button>
    </div>
    <div class="rr-hb-repo__rule"><span class="rr-hb-dim">Show</span>${segmented(`Which pull requests of ${repo} to show`, SHOWS, show, setShow)}</div>
  </li>`;
}

export function track(s: State, a: Actions) {
  const t = s.tracker;
  if (!t) return html`<div class="rr-empty rr-hb-empty">Loading…</div>`;
  const add = async (e: SubmitEvent) => {
    e.preventDefault();
    const form = e.target as HTMLFormElement;
    if (await a.trackRepo((form.elements.namedItem('repo') as HTMLInputElement).value)) form.reset();
  };
  return html`<section class="rr-hb-page">
    <p class="rr-hb-lede">Track a repository to list its open pull requests in the Open PRs tab, by a rule: all of them, only those asking you or your teams, or only yours.</p>
    <form class="rr-hb-track-bar" @submit=${add}>
      <input class="rr-input rr-hb-track-bar__input" name="repo" required placeholder="owner/repo, or its GitHub URL" aria-label="Repository to track" ?disabled=${s.repoForm.busy} />
      <button class="rr-btn rr-btn--primary" type="submit" ?disabled=${s.repoForm.busy}>${s.repoForm.busy ? 'Checking…' : 'Track'}</button>
    </form>
    ${s.repoForm.error ? banner(s.repoForm.error, 'warn') : nothing}
    <div>
      <h2 class="rr-hb-h2">Tracked <span class="rr-hb-dim">· ${t.config.repos.length}</span></h2>
      ${t.config.repos.length
        ? html`<ul class="rr-hb-repos">${repeat(t.config.repos, (r) => r.repo, (r) => card(r.repo, r.show, s, a))}</ul>`
        : html`<p class="rr-hb-dim">None yet. Add one above, or add <code>repos</code> to tracker.json.</p>`}
    </div>
  </section>`;
}
