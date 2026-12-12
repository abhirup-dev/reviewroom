// Small template pieces the views share: times, chips, diff sizes, avatars, CI and approval marks, a review's phase,
// sortable heads, segmented controls and banners. Marks say little and their titles say the rest. ui-sdk elements are bound by attribute (live), never by property: a property set
// before the lazy chunk (ui.ts) defines the element would shadow its accessor.
import { html, nothing } from 'lit-html';
import { avatarUrl, copyText, icon, plural, relTime } from '../../kernel/dom';
import type { Phase } from '../reviews.model';
import type { Sort, State } from '../store';
import { status, type StatusItem } from '../status';
import { approvals, jobRunning, type ReviewJob, type TrackedPr, type Tracking } from '../tracker.shared';
import type { Actions } from '../app';

/** "5 min. ago" within a week, else the day ("Oct 8"). */
export const ago = (iso: string) => (Date.now() - Date.parse(iso) < 7 * 86400e3 ? relTime(iso) : new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }));

/** How long ago, in a few letters: now, 5m, 3h, 2d, then the day (Oct 8). */
export function since(iso: string, now = Date.now()) {
  const m = Math.floor((now - Date.parse(iso)) / 60_000);
  if (m < 1) return 'now';
  if (m < 60) return `${m}m`;
  if (m < 1440) return `${Math.floor(m / 60)}h`;
  if (m < 7 * 1440) return `${Math.floor(m / 1440)}d`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export const diff = (add: number | null, del: number | null) =>
  add === null ? nothing : html`<span class="rr-delta rr-delta--small"><span class="rr-add">+${add}</span><span class="rr-del">\u2212${del ?? 0}</span></span>`;

const img = (login: string, url: string | null | undefined) =>
  html`<img class="rr-avatar rr-avatar--gh" src=${avatarUrl(url ?? `https://avatars.githubusercontent.com/${login}`, 40)} alt="" loading="lazy" />`;

/** A GitHub avatar with the login beside it (the snapshot). */
export const avatar = (login: string | null | undefined, url: string | null | undefined) =>
  login ? html`<span class="rr-who rr-hb-person">${img(login, url)}<span>${login}</span></span>` : html`<span class="rr-hb-dim">–</span>`;

/** A GitHub avatar alone, the login in its title (the lists). */
export const face = (login: string | null | undefined, url: string | null | undefined) =>
  login ? html`<span class="rr-hb-face" title=${login} role="img" aria-label=${login}>${img(login, url)}</span>` : html`<span class="rr-hb-faint" title="No author">–</span>`;

/** What tracks a PR besides its repo: asked of me, of one of my teams (by name), returned to me after a push, or mine. */
export function trackingChip(w: Tracking) {
  switch (w.kind) {
    case 'me':
      return html`<span class="rr-pill is-me" title="Direct review request">you</span>`;
    case 'team':
      return html`<span class="rr-pill is-team" title=${`Review is asked of ${w.name} (${w.team}), a team you are in`}>@${w.team.split('/')[1]}</span>`;
    case 'via-team':
      return html`<span class="rr-pill is-team" title="Review is asked of a team you are in through a team nested in it">a team</span>`;
    case 'returned':
      return html`<span class="rr-pill is-accent" title="Updated since review">returned</span>`;
    case 'author':
      return html`<span class="rr-pill" title="You opened it">yours</span>`;
  }
}

const CI_TIP = (p: TrackedPr) => {
  const c = p.checks;
  return c.state === 'none' ? 'No CI checks on the head commit' : `CI on the head commit: ${c.passed} passed, ${c.failed} failed, ${c.pending} running`;
};
/** CI as one mark: a tick, a cross, a dot while it runs, a dash with none. */
export function ciMark(p: TrackedPr) {
  const s = p.checks.state;
  const mark = s === 'success' ? html`<span class="rr-hb-tone is-ok">${icon('check', 14)}</span>` : s === 'failure' ? html`<span class="rr-hb-tone is-risk">${icon('close', 14)}</span>` : s === 'pending' ? html`<span class="rr-hb-dot is-warn"></span>` : html`<span class="rr-hb-faint">–</span>`;
  return html`<span class="rr-hb-mark-cell" role="img" aria-label=${CI_TIP(p)} title=${CI_TIP(p)}>${mark}</span>`;
}
/** CI in a few words (the snapshot). */
export function ciText(p: TrackedPr) {
  const c = p.checks;
  const total = c.passed + c.failed + c.pending;
  const [tone, text] = c.state === 'failure' ? ['is-risk', `${c.failed} of ${total} failing`] : c.state === 'pending' ? ['is-warn', `${c.pending} of ${total} running`] : c.state === 'success' ? ['is-ok', `${total} passed`] : ['', 'No checks'];
  return html`<span class="rr-hb-ci" title=${CI_TIP(p)}><span class=${`rr-hb-dot ${tone}`} aria-hidden="true"></span>${text}</span>`;
}

/** Approvals as a mark and a count; changes requested in its tone; a dash with none. */
export function approvalsMark(p: TrackedPr) {
  const n = approvals(p);
  const changes = p.reviewDecision === 'CHANGES_REQUESTED';
  const tip = changes ? 'Changes requested' : `${plural(n, 'approving review')}${p.reviewDecision === 'REVIEW_REQUIRED' ? '; the repository requires review' : ''}`;
  return html`<span class="rr-hb-mark-cell" title=${tip} role="img" aria-label=${tip}>${changes
    ? html`<span class="rr-hb-tone is-risk">${icon('changes', 14)}</span>`
    : n
      ? html`<span class="rr-hb-tone is-ok">${icon('approved', 14)}</span><span>${n}</span>`
      : html`<span class="rr-hb-faint">–</span>`}</span>`;
}

const PHASE_TIP: Record<Phase['kind'], (n: number) => string> = {
  ready: () => 'The review is written: open it',
  writing: (n) => `Assistant is writing round ${n}`,
  active: (n) => `Round ${n} is under way`,
  stopped: () => 'Stopped: Resume starts it again',
};
/** Where a review stands, in one mark and a word or two: the rr mark (grey once stopped), a spinner while Claude writes. As
 *  a link (`href`), a button (`click`) or text. */
export function phaseBadge(ph: Phase, to: { href?: string; click?: () => void; title?: string } = {}) {
  const mark = ph.kind === 'writing' ? html`<span class="rr-hb-spin" aria-hidden="true"></span>` : html`<span class="rr-mark rr-hb-mark" aria-hidden="true">rr</span>`;
  const text = ph.kind === 'ready' ? 'Ready' : ph.kind === 'stopped' ? 'Stopped' : `Round ${ph.round}`;
  const title = to.title ?? PHASE_TIP[ph.kind](ph.round);
  const cls = `rr-hb-phase is-${ph.kind}`;
  if (to.href) return html`<a class=${cls} href=${to.href} target="_blank" rel="noopener" title=${title}>${mark}${text}</a>`;
  if (to.click) return html`<button class=${cls} type="button" title=${title} @click=${to.click}>${mark}${text}</button>`;
  return html`<span class=${cls} title=${title}>${mark}${text}</span>`;
}

/** A column head's sort: its aria-sort, and the button that sorts by it (`first` direction first, then flips). */
export function sortButton(label: string, column: string, sort: Sort, set: (s: Sort) => void, opts: { tip?: string; first?: Sort['dir'] } = {}) {
  const on = sort.column === column;
  return {
    ariaSort: on ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined,
    button: html`<button type="button" class="rr-hb-sort" title=${opts.tip ?? 'Sort column'}
      @click=${() => set({ column, dir: on ? (sort.dir === 'asc' ? 'desc' : 'asc') : (opts.first ?? 'asc') })}>${label}</button>`,
  };
}

type MenuAction = {
  value: string;
  label: string;
  run: () => void;
  icon?: Parameters<typeof icon>[0];
  risk?: boolean;
};

/** The hub's overflow button and menu, with actions supplied by the view. */
export function actionMenu(title: string, label: string, actions: readonly (MenuAction | null)[]) {
  return html`<ui-menu @action=${(e: CustomEvent<{ value: string }>) => actions.find((a) => a?.value === e.detail.value)?.run()}>
    <ui-menu-trigger><button class="rr-icon-btn" type="button" title=${title} aria-label=${label}>${icon('dots', 14)}</button></ui-menu-trigger>
    <ui-menu-content class="rr-menu" side="bottom" align="end">
      ${actions.map((a) => a
        ? html`<ui-menu-item class=${a.risk ? 'rr-menu__item is-risk' : 'rr-menu__item'} value=${a.value}>${a.icon ? icon(a.icon, 14) : nothing}${a.label}</ui-menu-item>`
        : nothing)}
    </ui-menu-content>
  </ui-menu>`;
}

/** A segmented control (ui-segmented-control): one of `options`, `value` checked. */
export function segmented<T extends string>(label: string, options: readonly { value: T; label: string; title?: string }[], value: T, set: (v: T) => void, cls = '') {
  return html`<ui-segmented-control class=${`rr-seg rr-hb-seg ${cls}`} aria-label=${label} value=${value}
    @valuechange=${(e: CustomEvent<{ value: T | null }>) => e.detail.value && set(e.detail.value)}>
    <ui-segmented-control-indicator class="rr-hb-seg__indicator"></ui-segmented-control-indicator>
    ${options.map((o) => html`<ui-segmented-control-item class="rr-hb-seg__item" value=${o.value} title=${o.title ?? nothing}>${o.label}</ui-segmented-control-item>`)}
  </ui-segmented-control>`;
}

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

/** Start a review of a PR with its walkthrough (Retry after a failed one, saying why it failed); off while one runs. */
export function reviewButton(url: string, job: ReviewJob | undefined, a: Pick<Actions, 'startReview'>, cls = 'rr-btn--primary', label = 'Review') {
  const failed = job?.step === 'failed';
  return html`<button class=${`rr-btn ${cls}`} type="button" ?disabled=${jobRunning(job)}
    title=${failed ? `The last try failed: ${job.error ?? ''}. Try again` : 'Set up a review of this PR; the built-in assistant writes its walkthrough and report'}
    @click=${() => void a.startReview(url, 'walkthrough')}>${failed ? 'Retry' : label}</button>`;
}
