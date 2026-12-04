// Active reviews: every review on this machine (reviewroom's, running or stopped, and Crit and Plannotator sessions),
// at parity with the old page (src/hub/index.ts): Add a PR by URL; the snapshot tiles (each a filter); the rail (group
// by, then repository, author and tool facets); one table grouped and sortable, with selection for Open and Close; per
// row Play, Use my own agent, play the walkthrough, Open (and Open in the browser inside the macOS app), Remove or Close.
// What is shown is computed in reviews.model.ts; Close, Remove (with work) and Use my own agent confirm in a dialog.
import { html, nothing } from 'lit-html';
import { ref } from 'lit-html/directives/ref.js';
import { repeat } from 'lit-html/directives/repeat.js';
import { unsafeHTML } from 'lit-html/directives/unsafe-html.js';
import { backdropCloses, icon } from '../../../kernel/dom';
import type { Actions } from '../app';
import { inApp } from '../where';
import type { State } from '../store';
import { rowsTable } from '../table';
import type { SessionInfo } from '../../model.shared';
import { ownAgentPrompt } from '../../prompt';
import { CRIT_LOGO, PLANNOTATOR_LOGO } from '../../logos';
import { activity, facetCounts, filterSessions, groupSessions, groupTotals, haystack, prettyKind, stateText, subject, tabs, TILES, TOOLS, type ReviewsFacet, type ReviewsGroup } from '../reviews.model';
import { ago, avatar, banner, diff, plural, segmented, sortHead, toggle } from './bits';
// the agents' own marks (LobeHub icons, MIT), bundled as text: trusted, ours, never from a review
import claudeCode from '@lobehub/icons-static-svg/icons/claudecode-color.svg' with { type: 'text' };
import codex from '@lobehub/icons-static-svg/icons/codex-color.svg' with { type: 'text' };
import copilot from '@lobehub/icons-static-svg/icons/githubcopilot.svg' with { type: 'text' };
import geminiCli from '@lobehub/icons-static-svg/icons/geminicli-color.svg' with { type: 'text' };
import opencode from '@lobehub/icons-static-svg/icons/opencode.svg' with { type: 'text' };
import kiro from '@lobehub/icons-static-svg/icons/kiro-color.svg' with { type: 'text' };
import amp from '@lobehub/icons-static-svg/icons/amp-color.svg' with { type: 'text' };
import pi from '@lobehub/icons-static-svg/icons/pi.svg' with { type: 'text' };

/** Agent names as cli/hub/proc.ts reports them -> display name and mark (droid has none: shown as text). */
const AGENTS: Record<string, [name: string, svg?: string]> = {
  'claude-code': ['Claude Code', claudeCode],
  codex: ['Codex', codex],
  'copilot-cli': ['GitHub Copilot', copilot],
  'gemini-cli': ['Gemini CLI', geminiCli],
  opencode: ['OpenCode', opencode],
  'kiro-cli': ['Kiro', kiro],
  amp: ['Amp', amp],
  pi: ['Pi', pi],
  'oh-my-pi': ['oh-my-pi', pi],
  droid: ['Droid'],
};

const GROUPS: { value: ReviewsGroup; label: string; title: string }[] = [
  { value: 'repo', label: 'Repo', title: 'Group by repository' },
  { value: 'author', label: 'Author', title: 'Group by pull request author' },
  { value: 'tool', label: 'Tool', title: 'Group by review tool' },
  { value: 'none', label: 'None', title: 'One list, no groups' },
];
const FACETS: { key: ReviewsFacet; label: string }[] = [
  { key: 'repo', label: 'Repository' },
  { key: 'author', label: 'Author' },
  { key: 'tool', label: 'Tool' },
];
const COLUMNS = 10;

