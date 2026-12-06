// The Open PRs tab: open PRs in tracked repos only. Bucket tiles; the rail
// (group by, my teams, a picker over the tracked repos, state filters); the bar (filters shown as chips, Open on GitHub,
// Refresh); the PRs of the chosen bucket in one table grouped by repo (or team, author), each saying what tracks it (you,
// a team, returned to you, yours, or only its repo) and bridging to reviewroom:
// Review when there is no review, the review's state when there is. Clicking a title opens the drawer (drawer.ts).
// What is shown is computed in inbox.model.ts; this file only renders it.
import { html, nothing } from 'lit-html';
import { icon, plural } from '../../kernel/dom';
import type { Actions } from '../app';
import type { State } from '../store';
import { rowsTable } from '../table';
import { filterRows, githubSearch, groupKey, idleDays, openRoute, railRepos, railTeams, tileSub, whyEmpty, type InboxGroup } from '../inbox.model';
import { BUCKETS, jobFor, jobRunning, sameName, toggled, type Bucket, type InboxRow, type RepoShow, type ReviewMode } from '../tracker.shared';
import { ago, approvalsText, avatar, checksText, inlineStatus, diff, reviewButton, reviewState, segmented, trackingChip } from './bits';
import { drawer } from './drawer';
import { emptyWhy, findInput, listTable, rail, railItem, railSection, tiles, type ListColumn } from './list';

const TILES: Record<Bucket, { label: string; tip: string; tone: string }> = {
  'mine-to-review': { label: 'Assigned to me', tip: 'Review is requested from you, or from a team you are in', tone: 'is-me' },
  'my-teams': { label: 'My teams', tip: 'Review is asked of a team you ticked in Identity & teams', tone: 'is-team' },
  returned: { label: 'Returned to me', tip: 'You reviewed it, and the author pushed since', tone: 'is-accent' },
  tracked: { label: 'Tracked repos', tip: 'Open pull requests in the repositories you track, by each one’s rule', tone: '' },
  authored: { label: 'Mine, waiting on others', tip: 'Pull requests you opened', tone: 'is-warn' },
};
/** What an empty bucket's PRs would have been, in its reason. */
const PHRASE: Record<Bucket, string> = { 'mine-to-review': 'is assigned to you', 'my-teams': 'asks your ticked teams', returned: 'was returned to you', tracked: 'is open', authored: 'is yours' };
const RULES: Record<RepoShow, string> = { all: 'All', 'my-teams': 'My teams', mine: 'Mine' };

const GROUPS: { value: InboxGroup; label: string; title: string }[] = [
  { value: 'repo', label: 'Repo', title: 'Group by repository' },
  { value: 'team', label: 'Team', title: 'Group by the team review is asked of' },
  { value: 'author', label: 'Author', title: 'Group by pull request author' },
  { value: 'none', label: 'None', title: 'One list, no groups' },
];

const RAIL_REPOS = 6;

type Ctx = { s: State; a: Actions; now: number };
const CHECK_ORDER = { failure: 0, pending: 1, none: 2, success: 3 } as const;

const prCell = ({ pr: p }: InboxRow, { s, a }: Ctx) => html`<div class="rr-hb-pr">
  <span class="rr-hb-dim rr-hb-mono">#${p.number}</span>
  <button class="rr-hb-title" type="button" data-pr=${p.url} title=${`${p.title}: show its details`} @click=${() => a.openDrawer(p.url)}>${p.title}</button>
  ${p.isDraft ? html`<span class="rr-pill rr-pill--draft">draft</span>` : nothing}
  ${s.inbox.group !== 'repo' ? html`<span class="rr-hb-dim rr-hb-mono rr-hb-pr__repo">${p.repo.split('/')[1]}</span>` : nothing}
</div>`;
const updatedCell = (r: InboxRow, { now }: Ctx, idle = idleDays(r, now)) =>
  html`<span class="rr-hb-dim">${ago(r.pr.updatedAt)}</span>
    ${idle !== null ? html`<span class="rr-pill is-warn" title=${`Open ${idle} days with no approving or changes-requested review`}>${idle}d idle</span>` : nothing}`;

