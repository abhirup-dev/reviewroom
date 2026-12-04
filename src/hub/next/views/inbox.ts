// The Open PRs tab (docs/design/pr-tracker-mockups.html, view 1): open PRs in tracked repos only. Bucket tiles; the rail
// (group by, my teams, a picker over the tracked repos, state filters); the bar (filters shown as chips, Open on GitHub,
// Refresh); the PRs of the chosen bucket in one table grouped by repo (or team, author), each saying what tracks it (you,
// a team, returned to you, yours, or only its repo) and bridging to reviewroom:
// Review when there is no review, the review's state when there is. Clicking a title opens the drawer (drawer.ts).
// What is shown is computed in inbox.model.ts; this file only renders it.
import { html, nothing } from 'lit-html';
import { repeat } from 'lit-html/directives/repeat.js';
import { icon } from '../../../kernel/dom';
import type { Actions } from '../app';
import type { State } from '../store';
import { rowsTable } from '../table';
import { filterRows, githubSearch, groupRows, idleDays, railRepos, railTeams, tileSub, type InboxGroup } from '../inbox.model';
import { BUCKETS, type Bucket, type InboxRow, type ReviewMode } from '../../tracker.shared';
import { ago, approvalsText, avatar, banner, checksText, diff, plural, reviewState, segmented, sortHead, trackingChip } from './bits';
import { drawer } from './drawer';

const TILES: Record<Bucket, { label: string; tip: string; tone: string }> = {
  'mine-to-review': { label: 'Needs my review', tip: 'Review is asked of you, or of a team you are in', tone: 'is-me' },
  'my-teams': { label: 'My teams', tip: 'Review is asked of a team you ticked in Identity & teams', tone: 'is-team' },
  returned: { label: 'Returned to me', tip: 'You reviewed it, and the author pushed since', tone: 'is-accent' },
  tracked: { label: 'Tracked repos', tip: 'Open pull requests in the repositories you track, by each one’s rule', tone: '' },
  authored: { label: 'Mine, waiting on others', tip: 'Pull requests you opened', tone: 'is-warn' },
};
/** What each bucket asks GitHub, as a chip in the bar. */
const ASKS: Record<Bucket, string> = {
  'mine-to-review': 'review-requested: you (incl. teams)',
  'my-teams': 'review-requested: your ticked teams',
  returned: 'reviewed by you, pushed since',
  tracked: 'in tracked repos',
  authored: 'author: you',
};

const GROUPS: { value: InboxGroup; label: string; title: string }[] = [
  { value: 'repo', label: 'Repo', title: 'Group by repository' },
  { value: 'team', label: 'Team', title: 'Group by the team review is asked of' },
  { value: 'author', label: 'Author', title: 'Group by pull request author' },
  { value: 'none', label: 'None', title: 'One list, no groups' },
];
const RAIL_REPOS = 6;
const COLUMNS = 7;

const CHECK_ORDER = { failure: 0, pending: 1, none: 2, success: 3 } as const;
const table = rowsTable<InboxRow>(
  [
    { id: 'title', value: (r) => r.pr.title, text: (r) => `${r.pr.repo}#${r.pr.number} ${r.pr.title} ${r.pr.headRef} ${r.tracking.map((w) => (w.kind === 'team' ? w.team : w.kind)).join(' ')}` },
    { id: 'author', value: (r) => r.pr.author?.login ?? null, text: (r) => r.pr.author?.login ?? '' },
    { id: 'size', value: (r) => r.pr.additions + r.pr.deletions },
    { id: 'checks', value: (r) => CHECK_ORDER[r.pr.checks.state] * 100 + r.pr.approvals },
    { id: 'updated', value: (r) => Date.parse(r.pr.updatedAt) },
  ],
  (r) => r.pr.url,
);

