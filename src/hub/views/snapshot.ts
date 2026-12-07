// The PR snapshot: Open PRs' right column, the PR picked (or the first shown), enough to decide whether to review it:
// who opened it, each team's and person's review, CI, the branch, its review in reviewroom, then its description. The
// one action that fits its state leads (Review with walkthrough, Open review, Resume), GitHub beside it, and while a
// Review is being set up, its steps. On a narrow window it lays over the list only once a PR is picked: there it takes
// focus, and Escape closes it, focus going back to the row's title. Beside the list, its left edge drags to resize it.
import { html, nothing } from 'lit-html';
import { keyed } from 'lit-html/directives/keyed.js';
import { ref } from 'lit-html/directives/ref.js';
import { unsafeHTML } from 'lit-html/directives/unsafe-html.js';
import { icon, onDrag, plural } from '../../kernel/dom';
import { loadLocal, saveLocal } from '../../kernel/store';
import type { Actions } from '../app';
import type { State } from '../store';
import { jobSteps, openRoute, prPhase, reviewLines, type ReviewLine } from '../inbox.model';
import { WAITING } from '../reviews.model';
import { jobFor, jobRunning, type InboxRow, type ReviewJob } from '../tracker.shared';
import { ago, avatar, banner, ciText, face, reviewButton } from './bits';

/** A step's look in the list of checks (hub.css): its tone, spinning while it runs, muted while to do. */
const STEP_CLASS = { done: 'is-ok', failed: 'is-risk', now: 'is-now', todo: 'rr-muted' } as const;

function progress(job: ReviewJob) {
  return html`<section class="rr-hb-box">
    <h3 class="rr-hb-h2">Starting the review <span class="rr-hb-dim">· ${ago(job.startedAt)}</span></h3>
    <ol class="rr-hb-checks">
      ${jobSteps(job).map(
        (x) => html`<li class=${STEP_CLASS[x.state]}>
          <span class="rr-hb-checks__mark" aria-hidden="true">${x.state === 'done' ? icon('check', 10) : x.state === 'failed' ? icon('close', 10) : nothing}</span>
          <span>${x.label}${x.state === 'now' && job.step === 'generating'
            ? html`<br /><span class="rr-hb-dim">${job.drafts ? `${plural(job.drafts, 'draft')} so far${job.chapters ? `; the latest has ${plural(job.chapters, 'chapter')}` : ''}` : 'reading the diff'}</span>`
            : nothing}</span>
        </li>`,
      )}
    </ol>
    ${job.error ? banner(job.error, 'risk') : nothing}
  </section>`;
}

/** The PR's description as its author wrote it, rendered and sanitized (kernel/markdown.ts). */
function description(url: string, s: State) {
  const d = s.details[url];
  return html`<section class="rr-hb-desc">
    <h3 class="rr-hb-label">Description</h3>
    ${!d
      ? html`<p class="rr-hb-dim">Loading…</p>`
      : 'error' in d
        ? html`<p class="rr-hb-dim">Could not load it: ${d.error}</p>`
        : html`<div class="rr-prose">${unsafeHTML(d.html)}</div>`}
  </section>`;
}

const VERDICT = {
  approved: { icon: 'approved', tone: 'is-ok', word: 'Approved' },
  changes: { icon: 'changes', tone: 'is-risk', word: 'Changes requested' },
  waiting: { icon: 'waiting', tone: 'rr-hb-faint', word: 'Asked, no review yet' },
} as const;

/** A team's or a person's review: its verdict's mark, the team (as a chip) or the person, and who reviewed for a team. */
function reviewLine(l: ReviewLine) {
  const v = VERDICT[l.state];
  const by = l.kind === 'team' && l.by ? l.by.login : null;
  const tip = `${l.kind === 'team' ? `${l.who} (${l.slug})` : l.who}: ${v.word}${by ? ` by ${by}` : ''}`;
  return html`<li class="rr-hb-rv" title=${tip}>
    <span class=${`rr-hb-tone ${v.tone}`} role="img" aria-label=${v.word}>${icon(v.icon, 14)}</span>
    ${l.kind === 'team'
      ? html`<span class="rr-pill is-team rr-hb-rv__who">${l.who}</span>${by ? html`${face(by, l.by?.avatarUrl)}` : nothing}`
      : html`${face(l.who, l.by?.avatarUrl)}<span class="rr-hb-rv__who">${l.who}</span>`}
  </li>`;
}

