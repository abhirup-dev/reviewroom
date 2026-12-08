// Active reviews: every review on this machine (reviewroom's, running or stopped, and with All tools, Crit and Plannotator
// sessions). The lenses (open now, Claude writing, your turn, stopped, all); the rail (group by, repository, author and
// tool, All tools); the bar (the find box, the selection's Open and Stop, Add a PR by URL); the reviews as cards. A row
// says where its review stands and leads with one action (Open, or Resume once stopped); the rest is in its ⋯ menu (Play
// the walkthrough, Open on GitHub, Open in the browser, Use my own agent, Stop or Remove). What is shown is computed in
// reviews.model.ts; Stop, Remove (with work) and Use my own agent open a dialog (dialogs.ts).
import { html, nothing } from 'lit-html';
import { icon, plural } from '../../kernel/dom';
import type { Actions } from '../app';
import { inApp } from '../where';
import type { State } from '../store';
import { rowsTable, type Column } from '../table';
import type { SessionInfo } from '../model.shared';
import { CRIT_LOGO, PLANNOTATOR_LOGO } from '../logos';
import { activity, facetCounts, facetOf, filterSessions, haystack, prettyKind, reviewsWhy, sessionPhase, subject, tabs, TILES, TOOLS, type ReviewsFacet, type ReviewsGroup } from '../reviews.model';
import { toggled } from '../tracker.shared';
import { diff, face, phaseBadge, segmented } from './bits';
import { confirmClose, confirmRemove, ownAgent } from './dialogs';
import { cardList, emptyWhy, findInput, lenses, rail, railItem, railSection, withOn, type ListColumn } from './list';

/** Agent names as cli/hub/proc.ts reports them -> display name. */
const AGENTS: Record<string, string> = {
  'claude-code': 'Claude Code', codex: 'Codex', 'copilot-cli': 'GitHub Copilot', 'gemini-cli': 'Gemini CLI', opencode: 'OpenCode',
  'kiro-cli': 'Kiro', amp: 'Amp', pi: 'Pi', 'oh-my-pi': 'oh-my-pi', droid: 'Droid',
};

const GROUPS: { value: ReviewsGroup; label: string; title: string }[] = [
  { value: 'repo', label: 'Repo', title: 'Group by repository' },
  { value: 'author', label: 'Author', title: 'Group by author' },
  { value: 'tool', label: 'Tool', title: 'Group by review tool' },
  { value: 'none', label: 'None', title: 'One list, no groups' },
];
const FACETS: { key: ReviewsFacet; label: string }[] = [
  { key: 'repo', label: 'Repos' },
  { key: 'author', label: 'Authors' },
  { key: 'tool', label: 'Tools' },
];

const toolMark = (tool: string) =>
  tool === 'reviewroom' ? html`<span class="rr-mark rr-hb-mark" aria-hidden="true">rr</span>` : html`<img class="rr-hb-mark" src=${tool === 'crit' ? CRIT_LOGO : PLANNOTATOR_LOGO} alt="" />`;