const table = rowsTable<SessionInfo>(
  [
    { id: 'subject', value: subject, text: haystack },
    { id: 'state', value: stateText },
    { id: 'author', value: (s) => s.author },
    { id: 'round', value: (s) => s.reviewRound },
    { id: 'changes', value: (s) => (s.additions == null ? null : s.additions + (s.deletions ?? 0)) },
    { id: 'threads', value: (s) => (s.commentCount == null ? null : (s.unresolvedCommentCount ?? 0) * 1e6 + s.commentCount) }, // open first, then total
    { id: 'origin', value: (s) => s.origin },
    { id: 'activity', value: (s) => Date.parse(activity(s) ?? '') || null },
  ],
  (s) => s.id,
);

const toolMark = (tool: string) =>
  html`<span class="rr-hb-tool" title=${TOOLS[tool] ?? tool} aria-label=${TOOLS[tool] ?? tool}
    >${tool === 'reviewroom' ? html`<span class="rr-mark">rr</span>` : html`<img src=${tool === 'crit' ? CRIT_LOGO : PLANNOTATOR_LOGO} alt="" />`}</span
  >`;

const openTab = (url: string) => window.open(url, '_blank', 'noopener');

// ------------------------------------------------------------ a row
const DASH = (title: string) => html`<span class="rr-hb-dim" title=${title}>–</span>`;

/** The status dot, the tool's mark, the name (a link when it can be opened), its PR, branch and repository. */
function reviewCell(s: SessionInfo, st: State) {
  const name = subject(s);
  const down = s.health === 'unreachable';
  // a PR's Review ID (owner/repo#n), unless it is the title already
  const pr = s.reviewId && s.reviewId !== name ? s.reviewId : s.target?.startsWith('#') ? s.target : null;
  const where = [prettyKind(s.kind), s.cwd, s.pid != null && `pid ${s.pid}${s.port ? ` on port ${s.port}` : ''}`].filter(Boolean).join(' · ');
  const dot = s.stopped ? ['is-stopped', 'Stopped: no server runs for it; Play starts it'] : down ? ['is-down', 'Not answering: its server may be busy or stopped'] : tabs(s) ? ['is-tab', `Live, ${plural(tabs(s), 'tab')} open`] : ['', 'Live, no tab open'];
  return html`<div class="rr-hb-pr">
    <span class=${`rr-hb-live ${dot[0]}`} title=${dot[1]}></span>
    ${toolMark(s.tool)}
    ${s.url
      ? html`<a class="rr-hb-title" href=${s.url} target="_blank" rel="noopener" title=${`${inApp ? 'Open in a tab here' : 'Open in a new tab'}: ${where}`}>${name}</a>`
      : html`<span class="rr-hb-title is-static" title=${s.stopped ? `Stopped: Play starts it. ${where}` : `Cannot open: ${s.urlNote ?? 'no loopback URL'}. ${where}`}>${name}</span>`}
    ${pr ? html`<span class="rr-hb-mono rr-hb-dim">${pr}</span>` : nothing}
    ${s.branch ? html`<span class="rr-hb-mono rr-hb-dim rr-hb-pr__repo" title=${s.worktree ? `${s.branch}, in a linked worktree` : s.branch}>${s.branch}${s.worktree ? ' wt' : ''}</span>` : nothing}
    ${st.reviews.group !== 'repo' && s.repository ? html`<span class="rr-hb-dim rr-hb-pr__repo">${s.repository}</span>` : nothing}
  </div>`;
}

/** Open of all threads, with a bar of how many are resolved. */
function threadsCell(s: SessionInfo) {
  if (s.commentCount == null) return DASH('Not reported by this tool');
  const open = s.unresolvedCommentCount ?? 0;
  const resolved = s.commentCount ? Math.round(((s.commentCount - open) / s.commentCount) * 100) : 0;
  return html`<span class="rr-hb-threads" title=${s.unresolvedCommentCount == null ? plural(s.commentCount, 'thread') : `${open} open of ${plural(s.commentCount, 'thread')}`}>
    <span class="rr-hb-threads__track" aria-hidden="true"><span style=${`width:${resolved}%`}></span></span>
    <span class=${open ? 'is-open' : ''}>${s.unresolvedCommentCount == null ? s.commentCount : `${open} / ${s.commentCount}`}</span>
  </span>`;
}