const COLUMNS: ListColumn<InboxRow, Ctx>[] = [
  { id: 'title', label: 'Pull request', cls: 'c-pr', value: (r) => r.pr.title, cell: prCell,
    text: (r) => `${r.pr.repo}#${r.pr.number} ${r.pr.title} ${r.pr.headRef} ${r.tracking.map((w) => (w.kind === 'team' ? w.team : w.kind)).join(' ')}` },
  { id: 'tracking', label: 'Tracking', cls: 'c-tracking', tip: 'What tracks it: asked of you, of a team you are in, returned to you, yours; or only its repository',
    cell: (r) => (r.tracking.length ? r.tracking.map(trackingChip) : html`<span class="rr-hb-dim" title="Listed by its repository's rule in Track repos">repo</span>`) },
  { id: 'author', label: 'Author', cls: 'c-author', value: (r) => r.pr.author?.login ?? null, text: (r) => r.pr.author?.login ?? '', cell: (r) => avatar(r.pr.author?.login, r.pr.author?.avatarUrl) },
  { id: 'size', label: 'Size', cls: 'c-size', tip: 'Lines added and removed', first: 'desc', value: (r) => r.pr.additions + r.pr.deletions, title: (r) => plural(r.pr.changedFiles, 'file'), cell: (r) => diff(r.pr.additions, r.pr.deletions) },
  { id: 'checks', label: 'Checks · approvals', cls: 'c-checks', tip: 'CI on the head commit, then approving reviews; failing first', value: (r) => CHECK_ORDER[r.pr.checks.state] * 100 + r.pr.approvals,
    cell: (r) => html`${checksText(r.pr)} <span class="rr-hb-dim">·</span> ${approvalsText(r.pr)}` },
  { id: 'updated', label: 'Updated', cls: 'c-updated', first: 'desc', value: (r) => Date.parse(r.pr.updatedAt), cell: updatedCell,
    title: (r) => `Updated ${new Date(r.pr.updatedAt).toLocaleString()}; opened ${new Date(r.pr.createdAt).toLocaleString()}` },
  { id: 'rr', label: 'reviewroom', cls: 'c-rr', tip: 'Its review in reviewroom, or Review to start one', cell: (r, { s, a }) => reviewCell(r, s, a) },
];
const table = rowsTable(COLUMNS, (r) => r.pr.url);

// ------------------------------------------------------------ the reviewroom column
function reviewCell(r: InboxRow, s: State, a: Actions) {
  const job = jobFor(s.tracker, r.pr.url);
  const mark = html`<span class="rr-mark rr-hb-mark" aria-hidden="true">rr</span>`;
  if (jobRunning(job)) {
    const what = job.step === 'generating' ? `generating${job.drafts ? ` · ${plural(job.drafts, 'draft')}` : '…'}` : job.step === 'fetching' ? 'setting up…' : `${job.step}…`;
    return html`<button class="rr-hb-review is-busy" type="button" title="Show its progress" @click=${() => a.openDrawer(r.pr.url)}>${mark}${what}</button>`;
  }
  if (r.review) {
    const route = openRoute(r.review, job);
    return route
      ? html`<a class="rr-hb-review" href="r/${route}/" target="_blank" rel="noopener" title="Open its review in reviewroom">${mark}${reviewState(r.review)}</a>`
      : html`<button class="rr-hb-review" type="button" title="Its review is stopped: Play starts it and opens it" @click=${() => void a.play(r.review!.routeId)}>${mark}${reviewState(r.review)}</button>`;
  }
  const start = (mode: ReviewMode) => void a.startReview(r.pr.url, mode);
  return html`<span class="rr-hb-split">
    ${reviewButton(r.pr.url, job, a, 'rr-btn--small rr-hb-split__main')}
    <ui-menu
      @action=${(e: CustomEvent<{ value: string }>) => {
        const v = e.detail.value;
        if (v === 'walkthrough' || v === 'setup') start(v);
        if (v === 'details') a.openDrawer(r.pr.url);
      }}
    >
      <ui-menu-trigger><button class="rr-btn rr-btn--small rr-btn--primary rr-hb-split__more" type="button" aria-label="More ways to review" title="More ways to review">${icon('chevronDown', 12)}</button></ui-menu-trigger>
      <ui-menu-content class="rr-menu" side="bottom" align="end">
        <ui-menu-item class="rr-menu__item" value="walkthrough">Review with walkthrough</ui-menu-item>
        <ui-menu-item class="rr-menu__item" value="setup">Set up only (check out, no agent)</ui-menu-item>
        <ui-menu-item class="rr-menu__item" value="details">Show details</ui-menu-item>
      </ui-menu-content>
    </ui-menu>
  </span>`;
}

// ------------------------------------------------------------ the rail
/** A rail section's settings: a small gear linking to the page that sets it up. */
const gear = (href: string, title: string) => html`<a class="rr-icon-btn" href=${href} title=${title} aria-label=${title}>${icon('gear', 14)}</a>`;
const tick = (on: boolean) => html`<span class=${on ? 'rr-hb-tick is-on' : 'rr-hb-tick'} aria-hidden="true">${on ? icon('check', 10) : nothing}</span>`;

