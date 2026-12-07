// The Open PRs tab: open PRs in tracked repos only. The lenses (asked of you, your teams, back to you, yours, all open);
// the rail (group by, my teams, a picker over the tracked repos, state filters); the bar (filters as chips, the find box,
// GitHub, Refresh); the PRs as cards grouped by repo (or team, author), each row saying what tracks it and bridging to
// reviewroom (Review, or where its review stands); and the snapshot of the PR picked (snapshot.ts), the first one shown
// until one is picked. What is shown is computed in inbox.model.ts; this file only renders it.
import { html, nothing } from 'lit-html';
import { icon, plural } from '../../kernel/dom';
import type { Actions } from '../app';
import type { State } from '../store';
import { rowsTable } from '../table';
import { FILTERS, filterRows, githubSearch, groupKey, idleDays, inboxWhy, oneRepo, openRoute, prPhase, railRepos, railTeams, type InboxGroup } from '../inbox.model';
import { approvals, jobFor, sameName, toggled, type Bucket, type InboxRow, type RepoShow } from '../tracker.shared';
import { approvalsMark, ciMark, diff, face, inlineStatus, phaseBadge, reviewButton, segmented, since, trackingChip } from './bits';
import { snapshot, snapshotResize, snapshotWidth } from './snapshot';
import { cardList, chips, emptyWhy, findInput, lenses, rail, railItem, railSection, withOn, type ListColumn } from './list';

/** The lenses, in strip order; picking the one on goes back to All open. */
const LENSES: { bucket: Bucket; label: string; tip: string }[] = [
  { bucket: 'mine-to-review', label: 'Asked of you', tip: 'Review is requested from you, or from a team you are in' },
  { bucket: 'my-teams', label: 'Your teams', tip: 'Review is asked of a team you ticked in Identity & teams' },
  { bucket: 'returned', label: 'Back to you', tip: 'You reviewed it, and the author pushed since' },
  { bucket: 'authored', label: 'Yours', tip: 'Pull requests you opened' },
  { bucket: 'tracked', label: 'All open', tip: 'Open pull requests in the repositories you track, by each one’s rule' },
];
const lensLabel = (b: Bucket) => LENSES.find((l) => l.bucket === b)!.label;
/** What an empty bucket's PRs would have been, in its reason. */
const PHRASE: Record<Bucket, string> = { 'mine-to-review': 'is asked of you', 'my-teams': 'asks your ticked teams', returned: 'came back to you', tracked: 'is open', authored: 'is yours' };
const RULES: Record<RepoShow, string> = { all: 'All', 'my-teams': 'My teams', mine: 'Mine' };

const GROUPS: { value: InboxGroup; label: string; title: string }[] = [
  { value: 'repo', label: 'Repo', title: 'Group by repository' },
  { value: 'team', label: 'Team', title: 'Group by team' },
  { value: 'author', label: 'Author', title: 'Group by author' },
  { value: 'none', label: 'None', title: 'One list, no groups' },
];

const RAIL_REPOS = 6;

type Ctx = { s: State; a: Actions; now: number };
const CHECK_ORDER = { failure: 0, pending: 1, none: 2, success: 3 } as const;

// ------------------------------------------------------------ a row
/** The number and title, which picks the PR for the snapshot (as a click anywhere else on its row does). */
const prCell = ({ pr: p }: InboxRow, { s, a }: Ctx) => html`<span class="rr-hb-faint rr-hb-mono">#${p.number}</span>
  <button class="rr-hb-title" type="button" data-pr=${p.url} title=${p.title} @click=${() => a.selectPr(p.url)}>${p.title}</button>
  ${p.isDraft ? html`<span class="rr-pill rr-pill--draft">draft</span>` : nothing}
  ${s.inbox.group !== 'repo' ? html`<span class="rr-hb-faint rr-hb-mono rr-hb-pr__repo">${p.repo.split('/')[1]}</span>` : nothing}`;

