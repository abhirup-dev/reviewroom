import { expect, test } from 'bun:test';
import { parseRef } from '../kernel/refs/refs.shared';
import { AskContext, askRef, contextPrompt, excerptLines, MAX_EXCERPT } from './context.shared';

const all = { key: 'all', base: 'base-sha', head: 'head-sha' };
const commit = { key: 'abc123', base: 'abc123^', head: 'abc123' };
const code = (rev: 'base' | 'head') => ({ kind: 'code' as const, path: 'src/a b.ts', rev, start: 3, end: 5 });

test('a selection pins the displayed revision in both the whole change and one commit', () => {
  expect(parseRef(askRef(code('head'), all))).toEqual({ type: 'code', path: 'src/a b.ts', rev: 'head-sha', start: 3, end: 5 });
  expect(parseRef(askRef(code('base'), all))).toMatchObject({ rev: 'base-sha' });
  expect(parseRef(askRef(code('head'), commit))).toMatchObject({ rev: 'abc123' });
  expect(parseRef(askRef(code('base'), commit))).toMatchObject({ rev: 'abc123^' });
});

test('a walkthrough block links its element, whatever text was selected in it', () => {
  const ref = askRef({ kind: 'doc', target: 'flow', path: 'p:nth-of-type(2)', quote: { exact: 'x' } }, all);
  expect(parseRef(ref)).toEqual({ type: 'doc', id: 'flow', path: 'p:nth-of-type(2)' });
});

test('the excerpt is the selected lines, capped', () => {
  expect(excerptLines('1\n2\n3\n4\n5\n6', 3, 5)).toBe('3\n4\n5');
  expect(excerptLines(Array.from({ length: 100 }, (_, i) => i + 1).join('\n'), 1, 100).split('\n')).toHaveLength(40);
});

test('a walkthrough slide anchor formats as rr:tour/<chapter>/<step> and is accepted by AskContext', () => {
  const ref = askRef({ kind: 'tour', chapter: 'enforce', step: 's1' }, all);
  expect(ref).toBe('rr:tour/enforce/s1');
  expect(AskContext.safeParse({ text: 'How does auth attach the plan?', messageId: '', ref, label: 'Walkthrough · Enforce · slide 1' }).success).toBe(true);
});

test('only a code, report or walkthrough link with a brief excerpt is accepted', () => {
  const ok = { text: 'x', messageId: '', ref: 'rr:code/a.ts#L1', label: 'a.ts:1' };
  expect(AskContext.safeParse(ok).success).toBe(true);
  expect(AskContext.safeParse({ ...ok, ref: 'rr:tour/ch1/s1' }).success).toBe(true);
  expect(AskContext.safeParse({ ...ok, ref: 'rr:thread/t1' }).success).toBe(false);
  expect(AskContext.safeParse({ ...ok, ref: 'src/a.ts' }).success).toBe(false);
  expect(AskContext.safeParse({ ...ok, text: 'x'.repeat(MAX_EXCERPT + 1) }).success).toBe(false);
});

test('the prompt names the link and the commit its side stood at', () => {
  const p = contextPrompt({ text: 'const a = 1;', messageId: '', ref: 'rr:code/a.ts@base#L1', label: 'a.ts:1' }, { base: 'b0', head: 'h0' });
  expect(p).toContain('rr:code/a.ts@base#L1 (base = b0)');
  expect(p).toContain('const a = 1;');
  expect(contextPrompt({ text: '', messageId: '', ref: 'rr:code/a.ts@abc#L1', label: 'a' }, { base: 'b0', head: 'h0' })).toContain('(commit abc)');
});