/** Who opened it, each review, CI, the branch, its review in reviewroom. */
function facts(r: InboxRow, s: State) {
  const p = r.pr;
  const lines = reviewLines(p);
  const phase = prPhase(r.review, jobFor(s.tracker, p.url));
  const rr = r.review ?? null;
  return html`<dl class="rr-hb-facts">
    <dt>Author</dt><dd class="rr-hb-rv">${avatar(p.author?.login, p.author?.avatarUrl)}<span class="rr-hb-faint">${ago(p.createdAt)}</span></dd>
    <dt>Reviews</dt>
    <dd>${lines.length ? html`<ul class="rr-hb-rvs">${lines.map(reviewLine)}</ul>` : html`<span class="rr-hb-faint">None asked yet</span>`}</dd>
    <dt>CI</dt><dd>${ciText(p)}</dd>
    <dt>Branch</dt>
    <dd><span class="rr-hb-mono rr-hb-line" title=${`${p.headRef} into ${p.baseRef}`}>${p.headRef}</span><span class="rr-hb-faint">into ${p.baseRef} · ${plural(p.changedFiles, 'file')}</span></dd>
    <dt>reviewroom</dt>
    <dd>${phase
      ? html`<span>${phase.kind === 'ready' ? 'Written, ready to read' : phase.kind === 'writing' ? `Claude is writing round ${phase.round}` : phase.kind === 'stopped' ? `Stopped at round ${phase.round}` : `Round ${phase.round}${rr?.waitingOn ? `, ${WAITING[rr.waitingOn]}` : ''}`}</span>
        ${rr?.newCommits ? html`<span class="rr-hb-tone is-accent" title="Add it again to pick them up">New commits since</span>` : nothing}`
      : html`<span class="rr-hb-faint">Not reviewed here yet</span>`}</dd>
  </dl>`;
}

/** The action that fits: Open review once one runs (while it is written too), Resume while it is stopped, else Review
 *  with walkthrough (or Set up only, from ⋯); GitHub; Stop while Claude writes. */
function actions(r: InboxRow, job: ReviewJob | undefined, a: Actions) {
  const p = r.pr;
  const route = openRoute(r.review, job);
  const lead = route
    ? html`<a class="rr-btn rr-btn--primary rr-hb-grow" href="r/${route}/" target="_blank" rel="noopener" title="Open the review in a new tab">Open review</a>`
    : r.review
      ? html`<button class="rr-btn rr-btn--primary rr-hb-grow" type="button" title="Start its server again and open it" @click=${() => void a.play(r.review!.routeId)}>Resume review</button>`
      : reviewButton(p.url, job, a, 'rr-btn--primary rr-hb-grow', 'Review with walkthrough');
  return html`<div class="rr-hb-snapshot__actions">
    ${lead}
    <a class="rr-btn rr-hb-square" href=${p.url} target="_blank" rel="noopener" title="Open the pull request on GitHub" aria-label="Open on GitHub">${icon('github', 16)}</a>
    ${job?.step === 'generating'
      ? html`<button class="rr-btn rr-btn--ghost" type="button" title="Stop the assistant writing it" @click=${() => void a.stopReview(p.url)}>Stop</button>`
      : !r.review && !jobRunning(job)
        ? html`<ui-menu @action=${(e: CustomEvent<{ value: string }>) => e.detail.value === 'setup' && void a.startReview(p.url, 'setup')}>
            <ui-menu-trigger><button class="rr-icon-btn" type="button" title="More ways to review" aria-label="More ways to review">${icon('dots', 14)}</button></ui-menu-trigger>
            <ui-menu-content class="rr-menu" side="bottom" align="end">
              <ui-menu-item class="rr-menu__item" value="setup">Set up only, for your own agent</ui-menu-item>
            </ui-menu-content>
          </ui-menu>`
        : nothing}
  </div>`;
}

