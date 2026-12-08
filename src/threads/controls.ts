// Agent round and GitHub review controls.
import { agentMark, h, icon, copyText, plural, relTime, seg } from '../kernel/dom';
import { feedbackMarkdown, yoursIn } from './feedback.shared';
import type { GitHubAction } from '../kernel/state/schema.shared';
import { currentRound } from '../kernel/state/ops.shared';
import type { ReviewApp } from '../app';
import { noteDialog } from '../kernel/dialog';
import { popMenu, menuItem, menuLabel } from '../kernel/menus';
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
  if (currentRound(app.state)?.status !== 'open') return 0;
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
    { class: 'rr-statusbar__item rr-statusbar__queue', title: `Goes to ${AGENT.name} when you send the round` },
    h('span', { class: 'rr-statusbar__dot', 'aria-hidden': 'true' }),
    `${replies(n)} queued`,
  );
}

export function sendDialog(app: ReviewApp) {
  const pending = app.services.threads.pendingFeedback();
  const action = agentSendAction(app);
  const recipient = app.backend.finish ? `Only ${AGENT.name} receives these comments. Sending closes round ${app.state.round}.` : `Copy round ${app.state.round} to paste to ${AGENT.name}.`;
  const note = h('textarea', { class: 'rr-composer__input', rows: '4', placeholder: `Overall note for ${AGENT.name} (optional, markdown)` });
  const go = (kind: 'feedback' | 'approve') => () => finishRound(app, kind, note.value.trim() || undefined);
  noteDialog(
    action.label,
    action.label,
    note,
    (act, close) => [
      [
        h('p', { class: 'rr-muted' }, recipient),
        h('p', { class: 'rr-muted rr-small' }, pending.length ? `${plural(action.count, 'new comment')} in ${plural(pending.length, 'thread')}.` : 'No new comments this round.'),
        h('ul', { class: 'rr-send__list' }, ...pending.map((t) => h('li', null, h('span', { class: 'rr-chip rr-chip--static' }, app.anchorLabel(t.anchor)), ' ', plural(t.messages.filter((m) => yoursIn(m, app.state.round)).length, 'comment')))),
        note,
      ],
      [
        h('button', { class: 'rr-btn rr-btn--ghost', title: app.backend.finish ? `Approve in reviewroom and send the verdict to ${AGENT.name}` : `Approve in reviewroom and copy the verdict for ${AGENT.name}`, onclick: act(go('approve')) }, icon('check', 12), 'Approve'),
        h('span', { class: 'rr-toolbar__spacer' }),
        h('button', { class: 'rr-btn rr-btn--ghost', onclick: close }, 'Cancel'),
        h('button', { class: 'rr-btn rr-btn--primary', title: action.title, onclick: act(go('feedback')) }, action.mark(14), action.label),
      ],
    ],
  ).classList.add('rr-send-dialog');
}