// ------------------------------------------------------------ the reviewroom column
function reviewCell(r: InboxRow, s: State, a: Actions) {
  const job = s.tracker?.jobs.findLast((j) => j.url === r.pr.url);
  if (job && job.step !== 'ready' && job.step !== 'failed') {
    const what = job.step === 'generating' ? `generating${job.drafts ? ` · ${plural(job.drafts, 'draft')}` : '…'}` : job.step === 'fetching' ? 'setting up…' : `${job.step}…`;
    return html`<button class="rr-hb-review is-busy" type="button" title="Show its progress" @click=${() => a.openDrawer(r.pr.url)}><span class="rr-mark rr-hb-review__mark" aria-hidden="true">rr</span>${what}</button>`;
  }
  if (r.review) {
    return html`<a class="rr-hb-review" href="r/${r.review.routeId}/" target="_blank" rel="noopener" title="Open its review in reviewroom"
      ><span class="rr-mark rr-hb-review__mark" aria-hidden="true">rr</span>${reviewState(r.review)}</a
    >`;
  }
  const start = (mode: ReviewMode) => void a.startReview(r.pr.url, mode);
  const failed = job?.step === 'failed';
  return html`<span class="rr-hb-split">
    <button class="rr-btn rr-btn--small rr-btn--primary rr-hb-split__main" type="button"
      title=${failed ? `The last try failed: ${job.error ?? ''}. Try again` : 'Set up a review of this PR; the built-in assistant writes its walkthrough and report'}
      @click=${() => start('walkthrough')}>${icon('play', 12)}${failed ? 'Retry' : 'Review'}</button>
    <ui-menu
      @action=${(e: CustomEvent<{ value: string }>) => {
        const v = e.detail.value;
        if (v === 'walkthrough' || v === 'setup') start(v);
        if (v === 'details') a.openDrawer(r.pr.url);
        if (v === 'hide') void a.setHidden([r.pr.url], true);
      }}
    >
      <ui-menu-trigger><button class="rr-btn rr-btn--small rr-btn--primary rr-hb-split__more" type="button" aria-label="More ways to review" title="More ways to review">${icon('chevronDown', 12)}</button></ui-menu-trigger>
      <ui-menu-content class="rr-hb-menu" side="bottom" align="end">
        <ui-menu-item value="walkthrough">Review with walkthrough</ui-menu-item>
        <ui-menu-item value="setup">Set up only (check out, no agent)</ui-menu-item>
        <ui-menu-item value="details">Show details</ui-menu-item>
        <ui-menu-item value="hide">Hide this PR</ui-menu-item>
      </ui-menu-content>
    </ui-menu>
  </span>`;
}

function row(r: InboxRow, s: State, a: Actions, now: number) {
  const p = r.pr;
  const idle = idleDays(r, now);
  return html`<tr class="rr-hb-row" aria-selected=${s.drawer === p.url ? 'true' : 'false'}>
    <td class="c-pr">
      <div class="rr-hb-pr">
        <span class="rr-hb-num">#${p.number}</span>
        <button class="rr-hb-title" type="button" data-pr=${p.url} title=${`${p.title}: show its details`} @click=${() => a.openDrawer(p.url)}>${p.title}</button>
        ${p.isDraft ? html`<span class="rr-hb-chip">draft</span>` : nothing}
        ${s.inbox.group !== 'repo' ? html`<span class="rr-hb-dim rr-hb-mono rr-hb-pr__repo">${p.repo.split('/')[1]}</span>` : nothing}
      </div>
    </td>
    <td class="c-tracking">${r.tracking.length ? r.tracking.map(trackingChip) : html`<span class="rr-hb-dim" title="Listed by its repository's rule in Track repos">repo</span>`}</td>
    <td class="c-author">${avatar(p.author?.login, p.author?.avatarUrl)}</td>
    <td class="c-size" title=${plural(p.changedFiles, 'file')}>${diff(p.additions, p.deletions)}</td>
    <td class="c-checks">${checksText(p)} <span class="rr-hb-dim">·</span> ${approvalsText(p)}</td>
    <td class="c-updated" title=${`Updated ${new Date(p.updatedAt).toLocaleString()}; opened ${new Date(p.createdAt).toLocaleString()}`}>
      <span class="rr-hb-dim">${ago(p.updatedAt)}</span>
      ${idle !== null ? html`<span class="rr-hb-chip is-warn" title=${`Open ${idle} days with no approving or changes-requested review`}>${idle}d idle</span>` : nothing}
    </td>
    <td class="c-rr">${reviewCell(r, s, a)}</td>
  </tr>`;
}

