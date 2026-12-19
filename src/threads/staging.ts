import type { ReviewApp } from '../app';
import { AGENT } from '../kernel/agent';
import { agentMark, copyText, h, icon, plural, seg } from '../kernel/dom';
import { trackKeyboard } from '../kernel/keyboard';
import { modalFrame } from '../kernel/dialog';
import type { Thread } from '../kernel/state/model.shared';
import { currentRound } from '../kernel/state/ops.shared';
import type { GitHubAction } from '../kernel/state/schema.shared';
import { feedbackMarkdown, yoursIn } from './feedback.shared';
import type { SendQueue } from './host';
import { messageList } from './messages';
import { composer } from './view';

export const queueName = (to: SendQueue) => to === 'github' ? 'GitHub' : AGENT.name;
export const queueMark = (to: SendQueue, size: number) => to === 'github' ? icon('github', size) : agentMark(size);
export const otherQueue = (to: SendQueue): SendQueue => to === 'github' ? 'agent' : 'github';

/** Use the same pending messages to render the list, count the preview, and verify what can be submitted. */
export function stagedThreads(app: ReviewApp, to: SendQueue): Thread[] {
  if (to === 'agent' && currentRound(app.state)?.status !== 'open') return [];
  const threads = to === 'github' ? app.github?.threads ?? [] : app.services.threads.pendingFeedback();
  return threads.flatMap(t => {
    const messages = t.messages.filter(m => to === 'github' ? m.gh?.pending : yoursIn(m, app.state.round));
    return messages.length ? [{ ...t, messages }] : [];
  });
}

const countMessages = (threads: Thread[]) => threads.reduce((count, t) => count + t.messages.length, 0);
export const queueCount = (app: ReviewApp, to: SendQueue) =>
  to === 'github' ? app.github?.pending?.drafts ?? 0 : countMessages(stagedThreads(app, to));

/** Finish the current round, or copy it when running without a live backend. */
export async function finishRound(app: ReviewApp, kind: 'feedback' | 'approve', note?: string): Promise<boolean> {
  const n = app.state.round;
  if (currentRound(app.state)?.status !== 'open') return false;
  if (app.backend.finish) {
    const result = await app.backend.finish(kind, note, n).catch(error => ({ ok: false, message: String(error) }));
    if (!result.ok) {
      app.toast('Failed: ' + (result.message ?? 'unknown'), 'error');
      return false;
    }
    app.toast(kind === 'approve' ? 'Approved' : `Round ${n} sent`);
  } else {
    await copyText(feedbackMarkdown(app.state, { kind, note, walkthrough: app.walkthrough }));
    app.apply({ op: 'finishRound', kind, note, round: n });
    app.toast(`Feedback copied for ${AGENT.name}`);
  }
  return true;
}

type Verdict = Extract<GitHubAction, { action: 'submit' }>['event'];
const verdicts: Record<Verdict, string> = { comment: 'Comment', approve: 'Approve', request_changes: 'Request changes' };
const pendingSubmissions = new WeakSet<ReviewApp>();

function githubDrafts(app: ReviewApp) {
  return JSON.stringify([app.github?.pending?.id ?? null, stagedThreads(app, 'github').flatMap(t =>
    t.messages.map(m => JSON.stringify([t.id, t.anchor, m.id, m.body]))).sort()]);
}

async function submitGitHub(app: ReviewApp, event: Verdict, body: string) {
  const seen = githubDrafts(app);
  await app.services.github.refresh();
  if (!app.github?.ok || app.github.error) {
    app.toast('GitHub drafts could not be verified', 'error');
    return false;
  }
  if (seen !== githubDrafts(app) || countMessages(stagedThreads(app, 'github')) !== queueCount(app, 'github')) {
    app.toast('GitHub drafts changed. Review the queue and submit again.');
    return false;
  }
  const ok = await app.services.github.act({ action: 'submit', event, body });
  if (ok) app.toast('Review submitted to GitHub');
  return ok;
}

export const summaryTitle = (to: SendQueue) => to === 'github' ? 'Review summary' : 'Round summary';

