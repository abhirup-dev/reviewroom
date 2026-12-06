// The PR drawer: the side panel for one inbox row, enough to decide whether to review it (who asked,
// what tracks it, the branch, checks and approvals, its description), then the Review job's progress (stage and drafts so far)
// and the hand-off to the review. It takes focus as it opens; Escape closes it and focus goes back to the row's title.
import { html, nothing } from 'lit-html';
import { keyed } from 'lit-html/directives/keyed.js';
import { ref } from 'lit-html/directives/ref.js';
import { unsafeHTML } from 'lit-html/directives/unsafe-html.js';
import { icon, plural } from '../../kernel/dom';
import type { Actions } from '../app';
import type { State } from '../store';
import { jobSteps, openRoute } from '../inbox.model';
import { jobFor, jobRunning, type InboxRow, type ReviewJob } from '../tracker.shared';
import { ago, approvalsText, avatar, banner, checksText, reviewButton, reviewState, trackingChip } from './bits';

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
    ${!d
      ? html`<p class="rr-hb-dim">Loading the description…</p>`
      : 'error' in d
        ? html`<p class="rr-hb-dim">Could not load the description: ${d.error}</p>`
        : html`<div class="rr-prose">${unsafeHTML(d.html)}</div>`}
  </section>`;
}

/** Focus the drawer as it opens, so Escape reaches it (one function: lit calls it once per element, before the node is in
 *  the page). */
const focusOnOpen = (el?: Element) => el instanceof HTMLElement && queueMicrotask(() => el.isConnected && el.focus({ preventScroll: true }));

/** Who opened it, who is asked, what tracks it, the branch, checks, its review. */
function facts(r: InboxRow) {
  const p = r.pr;
  const asked = [...p.requested.teams.map((t) => html`<span class="rr-pill is-team" title=${t.name}>@${t.slug}</span>`), ...p.requested.users.map((u) => html`<span class="rr-pill">@${u}</span>`)];
  const team = r.tracking.find((w) => w.kind === 'team');
  return html`<dl class="rr-hb-facts">
      <dt>Author</dt><dd>${avatar(p.author?.login, p.author?.avatarUrl)} <span class="rr-hb-dim">· opened ${ago(p.createdAt)}</span></dd>
      <dt>Review asked of</dt><dd>${asked.length ? asked : html`<span class="rr-hb-dim">nobody right now</span>`}</dd>
      <dt>Tracking</dt>
      <dd>
        ${r.tracking.length ? r.tracking.map(trackingChip) : html`<span class="rr-hb-dim">its repository (you track it)</span>`}
        ${team?.kind === 'team' && !r.tracking.some((w) => w.kind === 'me') ? html`<div class="rr-hb-dim">You’re in <b>${team.name}</b>; review is asked of the team.</div>` : nothing}
      </dd>
      <dt>Branch</dt><dd class="rr-hb-mono">${p.headRef} → ${p.baseRef}</dd>
      <dt>Checks</dt><dd>${checksText(p)} <span class="rr-hb-dim">·</span> ${approvalsText(p)}${p.isDraft ? html` <span class="rr-pill rr-pill--draft">draft</span>` : nothing}</dd>
      ${r.review ? html`<dt>reviewroom</dt><dd>${reviewState(r.review)}</dd>` : nothing}
    </dl>`;
}

/** Review (or Retry); Open review once one runs, Play while it is stopped; Open on GitHub; Stop while generating. */
function actions(r: InboxRow, job: ReviewJob | undefined, a: Actions) {
  const p = r.pr;
  const running = jobRunning(job);
  const route = openRoute(r.review, job);
  return html`<div class="rr-hb-drawer__actions">
      ${route
        ? html`<a class="rr-btn rr-btn--primary" href="r/${route}/" target="_blank" rel="noopener" title="Open the review in reviewroom; it may still be writing">${running ? 'Open review now' : 'Open review'}</a>`
        : r.review
          ? html`<button class="rr-btn rr-btn--primary" type="button" title="Its review is stopped: start it and open it" @click=${() => void a.play(r.review!.routeId)}>${icon('play', 12)}Play</button>`
          : reviewButton(p.url, job, a)}
      <a class="rr-btn" href=${p.url} target="_blank" rel="noopener">${icon('github', 14)}Open on GitHub</a>
      ${job?.step === 'generating'
        ? html`<button class="rr-btn rr-btn--ghost" type="button" title="Stop the assistant; the review keeps running with what it wrote" @click=${() => void a.stopReview(p.url)}>Stop</button>`
        : nothing}
    </div>
    ${running ? html`<p class="rr-hb-dim">You can open it while the walkthrough is being written; Active reviews lists it as generating.</p>` : nothing}`;
}

export function drawer(r: InboxRow, s: State, a: Actions) {
  const p = r.pr;
  const job = jobFor(s.tracker, p.url);
  const close = () => {
    a.openDrawer(null);
    // back to the row it came from, once the drawer is gone
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`.rr-hb-title[data-pr="${CSS.escape(p.url)}"]`)?.focus());
  };
  // keyed: another PR's drawer is a new element, so it takes focus too
  return keyed(p.url, html`<aside class="rr-hb-drawer" aria-label="Pull request details" tabindex="-1" ${ref(focusOnOpen)}
    @keydown=${(e: KeyboardEvent) => e.key === 'Escape' && !e.defaultPrevented && close()}>
    <div class="rr-hb-drawer__head">
      <span class="rr-hb-mono rr-hb-dim">${p.repo} #${p.number}</span>
      <button class="rr-icon-btn" type="button" title="Close the details (Esc)" aria-label="Close the details" @click=${close}>${icon('close', 14)}</button>
    </div>
    <h2 class="rr-hb-drawer__title">${p.title}</h2>
    ${facts(r)}
    ${job ? progress(job) : nothing}
    ${actions(r, job, a)}
    ${description(p.url, s)}
  </aside>`);
}