/** The agent CLI that started it: its mark, or its name when it has none. */
function agentCell(s: SessionInfo) {
  if (!s.origin) return DASH('No agent CLI found among its parent processes');
  const [name, mark] = AGENTS[s.origin] ?? [s.origin];
  return html`<span class="rr-hb-agent" title=${`${name}, pid ${s.parentAgentPid}: ${s.originSource ?? ''}`}
    >${mark ? html`<span class="rr-hb-agent__mark" role="img" aria-label=${name}>${unsafeHTML(mark.replace(/<title>.*?<\/title>/, ''))}</span>` : name}</span
  >`;
}

function row(s: SessionInfo, st: State, a: Actions) {
  const on = st.reviews.selected.includes(s.id);
  const at = activity(s);
  const select = () => a.reviews({ selected: on ? st.reviews.selected.filter((x) => x !== s.id) : [...st.reviews.selected, s.id] });
  return html`<tr class=${['rr-hb-row', on && 'is-selected', s.health === 'unreachable' && 'is-down'].filter(Boolean).join(' ')}>
    <td class="c-sel"><input type="checkbox" class="rr-hb-check" .checked=${on} aria-label=${`Select ${subject(s)}`} title="Select for Open or Close" @change=${select} /></td>
    <td class="c-review">${reviewCell(s, st)}</td>
    <td class="c-state"><span class=${s.generation === 'ready' ? 'rr-pill rr-pill--ok' : 'rr-pill'} title=${s.stopped ? 'No server runs for this review: Play starts it' : 'Its server is running'}>${stateText(s)}</span></td>
    <td class="c-author">${avatar(s.author, null)}</td>
    <td class="c-round" title=${s.reviewRound == null ? 'Not reported by this tool' : `Round ${s.reviewRound}`}>${s.reviewRound == null ? DASH('') : `R${s.reviewRound}`}</td>
    <td class="c-size" title=${s.changedFiles == null ? nothing : plural(s.changedFiles, 'file')}>${diff(s.additions, s.deletions)}</td>
    <td class="c-threads">${threadsCell(s)}</td>
    <td class="c-agent">${agentCell(s)}</td>
    <td class="c-active" title=${[at && `Last activity ${new Date(at).toLocaleString()}`, s.startedAt && `started ${new Date(s.startedAt).toLocaleString()}`].filter(Boolean).join(', ') || 'Not recorded'}>
      <span class="rr-hb-dim">${at ? ago(at) : '–'}</span>
    </td>
    <td class="c-actions">${actionsCell(s, a)}</td>
  </tr>`;
}

/** Play and Use my own agent (stopped), the walkthrough, Open (and in the browser, in the app), Remove or Close. */
function actionsCell(s: SessionInfo, a: Actions) {
  const name = subject(s);
  const remove = () => (s.hasWork ? a.reviews({ dialog: { kind: 'remove', id: s.id } }) : void a.remove(s, false));
  return html`<div class="rr-hb-actions">
        ${s.stopped
          ? html`<button class="rr-icon-btn is-play" type="button" title="Play: start this review and open it; the built-in assistant writes its walkthrough and report" aria-label=${`Play ${name}`} @click=${() => void a.play(s)}>${icon('play', 14)}</button>
              <button class="rr-icon-btn" type="button" title="Use my own agent: a prompt to paste into your agent, which writes the review instead" aria-label=${`Use my own agent for ${name}`}
                @click=${() => a.reviews({ dialog: { kind: 'agent', id: s.id } })}>${icon('copy', 14)}</button>`
          : nothing}
        ${s.url && s.walkthrough
          ? html`<a class="rr-icon-btn is-play" href=${`${s.url}?walkthrough`} target="_blank" rel="noopener" title="Play the walkthrough" aria-label=${`Play the walkthrough of ${name}`}>${icon('play', 14)}</a>`
          : nothing}
        ${s.url ? html`<a class="rr-icon-btn" href=${s.url} target="_blank" rel="noopener" title=${inApp ? 'Open in a tab here' : 'Open in a new tab'} aria-label=${`Open ${name}`}>${icon('popout', 14)}</a>` : nothing}
        ${inApp && s.url
          ? html`<a class="rr-icon-btn" href=${`${s.url}#rr-browser`} target="_blank" rel="noopener" title="Open in the browser" aria-label=${`Open ${name} in the browser`}>${icon('link', 14)}</a>`
          : nothing /* #rr-browser: the app hands this one to the browser instead */}
        ${s.stopped
          ? html`<button class="rr-icon-btn" type="button" title=${s.hasWork ? 'Remove this review and its artifacts (asks first)' : 'Remove this review'} aria-label=${`Remove ${name}`} @click=${remove}>${icon('trash', 14)}</button>`
          : html`<button class="rr-icon-btn" type="button" title="Stop this session (asks first)" aria-label=${`Close ${name}`} @click=${() => a.reviews({ dialog: { kind: 'close', ids: [s.id] } })}>${icon('close', 14)}</button>`}
      </div>`;
}

