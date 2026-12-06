// Track repos: the viewer's repositories (contributed to, most recently pushed) and the tracked ones, in one table grouped by owner,
// each with Track, or its rule (`show`: all its open PRs, only those asking you or your teams, or only yours) and
// Untrack; and a form that tracks any other by owner/repo or its GitHub URL (the hub checks it exists first).
import { html, nothing } from 'lit-html';
import { plural } from '../../kernel/dom';
import type { Actions } from '../app';
import type { State } from '../store';
import { rowsTable } from '../table';
import { sameName, type CloneState, type RepoInfo, type RepoShow } from '../tracker.shared';
import { ago, banner, inlineStatus, segmented } from './bits';
import { findInput, listTable, type ListColumn } from './list';

const SHOWS: { value: RepoShow; label: string; title: string }[] = [
  { value: 'all', label: 'All', title: 'Every open pull request' },
  { value: 'my-teams', label: 'My teams', title: 'Only pull requests that ask for review from you or your teams, or that you opened' },
  { value: 'mine', label: 'Mine', title: 'Only pull requests that ask for your review, or that you opened' },
];

/** A repository: what GitHub said of it (null for a tracked one it didn't list), and its rule when tracked. */
type Row = { repo: string; info: RepoInfo | null; show: RepoShow | null; clone?: CloneState };
type Ctx = { s: State; a: Actions };

function trackCell({ repo, show }: Row, { a }: Ctx) {
  if (!show) return html`<button class="rr-btn rr-btn--small" type="button" title=${`List ${repo}’s open pull requests in Open PRs`} @click=${() => void a.trackRepo(repo)}>Track</button>`;
  const setShow = (next: RepoShow) => void a.setConfig((c) => ({ repos: c.repos.map((r) => (sameName(r.repo, repo) ? { ...r, show: next } : r)) }));
  return html`${segmented(`Which pull requests of ${repo} to show`, SHOWS, show, setShow)}
    <button class="rr-btn rr-btn--small rr-btn--ghost" type="button" title=${`Stop tracking ${repo}`} @click=${() => void a.untrack(repo)}>Untrack</button>`;
}

/** A tracked repository's clone: its state, and Clone, Retry or Reclone when it isn't ready. */
function cloneCell({ repo, clone: c }: Row, { a }: Ctx) {
  if (!c) return nothing;
  const button = (label: string, action: 'clone' | 'reclone', title: string) =>
    html`<button class="rr-btn rr-btn--small" type="button" title=${title} @click=${() => void a.cloneAction(repo, action)}>${label}</button>`;
  switch (c.state) {
    case 'ready': return html`<span class="rr-hb-dim" title=${c.path}>Ready · updated ${ago(c.fetchedAt)}</span>`;
    case 'cloning': return html`<span class="rr-hb-clone" title=${c.path}>${c.percent === null ? (c.phase === 'Waiting' ? 'Waiting to clone…' : 'Cloning…') : `${c.phase} ${c.percent}%`}
      ${c.percent === null ? nothing : html`<progress max="100" .value=${c.percent} aria-label=${`Cloning ${repo}`}></progress>`}</span>`;
    case 'missing': return html`<span class="rr-hb-dim" title=${c.path}>Not cloned</span> ${button('Clone', 'clone', `Clone ${repo} into ${c.path}`)}`;
    case 'failed': return html`<span class="rr-hb-clone is-risk">Failed: ${c.error}</span> ${button('Retry', 'clone', `Clone ${repo} again`)}`;
    case 'broken': return html`<span class="rr-hb-clone is-risk">${c.error}</span> ${button('Reclone', 'reclone', `Delete ${c.path} and clone ${repo} again`)}`;
  }
}

