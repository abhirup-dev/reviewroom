// Small template pieces the views share: times, chips, diff sizes, avatars, sortable heads, segmented controls, the
// review state of a PR, and banners. ui-sdk elements are bound by attribute (live), never by property: a property set
// before the lazy chunk (ui.ts) defines the element would shadow its accessor.
import { html, nothing, type TemplateResult } from 'lit-html';
import { avatarUrl, copyText, icon, plural, relTime } from '../../kernel/dom';
import { WAITING } from '../reviews.model';
import type { Sort, State } from '../store';
import { status, type StatusItem } from '../status';
import { jobRunning, type PrReview, type ReviewJob, type TrackedPr, type Tracking } from '../tracker.shared';
import type { Actions } from '../app';

/** "5 min. ago" within a week, else the day ("Oct 8"). */
export const ago = (iso: string) => (Date.now() - Date.parse(iso) < 7 * 86400e3 ? relTime(iso) : new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }));

export const diff = (add: number | null, del: number | null) =>
  add === null ? nothing : html`<span class="rr-delta rr-delta--small"><span class="rr-add">+${add}</span><span class="rr-del">\u2212${del ?? 0}</span></span>`;

export const avatar = (login: string | null | undefined, url: string | null | undefined) =>
  login
    ? html`<span class="rr-who rr-hb-person"><img class="rr-avatar rr-avatar--gh" src=${avatarUrl(url ?? `https://avatars.githubusercontent.com/${login}`, 36)} alt="" loading="lazy" /><span>${login}</span></span>`
    : html`<span class="rr-hb-dim">–</span>`;

/** What tracks a PR besides its repo: asked of me, of one of my teams (by name), returned to me after a push, or mine. */
export function trackingChip(w: Tracking) {
  switch (w.kind) {
    case 'me':
      return html`<span class="rr-hb-chip is-me" title="Review is asked of you directly">you</span>`;
    case 'team':
      return html`<span class="rr-hb-chip is-team" title=${`Review is asked of ${w.name} (${w.team}), a team you are in`}>@${w.team.split('/')[1]}</span>`;
    case 'via-team':
      return html`<span class="rr-hb-chip is-team" title="Review is asked of a team you are in through a team nested in it">a team</span>`;
    case 'returned':
      return html`<span class="rr-hb-chip is-accent" title="You reviewed it, and the author pushed since">returned</span>`;
    case 'author':
      return html`<span class="rr-hb-chip" title="You opened it">yours</span>`;
  }
}

/** CI checks as a dot and a count, then approvals. */
export function checksText(p: TrackedPr) {
  const c = p.checks;
  const total = c.passed + c.failed + c.pending;
  const [tone, text] =
    c.state === 'failure' ? ['is-risk', `${c.failed} failing`] : c.state === 'pending' ? ['is-warn', `${c.pending} running`] : c.state === 'success' ? ['is-ok', `${c.passed}/${total}`] : ['', 'no checks'];
  const tip = c.state === 'none' ? 'No CI checks reported on the head commit' : `CI checks on the head commit: ${c.passed} passed, ${c.failed} failed, ${c.pending} running`;
  return html`<span class="rr-hb-ci" title=${tip}><span class=${`rr-hb-dot ${tone}`} aria-hidden="true"></span>${text}</span>`;
}

export const approvalsText = (p: TrackedPr) =>
  html`<span title=${p.reviewDecision === 'CHANGES_REQUESTED' ? 'Changes requested' : `${plural(p.approvals, 'approving review')}${p.reviewDecision === 'REVIEW_REQUIRED' ? '; the repo requires review' : ''}`}
    class=${p.reviewDecision === 'CHANGES_REQUESTED' ? 'rr-hb-tone is-warn' : p.reviewDecision === 'APPROVED' ? 'rr-hb-tone is-ok' : ''}
    >${p.reviewDecision === 'CHANGES_REQUESTED' ? 'changes requested' : `${p.approvals} approved`}</span
  >`;

/** A PR's review in reviewroom: round, generation, whose move, new commits. */
export function reviewState(r: PrReview) {
  const gen = r.stopped ? 'stopped' : r.generation === 'idle' ? null : r.generation;
  return html`${[r.round ? `R${r.round}` : null, gen].filter(Boolean).join(' · ')}${r.waitingOn
    ? html`${r.round || gen ? ' · ' : ''}${r.waitingOn === 'reviewer' ? html`<b>${WAITING.reviewer}</b>` : WAITING.agent}`
    : nothing}${r.newCommits ? html` · <span class="rr-hb-tone is-accent" title="The PR has commits the review hasn't fetched: Add it again to pick them up">new commits</span>` : nothing}`;
}