function groupHead(name: string, list: InboxRow[], s: State, a: Actions) {
  const shut = s.inbox.collapsed.includes(name);
  const byRepo = s.inbox.group === 'repo';
  const fold = () => a.inbox({ collapsed: shut ? s.inbox.collapsed.filter((x) => x !== name) : [...s.inbox.collapsed, name] });
  return html`<tr class="rr-hb-group">
    <th colspan=${COLUMNS} scope="rowgroup">
      <div class="rr-hb-group__row">
        <button type="button" class="rr-hb-group__fold" aria-expanded=${shut ? 'false' : 'true'} title=${shut ? 'Show this group' : 'Fold this group'} @click=${fold}>
          ${icon(shut ? 'chevron' : 'chevronDown', 12)}<span class=${byRepo ? 'rr-hb-mono rr-hb-group__name' : 'rr-hb-group__name'}>${byRepo ? name.split('/')[1] : name}</span>
        </button>
        <span class="rr-hb-dim">${byRepo ? `${name.split('/')[0]} · ` : ''}${plural(list.length, 'PR')}</span>
      </div>
    </th>
  </tr>`;
}

// ------------------------------------------------------------ the rail
/** A rail section's settings: a small gear linking to the page that sets it up. */
const gear = (href: string, title: string) => html`<a class="rr-hb-gear" href=${href} title=${title} aria-label=${title}>${icon('gear', 14)}</a>`;

function rail(s: State, a: Actions) {
  const t = s.tracker!;
  const f = s.inbox;
  const teams = railTeams(t.rows, t.config, t.identity?.teams ?? []);
  const repos = railRepos(t.rows, t.config, f);
  const item = (on: boolean, label: unknown, n: number | null, onclick: () => void, { title, cls = '' }: { title: string; cls?: string }) =>
    html`<button type="button" class=${`rr-hb-rail__item ${cls}${on ? ' is-on' : ''}`} aria-pressed=${on ? 'true' : 'false'} title=${title} @click=${onclick}>
      ${label}${n === null ? nothing : html`<span class="rr-hb-rail__n">${n}</span>`}
    </button>`;
  const check = (on: boolean, label: string, set: (v: boolean) => void, title: string) =>
    html`<label class="rr-hb-rail__check" title=${title}><input type="checkbox" .checked=${on} @change=${(e: Event) => set((e.target as HTMLInputElement).checked)} />${label}</label>`;
  return html`<aside class="rr-hb-rail" aria-label="Filters and grouping">
    <section class="rr-hb-rail__section">
      <h3 class="rr-hb-rail__label">Group by</h3>
      ${segmented('Group by', GROUPS, f.group, (group) => a.inbox({ group, collapsed: [] }), 'rr-hb-seg--fill')}
    </section>
    <section class="rr-hb-rail__section">
      <h3 class="rr-hb-rail__label">My teams ${gear('#settings', 'Choose which of your teams count as yours')}</h3>
      ${teams.length
        ? teams.map((team) =>
            item(f.team === team.slug, html`<span class=${team.ticked ? 'rr-hb-tick is-on' : 'rr-hb-tick'} aria-hidden="true">${team.ticked ? icon('check', 10) : nothing}</span><span class="rr-hb-rail__name">${team.name}</span>`, team.count,
              () => a.inbox({ team: f.team === team.slug ? null : team.slug }), {
                title: f.team === team.slug ? 'Show every team again' : `Show only pull requests asking ${team.name} (${team.slug})${team.ticked ? '' : '; not ticked as yours'}`,
                cls: team.ticked ? '' : 'is-dim',
              }))
        : html`<p class="rr-hb-rail__empty">No team asks for review here. <a href="#settings">Pick your teams</a>.</p>`}
    </section>
    <section class="rr-hb-rail__section">
      <h3 class="rr-hb-rail__label">Repos ${gear('#track', 'Choose which repositories to track')}</h3>
      ${repos.length
        ? html`${item(!f.repos.length, html`<span class="rr-hb-rail__name">All tracked</span>`, null, () => a.inbox({ repos: [] }), { title: 'Show every tracked repository' })}
            ${(f.allRepos ? repos : repos.slice(0, RAIL_REPOS)).map((r) =>
              item(r.on, html`<span class=${r.on ? 'rr-hb-tick is-on' : 'rr-hb-tick'} aria-hidden="true">${r.on ? icon('check', 10) : nothing}</span><span class="rr-hb-rail__name rr-hb-mono">${r.repo.split('/')[1]}</span>`, r.count,
                () => a.inbox({ repos: r.on ? f.repos.filter((x) => x !== r.repo) : [...f.repos, r.repo] }), {
                  title: `${r.on ? 'Stop showing' : 'Show'} ${r.repo}; its rule lists ${r.show === 'all' ? 'all its PRs' : r.show === 'mine' ? 'only yours' : 'only your teams’'} under Tracked repos`,
                }))}
            ${repos.length > RAIL_REPOS
              ? html`<button type="button" class="rr-hb-rail__item is-dim" @click=${() => a.inbox({ allRepos: !f.allRepos })}>${f.allRepos ? 'Show fewer' : `+ ${repos.length - RAIL_REPOS} more`}</button>`
              : nothing}`
        : html`<p class="rr-hb-rail__empty">None tracked yet. <a href="#track">Track a repository</a>.</p>`}
    </section>
    <section class="rr-hb-rail__section">
      <h3 class="rr-hb-rail__label">State</h3>
      ${check(f.ready, 'Ready for review', (ready) => a.inbox({ ready }), 'Show pull requests that are not drafts')}
      ${check(f.drafts, 'Drafts', (drafts) => a.inbox({ drafts }), 'Show draft pull requests')}
      ${check(f.failing, 'CI failing only', (failing) => a.inbox({ failing }), 'Show only pull requests whose CI checks fail')}
    </section>
    ${t.hidden.length
      ? html`<section class="rr-hb-rail__section">
          <h3 class="rr-hb-rail__label">Hidden</h3>
          <button type="button" class="rr-hb-rail__item" title="Show every pull request you hid again" @click=${() => void a.setHidden(t.hidden, false)}>
            <span class="rr-hb-rail__name">${plural(t.hidden.length, 'PR')} hidden</span><span class="rr-hb-rail__n">show</span>
          </button>
        </section>`
      : nothing}
  </aside>`;
}