/** What tracks it: the first reason as a chip, the others counted (their names in the title). */
function trackingCell(r: InboxRow) {
  if (!r.tracking.length) return html`<span class="rr-hb-faint" title="Listed by its repository's rule in Track repos">repo</span>`;
  const more = r.tracking.length - 1;
  return html`${trackingChip(r.tracking[0])}${more ? html`<span class="rr-hb-faint" title=${r.tracking.slice(1).map((w) => (w.kind === 'team' ? w.name : w.kind)).join(', ')}>+${more}</span>` : nothing}`;
}

const updatedCell = (r: InboxRow, { now }: Ctx, idle = idleDays(r, now)) =>
  html`<span class="rr-hb-dim">${since(r.pr.updatedAt)}</span>${idle !== null ? html`<span class="rr-hb-dot is-warn" title=${`Open ${idle} days with no review`}></span>` : nothing}`;

/** reviewroom: where its review stands (Open, or Resume once stopped), else Review. */
function reviewCell(r: InboxRow, { s, a }: Ctx) {
  const job = jobFor(s.tracker, r.pr.url);
  const phase = prPhase(r.review, job);
  if (!phase) return reviewButton(r.pr.url, job, a, 'rr-btn--small');
  const route = openRoute(r.review, job);
  const to = route ? { href: `r/${route}/` } : r.review?.stopped ? { click: () => void a.play(r.review!.routeId) } : { click: () => a.selectPr(r.pr.url) };
  return phaseBadge(phase, to);
}

const COLUMNS: ListColumn<InboxRow, Ctx>[] = [
  { id: 'title', label: 'Pull request', cls: 'c-pr', value: (r) => r.pr.title, cell: prCell,
    text: (r) => `${r.pr.repo}#${r.pr.number} ${r.pr.title} ${r.pr.headRef} ${r.pr.author?.login ?? ''} ${r.tracking.map((w) => (w.kind === 'team' ? w.team : w.kind)).join(' ')}` },
  { id: 'tracking', label: 'Tracking', cls: 'c-tracking', tip: 'What tracks it: asked of you, of a team you are in, back to you, yours; or only its repository', cell: trackingCell },
  { id: 'author', label: 'By', cls: 'c-author', tip: 'Author', value: (r) => r.pr.author?.login ?? null, cell: (r) => face(r.pr.author?.login, r.pr.author?.avatarUrl) },
  { id: 'size', label: 'Size', cls: 'c-size', tip: 'Lines added and removed', first: 'desc', value: (r) => r.pr.additions + r.pr.deletions, title: (r) => plural(r.pr.changedFiles, 'file'), cell: (r) => diff(r.pr.additions, r.pr.deletions) },
  { id: 'checks', label: 'CI', cls: 'c-ci', tip: 'CI on the head commit; failing first', value: (r) => CHECK_ORDER[r.pr.checks.state], cell: (r) => ciMark(r.pr) },
  { id: 'approvals', label: 'Approvals', cls: 'c-appr', tip: 'Approving reviews; changes requested first', value: (r) => (r.pr.reviewDecision === 'CHANGES_REQUESTED' ? -1 : approvals(r.pr)), cell: (r) => approvalsMark(r.pr) },
  { id: 'updated', label: 'Updated', cls: 'c-updated', first: 'desc', value: (r) => Date.parse(r.pr.updatedAt), cell: updatedCell,
    title: (r) => `Updated ${new Date(r.pr.updatedAt).toLocaleString()}; opened ${new Date(r.pr.createdAt).toLocaleString()}` },
  { id: 'rr', label: 'reviewroom', cls: 'c-rr', tip: 'Its review in reviewroom, or Review to start one', cell: reviewCell },
];
const table = rowsTable(COLUMNS, (r) => r.pr.url);