/** A column head that sorts: the first click sorts by it (`first` direction), the next one flips it. */
export function sortHead(label: string, column: string, sort: Sort, set: (s: Sort) => void, opts: { cls?: string; tip?: string; first?: Sort['dir'] } = {}) {
  const on = sort.column === column;
  return html`<th class=${opts.cls ?? nothing} scope="col" aria-sort=${on ? (sort.dir === 'asc' ? 'ascending' : 'descending') : nothing}>
    <button type="button" class="rr-hb-sort" title=${`${opts.tip ? `${opts.tip}. ` : ''}Click to sort`}
      @click=${() => set({ column, dir: on ? (sort.dir === 'asc' ? 'desc' : 'asc') : (opts.first ?? 'asc') })}>${label}</button>
  </th>`;
}

/** A segmented control (ui-segmented-control): one of `options`, `value` checked. */
export function segmented<T extends string>(label: string, options: readonly { value: T; label: string; title?: string }[], value: T, set: (v: T) => void, cls = '') {
  return html`<ui-segmented-control class=${`rr-seg rr-hb-seg ${cls}`} aria-label=${label} value=${value}
    @valuechange=${(e: CustomEvent<{ value: T | null }>) => e.detail.value && set(e.detail.value)}>
    <ui-segmented-control-indicator class="rr-hb-seg__indicator"></ui-segmented-control-indicator>
    ${options.map((o) => html`<ui-segmented-control-item class="rr-hb-seg__item" value=${o.value} title=${o.title ?? nothing}>${o.label}</ui-segmented-control-item>`)}
  </ui-segmented-control>`;
}

/** An on/off switch (ui-switch) with its label. */
export const toggle = (label: TemplateResult | string, on: boolean, set: (on: boolean) => void, title?: string) =>
  html`<label class="rr-hb-switch" title=${title ?? nothing}
    ><ui-switch class="rr-hb-switch__track" ?checked=${on} @checkedchange=${(e: CustomEvent<{ value: boolean }>) => set(e.detail.value)}
      ><ui-switch-thumb class="rr-hb-switch__thumb"></ui-switch-thumb></ui-switch
    >${label}</label
  >`;

/** A click handler that copies `text` and says so on the button: in its label, or its title when it shows an icon. */
export const copyOnClick = (text: string) => (e: Event) => {
  const b = e.currentTarget as HTMLButtonElement;
  void copyText(text).then(() => {
    if (b.textContent?.trim()) b.textContent = 'Copied';
    else b.title = 'Copied';
  });
};

/** A command to run, with a button that copies it. */
export const command = (cmd: string) =>
  html`<span class="rr-hb-cmd"
    ><code>${cmd}</code
    ><button class="rr-icon-btn" type="button" title="Copy the command" aria-label="Copy the command" @click=${copyOnClick(cmd)}>${icon('copy', 14)}</button></span
  >`;

/** A problem (status.ts) and its fix; those breaking the current view, one line each. */
export const statusText = (i: StatusItem) => html`${i.text}${i.fix ? html` <span class="rr-hb-dim">${i.fix}</span>` : nothing}${i.cmd ? command(i.cmd) : nothing}`;
export const inlineStatus = (s: State) => status(s).inline.map((i) => banner(statusText(i), i.tone));

export const banner = (text: unknown, tone: 'risk' | 'warn' | 'ok' | 'info' = 'info', role: 'alert' | 'status' = tone === 'risk' ? 'alert' : 'status') =>
  html`<div class=${`rr-hb-banner is-${tone}`} role=${role}>${text}</div>`;

/** Start a review of a PR (Retry after a failed one, saying why it failed); off while one runs. */
export function reviewButton(url: string, job: ReviewJob | undefined, a: Pick<Actions, 'startReview'>, cls = '') {
  const failed = job?.step === 'failed';
  return html`<button class=${`rr-btn rr-btn--primary ${cls}`} type="button" ?disabled=${jobRunning(job)}
    title=${failed ? `The last try failed: ${job.error ?? ''}. Try again` : 'Set up a review of this PR; the built-in assistant writes its walkthrough and report'}
    @click=${() => void a.startReview(url, 'walkthrough')}>${icon('play', 12)}${failed ? 'Retry' : 'Review'}</button>`;
}
