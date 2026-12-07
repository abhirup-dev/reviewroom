import { afterAll, expect, test } from 'bun:test';
import { installDOM } from '../testing/dom';
import type { ReviewApp } from '../app';

const dom = installDOM();
afterAll(() => dom.restore());
const { messageList } = await import('./messages.ts');

test('a thread lists its messages one after another, with no divider between rounds', () => {
  const at = new Date().toISOString();
  const list = messageList({ state: { round: 2, rounds: [] } } as unknown as ReviewApp, [
    { id: 'm1', author: 'you', round: 1, body: 'Why this?', at },
    { id: 'm2', author: 'agent', round: 1, body: 'Because.', at },
    { id: 'm3', author: 'you', round: 2, body: 'Fair.', at },
  ]);
  expect([...list.children].map((c) => c.className)).toEqual(['rr-msg rr-msg--you', 'rr-msg rr-msg--agent', 'rr-msg rr-msg--you']);
  expect(list.textContent).not.toContain('Round');
});
