// One answer, for an agent thread and a GitHub one alike, to what a thread or message is and what the reader may do
// with it. Views ask these instead of branching on `t.gh`: a GitHub thread is a thread whose permissions GitHub decides
// and whose writes go to GitHub (threads/service.ts routes them), nothing more.
import type { Message, ReviewState, Thread } from './model.shared';
import { currentRound } from './ops.shared';

export type ThreadSource = 'agent' | 'github';
export type ReviewMode = 'agent' | 'team' | 'all';

export const sourceOf = (t: Pick<Thread, 'gh'>): ThreadSource => (t.gh ? 'github' : 'agent');

/** The sources a review mode lists: Agent the agent's threads, Team GitHub's, All both. */
export const modeSources = (mode: ReviewMode): Set<ThreadSource> => new Set(mode === 'all' ? ['agent', 'github'] : [mode === 'team' ? 'github' : 'agent']);

/** Whether a list showing `sources` shows `t`. The PR conversation is GitHub's. */
export const shows = (sources: Set<ThreadSource>, t: Pick<Thread, 'gh'>) => sources.has(sourceOf(t));

/** The reviewer wrote `m` in `round`: what that round sends the agent. */
export const yoursIn = (m: Message, round: number) => m.author === 'you' && !m.gh && !m.sentIndividually && m.round === round;

/** Who wrote a message: the agent, you, or someone on GitHub (you too, when `mine`). */
export interface MessageAuthor {
  kind: 'agent' | 'you' | 'github';
  login?: string;
  avatar?: string;
  /** Written by the reader. */
  mine: boolean;
  /** Where it lives, for a GitHub comment. */
  url?: string;
}
/** Their name: the agent's (passed in: kernel/agent.ts is the browser's), a GitHub login, or You. */
export const authorLabel = (a: MessageAuthor, agentName: string) => (a.kind === 'agent' ? agentName : a.kind === 'github' ? (a.login ?? 'GitHub') : 'You');
export function authorOf(m: Message): MessageAuthor {
  if (m.gh) return { kind: 'github', login: m.gh.login, avatar: m.gh.avatar, mine: m.gh.mine, url: m.gh.url };
  if (m.author === 'github') return { kind: 'github', mine: false }; // a comment GitHub gave no author
  return m.author === 'agent' ? { kind: 'agent', mine: false } : { kind: 'you', mine: true };
}

/** What the reader may do with a thread: reply, and resolve or reopen it. */
export function threadAccess(t: Thread) {
  return {
    reply: !t.gh || t.gh.canReply,
    /** Resolve an open thread, reopen a resolved one. */
    toggle: !t.gh || (t.status === 'open' ? !!t.gh.canResolve : !!t.gh.canUnresolve),
  };
}

/** What the reader may do with one message, and how to ask before deleting it. */
export function messageAccess(m: Message, t: Thread, s: Pick<ReviewState, 'round'>) {
  if (m.gh)
    return {
      edit: m.gh.canEdit,
      delete: m.gh.canDelete,
      editTitle: m.gh.pending ? 'Edit draft' : 'Edit on GitHub',
      // a posted comment can't come back
      confirm: m.gh.pending ? 'Delete this draft?' : 'Delete on GitHub for everyone?',
    };
  const yours = yoursIn(m, s.round);
  return {
    edit: yours,
    delete: yours,
    editTitle: 'Edit comment',
    // unsent this round, so it can go without asking, unless it takes its thread with it
    confirm: t.messages.length === 1 ? 'Delete the whole thread?' : null,
  };
}

/** A reply from someone else since this round began: the agent's this round, or a colleague's on GitHub. */
export function answered(t: Thread, s: Pick<ReviewState, 'round' | 'rounds'>) {
  const last = t.messages.at(-1);
  if (!last) return false;
  if (last.gh) return !last.gh.mine && last.at >= (currentRound(s)?.startedAt ?? '');
  return last.author === 'agent' && last.round === s.round;
}

/** The composer's words for a reply: where it goes. `reviewPending`: the reader has a GitHub review open. */
export function replyWords(t: Thread | undefined, reviewPending: boolean): { placeholder: string; label: string } {
  if (!t?.gh) return { placeholder: 'Reply\u2026', label: 'Reply' };
  if (t.gh.conversation) return { placeholder: 'Comment on the PR on GitHub\u2026', label: 'Comment on GitHub' };
  // GitHub files any reply into the viewer's pending review while one is open
  return t.messages.some((m) => m.gh?.pending) || reviewPending
    ? { placeholder: 'Reply (a draft too, until you submit the review)\u2026', label: 'Add to review' }
    : { placeholder: 'Reply on GitHub\u2026', label: 'Reply on GitHub' };
}