/** The rows shown, in order: the bucket and rail's filters, the text, the sort. */
const shownRows = (s: State) => (s.tracker ? table.rows(filterRows(s.tracker.rows, s.inbox), s.inbox.sort, s.inbox.query) : []);
/** The PR the snapshot shows: the one picked while it is shown, else the one it showed last, else the first shown. */
export function pickedRow(s: State, rows = shownRows(s)) {
  return rows.find((r) => r.pr.url === s.picked) ?? rows.find((r) => r.pr.url === s.shown) ?? rows[0];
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
  const lens = lensLabel(f.bucket);
  const show = (on: boolean, label: string, set: () => void, title: string) => railItem(on, html`${tick(on)}<span class="rr-hb-rail__name">${label}</span>`, null, set, { title });
  return rail(
    railSection('Group by', segmented('Group by', GROUPS, f.group, (group) => a.inbox({ group, collapsed: [] }), 'rr-seg--fill')),
    railSection(
      html`My teams ${gear('#track', 'Choose which of your teams count as yours')}`,
      teams.length
        ? teams.map((team) => {
            const on = f.team === team.slug;
            const here = filterRows(t.rows, { ...f, team: team.slug }).length;
            return railItem(on, html`${tick(team.ticked)}<span class="rr-hb-rail__name">${team.name}</span>`, here, () => a.inbox({ team: on ? null : team.slug }),
              { title: `${team.name} (${team.slug}): ${here} in ${lens} · ${team.count} open. ${on ? 'Show every team again' : 'Show only pull requests asking it'}${team.ticked ? '' : '; not ticked as yours'}`, cls: team.ticked ? '' : 'is-dim', total: team.count });
          })
        : html`<p class="rr-hb-dim">No team asks for review here. <a href="#track">Pick your teams</a>.</p>`,
    ),
    railSection(
      html`Repos ${gear('#track', 'Choose which repositories to track')}`,
      repos.length
        ? html`${railItem(!f.repos.length, html`${tick(!f.repos.length)}<span class="rr-hb-rail__name">All tracked</span>`, null, () => a.inbox({ repos: [] }), { title: 'Show all repos' })}
            ${(f.allRepos ? repos : repos.slice(0, RAIL_REPOS)).map((r, _i, _all, total = t.rows.filter((x) => sameName(x.pr.repo, r.repo) && (x.pr.isDraft ? f.drafts : f.ready)).length) =>
              railItem(r.on, html`${tick(r.on)}<span class="rr-hb-rail__name rr-hb-mono">${r.repo.split('/')[1]}</span>`, r.count, () => a.inbox({ repos: toggled(f.repos, r.repo, !r.on) }),
                { title: `${r.repo}: ${r.count} in ${lens} · ${total} open. ${r.on ? 'Stop showing it' : 'Show it'}; its rule lists ${r.show === 'all' ? 'all its PRs' : r.show === 'mine' ? 'only yours' : 'only your teams’'} under All open`, total }))}
            ${repos.length > RAIL_REPOS
              ? html`<button type="button" class="rr-hb-rail__item is-dim" @click=${() => a.inbox({ allRepos: !f.allRepos })}>${f.allRepos ? 'Show fewer' : `+ ${repos.length - RAIL_REPOS} more`}</button>`
              : nothing}`
        : html`<p class="rr-hb-dim">None tracked yet. <a href="#track">Track a repository</a>.</p>`,
    ),
    railSection(
      'Show',
      html`${show(f.ready, 'Ready for review', () => a.inbox({ ready: !f.ready }), 'Show pull requests that are not drafts')}
        ${show(f.drafts, 'Drafts', () => a.inbox({ drafts: !f.drafts }), 'Show draft pull requests')}
        ${show(f.failing, 'Failing CI only', () => a.inbox({ failing: !f.failing }), 'Show only pull requests whose CI checks fail')}`,
    ),
  );
}

