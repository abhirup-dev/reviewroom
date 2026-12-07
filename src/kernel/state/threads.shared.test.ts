import { expect, test } from 'bun:test';
import type { GitHubComment, Message, ReviewState, Thread } from './model.shared';
import { answered, authorLabel, authorOf, messageAccess, modeSources, shows, threadAccess } from './threads.shared';

const state = { round: 2, rounds: [{ n: 1, status: 'sent', startedAt: '2026-01-01T00:00:00Z' }, { n: 2, status: 'open', startedAt: '2026-01-02T00:00:00Z' }] } as Pick<ReviewState, 'round' | 'rounds'>;
const gh = (o: Partial<GitHubComment> = {}): GitHubComment => ({ kind: 'review', node: 'n', login: 'ana', url: 'https://gh/c', mine: false, canEdit: false, canDelete: false, ...o });
const msg = (o: Partial<Message>): Message => ({ id: 'm', author: 'you', round: 2, body: 'x', at: '2026-01-02T10:00:00Z', ...o });
const thread = (messages: Message[], o: Partial<Thread> = {}): Thread => ({ id: 't', anchor: { kind: 'general' }, status: 'open', createdRound: 1, messages, ...o });

test('a reply since this round began counts alike for the agent and a colleague on GitHub', () => {
  expect(answered(thread([msg({}), msg({ author: 'agent' })]), state)).toBe(true);
  expect(answered(thread([msg({ author: 'agent', round: 1 })]), state)).toBe(false);
  expect(answered(thread([msg({ author: 'github', gh: gh() })]), state)).toBe(true);
  expect(answered(thread([msg({ author: 'github', gh: gh(), at: '2026-01-01T10:00:00Z' })]), state)).toBe(false); // last round's
  expect(answered(thread([msg({ author: 'github', gh: gh({ mine: true }) })]), state)).toBe(false); // your own
});

test('permissions: the agent thread is yours to change; GitHub decides for its own', () => {
  expect(threadAccess(thread([msg({})]))).toEqual({ reply: true, toggle: true });
  const ro = thread([msg({ author: 'github', gh: gh() })], { gh: { node: 'n', url: 'u', canReply: false, canResolve: false } });
  expect(threadAccess(ro)).toEqual({ reply: false, toggle: false });
  const mine = msg({});
  expect(messageAccess(mine, thread([mine]), state)).toMatchObject({ edit: true, delete: true, confirm: 'Delete the whole thread?' });
  expect(messageAccess(msg({ round: 1 }), thread([msg({ round: 1 }), mine]), state)).toMatchObject({ edit: false, delete: false });
  expect(messageAccess(msg({ author: 'github', gh: gh({ canEdit: true, canDelete: true, pending: true }) }), thread([mine]), state)).toMatchObject({ edit: true, confirm: 'Delete this draft?' });
});

test('authors and sources', () => {
  expect(authorLabel(authorOf(msg({ author: 'github', gh: gh() })), 'Claude')).toBe('ana');
  expect(authorLabel(authorOf(msg({ author: 'agent' })), 'Claude')).toBe('Claude');
  expect(authorLabel(authorOf(msg({ author: 'github' })), 'Claude')).toBe('GitHub');
  expect(shows(modeSources('team'), { gh: { node: 'n', url: 'u', canReply: true } })).toBe(true);
  expect(shows(modeSources('team'), {})).toBe(false);
  expect([...modeSources('all')]).toEqual(['agent', 'github']);
});
