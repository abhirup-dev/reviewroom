// The PR drawer (mockup view 2): the side panel for one inbox row, enough to decide whether to review it (who asked,
// what tracks it, the branch, checks and approvals, its description), then the Review job's progress (stage and drafts so far)
// and the hand-off to the review. Escape closes it and focus goes back to the row's title.
import { html, nothing } from 'lit-html';
import { unsafeHTML } from 'lit-html/directives/unsafe-html.js';
import { icon } from '../../../kernel/dom';
import type { Actions } from '../app';
import type { State } from '../store';
import { jobSteps } from '../inbox.model';
import type { InboxRow, ReviewJob } from '../../tracker.shared';
import { ago, approvalsText, avatar, banner, checksText, plural, reviewState, trackingChip } from './bits';


function progress(job: ReviewJob) {
  return html`<section class="rr-hb-box">
    <h3 class="rr-hb-box__title">Starting the review <span class="rr-hb-dim">· ${ago(job.startedAt)}</span></h3>
    <ol class="rr-hb-steps">
      ${jobSteps(job).map(
        (x) => html`<li class=${`is-${x.state}`}>
          <span class="rr-hb-steps__mark" aria-hidden="true">${x.state === 'done' ? icon('check', 10) : x.state === 'failed' ? icon('close', 10) : nothing}</span>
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
        : html`<div class="rr-hb-md">${unsafeHTML(d.html)}</div>`}
  </section>`;
}

/** Who opened it, who is asked, what tracks it, the branch, checks, its review. */
function facts(r: InboxRow) {
  const p = r.pr;
  const asked = [...p.requested.teams.map((t) => html`<span class="rr-hb-chip is-team" title=${t.name}>@${t.slug}</span>`), ...p.requested.users.map((u) => html`<span class="rr-hb-chip">@${u}</span>`)];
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
      <dt>Checks</dt><dd>${checksText(p)} <span class="rr-hb-dim">·</span> ${approvalsText(p)}${p.isDraft ? html` <span class="rr-hb-chip">draft</span>` : nothing}</dd>
      ${r.review ? html`<dt>reviewroom</dt><dd>${reviewState(r.review)}</dd>` : nothing}
    </dl>`;
}

/** Review (or Retry), or Open review once there is one; Open on GitHub; Stop while generating. */
function actions(r: InboxRow, job: ReviewJob | undefined, a: Actions) {
  const p = r.pr;
  const running = !!job && job.step !== 'ready' && job.step !== 'failed';
  const routeId = r.review?.routeId ?? job?.routeId ?? null;
  const openable = !!routeId && (!!r.review || job?.step === 'generating' || job?.step === 'ready');
  return html`<div class="rr-hb-drawer__actions">
      ${openable
        ? html`<a class="rr-btn rr-btn--primary" href="r/${routeId}/" target="_blank" rel="noopener" title="Open the review in reviewroom; it may still be writing">${running ? 'Open review now' : 'Open review'}</a>`
        : html`<button class="rr-btn rr-btn--primary" type="button" ?disabled=${running} title="Set up a review of this PR; the built-in assistant writes its walkthrough and report"
            @click=${() => void a.startReview(p.url, 'walkthrough')}>${icon('play', 12)}${job?.step === 'failed' ? 'Retry' : 'Review'}</button>`}
      <a class="rr-btn" href=${p.url} target="_blank" rel="noopener">${icon('github', 14)}Open on GitHub</a>
      ${job?.step === 'generating'
        ? html`<button class="rr-btn rr-btn--ghost" type="button" title="Stop the assistant; the review keeps running with what it wrote" @click=${() => void a.stopReview(p.url)}>Stop</button>`
        : nothing}
    </div>
    ${running ? html`<p class="rr-hb-dim rr-hb-drawer__note">You can open it while the walkthrough is being written; Active reviews lists it as generating.</p>` : nothing}`;
}

export function drawer(r: InboxRow, s: State, a: Actions) {
  const p = r.pr;
  const job = s.tracker?.jobs.findLast((j) => j.url === p.url);
  const close = () => {
    a.openDrawer(null);
    // back to the row it came from, once the drawer is gone
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`.rr-hb-title[data-pr="${CSS.escape(p.url)}"]`)?.focus());
  };
  return html`<aside class="rr-hb-drawer" aria-label="Pull request details" tabindex="-1"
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
  </aside>`;
}