function groupHead(name: string, list: SessionInfo[], st: State, a: Actions) {
  const shut = st.reviews.collapsed.includes(name);
  const { open, down, latest } = groupTotals(list);
  const fold = () => a.reviews({ collapsed: shut ? st.reviews.collapsed.filter((x) => x !== name) : [...st.reviews.collapsed, name] });
  return html`<tr class="rr-hb-group">
    <th colspan=${COLUMNS} scope="rowgroup">
      <div class="rr-hb-group__row">
        <button type="button" class="rr-hb-group__fold" aria-expanded=${shut ? 'false' : 'true'} title=${shut ? 'Show this group’s reviews' : 'Fold this group'} @click=${fold}>
          ${icon(shut ? 'chevron' : 'chevronDown', 12)}<span class=${st.reviews.group === 'repo' ? 'rr-hb-mono rr-hb-group__name' : 'rr-hb-group__name'}>${name}</span>
        </button>
        <span class="rr-hb-dim">${plural(list.length, 'review')}${latest ? ` · active ${ago(latest)}` : ''}</span>
        <span class="rr-hb-spacer"></span>
        ${open ? html`<span class="rr-hb-chip is-comment">${plural(open, 'open thread')}</span>` : nothing}
        ${down ? html`<span class="rr-hb-chip is-risk">${down} unreachable</span>` : nothing}
      </div>
    </th>
  </tr>`;
}

// ------------------------------------------------------------ the rail
function rail(st: State, a: Actions, all: SessionInfo[]) {
  const r = st.reviews;
  return html`<aside class="rr-hb-rail" aria-label="Filters and grouping">
    <section class="rr-hb-rail__section">
      <h3 class="rr-hb-rail__label">Group by</h3>
      ${segmented('Group by', r.allTools ? GROUPS : GROUPS.filter((g) => g.value !== 'tool'), r.group, (group) => a.reviews({ group, collapsed: [] }), 'rr-hb-seg--fill')}
    </section>
    ${(r.allTools ? FACETS : FACETS.filter((f) => f.key !== 'tool')).map(({ key, label }) => {
      const counts = facetCounts(all, key);
      return html`<section class="rr-hb-rail__section">
        <h3 class="rr-hb-rail__label">${label}</h3>
        ${counts.map(([v, n]) => {
          const on = r.facet[key] === v;
          const facet = { ...r.facet };
          if (on) delete facet[key];
          else facet[key] = v;
          return html`<button type="button" class=${on ? 'rr-hb-rail__item is-on' : 'rr-hb-rail__item'} aria-pressed=${on ? 'true' : 'false'} title=${on ? 'Show every one again' : `Show only ${v}`}
            @click=${() => a.reviews({ facet })}><span class=${key === 'repo' ? 'rr-hb-rail__name rr-hb-mono' : 'rr-hb-rail__name'}>${v}</span><span class="rr-hb-rail__n">${n}</span></button>`;
        })}
      </section>`;
    })}
  </aside>`;
}

