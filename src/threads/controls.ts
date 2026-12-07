// Agent round and GitHub review controls.
import { h, icon, copyText, plural, relTime, seg } from '../kernel/dom';
import { feedbackMarkdown, yoursIn } from './feedback.shared';
import type { GitHubAction } from '../kernel/state/schema.shared';
import { currentRound } from '../kernel/state/ops.shared';
import type { ReviewApp } from '../app';
import { noteDialog } from '../kernel/dialog';
import { popMenu, menuItem, menuLabel } from '../kernel/menus';
import { keyLabel } from '../kernel/commands';
import { AGENT } from '../kernel/agent';


/** Finish the current round: the agent gets what was queued (or the approval). False when the backend refused. */
export async function finishRound(app: ReviewApp, kind: 'feedback' | 'approve', note?: string): Promise<boolean> {
  const n = app.state.round;
  if (app.backend.finish) {
    const res = await app.backend.finish(kind, note, n).catch((e) => ({ ok: false, message: String(e) }));
    if (!res.ok) {
      app.toast('Failed: ' + (res.message ?? 'unknown'), 'error');
      return false;
    }
    app.toast(kind === 'approve' ? 'Approved' : `Round ${n} sent`);
  } else {
    await copyText(feedbackMarkdown(app.state, { kind, note, walkthrough: app.walkthrough }));
    app.apply({ op: 'finishRound', kind, note, round: n });
    app.toast('Feedback copied — paste it to your agent');
  }
  return true;
}

/** Your messages this round, waiting to go to the agent with the round (none once it is sent). */
export function queuedReplies(app: ReviewApp) {
  if (app.services.threads.teamMode || currentRound(app.state)?.status !== 'open') return 0;
  const round = app.state.round;
  return app.services.threads.pendingFeedback().reduce((n, t) => n + t.messages.filter((m) => yoursIn(m, round)).length, 0);
}

export const replies = (n: number) => `${n} ${n === 1 ? 'reply' : 'replies'}`;

/** The status bar's word on the round: what is queued for the agent, or that it has the round. */
export function queueStatus(app: ReviewApp): HTMLElement | null {
  if (app.services.threads.teamMode) return null;
  const status = currentRound(app.state)?.status;
  const n = queuedReplies(app);
  if (status === 'sent') return h('span', { class: 'rr-statusbar__item', title: `${AGENT.name} has round ${app.state.round}` }, `Round ${app.state.round} sent · ${AGENT.name} answering`);
  if (!n) return null;
  return h(
    'span',
    { class: 'rr-statusbar__item rr-statusbar__queue', title: `Goes to ${AGENT.name} when you send the round (Send, bottom right, or ${keyLabel('mod+shift+enter')})` },
    h('span', { class: 'rr-statusbar__dot', 'aria-hidden': 'true' }),
    `${replies(n)} queued`,
  );
}

export function sendDialog(app: ReviewApp) {
  const pending = app.services.threads.pendingFeedback();
  const note = h('textarea', { class: 'rr-composer__input', rows: '4', placeholder: 'Overall note for the agent (optional, markdown)' });
  const go = (kind: 'feedback' | 'approve') => () => finishRound(app, kind, note.value.trim() || undefined);
  noteDialog(
    'Finish round',
    `Finish round ${app.state.round}`,
    note,
    (act, close) => [
      [
        h('p', { class: 'rr-muted' }, pending.length ? `${plural(pending.length, 'thread')} with new comments:` : 'No new comments this round.'),
        h('ul', { class: 'rr-send__list' }, ...pending.map((t) => h('li', null, h('span', { class: 'rr-chip rr-chip--static' }, app.anchorLabel(t.anchor)), ' ', plural(t.messages.filter((m) => yoursIn(m, app.state.round)).length, 'comment')))),
        note,
        app.backend.finish ? null : h('p', { class: 'rr-muted rr-small' }, 'Feedback will be copied for you to paste to your agent.'),
      ],
      [h('button', { class: 'rr-btn rr-btn--ghost', onclick: act(go('approve')) }, icon('check', 12), 'Approve'), h('span', { class: 'rr-toolbar__spacer' }), h('button', { class: 'rr-btn rr-btn--ghost', onclick: close }, 'Cancel'), h('button', { class: 'rr-btn rr-btn--primary', onclick: act(go('feedback')) }, icon('send', 12), 'Send feedback')],
    ],
  );
}