const openTab = (url: string) => window.open(url, '_blank', 'noopener');
/** The PR on GitHub, for a review of one (its Review ID is owner/repo#n). */
const githubUrl = (s: SessionInfo, host: string) => {
  const m = /^([^#\s]+\/[^#\s]+)#(\d+)$/.exec(s.reviewId ?? '');
  return m ? `https://${host}/${m[1]}/pull/${m[2]}` : null;
};

// ------------------------------------------------------------ a row
/** A dot while a tab is open on it (red when its server doesn't answer), the PR's number, the title: a link to the
 *  review. */
function reviewCell(s: SessionInfo, st: State) {
  const name = subject(s);
  const num = /#(\d+)$/.exec(s.reviewId ?? '')?.[1];
  const listener = s.transport === 'hub' ? 'hub' : s.transport === 'standalone' ? `standalone port ${s.port}` : '';
  const where = [prettyKind(s.kind), s.branch, s.cwd, listener && `${s.stopped ? 'last listener: ' : ''}${listener}`, s.origin && `started by ${AGENTS[s.origin] ?? s.origin}`, s.pid != null && `pid ${s.pid}`].filter(Boolean).join(' · ');
  const dot = s.health === 'unreachable' ? html`<span class="rr-hb-dot is-risk" title="Not answering: its server may be busy or stopped"></span>`
    : tabs(s) ? html`<span class="rr-hb-dot is-ok" title=${`Open now, in ${plural(tabs(s), 'tab')}`}></span>` : nothing;
  return html`${dot}${num ? html`<span class="rr-hb-faint rr-hb-mono">#${num}</span>` : nothing}
    ${s.url
      ? html`<a class="rr-hb-title" href=${s.url} target="_blank" rel="noopener" title=${`${name}\n${where}`}>${name}</a>`
      : html`<span class="rr-hb-title is-static" title=${`${name}\n${s.stopped ? 'Stopped: Resume starts it' : `Cannot open: ${s.urlNote ?? 'no loopback URL'}`}\n${where}`}>${name}</span>`}
    ${st.reviews.group !== 'repo' && s.repository ? html`<span class="rr-hb-faint rr-hb-mono rr-hb-pr__repo">${s.repository.split('/').pop()}</span>` : nothing}`;
}

/** reviewroom: where the review stands; Crit and Plannotator: their mark. */
function phaseCell(s: SessionInfo) {
  const ph = sessionPhase(s);
  return ph ? phaseBadge(ph) : html`<span class="rr-hb-phase" title=${TOOLS[s.tool] ?? s.tool}>${toolMark(s.tool)}${TOOLS[s.tool] ?? s.tool}</span>`;
}

/** Open threads in Margin Orange; once all are settled, how many there were; a dash when the tool reports none. */
function threadsCell(s: SessionInfo) {
  if (s.commentCount == null) return html`<span class="rr-hb-faint" title="Not reported by this tool">–</span>`;
  const open = s.unresolvedCommentCount ?? 0;
  const tip = !s.commentCount ? 'No threads yet' : open ? `${open} open of ${plural(s.commentCount, 'thread')}` : `All ${plural(s.commentCount, 'thread')} settled`;
  return html`<span class=${open ? 'rr-hb-threads is-open' : 'rr-hb-threads'} title=${tip}>${icon('thread', 14)}${s.commentCount ? (open || s.commentCount) : '–'}</span>`;
}

/** The one action that fits (Open, or Resume once stopped), then ⋯ with the rest. */
function actionsCell(s: SessionInfo, st: State, a: Actions) {
  const name = subject(s);
  const gh = githubUrl(s, st.tracker?.config.host ?? 'github.com');
  const remove = () => (s.hasWork ? confirmRemove(s, () => void a.remove(s, true)) : void a.remove(s, false));
  const run: Record<string, () => void> = {
    walkthrough: () => s.url && openTab(`${s.url}?walkthrough`),
    github: () => gh && openTab(gh),
    browser: () => s.url && openTab(`${s.url}#rr-browser`), // #rr-browser: the macOS app hands this one to the browser
    agent: () => ownAgent(s),
    stop: () => confirmClose([s], (ids) => void a.close(ids)),
    remove,
  };
  const item = (value: string, label: string, ic: Parameters<typeof icon>[0], risk = false) =>
    html`<ui-menu-item class=${risk ? 'rr-menu__item is-risk' : 'rr-menu__item'} value=${value}>${icon(ic, 14)}${label}</ui-menu-item>`;
  return html`<div class="rr-hb-actions">
    ${s.stopped
      ? html`<button class="rr-btn rr-btn--small" type="button" title="Start its server again and open it" @click=${() => void a.play(s.routeId ?? '')}>Resume</button>`
      : s.url
        ? html`<a class="rr-btn rr-btn--small" href=${s.url} target="_blank" rel="noopener" title=${inApp ? 'Open in a tab here' : 'Open in a new tab'}>Open</a>`
        : nothing}
    <ui-menu @action=${(e: CustomEvent<{ value: string }>) => run[e.detail.value]?.()}>
      <ui-menu-trigger><button class="rr-icon-btn" type="button" title="More actions" aria-label=${`More actions for ${name}`}>${icon('dots', 14)}</button></ui-menu-trigger>
      <ui-menu-content class="rr-menu" side="bottom" align="end">
        ${s.url && s.walkthrough ? item('walkthrough', 'Play walkthrough', 'play') : nothing}
        ${gh ? item('github', 'Open on GitHub', 'github') : nothing}
        ${inApp && s.url ? item('browser', 'Open in the browser', 'popout') : nothing}
        ${s.stopped && s.tool === 'reviewroom' ? item('agent', 'Use my own agent', 'copy') : nothing}
        ${s.stopped
          ? item('remove', s.hasWork ? 'Remove from the hub…' : 'Remove from the hub', 'trash', true)
          : item('stop', 'Stop…', 'stop', true)}
      </ui-menu-content>
    </ui-menu>
  </div>`;
}

type Ctx = { st: State; a: Actions; rows: SessionInfo[] };
const picked = ({ st, rows }: Ctx) => rows.filter((s) => st.reviews.selected.includes(s.id));

/** Select all shown: adds them to the selection, or takes them out. */
function selectAll(c: Ctx) {
  const n = picked(c).length;
  const ids = new Set(c.rows.map((s) => s.id));
  const sel = c.st.reviews.selected;
  return html`<input class="rr-hb-selbox" type="checkbox" aria-label="Select all shown" title="Select all shown" .checked=${n > 0 && n === c.rows.length} .indeterminate=${n > 0 && n < c.rows.length}
    @change=${(e: Event) => c.a.reviews({ selected: (e.target as HTMLInputElement).checked ? [...new Set([...sel, ...ids])] : sel.filter((id) => !ids.has(id)) })} />`;
}
const select = (s: SessionInfo, { st, a }: Ctx) => {
  const on = st.reviews.selected.includes(s.id);
  return html`<input class="rr-hb-selbox" type="checkbox" .checked=${on} aria-label=${`Select ${subject(s)}`} title="Select" @change=${() => a.reviews({ selected: toggled(st.reviews.selected, s.id, !on) })} />`;
};

const PHASE_ORDER = { writing: 0, active: 1, ready: 2, stopped: 3 } as const;
const COLUMNS: ListColumn<SessionInfo, Ctx>[] = [
  { id: 'select', label: 'Select', cls: 'c-sel', head: selectAll, cell: select },
  { id: 'subject', label: 'Review', cls: 'c-review', tip: 'What is under review: the PR, branch or file', value: subject, text: haystack, cell: (s, { st }) => reviewCell(s, st) },
  { id: 'phase', label: 'reviewroom', cls: 'c-phase', tip: 'Where the review stands: ready, a round under way or being written, stopped',
    value: (s) => { const ph = sessionPhase(s); return ph ? PHASE_ORDER[ph.kind] * 100 - ph.round : null; }, cell: phaseCell },
  { id: 'author', label: 'By', cls: 'c-author', tip: 'Who opened the pull request (reviews of a PR only)', value: (s) => s.author, cell: (s) => face(s.author, null) },
  { id: 'changes', label: 'Size', cls: 'c-size', tip: 'Lines added and removed in the reviewed diff', first: 'desc', value: (s) => (s.additions == null ? null : s.additions + (s.deletions ?? 0)),
    title: (s) => (s.changedFiles == null ? undefined : plural(s.changedFiles, 'file')), cell: (s) => diff(s.additions, s.deletions) },
  { id: 'threads', label: 'Threads', cls: 'c-threads', tip: 'Open threads; once all are settled, how many there were', first: 'desc', value: (s) => (s.commentCount == null ? null : (s.unresolvedCommentCount ?? 0) * 1e6 + s.commentCount), cell: threadsCell },
  { id: 'actions', label: 'Actions', cls: 'c-actions', head: () => html`<span class="rr-sr">Actions</span>`, cell: (s, { st, a }) => actionsCell(s, st, a) },
];
/** The list sorts by last activity unless a head says otherwise: a column it shows only as the order. */
const ACTIVITY: Column<SessionInfo> = { id: 'activity', value: (s) => Date.parse(activity(s) ?? '') || null };
const table = rowsTable([...COLUMNS, ACTIVITY], (s) => s.id);

// ------------------------------------------------------------ the rail
const tick = (on: boolean) => html`<span class=${on ? 'rr-hb-tick is-on' : 'rr-hb-tick'} aria-hidden="true">${on ? icon('check', 10) : nothing}</span>`;

function reviewsRail(st: State, a: Actions, all: SessionInfo[]) {
  const r = st.reviews;
  const lens = (TILES.find((t) => t.id === r.tile) ?? TILES[TILES.length - 1]).label;
  const setAll = () => {
    const facet = Object.fromEntries(Object.entries(r.facet).filter(([k]) => k !== 'tool'));
    a.reviews(!r.allTools ? { allTools: true } : { allTools: false, facet, group: r.group === 'tool' ? 'repo' : r.group });
  };
  return rail(
    railSection('Group by', segmented('Group by', r.allTools ? GROUPS : GROUPS.filter((g) => g.value !== 'tool'), r.group, (group) => a.reviews({ group, collapsed: [] }), 'rr-seg--fill')),
    (r.allTools ? FACETS : FACETS.filter((f) => f.key !== 'tool')).map(({ key, label }, _i, _all, here = new Map(facetCounts(filterSessions(all, r.tile, {}), key))) =>
      railSection(
        label,
        facetCounts(all, key).map(([v, n]) => {
          const on = r.facet[key] === v;
          const facet = { ...r.facet };
          if (on) delete facet[key];
          else facet[key] = v;
          return railItem(on, html`${tick(on)}<span class=${key === 'repo' ? 'rr-hb-rail__name rr-hb-mono' : 'rr-hb-rail__name'}>${key === 'repo' ? v.split('/').pop() : v}</span>`, here.get(v) ?? 0, () => a.reviews({ facet }),
            { title: `${v}: ${here.get(v) ?? 0} in ${lens} · ${n} in all. ${on ? 'Show every one again' : 'Show only these'}`, total: n });
        }),
      ),
    ),
    railSection('Show', railItem(r.allTools, html`${tick(r.allTools)}<span class="rr-hb-rail__name">Crit and Plannotator too</span>`, null, setAll, { title: 'Also list Crit and Plannotator sessions, not only reviewroom’s reviews' })),
  );
}

// ------------------------------------------------------------ the tab
function addForm(st: State, a: Actions) {
  const submit = async (e: Event) => {
    e.preventDefault();
    const form = e.currentTarget as HTMLFormElement;
    const url = (form.elements.namedItem('url') as HTMLInputElement).value.trim();
    if (url && (await a.addReview(url))) form.reset();
  };
  return html`<form class="rr-hb-form" @submit=${submit}>
    <input class="rr-input" name="url" type="url" required placeholder="Add a PR: https://github.com/owner/repo/pull/123" aria-label="Pull request URL"
      title="A GitHub pull request: the hub clones (or fetches) its repository and sets up its review, stopped until you Resume it. Adding one again picks up new commits" />
    <button class="rr-btn rr-btn--small" type="submit" ?disabled=${st.reviews.adding} title="Add the pull request">${st.reviews.adding ? 'Adding…' : 'Add'}</button>
  </form>`;
}

function bar(st: State, a: Actions, rows: SessionInfo[]) {
  const r = st.reviews;
  const sel = picked({ st, a, rows });
  return html`<div class="rr-hb-tools">
    ${findInput('Filter by title, repo, author', 'Show only reviews containing this text: title, PR, repository, branch, directory, kind, pid or agent', r.query, (query) => a.reviews({ query }))}
    <span class="rr-toolbar__spacer"></span>
    ${sel.length
      ? html`<span class="rr-hb-dim">${sel.length} selected</span>
          <button class="rr-btn rr-btn--small" type="button" ?disabled=${!sel.some((s) => s.url)} title="Open the selected reviews, each in a tab" @click=${() => sel.forEach((s) => s.url && openTab(s.url))}>Open</button>
          <button class="rr-btn rr-btn--small rr-btn--ghost" type="button" ?disabled=${!sel.some((s) => !s.stopped)} title="Stop the selected reviews’ servers"
            @click=${() => confirmClose(sel.filter((s) => !s.stopped), (ids) => void a.close(ids))}>Stop…</button>
          <button class="rr-icon-btn" type="button" title="Clear the selection" aria-label="Clear the selection" @click=${() => a.reviews({ selected: [] })}>${icon('close', 12)}</button>`
      : addForm(st, a)}
  </div>`;
}

/** Which filters emptied the list, and the ways out: All when the lens hid some, then one per filter. */
function emptyReviews(st: State, a: Actions, all: SessionInfo[]) {
  const r = st.reviews;
  const why = reviewsWhy(all, r);
  if (!why) return 'No reviews match the filters.';
  const lens = TILES.find((t) => t.id === r.tile);
  return emptyWhy(`Nothing${r.tile === 'all' || !lens ? '' : ` under ${lens.label}`}${withOn(why)}.`, why, (p) => a.reviews(p), (to) => ({ label: `Show all ${to.n}`, run: () => a.reviews({ tile: to.tile }) }));
}

export function reviews(st: State, a: Actions) {
  const r = st.reviews;
  const all = st.sessions?.sessions.filter((s) => r.allTools || s.tool === 'reviewroom');
  if (!all) return html`<div class="rr-empty">Looking for reviews…</div>`;
  const rows = table.rows(filterSessions(all, r.tile, r.facet), r.sort, r.query);
  return html`
    <div class="rr-hb-body">
      ${reviewsRail(st, a, all)}
      <section class="rr-hb-board" aria-label="Reviews">
        ${lenses('Lenses', TILES.map((t) => ({ label: t.label, title: t.tip, on: r.tile === t.id, n: all.filter(t.test).length, pick: () => a.reviews({ tile: r.tile === t.id ? 'all' : t.id }) })))}
        ${bar(st, a, rows)}
        ${cardList({
          label: 'Reviews',
          cls: 'rr-hb-reviews',
          columns: COLUMNS,
          ctx: { st, a, rows },
          rows,
          rowId: (s) => s.id,
          rowAttrs: (s) => ({ cls: [r.selected.includes(s.id) && 'is-selected', s.health === 'unreachable' && 'is-down'].filter(Boolean).join(' ') }),
          sort: r.sort,
          setSort: (sort) => a.reviews({ sort }),
          group: r.group === 'none' ? null : facetOf[r.group],
          groupHead: (name) => ({ name: r.group === 'repo' ? name.split('/').pop()! : name, mono: r.group === 'repo' }),
          collapsed: r.collapsed,
          setCollapsed: (collapsed) => a.reviews({ collapsed }),
          empty: all.length
            ? emptyReviews(st, a, all)
            : html`No reviews yet. Add a PR above, or start one with <code>reviewroom pr</code>.`,
        })}
      </section>
    </div>
  `;
}