const WIDTH_KEY = 'reviewroom:hub-snapshot';
/** The width the snapshot was dragged to (px), kept per device; null: hub.css's default for the window's width. */
let width = loadLocal<{ px: number | null }>(WIDTH_KEY, { px: null }).px;
/** The body's style: the snapshot's width, once dragged. */
export const snapshotWidth = () => (width ? `--_snapshot: ${width}px` : '');

const bound = new WeakSet<Element>();
/** Make the strip over the snapshot's left edge drag its width, from 260px to half the body; a double-click resets it. */
const bindResize = (el?: Element) => {
  if (!(el instanceof HTMLElement) || bound.has(el)) return;
  bound.add(el);
  const body = () => el.parentElement!;
  const set = (px: number | null) => {
    width = px;
    if (px) body().style.setProperty('--_snapshot', `${px}px`);
    else body().style.removeProperty('--_snapshot');
  };
  let right = 0, max = 0;
  onDrag(el, {
    start: () => {
      const b = body().getBoundingClientRect();
      right = b.right - parseFloat(getComputedStyle(body()).paddingRight) - el.offsetWidth / 2; // the edge, at the gap's middle
      max = b.width / 2;
    },
    move: (_dx, _dy, e) => set(Math.round(Math.min(max, Math.max(260, right - e.clientX)))),
    end: (dx) => dx && saveLocal(WIDTH_KEY, { px: width }),
  });
  el.addEventListener('dblclick', () => {
    set(null);
    saveLocal(WIDTH_KEY, { px: null });
  });
};
/** The snapshot's resize strip: a sibling in the body, laid over the gap before it (hub.css). */
export const snapshotResize = () =>
  html`<div class="rr-hb-snapshot__resize" title="Drag to resize; double-click for the default width" aria-hidden="true" ${ref(bindResize)}></div>`;

/** Focus the snapshot as it opens over the list, so Escape reaches it (lit calls it once per element, before the node is
 *  in the page). Beside the list it leaves focus where it is. */
const focusOnOpen = (el?: Element) =>
  el instanceof HTMLElement && queueMicrotask(() => el.isConnected && getComputedStyle(el).position === 'absolute' && el.focus({ preventScroll: true }));

export function snapshot(r: InboxRow, s: State, a: Actions) {
  const p = r.pr;
  const job = jobFor(s.tracker, p.url);
  const close = () => {
    a.selectPr(null);
    // back to the row it came from, once the overlay is gone
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`.rr-hb-title[data-pr="${CSS.escape(p.url)}"]`)?.focus());
  };
  // keyed: another PR's snapshot is a new element, so it takes focus too
  return keyed(p.url, html`<aside class="rr-hb-snapshot" aria-label="Pull request" tabindex="-1" ${ref(focusOnOpen)}
    @keydown=${(e: KeyboardEvent) => e.key === 'Escape' && !e.defaultPrevented && s.picked && close()}>
    <div class="rr-hb-snapshot__head">
      <span class="rr-hb-mono rr-hb-dim rr-hb-line">${p.repo} #${p.number}</span>
      <button class="rr-icon-btn rr-hb-snapshot__close" type="button" title="Close" aria-label="Close the pull request" @click=${close}>${icon('close', 14)}</button>
    </div>
    <h2 class="rr-hb-snapshot__title">${p.title}${p.isDraft ? html` <span class="rr-pill rr-pill--draft">draft</span>` : nothing}</h2>
    ${actions(r, job, a)}
    ${job && job.step !== 'ready' ? progress(job) : nothing}
    ${facts(r, s)}
    ${description(p.url, s)}
  </aside>`);
}