// ---------------------------------------------------------------- submit GitHub review
export function submitReviewDialog(app: ReviewApp) {
  const drafts = app.github?.pending?.drafts ?? 0;
  const note = h('textarea', { class: 'rr-composer__input', rows: '4', placeholder: 'Review summary (optional, markdown)' });
  const go = (done: string, action: () => GitHubAction) => async () => (await app.services.github.act(action())) && (app.toast(done), true);
  const submit = (event: Extract<GitHubAction, { action: 'submit' }>['event'], done: string) => go(done, () => ({ action: 'submit', event, body: note.value }));
  noteDialog(
    'Submit review on GitHub',
    'Submit your review on GitHub',
    note,
    (act) => [
      [
        h('p', { class: 'rr-muted' }, drafts ? `${plural(drafts, 'draft comment')} will be posted with it, visible to everyone on the PR.` : 'No draft comments: this posts just the summary and your verdict.'),
        note,
        drafts ? h('button', { class: 'rr-link-btn', title: 'Discard all drafts', onclick: act(go('Drafts discarded', () => ({ action: 'discard' }))) }, 'Discard all drafts') : null,
      ],
      [
        h('button', { class: 'rr-btn rr-btn--ghost', title: 'Request changes', onclick: act(submit('request_changes', 'Review submitted: changes requested')) }, 'Request changes'),
        h('button', { class: 'rr-btn rr-btn--ghost', onclick: act(submit('approve', 'Review submitted: approved')) }, icon('check', 12), 'Approve'),
        h('span', { class: 'rr-toolbar__spacer' }),
        h('button', { class: 'rr-btn rr-btn--primary', title: 'Comment only', onclick: act(submit('comment', 'Review submitted')) }, icon('send', 12), 'Comment'),
      ],
    ],
  );
}

/** GitHub status + the Agent/Team switch: shown only for reviews of a GitHub PR. */
export function githubControls(app: ReviewApp) {
  const g = app.github;
  if (!g || (!g.ok && !g.threads?.length && /not a GitHub/.test(g.error ?? ''))) return [];
  const warn = !!g.error || !!g.stale;
  const btn = h(
    'button',
    { class: 'rr-hbtn' + (warn ? ' is-warn' : ''), 'aria-haspopup': 'menu', title: g.error ? 'GitHub: ' + g.error : g.stale ? 'The PR has new commits on GitHub' : `GitHub threads, as @${g.viewer}` },
    icon('thread', 14),
    h('span', null, g.error ? 'GitHub offline' : g.stale ? 'PR updated' : 'GitHub'),
    icon('chevronDown', 12),
  );
  btn.onclick = () =>
    popMenu(btn, (close) => [
      menuLabel(g.ok ? `Signed in as @${g.viewer} · fetched ${relTime(g.at ?? '')}` : 'GitHub'),
      g.error ? h('div', { class: 'rr-menu__note' }, g.error) : null,
      g.stale ? h('div', { class: 'rr-menu__note' }, `The PR has commits you aren't reviewing yet. Run \`reviewroom pr ${app.meta.number ?? '<n>'}\` again to update; comments still land on the right lines meanwhile.`) : null,
      menuItem('Refresh comments', () => { close(); return app.services.github.refresh().then(() => app.toast('GitHub comments refreshed')); }),
      g.url ? menuItem('Open the PR on GitHub', () => { close(); window.open(g.url, '_blank', 'noopener'); }, { icon: 'popout' }) : null,
    ]);
  return g.ok ? [btn, reviewModeSwitch(app)] : [btn];
}

/** Agent / Team / All: where new comments go and which threads are listed (a GitHub PR's review mode). */
export function reviewModeSwitch(app: ReviewApp) {
  return seg(
    (['agent', 'team', 'all'] as const).map((m) => ({
      label: { agent: 'Agent', team: 'Team', all: 'All' }[m],
      title: {
        agent: 'Agent review: your comments go to the agent, round by round; Threads lists the agent threads',
        team: "Team review: code and PR comments go to GitHub, for colleagues (narrative comments still go to the agent); Threads lists GitHub's threads",
        all: 'All: Threads lists agent and GitHub threads together; code and PR comments can go to either',
      }[m],
      on: app.prefs.reviewMode === m,
      onclick: () => app.setPref('reviewMode', m),
    })),
    { class: 'rr-seg rr-seg--small', 'aria-label': 'Review mode: where new comments go and which threads are listed' },
  );
}