// ------------------------------------------------------------ dialogs
/** A native modal dialog, opened when rendered; closing it (Esc, the backdrop, a button) clears State's dialog. */
function modal(label: string, body: unknown, foot: unknown, a: Actions) {
  const dismiss = () => a.reviews({ dialog: null });
  return html`<dialog class="rr-modal rr-modal--narrow" aria-label=${label.replace(/\?$/, '')} @mousedown=${backdropCloses} @close=${dismiss}
    ${ref((el) => el instanceof HTMLDialogElement && queueMicrotask(() => el.isConnected && !el.open && el.showModal())) /* ref runs before lit connects the new fragment */}>
    <header class="rr-thread__head"><strong>${label}</strong><span class="rr-hb-spacer"></span>
      <button class="rr-icon-btn" type="button" aria-label="Cancel" title="Cancel" @click=${dismiss}>${icon('close', 14)}</button></header>
    <div class="rr-send__body">${body}</div>
    <footer class="rr-composer__foot rr-hb-dialog__foot">${foot}</footer>
  </dialog>`;
}

function dialog(st: State, a: Actions) {
  const d = st.reviews.dialog;
  const all = st.sessions?.sessions ?? [];
  if (!d) return nothing;
  const cancel = (text = 'Cancel') => html`<button class="rr-btn" type="button" @click=${() => a.reviews({ dialog: null })}>${text}</button>`;
  if (d.kind === 'close') {
    const items = all.filter((s) => d.ids.includes(s.id) && !s.stopped);
    if (!items.length) return nothing;
    const one = items.length === 1;
    return modal(
      one ? 'Close session?' : 'Close sessions?',
      html`<p class="rr-hb-p">${one ? `Stop “${subject(items[0])}” (${TOOLS[items[0].tool] ?? items[0].tool}, pid ${items[0].pid})?` : `Stop ${items.length} sessions?`}</p>
        <p class="rr-hb-p rr-hb-dim">Its server stops; a tab still open on it disconnects. A reviewroom review keeps its threads and rounds.</p>`,
      html`${cancel()}<button class="rr-btn rr-btn--primary" type="button" autofocus @click=${() => {
        a.reviews({ dialog: null });
        void a.close(items.map((s) => s.id));
      }}>${one ? 'Close session' : `Close ${items.length} sessions`}</button>`,
      a,
    );
  }
  const s = all.find((x) => x.id === d.id);
  if (!s) return nothing;
  if (d.kind === 'remove') {
    return modal(
      'Remove review?',
      html`<p class="rr-hb-p">Review artifacts will be lost: the walkthrough, report, threads and assistant conversation of “${subject(s)}”.</p>
        <p class="rr-hb-p rr-hb-dim">The repository and its clone stay. Adding the PR again starts a fresh review.</p>`,
      html`${cancel()}<button class="rr-btn rr-btn--primary" type="button" autofocus @click=${() => {
        a.reviews({ dialog: null });
        void a.remove(s, true);
      }}>Remove review</button>`,
      a,
    );
  }
  const text = ownAgentPrompt(s.reviewId ?? s.reviewPath ?? '', s.repoRoot ?? s.cwd ?? '.');
  return modal(
    'Use my own agent',
    html`<p class="rr-hb-p">Paste this into your agent (Claude Code, Codex, …). Your agent writes the review.</p><pre class="rr-hb-prompt">${text}</pre>`,
    html`${cancel('Close')}<button class="rr-btn rr-btn--primary" type="button" autofocus @click=${(e: Event) => {
      const b = e.currentTarget as HTMLButtonElement;
      void navigator.clipboard.writeText(text).then(() => (b.textContent = 'Copied'), () => (b.textContent = 'Copy failed: select the text'));
    }}>Copy</button>`,
    a,
  );
}