function inboxRail(s: State, a: Actions) {
  const t = s.tracker!;
  const f = s.inbox;
  const teams = railTeams(t.rows, t.config, t.identity?.teams ?? []);
  const repos = railRepos(t.rows, t.config, f);
  const check = (on: boolean, label: string, set: (v: boolean) => void, title: string) =>
    html`<label class="rr-hb-rail__check" title=${title}><input type="checkbox" .checked=${on} @change=${(e: Event) => set((e.target as HTMLInputElement).checked)} />${label}</label>`;
  return rail(
    railSection('Group by', segmented('Group by', GROUPS, f.group, (group) => a.inbox({ group, collapsed: [] }), 'rr-seg--fill')),
    railSection(
      html`My teams ${gear('#settings', 'Choose which of your teams count as yours')}`,
      teams.length
        ? teams.map((team) => {
            const on = f.team === team.slug;
            const here = filterRows(t.rows, { ...f, team: team.slug }).length;
            return railItem(on, html`${tick(team.ticked)}<span class="rr-hb-rail__name">${team.name}</span>`, here, () => a.inbox({ team: on ? null : team.slug }),
              { title: `${here} in ${TILES[f.bucket].label} · ${team.count} open. ${on ? 'Show every team again' : `Show only pull requests asking ${team.name} (${team.slug})${team.ticked ? '' : '; not ticked as yours'}`}`, cls: team.ticked ? '' : 'is-dim', total: team.count });
          })
        : html`<p class="rr-hb-dim">No team asks for review here. <a href="#settings">Pick your teams</a>.</p>`,
    ),
    railSection(
      html`Repos ${gear('#track', 'Choose which repositories to track')}`,
      repos.length
        ? html`${railItem(!f.repos.length, html`${tick(!f.repos.length)}<span class="rr-hb-rail__name">All tracked</span>`, null, () => a.inbox({ repos: [] }), { title: 'Show every tracked repository' })}
            ${(f.allRepos ? repos : repos.slice(0, RAIL_REPOS)).map((r, _i, _all, total = t.rows.filter((x) => sameName(x.pr.repo, r.repo) && (x.pr.isDraft ? f.drafts : f.ready)).length) =>
              railItem(r.on, html`${tick(r.on)}<span class="rr-hb-rail__name rr-hb-mono">${r.repo.split('/')[1]}</span>`, r.count, () => a.inbox({ repos: toggled(f.repos, r.repo, !r.on) }),
                { title: `${r.count} in ${TILES[f.bucket].label} · ${total} open. ${r.on ? 'Stop showing' : 'Show'} ${r.repo}; its rule lists ${r.show === 'all' ? 'all its PRs' : r.show === 'mine' ? 'only yours' : 'only your teams’'} under Tracked repos`, total }))}
            ${repos.length > RAIL_REPOS
              ? html`<button type="button" class="rr-hb-rail__item is-dim" @click=${() => a.inbox({ allRepos: !f.allRepos })}>${f.allRepos ? 'Show fewer' : `+ ${repos.length - RAIL_REPOS} more`}</button>`
              : nothing}`
        : html`<p class="rr-hb-dim">None tracked yet. <a href="#track">Track a repository</a>.</p>`,
    ),
    railSection(
      'State',
      html`${check(f.ready, 'Ready for review', (ready) => a.inbox({ ready }), 'Show pull requests that are not drafts')}
        ${check(f.drafts, 'Drafts', (drafts) => a.inbox({ drafts }), 'Show draft pull requests')}
        ${check(f.failing, 'CI failing only', (failing) => a.inbox({ failing }), 'Show only pull requests whose CI checks fail')}`,
    ),
  );
}

// ------------------------------------------------------------ the tab
/** What an empty list says: still syncing, what to set up, or which filters emptied it and the ways out. */
function emptyText(s: State, a: Actions) {
  const t = s.tracker!;
  const f = s.inbox;
  if (!t.syncedAt) return t.syncing ? 'Asking GitHub…' : 'Not synced with GitHub yet.';
  if (!t.config.repos.length) return html`You track no repositories yet: only their pull requests are listed. <a href="#track">Track some</a>, and <a href="#settings">pick the teams that count as yours</a>.`;
  if (f.bucket === 'my-teams' && !t.config.teams.length) return html`No teams ticked yet. <a href="#settings">Pick the teams that count as yours</a>.`;
  const why = whyEmpty(t.rows, f);
  if (!why) return 'Nothing here right now.';
  const [e, repo] = [why.elsewhere, f.repos.length === 1 && why.on.length === 1 ? f.repos[0] : null];
  const rule = repo && t.config.repos.find((r) => sameName(r.repo, repo))?.show;
  return emptyWhy(
    repo
      ? `Nothing in ${repo.split('/')[1]} ${PHRASE[f.bucket]}.${e ? ` It has ${plural(e.n, 'open pull request')}; your rule for it is ${RULES[rule || 'all']}.` : ''}`
      : `Nothing ${PHRASE[f.bucket]}${why.on.length ? ` with the ${why.on.map((o) => o.label).join(', ')} on` : ' right now'}.`,
    [...(e ? [{ label: repo ? `Show its ${e.n} open PRs` : `Show ${e.n} in ${TILES[e.tile].label}`, run: () => a.inbox({ bucket: e.tile }) }] : []), ...why.on.map((o) => ({ label: `Clear ${o.label}`, run: () => a.inbox(o.patch) }))],
  );
}

