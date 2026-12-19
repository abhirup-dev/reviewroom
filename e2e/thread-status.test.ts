import { expect, test } from 'bun:test';
import fs from 'node:fs';
import { reviewStore } from '../cli/lib/review-store.ts';
import { setup } from './fixture.ts';

const { cli, dir, state } = setup();
const status = async (...args: string[]) => (await cli(['status', dir, '--threads', ...args])).stdout;

test('status counts hidden review and GitHub threads separately', async () => {
  expect(await status()).not.toMatch(/not shown|--all/);
  await cli(['comment', dir, 'rr:doc/request-path', 'first']);
  const [first] = state().threads;
  await cli(['reply', dir, first.id, '--resolve']);
  expect(await status()).toContain('0 open thread(s), 1 resolved not shown');
  await cli(['comment', dir, 'rr:doc/request-path', 'second']);
  fs.writeFileSync(reviewStore(dir).github.file, JSON.stringify({ threads: [
    { ...first, id: 'gh_open' },
    { ...first, id: 'gh_done', status: 'resolved' },
  ] }));
  const mixed = await status();
  expect(mixed).toContain('1 open thread(s), 1 resolved not shown');
  expect(mixed).toContain('gh_open');
  expect(mixed).toContain('GitHub: 1 resolved not shown');
  expect(mixed).toContain('help:\n  Use --all');
  expect(mixed).not.toContain(first.id);
  const all = await status('--all');
  expect(all).toContain('2 thread(s)');
  expect(all).toContain(first.id);
  expect(all).not.toMatch(/not shown|--all/);
  for (const flags of [[], ['--all']]) {
    const json = JSON.parse(await status('--json', ...flags));
    expect(json.threads).toHaveLength(1 + flags.length);
    expect(json.github).toHaveLength(1 + flags.length);
  }
});