/** The tab's top row: Add PR, and the All tools switch (off lists only reviewroom's reviews). */
function top(st: State, a: Actions) {
  const r = st.reviews;
  const setAll = (allTools: boolean) => {
    const facet = Object.fromEntries(Object.entries(r.facet).filter(([k]) => k !== 'tool'));
    a.reviews(allTools ? { allTools } : { allTools, facet, group: r.group === 'tool' ? 'repo' : r.group });
  };
  return html`<div class="rr-hb-top">${addForm(st, a)}<span class="rr-hb-spacer"></span>${toggle('All tools', r.allTools, setAll, 'Also list Crit and Plannotator sessions, not only reviewroom’s reviews')}</div>`;
}

// ------------------------------------------------------------ the tab
function addForm(st: State, a: Actions) {
  const submit = async (e: Event) => {
    e.preventDefault();
    const form = e.currentTarget as HTMLFormElement;
    const url = (form.elements.namedItem('url') as HTMLInputElement).value.trim();
    if (url && (await a.addReview(url))) form.reset();
  };
  return html`<form class="rr-hb-adder" @submit=${submit}>
    <input class="rr-input rr-hb-adder__url" name="url" type="url" required placeholder="https://github.com/owner/repo/pull/123" aria-label="Pull request URL"
      title="A GitHub pull request: the hub clones (or fetches) its repository and sets up its review, stopped until you Play it. Adding one again picks up new commits" />
    <button class="rr-btn rr-btn--small rr-btn--primary" type="submit" ?disabled=${st.reviews.adding} title="Set up a review of this pull request">${st.reviews.adding ? 'Adding…' : 'Add PR'}</button>
  </form>`;
}