function bar(s: State, a: Actions, count: number) {
  const t = s.tracker!;
  const f = s.inbox;
  const search = githubSearch(f, t.config);
  const chip = (text: string, clear: () => void, cls = '') =>
    html`<span class=${`rr-pill ${cls}`}>${text}<button type="button" class="rr-hb-pill__x" aria-label=${`Remove the filter ${text}`} title="Remove this filter" @click=${clear}>${icon('close', 10)}</button></span>`;
  return html`<span class="rr-hb-bar__count">${plural(count, 'pull request')}</span>
    <span class="rr-hb-dim">Showing: <b>${TILES[f.bucket].label}</b></span>
    ${f.team ? chip(`team: ${f.team.split('/')[1]}`, () => a.inbox({ team: null }), 'is-team') : nothing}
    ${f.repos.map((r) => chip(`repo: ${r.split('/')[1]}`, () => a.inbox({ repos: toggled(f.repos, r, false) })))}
    ${f.failing ? chip('CI failing', () => a.inbox({ failing: false })) : nothing}
    ${f.drafts ? chip(f.ready ? 'with drafts' : 'drafts only', () => a.inbox({ drafts: false, ready: true })) : nothing}
    <span class="rr-toolbar__spacer"></span>
    ${findInput('Filter by title, repo, branch, author…', 'Show only pull requests containing this text', f.query, (query) => a.inbox({ query }))}
    ${search
      ? html`<a class="rr-btn rr-btn--small" href=${search} target="_blank" rel="noopener" title="The same search on GitHub">${icon('github', 14)}Open on GitHub</a>`
      : html`<button class="rr-btn rr-btn--small" type="button" disabled title="One GitHub search can’t list several teams: pick one in the rail">${icon('github', 14)}Open on GitHub</button>`}
    <button class="rr-btn rr-btn--small" type="button" title=${t.syncing ? 'Asking GitHub now…' : 'Ask GitHub again now'} ?disabled=${t.syncing} @click=${() => void a.refresh()}>${t.syncing ? 'Syncing…' : 'Refresh'}</button>`;
}

export function inbox(s: State, a: Actions) {
  const t = s.tracker;
  if (!t) return html`<div class="rr-empty">Loading pull requests…</div>`;
  const now = Date.now();
  const f = s.inbox;
  const rows = table.rows(filterRows(t.rows, f), f.sort, f.query);
  const open = s.drawer ? t.rows.find((r) => r.pr.url === s.drawer) : undefined;
  return html`
    ${inlineStatus(s)}
    ${tiles(
      'Buckets',
      BUCKETS.map((b) => ({
        ...TILES[b],
        title: `${TILES[b].tip}. Click to show them`,
        on: f.bucket === b,
        n: t.totals[b] ?? 0,
        sub: tileSub(b, t.rows, t.config, t.identity?.teams ?? [], now),
        pick: () => a.inbox({ bucket: b, collapsed: [] }),
      })),
    )}
    <div class=${open ? 'rr-hb-body has-drawer' : 'rr-hb-body'}>
      ${inboxRail(s, a)}
      ${listTable({
        label: 'Pull requests',
        cls: 'rr-hb-inbox',
        bar: bar(s, a, rows.length),
        columns: COLUMNS,
        ctx: { s, a, now },
        rows,
        rowId: (r) => r.pr.url,
        rowAttrs: (r) => ({ selected: s.drawer === r.pr.url }),
        sort: f.sort,
        setSort: (sort) => a.inbox({ sort }),
        group: groupKey(f.group),
        groupHead: (name, list) => {
          const byRepo = f.group === 'repo';
          return { name: byRepo ? name.split('/')[1] : name, mono: byRepo, meta: `${byRepo ? `${name.split('/')[0]} · ` : ''}${plural(list.length, 'PR')}` };
        },
        collapsed: f.collapsed,
        setCollapsed: (collapsed) => a.inbox({ collapsed }),
        empty: emptyText(s, a),
      })}
      ${open ? drawer(open, s, a) : nothing}
    </div>
  `;
}