// ------------------------------------------------------------ the tab
/** What an empty list says: still syncing, filtered out, or what to set up for this bucket. */
function emptyText(s: State) {
  const t = s.tracker!;
  const f = s.inbox;
  if (!t.syncedAt) return t.syncing ? 'Asking GitHub…' : 'Not synced with GitHub yet.';
  if (!t.config.repos.length) return html`You track no repositories yet: only their pull requests are listed. <a href="#track">Track some</a>.`;
  if (f.team || f.repos.length || f.failing || f.query || !f.ready || f.drafts) return 'No pull requests match the filters.';
  if (f.bucket === 'my-teams' && !t.config.teams.length) return html`No teams ticked yet. <a href="#settings">Pick the teams that count as yours</a>.`;
  return 'Nothing here right now.';
}

export function inbox(s: State, a: Actions) {
  const t = s.tracker;
  if (!t) return html`<div class="rr-empty rr-hb-empty">Loading pull requests…</div>`;
  const now = Date.now();
  const f = s.inbox;
  const rows = table.rows(filterRows(t.rows, f), f.sort, f.query);
  const open = s.drawer ? t.rows.find((r) => r.pr.url === s.drawer) : undefined;
  const search = githubSearch(f, t.config);
  const setSort = (sort: State['inbox']['sort']) => a.inbox({ sort });
  const chip = (text: string, clear: () => void, cls = '') =>
    html`<span class=${`rr-hb-chip is-removable ${cls}`}>${text}<button type="button" class="rr-hb-chip__x" aria-label=${`Remove the filter ${text}`} title="Remove this filter" @click=${clear}>${icon('close', 10)}</button></span>`;
  return html`
    <section class="rr-hb-strip" aria-label="Buckets">
      ${BUCKETS.map(
        (b) => html`<button class="rr-hb-tile" type="button" title=${`${TILES[b].tip}. Click to show them`} aria-pressed=${f.bucket === b ? 'true' : 'false'}
          @click=${() => a.inbox({ bucket: b, collapsed: [] })}>
          <span class="rr-hb-tile__label">${TILES[b].label}</span>
          <span class="rr-hb-tile__num">
            <span class=${`rr-hb-tile__value ${t.totals[b] ? TILES[b].tone : 'is-zero'}`}>${t.totals[b] ?? 0}</span>
            <span class="rr-hb-tile__sub">${tileSub(b, t.rows, t.config, t.identity?.teams ?? [], now)}</span>
          </span>
        </button>`,
      )}
    </section>
    ${t.errors.map((e) => banner(`${e.source === 'github' ? 'GitHub' : e.source}: ${e.message}`, 'warn'))}
    <div class=${open ? 'rr-hb-body has-drawer' : 'rr-hb-body'}>
      ${rail(s, a)}
      <section class="rr-hb-list" aria-label="Pull requests">
        <div class="rr-hb-bar">
          <span class="rr-hb-bar__count">${plural(rows.length, 'pull request')}</span>
          <span class=${`rr-hb-chip ${TILES[f.bucket].tone}`} title="What this bucket asks GitHub">${ASKS[f.bucket]}</span>
          ${f.team ? chip(`team: ${f.team.split('/')[1]}`, () => a.inbox({ team: null }), 'is-team') : nothing}
          ${f.repos.map((r) => chip(`repo: ${r.split('/')[1]}`, () => a.inbox({ repos: f.repos.filter((x) => x !== r) })))}
          ${f.failing ? chip('CI failing', () => a.inbox({ failing: false })) : nothing}
          ${f.drafts ? chip(f.ready ? 'with drafts' : 'drafts only', () => a.inbox({ drafts: false, ready: true })) : nothing}
          <span class="rr-hb-spacer"></span>
          <label class="rr-hb-find">${icon('search', 14)}<input class="rr-input rr-hb-find__input" type="search" placeholder="Filter by title, repo, branch, author…" aria-label="Filter"
            title="Show only pull requests containing this text" .value=${f.query}
            @input=${(e: Event) => a.inbox({ query: (e.target as HTMLInputElement).value })} /></label>
          ${search
            ? html`<a class="rr-btn rr-btn--small" href=${search} target="_blank" rel="noopener" title="The same search on GitHub">${icon('github', 14)}Open on GitHub</a>`
            : html`<button class="rr-btn rr-btn--small" type="button" disabled title="One GitHub search can’t list several teams: pick one in the rail">${icon('github', 14)}Open on GitHub</button>`}
          <button class="rr-btn rr-btn--small" type="button" title=${t.syncing ? 'Asking GitHub now…' : 'Ask GitHub again now'} ?disabled=${t.syncing} @click=${() => void a.refresh()}>${t.syncing ? 'Syncing…' : 'Refresh'}</button>
        </div>
        <div class="rr-hb-scroll">
          ${rows.length
            ? html`<table class="rr-hb-table rr-hb-inbox">
                <thead>
                  <tr>
                    ${sortHead('Pull request', 'title', f.sort, setSort, { cls: 'c-pr' })}
                    <th class="c-tracking" scope="col" title="What tracks it: asked of you, of a team you are in, returned to you, yours; or only its repository">Tracking</th>
                    ${sortHead('Author', 'author', f.sort, setSort, { cls: 'c-author' })}
                    ${sortHead('Size', 'size', f.sort, setSort, { cls: 'c-size', tip: 'Lines added and removed', first: 'desc' })}
                    ${sortHead('Checks · approvals', 'checks', f.sort, setSort, { cls: 'c-checks', tip: 'CI on the head commit, then approving reviews; failing first' })}
                    ${sortHead('Updated', 'updated', f.sort, setSort, { cls: 'c-updated', first: 'desc' })}
                    <th class="c-rr" scope="col" title="Its review in reviewroom, or Review to start one">reviewroom</th>
                  </tr>
                </thead>
                ${repeat(
                  groupRows(rows, f.group),
                  ([name]) => name,
                  ([name, list]) => html`<tbody>
                    ${f.group === 'none' ? nothing : groupHead(name, list, s, a)}
                    ${f.group !== 'none' && f.collapsed.includes(name) ? nothing : repeat(list, (r) => r.pr.url, (r) => row(r, s, a, now))}
                  </tbody>`,
                )}
              </table>`
            : html`<div class="rr-empty rr-hb-empty">${emptyText(s)}</div>`}
        </div>
      </section>
      ${open ? drawer(open, s, a) : nothing}
    </div>
  `;
}
