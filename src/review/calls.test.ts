import { expect, test } from 'bun:test';
import type { CallNode } from '../kernel/state/model.shared';
import { graft, unprovenText } from './call-stack';

test('why callers may be missing: most uses first, in words; an unknown declaration says so', () => {
  expect(unprovenText({ reasons: [{ code: 'value_refs', count: 2 }, { code: 'untyped_member_calls', count: 25 }, { code: 'new_code', count: 1 }], possible: 4 }))
    .toBe('May have more callers: called on a value of unknown type (an interface?), and 2 more reasons');
  expect(unprovenText({ reasons: [], possible: 0 })).toMatch(/can’t tell which declaration/);
});

test('a further answer grafts onto its node, which then has nothing more to ask', () => {
  const node: CallNode = { id: 'a', name: 'a', kind: 'function', path: 'a.ts', line: 1, link: 'proven', side: { nodes: [] }, more: true };
  graft(node, { nodes: [{ ...node, id: 'b', more: false }], hidden: 2 });
  expect(node).toMatchObject({ more: false, side: { hidden: 2, nodes: [{ id: 'b' }] } });
});