// ---------------------------------------------------------------- submit GitHub review
export function submitReviewDialog(app: ReviewApp) {
  const drafts = app.github?.pending?.drafts ?? 0;
  const note = h('textarea', { class: 'rr-composer__input', rows: '4', placeholder: 'Review summary (optional, markdown)' });
  const go = (done: string, action: () => GitHubAction) => async () => (await app.services.github.act(action())) && (app.toast(done), true);
  const submit = (event: Extract<GitHubAction, { action: 'submit' }>['event'], done: string) => go(done, () => ({ action: 'submit', event, body: note.value }));
  noteDialog(
    'Submit to GitHub',
    'Submit to GitHub',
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
  ).classList.add('rr-send-dialog');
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

export type SendAction = {
  label: string;
  title: string;
  mark: (size: number) => HTMLElement | SVGElement;
  count: number;
  github: boolean;
  disabled: boolean;
  run: (ask?: boolean) => Promise<void> | void;
};

const sending = new WeakSet<ReviewApp>();

function agentSendAction(app: ReviewApp): SendAction {
  const n = queuedReplies(app);
  const live = !!app.backend.finish;
  const label = live ? `Send to ${AGENT.name}` : `Copy for ${AGENT.name}`;
  const round = currentRound(app.state);
  return {
    label,
    title: live ? `${label} · ${plural(n, 'comment')} · closes round ${app.state.round}` : `${label} · ${plural(n, 'comment')} · copies feedback to your clipboard`,
    mark: live ? agentMark : (size: number) => icon('copy', size),
    count: n,
    github: false,
    disabled: !!round && round.status !== 'open',
    run: async (ask = true) => {
      if (ask) return sendDialog(app);
      if (sending.has(app) || currentRound(app.state)?.status !== 'open') return;
      sending.add(app);
      try {
        await finishRound(app, 'feedback');
      } finally {
        sending.delete(app);
      }
    },
  };
}

function githubSendAction(app: ReviewApp): SendAction {
  const count = app.github?.pending?.drafts ?? 0;
  return {
    label: 'Submit to GitHub',
    title: `Submit to GitHub · ${plural(count, 'draft comment')} · visible to everyone on the PR`,
    mark: (size) => icon('github', size),
    count,
    github: true,
    disabled: false,
    run: () => submitReviewDialog(app),
  };
}

/** Each destination keeps its own queue, including when the reviewer changes review mode. */
export function pendingSendActions(app: ReviewApp): SendAction[] {
  const actions = [agentSendAction(app)];
  if (app.github?.ok) actions.push(githubSendAction(app));
  return actions.filter((action) => action.count > 0);
}

/** A single pending destination takes precedence. Where only one action can be offered, mode breaks a tie. */
export function sendAction(app: ReviewApp, pending = pendingSendActions(app)): SendAction {
  const team = app.services.threads.teamMode;
  return pending.find((action) => action.github === team) ?? pending[0] ?? (team ? githubSendAction(app) : agentSendAction(app));
}

/** Both queues in one pill. Only the destination icons are actions. */
export function sendDestinations(actions: SendAction[], size: number, run: (action: SendAction) => void): HTMLElement {
  const choice = (action: SendAction) => h('button', {
    class: 'rr-icon-btn rr-send-choice',
    title: action.title,
    'aria-label': action.title,
    'data-send-destination': action.github ? 'github' : 'agent',
    onclick: () => run(action),
  }, action.mark(size));
  return h('div', { class: 'rr-send-destinations', role: 'group', 'aria-label': 'Send comments' },
    h('span', { class: 'rr-send-destinations__label' }, 'Send'),
    choice(actions[0]),
    h('span', { class: 'rr-send-destinations__slash', 'aria-hidden': 'true' }, '/'),
    choice(actions[1]),
  );
}

/** The send action as a button (the phone's Send): its icon, label and count. */
export function feedbackButton(app: ReviewApp, size = 14): HTMLElement {
  const pending = pendingSendActions(app);
  if (pending.length === 2) return sendDestinations(pending, size, (action) => { void action.run(false); });
  const a = sendAction(app, pending);
  return h(
    'button',
    { class: 'rr-btn rr-btn--primary rr-send-btn' + (a.github ? ' is-github' : ''), title: a.title, 'aria-label': a.title, disabled: a.disabled, onclick: () => a.run() },
    a.mark(size),
    h('span', null, a.label),
    a.count ? h('span', { class: 'rr-badge' }, String(a.count)) : null,
  );
}

/** Round navigation and the walkthrough comment picker, in their header order. */
export function threadHeaderControls(app: ReviewApp): (HTMLElement | null)[] {
  return [
    h('button', { class: 'rr-hbtn rr-hbtn--icon' + (app.picking ? ' is-on' : ''), title: 'Pick an element', 'aria-label': 'Pick element to comment', onclick: () => app.bus.emit('picker', !app.picking) }, icon('target', 16)),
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
      ? menuItem(`${agentSendAction(app).label}…`, () => { close(); sendDialog(app); }, { icon: 'send' })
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