const COLUMNS: ListColumn<Row, Ctx>[] = [
  { id: 'repo', label: 'Repository', cls: 'c-repo', value: (r) => r.repo, text: (r) => r.repo,
    cell: (r, { s }) => html`<a class="rr-hb-title rr-hb-mono" href="https://${s.tracker!.config.host}/${r.repo}/pulls" target="_blank" rel="noopener" title=${`${r.repo}: its pull requests on GitHub`}>${r.repo.split('/')[1]}</a>
      ${r.info?.private ? html`<span class="rr-pill">private</span>` : nothing}` },
  { id: 'prs', label: 'Open PRs', cls: 'c-size', first: 'desc', value: (r) => r.info?.openPrs ?? null, cell: (r) => r.info?.openPrs ?? html`<span class="rr-hb-dim">–</span>` },
  { id: 'pushed', label: 'Pushed', cls: 'c-updated', first: 'desc', value: (r) => (r.info?.pushedAt ? Date.parse(r.info.pushedAt) : null), cell: (r) => html`<span class="rr-hb-dim">${r.info?.pushedAt ? ago(r.info.pushedAt) : '–'}</span>` },
  { id: 'clone', label: 'Local clone', cls: 'c-clone', tip: 'Each tracked repository has a full clone on this machine: every review of its pull requests reads the code there', value: (r) => r.clone?.state ?? null, cell: cloneCell },
  { id: 'track', label: 'Tracking', cls: 'c-rr', tip: 'Track it to list its open pull requests in Open PRs, by a rule: all of them, only those asking you or your teams, or only yours', value: (r) => (r.show ? 0 : 1), cell: trackCell },
];
const table = rowsTable(COLUMNS, (r) => r.repo.toLowerCase());

export function track(s: State, a: Actions) {
  const t = s.tracker;
  if (!t) return html`<div class="rr-empty">Loading…</div>`;
  const v = s.repos;
  const listed = s.repoList?.repos ?? [];
  // the fetched ones (most recently pushed first), then tracked ones GitHub didn't list
  // a tracked one's clone, whatever case tracker.json spells it in
  const clone = (repo: string) => Object.entries(t.clones).find(([k]) => sameName(k, repo))?.[1];
  const all: Row[] = [
    ...listed.map((info) => ({ repo: info.repo, info, show: t.config.repos.find((r) => sameName(r.repo, info.repo))?.show ?? null })),
    ...t.config.repos.filter((r) => !listed.some((i) => sameName(i.repo, r.repo))).map((r) => ({ repo: r.repo, info: null, show: r.show })),
  ].map((r) => ({ ...r, clone: r.show ? clone(r.repo) : undefined }));
  const rows = table.rows(all, v.sort, v.query);
  const done = s.repoForm.done;
  const n = done ? listed.find((i) => sameName(i.repo, done))?.openPrs : undefined;
  const add = async (e: SubmitEvent) => {
    e.preventDefault();
    const form = e.target as HTMLFormElement;
    if (await a.trackRepo((form.elements.namedItem('repo') as HTMLInputElement).value)) form.reset();
  };
  return html`<div class="rr-hb-top">
      <form class="rr-hb-form" @submit=${add}>
        <input class="rr-input" name="repo" required placeholder="owner/repo, or its GitHub URL" aria-label="Repository to track" ?disabled=${s.repoForm.busy} />
        <button class="rr-btn rr-btn--small rr-btn--primary" type="submit" ?disabled=${s.repoForm.busy}>${s.repoForm.busy ? 'Checking…' : 'Track'}</button>
      </form>
    </div>
    ${s.repoForm.error ? banner(s.repoForm.error, 'warn') : nothing}
    ${done ? banner(html`Tracking <b>${done}</b>${n === undefined ? '' : `: ${plural(n, 'open pull request')}`}.
          <a href="#prs" @click=${() => a.inbox({ bucket: 'tracked', repos: [done], query: '' })}>View its PRs →</a>`, 'ok') : nothing}
    ${inlineStatus(s)}
    ${listTable({
      label: 'Repositories',
      cls: 'rr-hb-repolist',
      bar: html`<span class="rr-hb-bar__count">${plural(t.config.repos.length, 'tracked repo')}</span>
        <span class="rr-hb-dim">Repositories you contributed to this year, your 100 most recently pushed, and the ones you track; the form above tracks any other.</span>
        <span class="rr-toolbar__spacer"></span>
        ${findInput('Filter by name…', 'Show only repositories whose name contains this text', v.query, (query) => a.repos({ query }))}`,
      columns: COLUMNS,
      ctx: { s, a },
      rows,
      rowId: (r) => r.repo.toLowerCase(),
      rowAttrs: (r) => ({ cls: done && sameName(r.repo, done) ? 'is-new' : undefined }),
      sort: v.sort,
      setSort: (sort) => a.repos({ sort }),
      group: (r) => r.repo.split('/')[0],
      groupHead: (name, list) => ({ name, mono: true, meta: `${plural(list.length, 'repo')}${list.some((r) => r.show) ? ` · ${list.filter((r) => r.show).length} tracked` : ''}` }),
      collapsed: v.collapsed,
      setCollapsed: (collapsed) => a.repos({ collapsed }),
      empty: s.repoList ? 'No repositories match.' : 'Asking GitHub for your repositories…',
    })}`;
}
