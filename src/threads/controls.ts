// Agent round and GitHub review controls.
import { agentMark, h, icon, plural, relTime, seg } from '../kernel/dom';
import { currentRound } from '../kernel/state/ops.shared';
import type { ReviewApp } from '../app';
import { noteDialog } from '../kernel/dialog';
import { popMenu, menuItem, menuLabel } from '../kernel/menus';
import { AGENT } from '../kernel/agent';
import { threadsHost, type SendQueue } from './host';
import { finishRound, openQueueSheet, queueCount } from './staging';


function openQueue(app: ReviewApp, to: SendQueue) {
  const host = threadsHost(app);
  if (host) host.list(to);
  else openQueueSheet(app, to);
}

export const replies = (n: number) => `${n} ${n === 1 ? 'reply' : 'replies'}`;

/** The status bar's word on the round: what is queued for the agent, or that it has the round. */
export function queueStatus(app: ReviewApp): HTMLElement | null {
  if (app.services.threads.teamMode) return null;
  const status = currentRound(app.state)?.status;
  const n = queueCount(app, 'agent');
  if (status === 'sent') return h('span', { class: 'rr-statusbar__item', title: `${AGENT.name} has round ${app.state.round}` }, `Round ${app.state.round} sent · ${AGENT.name} answering`);
  if (!n) return null;
  return h(
    'span',
    { class: 'rr-statusbar__item rr-statusbar__queue', title: `Goes to ${AGENT.name} when you send the round` },
    h('span', { class: 'rr-statusbar__dot', 'aria-hidden': 'true' }),
    `${replies(n)} queued`,
  );
}

function approveRound(app: ReviewApp) {
  const label = 'Approve round';
  const note = h('textarea', { class: 'rr-composer__input', rows: '4', placeholder: 'Approval note (optional)' });
  noteDialog(label, label, note, (act, close) => [
    [h('p', { class: 'rr-muted' }, `Only the approval and its note go to ${AGENT.name}.`), note],
    [
      h('span', { class: 'rr-toolbar__spacer' }),
      h('button', { class: 'rr-btn rr-btn--ghost', onclick: close }, 'Cancel'),
      h('button', { class: 'rr-btn rr-btn--primary', onclick: act(() => finishRound(app, 'approve', note.value.trim() || undefined)) }, 'Approve round'),
    ],
  ]);
}

function discardReview(app: ReviewApp) {
  const cancel = h('button', { class: 'rr-btn rr-btn--ghost', onclick: () => box.close() }, 'Cancel');
  const box = noteDialog('Discard GitHub drafts', 'Discard GitHub drafts', cancel, act => [
    [h('p', null, `Discard ${plural(queueCount(app, 'github'), 'draft comment')} from this GitHub review?`)],
    [
      h('span', { class: 'rr-toolbar__spacer' }),
      cancel,
      h('button', { class: 'rr-btn rr-btn--primary', onclick: act(() => app.services.github.act({ action: 'discard' })) }, 'Discard drafts'),
    ],
  ]);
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
      g.pending ? menuItem('Discard drafts…', () => { close(); discardReview(app); }) : null,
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
  run: () => void;
};

function agentSendAction(app: ReviewApp): SendAction {
  const n = queueCount(app, 'agent');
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
    run: () => openQueue(app, 'agent'),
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
    run: () => openQueue(app, 'github'),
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
  if (pending.length === 2) return sendDestinations(pending, size, (action) => { action.run(); });
  const a = sendAction(app, pending);
  return h(
    'button',
    { class: 'rr-btn rr-btn--primary rr-send-btn' + (a.github ? ' is-github' : ''), title: a.title, 'aria-label': a.title, disabled: a.disabled, onclick: () => a.run() },
    a.mark(size),
    h('span', null, a.label),
    a.count ? h('span', { class: 'rr-badge' }, String(a.count)) : null,
  );
}

/** The report element picker in the desktop header. */
export function threadHeaderControls(app: ReviewApp): (HTMLElement | null)[] {
  return [
    h(
      'button',
      { class: 'rr-hbtn rr-header__tool' + (app.picking ? ' is-on' : ''), title: 'Comment on an element', 'aria-label': 'Comment on an element', 'aria-pressed': String(app.picking), onclick: () => app.bus.emit('picker', !app.picking) },
      icon('target', 16),
      h('span', { class: 'rr-header__tool-label' }, 'Comment on…'),
    ),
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
    !app.services.threads.teamMode && currentRound(app.state)?.status === 'open'
      ? menuItem(`${agentSendAction(app).label}…`, () => { close(); openQueue(app, 'agent'); }, { icon: 'send' })
      : null,
    !app.services.threads.teamMode && currentRound(app.state)?.status === 'open'
      ? menuItem('Approve round…', () => { close(); approveRound(app); }, { icon: 'check' })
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