export function reviews(st: State, a: Actions) {
  const r = st.reviews;
  const all = st.sessions?.sessions.filter((s) => r.allTools || s.tool === 'reviewroom');
  const notice = st.notice;
  const notices = html`${notice
    ? banner(html`${notice.text}${notice.link ? html` <a href=${notice.link} target="_blank" rel="noopener">open it</a>` : nothing}`, notice.risk ? 'risk' : 'info')
    : nothing}${st.warnings.map((w) => banner(w, 'warn'))}`;
  if (!all) return html`${top(st, a)}${notices}<div class="rr-empty rr-hb-empty">Looking for reviews…</div>`;
  const rows = table.rows(filterSessions(all, r.tile, r.facet), r.sort, r.query);
  const picked = rows.filter((s) => r.selected.includes(s.id));
  const filtered = r.tile !== 'all' || !!r.query || Object.keys(r.facet).length > 0;
  const setSort = (sort: State['reviews']['sort']) => a.reviews({ sort });
  const selectAll = (e: Event) => {
    const ids = new Set(rows.map((s) => s.id));
    a.reviews({ selected: (e.target as HTMLInputElement).checked ? [...new Set([...r.selected, ...ids])] : r.selected.filter((id) => !ids.has(id)) });
  };
  return html`
    ${top(st, a)}
    ${notices}
    <section class="rr-hb-strip" aria-label="Snapshot">
      ${TILES.map((t) => {
        const n = t.value ? t.value(all) : all.filter(t.test).length;
        return html`<button class="rr-hb-tile" type="button" title=${t.id === 'all' ? t.tip : `${t.tip}. Click to show only these`} aria-pressed=${r.tile === t.id ? 'true' : 'false'}
          @click=${() => a.reviews({ tile: r.tile === t.id ? 'all' : t.id })}>
          <span class="rr-hb-tile__label">${t.label}</span>
          <span class="rr-hb-tile__num"><span class=${`rr-hb-tile__value ${n ? (t.tone ? `is-${t.tone}` : '') : 'is-zero'}`}>${n}</span><span class="rr-hb-tile__sub">${t.sub(all)}</span></span>
        </button>`;
      })}
    </section>
    <div class="rr-hb-body">
      ${rail(st, a, all)}
      <section class="rr-hb-list" aria-label="Reviews">
        <div class="rr-hb-bar">
          <span class="rr-hb-bar__count">${rows.length === all.length ? plural(all.length, 'review') : `${rows.length} of ${plural(all.length, 'review')}`}</span>
          ${filtered
            ? html`<button class="rr-btn rr-btn--ghost rr-btn--small" type="button" title="Clear every filter" @click=${() => a.reviews({ tile: 'all', query: '', facet: {} })}>Clear filters</button>`
            : nothing}
          <span class="rr-hb-spacer"></span>
          ${picked.length ? html`<span class="rr-hb-dim">${picked.length} selected</span>` : nothing}
          <button class="rr-btn rr-btn--small" type="button" ?disabled=${!picked.some((s) => s.url)} title="Open the selected sessions in new tabs" @click=${() => picked.forEach((s) => s.url && openTab(s.url))}>
            ${icon('popout', 14)}Open
          </button>
          <button class="rr-btn rr-btn--small" type="button" ?disabled=${!picked.some((s) => !s.stopped)} title="Stop the selected sessions (asks first)"
            @click=${() => a.reviews({ dialog: { kind: 'close', ids: picked.filter((s) => !s.stopped).map((s) => s.id) } })}>${icon('close', 14)}Close…</button>
          <label class="rr-hb-find">${icon('search', 14)}<input class="rr-input rr-hb-find__input" type="search" placeholder="Filter by title, PR, branch, author…" aria-label="Filter"
            title="Show only reviews containing this text: title, PR, repository, branch, directory, kind, pid or agent" .value=${r.query}
            @input=${(e: Event) => a.reviews({ query: (e.target as HTMLInputElement).value })} /></label>
        </div>
        <div class="rr-hb-scroll">
          ${rows.length
            ? html`<table class="rr-hb-table rr-hb-reviews">
                <thead>
                  <tr>
                    <th class="c-sel" scope="col"><input type="checkbox" class="rr-hb-check" aria-label="Select all shown" title="Select every session shown"
                      .checked=${picked.length === rows.length} .indeterminate=${picked.length > 0 && picked.length < rows.length} @change=${selectAll} /></th>
                    ${sortHead('Review', 'subject', r.sort, setSort, { cls: 'c-review', tip: 'What is under review: the title, PR, branch or file' })}
                    ${sortHead('State', 'state', r.sort, setSort, { cls: 'c-state', tip: 'reviewroom: running or stopped (Play starts it), and where its walkthrough and report stand' })}
                    ${sortHead('Author', 'author', r.sort, setSort, { cls: 'c-author', tip: 'Who opened the pull request on GitHub (only for reviews of a PR)' })}
                    ${sortHead('Round', 'round', r.sort, setSort, { cls: 'c-round', tip: 'The review round it is on: each round ends when the reviewer sends feedback', first: 'desc' })}
                    ${sortHead('Size', 'changes', r.sort, setSort, { cls: 'c-size', tip: 'Lines added and removed in the reviewed diff (reviewroom only)', first: 'desc' })}
                    ${sortHead('Threads', 'threads', r.sort, setSort, { cls: 'c-threads', tip: 'Open threads of all threads', first: 'desc' })}
                    ${sortHead('Agent', 'origin', r.sort, setSort, { cls: 'c-agent', tip: 'The agent CLI that started it' })}
                    ${sortHead('Active', 'activity', r.sort, setSort, { cls: 'c-active', tip: 'Last activity: a thread, a round, a reply', first: 'desc' })}
                    <th class="c-actions" scope="col"><span class="rr-hb-sr">Actions</span></th>
                  </tr>
                </thead>
                ${repeat(
                  groupSessions(rows, r.group),
                  ([name]) => name,
                  ([name, list]) => html`<tbody>
                    ${r.group === 'none' ? nothing : groupHead(name, list, st, a)}
                    ${r.group !== 'none' && r.collapsed.includes(name) ? nothing : repeat(list, (s) => s.id, (s) => row(s, st, a))}
                  </tbody>`,
                )}
              </table>`
            : html`<div class="rr-empty rr-hb-empty">
                ${all.length ? 'No reviews match the filters.' : html`No reviews yet. Add a PR above, or start one with <code>reviewroom pr</code>; turn on All tools to list Crit and Plannotator sessions too.`}
              </div>`}
        </div>
      </section>
    </div>
    ${dialog(st, a)}
  `;
}