/** The round's one send action, the same wherever it is offered (the desktop's Send pill, the phone's Send button, the
 *  shortcut): what it does in words, how many it carries, whether it can run now. Agent review sends the round, or with
 *  no server to finish it (a static report) copies it; Team review submits the GitHub review. `run(true)` asks first
 *  (a note, Approve instead), `run(false)` sends at once. */
export function sendAction(app: ReviewApp) {
  if (app.services.threads.teamMode) {
    const n = app.github?.pending?.drafts ?? 0;
    return { label: 'Submit review', title: `Submit your review on GitHub with ${plural(n, 'draft comment')}`, icon: 'send' as const, count: n, disabled: false, run: (_ask = true) => submitReviewDialog(app) };
  }
  const n = queuedReplies(app);
  const live = !!app.backend.finish;
  const round = currentRound(app.state);
  return {
    label: live ? 'Send' : 'Export',
    title: live ? `Send ${replies(n)} to ${AGENT.name}: finishes round ${app.state.round}` : `Copy ${replies(n)} as feedback to paste to ${AGENT.name}`,
    icon: live ? ('send' as const) : ('copy' as const),
    count: n,
    disabled: !!round && round.status !== 'open',
    run: (ask = true) => (ask ? sendDialog(app) : finishRound(app, 'feedback')),
  };
}

/** The send action as a button (the phone's Send): its icon, label and count. */
export function feedbackButton(app: ReviewApp): HTMLElement {
  const a = sendAction(app);
  return h(
    'button',
    { class: 'rr-btn rr-btn--primary rr-send-btn', title: a.title, 'aria-label': a.title, 'data-keys': 'mod+shift+enter', disabled: a.disabled, onclick: () => a.run() },
    icon(a.icon, 14),
    h('span', null, a.label),
    a.count ? h('span', { class: 'rr-badge' }, String(a.count)) : null,
  );
}

/** Round navigation and the walkthrough comment picker, in their header order. */
export function threadHeaderControls(app: ReviewApp): (HTMLElement | null)[] {
  return [
    h('button', { class: 'rr-hbtn rr-hbtn--icon' + (app.picking ? ' is-on' : ''), title: 'Pick an element', 'data-keys': 'x', 'aria-label': 'Pick element to comment', onclick: () => app.bus.emit('picker', !app.picking) }, icon('target', 16)),
  ];
}

/** Review rounds: view the narrative as it was at the end of an earlier round. */
export function roundMenu(app: ReviewApp, anchor: HTMLElement) {
  popMenu(anchor, (close) => [
    menuLabel('Review rounds'),
    ...app.state.rounds
      .slice()
      .reverse()
      .map((r) =>
        menuItem(
          `Round ${r.n}`,
          () => {
            close();
            app.bus.emit('round-view', r.n === app.state.round ? 0 : r.n);
          },
          { checked: (app.viewRound || app.state.round) === r.n, hint: r.status === 'open' ? 'current' : r.status },
        ),
      ),
    // with a note, or an approval: the send pill sends the queue as it is
    !app.services.threads.teamMode && currentRound(app.state)?.status === 'open'
      ? menuItem('Finish round…', () => { close(); sendDialog(app); }, { icon: 'send', hint: keyLabel('mod+shift+enter') })
      : null,
  ]);
}

/** Feature events which affect header controls beyond the shell's ordinary repaint events. */
export function subscribeThreadHeader(app: ReviewApp, paint: () => void): () => void {
  const offs = [
    app.bus.on('picker', paint),
    app.bus.on('round-view', () => setTimeout(paint)),
  ];
  return () => offs.forEach((off) => off());
}

/** Agent round status indicators, before the shell connection/save indicators. */
export function roundStatusControls(): HTMLElement[] {
  return [
    h('span', { class: 'rr-pill rr-pill--ok rr-round-status rr-round-status--approved' }, 'Approved'),
  ];
}

/** A review of a GitHub PR (reachable or not): what offers its GitHub controls. */
export function onGitHub(app: ReviewApp) {
  const g = app.github;
  return !!g && !(!g.ok && !g.threads?.length && /not a GitHub/.test(g.error ?? ''));
}