// ------------------------------------------------------------ the tab
/** What an empty list says: still syncing, what to set up, or which filters emptied it and the ways out. */
function emptyText(s: State, a: Actions) {
  const t = s.tracker!;
  const f = s.inbox;
  if (!t.syncedAt) return t.syncing ? 'Asking GitHub…' : 'Not synced with GitHub yet.';
  if (!t.config.repos.length) return html`You track no repositories yet: only their pull requests are listed. <a href="#track">Track some</a>, and <a href="#track">pick the teams that count as yours</a>.`;
  if (f.bucket === 'my-teams' && !t.config.teams.length) return html`No teams ticked yet. <a href="#track">Pick the teams that count as yours</a>.`;
  const why = inboxWhy(t.rows, f);
  if (!why) return 'Nothing here right now.';
  const [e, repo] = [why.elsewhere, oneRepo(f)];
  const rule = repo && t.config.repos.find((r) => sameName(r.repo, repo))?.show;
  const text = repo
    ? `Nothing in ${repo.split('/')[1]} ${PHRASE[f.bucket]}.${e ? ` It has ${plural(e.n, 'open pull request')}; your rule for it is ${RULES[rule || 'all']}.` : ''}`
    : `Nothing ${PHRASE[f.bucket]}${withOn(why) || ' right now'}.`;
  return emptyWhy(text, why, (p) => a.inbox(p), (to) => ({ label: repo ? `Show its ${to.n} open PRs` : `Show ${to.n} in ${lensLabel(to.tile)}`, run: () => a.inbox({ bucket: to.tile }) }));
}

function bar(s: State, a: Actions) {
  const t = s.tracker!;
  const f = s.inbox;
  const search = githubSearch(f, t.config);
  return html`<div class="rr-hb-tools">
    ${findInput('Filter by title, repo, author', 'Show only pull requests containing this text: title, repo, branch, author, team', f.query, (query) => a.inbox({ query }))}
    ${chips(FILTERS, f, (p) => a.inbox(p))}
    <span class="rr-toolbar__spacer"></span>
    ${search
      ? html`<a class="rr-btn rr-btn--small" href=${search} target="_blank" rel="noopener" title="Show this list on GitHub">${icon('github', 14)}GitHub</a>`
      : html`<button class="rr-btn rr-btn--small" type="button" disabled title="One GitHub search can’t list several teams: pick one in the rail">${icon('github', 14)}GitHub</button>`}
    <button class="rr-icon-btn" type="button" title=${t.syncing ? 'Asking GitHub now…' : 'Ask GitHub again now'} aria-label="Refresh" ?disabled=${t.syncing} @click=${() => void a.refresh()}>${icon('round', 14)}</button>
  </div>`;
}

export function inbox(s: State, a: Actions) {
  const t = s.tracker;
  if (!t) return html`<div class="rr-empty">Loading pull requests…</div>`;
  const f = s.inbox;
  const rows = shownRows(s);
  const picked = pickedRow(s, rows);
  return html`
    ${inlineStatus(s)}
    <div class=${s.picked && picked?.pr.url === s.picked ? 'rr-hb-body has-snapshot is-picked' : 'rr-hb-body has-snapshot'} style=${snapshotWidth()}>
      ${inboxRail(s, a)}
      <section class="rr-hb-board" aria-label="Pull requests">
        ${lenses('Lenses', LENSES.map((l) => ({ label: l.label, title: l.tip, on: f.bucket === l.bucket, n: t.totals[l.bucket] ?? 0, pick: () => a.inbox({ bucket: f.bucket === l.bucket ? 'tracked' : l.bucket, collapsed: [] }) })))}
        ${bar(s, a)}
        ${cardList({
          label: 'Pull requests',
          cls: 'rr-hb-inbox',
          columns: COLUMNS,
          ctx: { s, a, now: Date.now() },
          rows,
          rowId: (r) => r.pr.url,
          rowAttrs: (r) => ({ selected: r === picked }),
          rowClick: (r) => a.selectPr(r.pr.url),
          sort: f.sort,
          setSort: (sort) => a.inbox({ sort }),
          group: groupKey(f.group),
          groupHead: (name) => (f.group === 'repo' ? { name: name.split('/')[1], mono: true } : { name, mono: false }),
          collapsed: f.collapsed,
          setCollapsed: (collapsed) => a.inbox({ collapsed }),
          empty: emptyText(s, a),
        })}
      </section>
      ${snapshotResize()}
      ${picked ? snapshot(picked, s, a) : html`<aside class="rr-hb-snapshot is-empty" aria-label="Pull request"></aside>`}
    </div>
  `;
}
