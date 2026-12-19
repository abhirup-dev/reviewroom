import { expect, test } from 'bun:test';
import { codexCatalogue, codexSelection } from './assistant-codex.ts';

const entry = (value: string, values: string[], recommended: string) => ({
  name: value.slice(4), value, _meta: { jetbrains: { air: { reasoningEfforts: { values, recommended } } } },
});

test('ACP options retain the native default and select a supported model and effort atomically', () => {
  const models = codexCatalogue({ configOptions: [
    { id: 'model', currentValue: 'gpt-a', options: [entry('gpt-a', ['low', 'medium'], 'low'), entry('gpt-b', ['high', 'ultra'], 'high')] },
    { id: 'reasoning_effort', currentValue: 'medium' },
  ] });
  expect(codexSelection(models, {}).id).toBe('gpt-a[medium]');
  expect(codexSelection(models, { model: 'gpt-b' }).id).toBe('gpt-b[high]');
  expect(codexSelection(models, { model: 'gpt-b', effort: 'ultra' }).id).toBe('gpt-b[ultra]');
  expect(() => codexSelection(models, { model: 'gpt-b', effort: 'low' })).toThrow('supported');
  expect(() => codexSelection(models, { model: 'unknown' })).toThrow('unavailable');
});