/** The summary fills the reading pane. Its editor is the same Markdown composer used for replies. */
export function queueSummary(app: ReviewApp, to: SendQueue, onSent: () => void) {
  const github = to === 'github';
  const live = !!app.backend.finish;
  const round = app.state.round;
  let verdict: Verdict = 'comment';
  const info = h('p', { class: 'rr-muted rr-small' });
  const el = h('section', { class: 'rr-queue-summary', 'aria-label': summaryTitle(to) },
    h('header', { class: 'rr-queue-summary__head' },
      h('h2', null, summaryTitle(to)),
      info,
    ),
  );
  const editor = composer(app, {
    placeholder: github ? 'Add context for reviewers…' : `Add context for ${AGENT.name}…`,
    ariaLabel: github ? 'Review summary (optional)' : 'Round note (optional)',
    draftKey: `reviewroom:draft:${app.meta.routeId}:summary:${github ? 'github' : round}`,
    explicitSubmit: true,
    allowEmpty: true,
    buttons: [{ label: 'Submit', onSubmit: async body => {
      if (pendingSubmissions.has(app)) return false;
      if (!github && app.state.round !== round) return false;
      if (!body && !queueCount(app, to) && (!github || verdict !== 'approve')) {
        app.toast(github ? 'Add a review summary before submitting.' : 'Add a note before sending.');
        return false;
      }
      pendingSubmissions.add(app);
      refresh();
      try {
        const ok = github ? await submitGitHub(app, verdict, body) : await finishRound(app, 'feedback', body || undefined);
        if (ok) queueMicrotask(onSent);
        return ok;
      } catch (error) {
        app.toast(String(error), 'error');
        return false;
      } finally {
        pendingSubmissions.delete(app);
        app.bus.emit('state', app.state);
      }
    } }],
  });
  const toolbar = editor.el.querySelector('.rr-composer__bar')!;
  const input = editor.el.querySelector<HTMLDivElement>('.rr-composer__input')!;
  const foot = editor.el.querySelector('.rr-composer__foot')!;
  const send = foot.querySelector<HTMLButtonElement>('button')!;
  toolbar.prepend(h('span', { class: 'rr-queue-summary__label' }, github ? 'Summary' : 'Note', ' ', h('span', { class: 'rr-muted' }, '(optional)')));
  editor.el.prepend(h('div', { class: 'rr-queue-summary__writer' }, toolbar, input));
  if (!github && live) send.classList.add('rr-btn--agent');
  const choices = (Object.keys(verdicts) as Verdict[]).map(value => ({
    label: verdicts[value], on: value === verdict,
    onclick: () => { verdict = value; refresh(); },
  }));
  const switcher = seg(choices, { class: 'rr-seg rr-seg--small', 'aria-label': 'Review verdict' });
  if (github) foot.prepend(switcher);
  el.append(editor.el);

  function refresh() {
    const threads = stagedThreads(app, to);
    const n = countMessages(threads);
    const busy = pendingSubmissions.has(app);
    const unverifiable = github && (!app.github?.ok || n !== queueCount(app, to));
    const files = new Set(threads.flatMap(t => t.anchor.kind === 'code' ? [t.anchor.path] : []));
    info.textContent = github
      ? `${plural(n, 'draft comment')}${files.size ? ` across ${plural(files.size, 'file')}` : ''} · Visible to everyone on the PR`
      : `${plural(n, 'queued comment')} · ${live ? `Sends round ${round} to ${AGENT.name} with thread context` : `Copies round ${round} with thread context`}`;
    if (unverifiable) info.textContent = 'Some GitHub drafts could not be loaded. Refresh comments before submitting.';
    const comments = n ? ` ${plural(n, 'comment')}` : '';
    const label = github
      ? verdict === 'comment' ? n ? `Post${comments} to GitHub` : 'Post review to GitHub'
        : verdicts[verdict] + (n ? ` with${comments}` : '')
      : `${live ? 'Send' : 'Copy'}${comments}${live ? ' to ' : ' for '}${AGENT.name}`;
    send.replaceChildren(github || live ? queueMark(to, 14) : icon('copy', 14), busy ? 'Submitting…' : label);
    send.disabled = busy || unverifiable || (!github && currentRound(app.state)?.status !== 'open');
    input.inert = busy;
    for (const [index, button] of [...switcher.querySelectorAll('button')].entries()) {
      const picked = Object.keys(verdicts)[index] === verdict;
      button.classList.toggle('is-on', picked);
      button.setAttribute('aria-pressed', String(picked));
      button.disabled = busy;
    }
  }
  refresh();
  return { el, refresh, round: github ? undefined : round, dispose: editor.dispose };
}

/** The phone has no Threads window. Use the same summary and queue messages in its modal frame. */
export function openQueueSheet(app: ReviewApp, initial: SendQueue) {
  let to = initial;
  const tabs = h('div', { class: 'rr-seg rr-seg--small', role: 'group', 'aria-label': 'Send destination' });
  const list = h('div', { class: 'rr-queue-sheet__list' });
  const box = modalFrame({ title: 'Threads', class: 'rr-queue-sheet', body: [tabs, list] });
  const summaries = new Map<SendQueue, ReturnType<typeof queueSummary>>();
  const sent = (destination: SendQueue) => {
    if (!box.open || to !== destination) return;
    const next = otherQueue(destination);
    if (queueCount(app, next)) select(next, true);
    else box.close();
  };
  function select(destination: SendQueue, focus = false) {
    to = destination;
    let summary = summaries.get(to);
    if (!summary || (summary.round !== undefined && summary.round !== app.state.round)) {
      summary?.dispose();
      summary?.el.remove();
      summary = queueSummary(app, to, () => sent(destination));
      summaries.set(to, summary);
    }
    if (list.nextElementSibling !== summary.el) list.after(summary.el);
    paint();
    if (focus) tabs.querySelector<HTMLButtonElement>('.is-on')?.focus();
  }
  function paint() {
    tabs.replaceChildren(...(['agent', 'github'] as const)
      .filter(destination => destination === to || queueCount(app, destination))
      .map(destination => h('button', {
        class: destination === to ? 'is-on' : '',
        'aria-pressed': String(destination === to),
        onclick: () => select(destination, true),
      }, queueMark(destination, 14), `${queueName(destination)} ${queueCount(app, destination)}`)));
    list.replaceChildren(...stagedThreads(app, to).map(t => h('section', null,
      h('span', { class: 'rr-chip rr-chip--static' }, app.anchorLabel(t.anchor)),
      messageList(app, t.messages),
    )));
    for (const [destination, summary] of summaries) {
      summary.el.hidden = destination !== to;
      if (destination === to) summary.refresh();
    }
  }
  const off = app.bus.on('state', paint);
  // A shorter viewport can leave the actions below the editor. Scroll the preview, never cover the note.
  const stopKeyboard = trackKeyboard(() => {
    if (box.open && box.querySelector('.rr-composer__input:focus-within')) {
      summaries.get(to)?.el.querySelector('.rr-composer__foot')?.scrollIntoView({ block: 'nearest' });
    }
  });
  let close: (() => void) | undefined = () => { if (box.open) box.close(); };
  app.onDispose(() => close?.());
  box.addEventListener('close', () => {
    stopKeyboard();
    off();
    close = undefined;
    for (const summary of summaries.values()) summary.dispose();
  }, { once: true });
  select(to);
  box.showModal();
}
