import { expect, test } from 'bun:test';
import { modelGroups } from './preferences.shared';

test('reviewer families follow settings and rank numeric versions, preferring the alias for duplicates', () => {
  const models = ['Opus 4.9', 'Haiku 5', 'Opus 4.10', 'Fable 5', 'Opus 4.10', 'Default (recommended)', 'Sonnet 5']
    .map((displayName, i) => ({ displayName, value: i === 4 ? 'opus' : String(i), efforts: [] }));
  const groups = modelGroups(models, ['Fable', 'Opus']);
  expect(groups.map((g) => g.latest.value)).toEqual(['3', 'opus']);
  expect(groups[1].older.map((m) => m.displayName)).toEqual(['Opus 4.9']);
});
