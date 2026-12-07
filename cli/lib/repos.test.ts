import { afterAll, beforeEach, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { saveSetting } from './paths.ts';
import { clonePath, cloneState, deleteClone, ensureClone, ensureWorktree, fetchClone, parseProgress, reclone, removeWorktree, reposDir, serialized, worktreePath } from './repos.ts';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rr-repos-')));
const home = path.join(tmp, 'home');
const saved = { home: process.env.REVIEWROOM_HOME, root: process.env.REVIEWROOM_TEST_CLONE_ROOT };
Object.assign(process.env, { REVIEWROOM_HOME: home, REVIEWROOM_TEST_CLONE_ROOT: path.join(tmp, 'remote') });
/** The error a promise rejects with ('' if it resolves). */
const failure = (p: Promise<unknown>) => p.then(() => '', (e: Error) => e.message);
const g = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: 'ignore' });
// the "GitHub" repository: <root>/acme/demo.git, one commit
const work = path.join(tmp, 'work');
fs.mkdirSync(work);
g(work, 'init', '-q', '-b', 'main');
g(work, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'a');
fs.mkdirSync(path.join(tmp, 'remote', 'acme'), { recursive: true });
g(tmp, 'clone', '-q', '--bare', work, path.join(tmp, 'remote', 'acme', 'demo.git'));
beforeEach(() => fs.rmSync(path.join(home, 'config.json'), { force: true }));
afterAll(() => {
  for (const [k, v] of [['REVIEWROOM_HOME', saved.home], ['REVIEWROOM_TEST_CLONE_ROOT', saved.root]] as const) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('reposDir: <home>/repos unless config.json names one (~ and relative paths expanded)', () => {
  expect(reposDir()).toBe(path.join(home, 'repos'));
  saveSetting('reposDir', '~/clones');
  expect(reposDir()).toBe(path.join(os.homedir(), 'clones'));
  saveSetting('reposDir', 'elsewhere');
  expect(reposDir()).toBe(path.join(home, 'elsewhere'));
  saveSetting('reposDir', '/abs/clones');
  expect(clonePath('ACME', 'Demo')).toBe('/abs/clones/acme/demo'); // one clone, and one queue key, whatever the case
  expect(clonePath('acme', '.github')).toBe('/abs/clones/acme/.github');
  for (const [o, r] of [['..', 'x'], ['acme', '..'], ['acme', '../../etc'], ['acme', 'a/b'], ['', ''], ['.tmp', 'x']]) expect(() => clonePath(o, r)).toThrow('not a GitHub repository name');
  // a broken config.json is reported, never overwritten
  fs.writeFileSync(path.join(home, 'config.json'), '{"reposDir": ');
  expect(() => reposDir()).toThrow('config.json is not valid JSON');
  expect(() => saveSetting('reposDir', '/x')).toThrow('config.json');
  expect(fs.readFileSync(path.join(home, 'config.json'), 'utf8')).toBe('{"reposDir": ');
});

test('parseProgress: the last percentage git printed, across \\r updates', () => {
  expect(parseProgress("Cloning into 'x'...\nremote: Counting objects: 100% (5/5), done.\rReceiving objects:  12% (1/8)\rReceiving objects:  43% (3/8)\r")).toEqual({ phase: 'Receiving objects', percent: 43 });
  expect(parseProgress('Resolving deltas:  70% (7/10)\r')).toEqual({ phase: 'Resolving deltas', percent: 70 });
  expect(parseProgress("Cloning into 'x'...\n")).toBeNull();
});

test('cloneState: missing, then cloning while it runs, then ready; a delete makes it missing again', async () => {
  expect(cloneState('acme', 'demo')).toEqual({ state: 'missing', path: clonePath('acme', 'demo') });
  const running = ensureClone('github.com', 'acme', 'demo');
  await Promise.resolve();
  expect(cloneState('acme', 'demo').state).toBe('cloning');
  expect(await running).toBe(clonePath('acme', 'demo'));
  // Git LFS files stay pointers, in this checkout and any later one
  expect(execFileSync('git', ['config', 'filter.lfs.process'], { cwd: clonePath('acme', 'demo'), encoding: 'utf8' }).trim()).toBe('git-lfs filter-process --skip');
  expect(cloneState('acme', 'demo')).toMatchObject({ state: 'ready', fetchedAt: expect.any(String) });
  await deleteClone('acme', 'demo');
  expect(cloneState('acme', 'demo').state).toBe('missing');
});

test('a failed clone says why and is retried by the next ensure', async () => {
  expect(await failure(ensureClone('github.com', 'acme', 'absent'))).toContain('Could not clone acme/absent');
  expect(cloneState('acme', 'absent')).toMatchObject({ state: 'failed', error: expect.stringContaining('absent.git') });
});

test('broken: a folder that is no clone of the repository is never used, and replaced only if reviewroom made it', async () => {
  const dest = clonePath('acme', 'demo');
  fs.mkdirSync(dest, { recursive: true });
  expect(cloneState('acme', 'demo')).toMatchObject({ state: 'broken', error: `${dest} is not a usable clone: it is not a git repository.` });
  expect(await failure(ensureClone('github.com', 'acme', 'demo'))).toContain('not a usable clone');
  g(dest, 'init', '-q');
  g(dest, 'remote', 'add', 'origin', 'https://github.com/other/thing.git');
  expect(cloneState('acme', 'demo')).toMatchObject({ state: 'broken', error: expect.stringContaining('its origin is other/thing, not acme/demo') });
  // under the default root (older clones carry no mark): Reclone replaces it
  await reclone('github.com', 'acme', 'demo');
  expect(cloneState('acme', 'demo').state).toBe('ready');
  // elsewhere, only a folder reviewroom marked when it cloned it
  saveSetting('reposDir', path.join(tmp, 'mine'));
  const own = clonePath('acme', 'demo');
  fs.mkdirSync(own, { recursive: true });
  fs.writeFileSync(path.join(own, 'notes.txt'), 'keep');
  expect(await failure(reclone('github.com', 'acme', 'demo'))).toContain('is not a clone reviewroom made');
  expect(fs.existsSync(path.join(own, 'notes.txt'))).toBe(true);
  fs.rmSync(own, { recursive: true });
  await ensureClone('github.com', 'acme', 'demo');
  await reclone('github.com', 'acme', 'demo');
  expect(cloneState('acme', 'demo').state).toBe('ready');
});

test('serialized: one key runs one at a time, in order, and a failure releases it; other keys run alongside', async () => {
  const log: string[] = [];
  const step = (name: string, ms: number, fail = false) => async () => {
    log.push(`${name}+`);
    await new Promise((r) => setTimeout(r, ms));
    log.push(`${name}-`);
    if (fail) throw new Error(name);
    return name;
  };
  const results = await Promise.allSettled([serialized('/r/a', step('a1', 30, true)), serialized('/r/a', step('a2', 5)), serialized('/r/b', step('b1', 5))]);
  expect(results.map((r) => r.status)).toEqual(['rejected', 'fulfilled', 'fulfilled']);
  expect(log).toEqual(['a1+', 'b1+', 'b1-', 'a1-', 'a2+', 'a2-']);
});

test("a PR's worktree: made at a commit, moved to the next one (dropping what was written in it), removed with the review or the clone", async () => {
  const commit = (text: string) => {
    fs.writeFileSync(path.join(work, 'a.txt'), text);
    g(work, 'add', 'a.txt');
    g(work, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '-m', text);
    g(work, 'push', '-q', path.join(tmp, 'remote', 'acme', 'demo.git'), 'HEAD:main');
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: work, encoding: 'utf8' }).trim();
  };
  const one = commit('one'), two = commit('two');
  const clone = await ensureClone('github.com', 'acme', 'demo');
  await fetchClone('acme', 'demo');
  const tree = await ensureWorktree('acme', 'demo', 7, one);
  expect(tree).toBe(worktreePath('acme', 'demo', 7));
  expect(tree).toBe(path.join(reposDir(), '.worktrees', 'acme', 'demo', '7'));
  expect(fs.readFileSync(path.join(tree, 'a.txt'), 'utf8')).toBe('one');
  fs.writeFileSync(path.join(tree, 'a.txt'), 'edited');
  fs.writeFileSync(path.join(tree, 'stray.txt'), 'x');
  await ensureWorktree('acme', 'demo', 7, two);
  expect(fs.readFileSync(path.join(tree, 'a.txt'), 'utf8')).toBe('two');
  expect(fs.existsSync(path.join(tree, 'stray.txt'))).toBe(false);
  expect(execFileSync('git', ['rev-parse', 'HEAD'], { cwd: tree, encoding: 'utf8' }).trim()).toBe(two);
  // the clone's own checkout is untouched
  expect(execFileSync('git', ['branch', '--show-current'], { cwd: clone, encoding: 'utf8' }).trim()).toBe('main');
  await removeWorktree('acme', 'demo', 7);
  expect(fs.existsSync(tree)).toBe(false);
  expect(execFileSync('git', ['worktree', 'list', '--porcelain'], { cwd: clone, encoding: 'utf8' }).match(/^worktree /gm)).toHaveLength(1);
  // a reclone or delete takes the repository's worktrees with the clone
  await ensureWorktree('acme', 'demo', 8, one);
  await reclone('github.com', 'acme', 'demo');
  expect(fs.existsSync(worktreePath('acme', 'demo', 8))).toBe(false);
  await ensureWorktree('acme', 'demo', 8, two);
  await deleteClone('acme', 'demo');
  expect(fs.existsSync(path.dirname(worktreePath('acme', 'demo', 8)))).toBe(false);
});
