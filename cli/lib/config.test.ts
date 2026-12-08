import { afterAll, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { needCheckout, resolveReview, shellArg } from './config.ts';
import { localReviewFolder, reviewFolder } from './review-id.ts';
import { githubAccess, saveGitHubAccess, setGitHubDefault } from './github-access.ts';
import { saveSetting } from './paths.ts';
import { reviewStore } from './review-store.ts';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-config-'));
const previous = process.env.REVIEWROOM_HOME;
process.env.REVIEWROOM_HOME = path.join(tmp, 'home');
const repo = path.join(tmp, 'repo');
fs.mkdirSync(repo);
for (const args of [['init', '-b', 'main'], ['remote', 'add', 'origin', 'https://github.com/acme/api.git']]) execFileSync('git', args, { cwd: repo, stdio: 'ignore' });
const pull = reviewFolder({ owner: 'acme', repo: 'api', number: 31 });
const local = localReviewFolder('acme/api', 'feature');
for (const [dir, cfg] of [[pull, { id: 'acme/api#31' }], [local, { target: 'feature' }]] as const) {
  reviewStore(dir).config.write({ ...cfg, repoPath: repo });
}
afterAll(() => {
  if (previous === undefined) delete process.env.REVIEWROOM_HOME;
  else process.env.REVIEWROOM_HOME = previous;
  fs.rmSync(tmp, { recursive: true, force: true });
});

test.each(([
  ['canonical ID anywhere', null, 'acme/api#31', 'status', pull, undefined],
  ['URL anywhere', null, 'https://github.com/acme/api/pull/31', 'check', pull, undefined],
  ['branch in repo', repo, 'feature', 'reply', local, undefined],
  ['absolute path anywhere', null, local, 'shot', local, undefined],
  ['relative path anywhere', null, './' + path.relative(process.cwd(), local), 'start', local, undefined],
  ['number on pr', repo, '31', 'pr', pull, undefined],
  ['missing target', repo, undefined, 'status', undefined, 'missing review'],
  ['number on shot', repo, '3', 'shot', undefined, 'bare numbers'],
  ['short ID', repo, '#31', 'status', undefined, 'full PR review ID'],
  ['short ID on pr', repo, '#31', 'pr', undefined, 'full PR review ID'],
  ['branch outside repo', null, 'feature', 'status', undefined, 'require a git repository'],
  ['missing path', null, path.join(tmp, 'absent'), 'pr', undefined, 'no review'],
  ['missing review ID', null, 'acme/api#32', 'status', undefined, 'no review'],
  ['malformed ID wins over branch', repo, 'acme/api#oops', 'status', undefined, 'invalid PR review ID'],
] as const).map(([name, selected, target, command, expected, error]) => ({ name, selected, target, command, expected, error })))('$name', ({ selected, target, command, expected, error }) => {
  const resolve = () => resolveReview(selected, {}, target, command);
  if (error) expect(resolve).toThrow(error);
  else expect(resolve().dir).toBe(expected!);
});

test('removed directory flag and shell-safe targets', () => {
  expect(() => resolveReview(repo, { dir: local }, 'feature', 'status')).toThrow('--dir was removed');
  expect(shellArg('acme/api#31')).toBe("'acme/api#31'");
  expect(shellArg('#31')).toBe("'#31'");
  expect(shellArg("a'b#c")).toBe("'a'\\''b#c'");
});

test("a PR review reads only its own worktree of the clone, never the checkout config.json names; a local review keeps its checkout", () => {
  // the review above was set up with repoPath: repo, and acme/api has no clone yet
  const missing = resolveReview(null, {}, 'acme/api#31', 'start');
  expect(missing.repo).toBeNull();
  expect(() => needCheckout(missing.repo, missing.dir)).toThrow("Run `reviewroom pr 'acme/api#31'` to clone it.");
  const clone = path.join(tmp, 'home', 'repos', 'acme', 'api'), tree = path.join(tmp, 'home', 'repos', '.worktrees', 'acme', 'api', '31');
  expect(resolveReview(null, {}, 'acme/api#31', 'pr').repo).toBe(clone); // pr clones it there, then makes the worktree
  fs.mkdirSync(clone, { recursive: true });
  for (const args of [['init', '-b', 'main'], ['remote', 'add', 'origin', 'https://github.com/acme/api.git']]) execFileSync('git', args, { cwd: clone, stdio: 'ignore' });
  expect(resolveReview(repo, {}, 'acme/api#31', 'start').repo).toBeNull();
  expect(() => needCheckout(null, pull)).toThrow("has no checkout yet");
  fs.mkdirSync(tree, { recursive: true });
  fs.writeFileSync(path.join(tree, '.git'), 'gitdir: elsewhere\n');
  expect(resolveReview(repo, {}, 'acme/api#31', 'start').repo).toBe(tree);
  expect(resolveReview(null, {}, local, 'start').repo).toBe(fs.realpathSync(repo));
  expect(() => needCheckout(null, local)).toThrow('not inside a git repository');
});

test('an organization default selects new reviews but cannot change a saved account', () => {
  saveSetting('github', {
    accounts: {
      work: { host: 'github.com', source: 'gh', login: 'work-login' },
      personal: { host: 'github.com', source: 'env', login: 'personal-login', variable: 'PERSONAL_TOKEN' },
    },
    defaults: { 'github.com': 'personal', 'github.com/acme': 'work' },
  });
  const selected = githubAccess('github.com', 'ACME');
  expect(selected).toMatchObject({ account: 'work', login: 'work-login', selection: 'organization' });
  const review = reviewStore(pull).config;
  const previousConfig = review.read()!;
  try {
    review.write({ ...previousConfig, github: saveGitHubAccess(selected, 'work-login') });
    setGitHubDefault('github.com', 'acme', 'personal');
    expect(githubAccess('github.com', 'acme').account).toBe('personal');
    expect(githubAccess('github.com', 'acme', review.read()?.github)).toMatchObject({
      account: 'work', login: 'work-login', selection: 'saved',
    });
  } finally {
    review.write(previousConfig);
    saveSetting('github', null);
  }
});
