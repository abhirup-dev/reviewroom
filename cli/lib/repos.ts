// A GitHub repository's local clone: every PR review reads its repository here, never the reviewer's own checkout.
// Clones live in `<reposDir>/<owner>/<repo>` (reposDir in config.json, default <home>/repos); nothing else builds
// that path. Full clones (`git clone`), one at a time on this machine's hub.
// Each PR review reads its own worktree of that clone, `<reposDir>/.worktrees/<owner>/<repo>/<n>`, detached at the PR's
// head: the server, sem and the assistant all work there, so two reviews of one repository never share a checkout.
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { CloneState } from '../../src/hub/tracker.shared.ts';
import { git, remoteHost, remoteName } from './git.ts';
import { homeDir, readSettings, reviewsDir, saveSetting } from './paths.ts';
import { parseReviewRepository } from './review-id.ts';
import { githubAccess, MissingGitHubCredential } from './github-access.ts';
import { connectGitHub } from './github.ts';
import { checkGitHubOrigin, githubTransport, type GitHubTransport } from './github-transport.ts';
import { ReviewroomError } from '../../src/kernel/state/ops.shared.ts';

const run = promisify(execFile);
// Git LFS files are never downloaded: a review reads their pointers (a big repository's LFS can be gigabytes)
const GIT_ENV = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_LFS_SKIP_SMUDGE: '1' };

// The hub is one process, so an in-memory queue per key is the lock: Add, Play, close and re-add of one review (keyed by
// its folder) run one at a time, as do clones and fetches of one repository (keyed by its clone path).
const queues = new Map<string, Promise<unknown>>();
export function serialized<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const k = path.resolve(key);
  const result = (queues.get(k) ?? Promise.resolve()).then(fn);
  const settled = result.catch(() => {}); // a failure releases the lock too
  queues.set(k, settled);
  void settled.then(() => queues.get(k) === settled && queues.delete(k));
  return result;
}

const defaultDir = () => path.resolve(homeDir(), 'repos');
/** `~/x` or `x` made absolute (relative to the home folder, as config.json's other paths are). */
export const expandDir = (dir: string) => path.resolve(homeDir(), dir.replace(/^~(?=$|\/)/, os.homedir()));
/** Where clones live: config.json's `reposDir`, read on each use (the hub's Storage edit applies at once). */
export function reposDir() {
  const v = readSettings().reposDir;
  return typeof v === 'string' && v.trim() ? expandDir(v.trim()) : defaultDir();
}

/** `owner/repo` lowercased; a 400 when GitHub wouldn't allow the name. */
function named(name: string): [string, string] {
  const r = parseReviewRepository(name);
  if (!r) throw new ReviewroomError(`not a GitHub repository name: ${name}`, 400);
  return [r.owner, r.repo];
}
/** `<reposDir>/<owner>/<repo>`, lowercased (GitHub names ignore case, as macOS does: one clone, one queue key). */
export const clonePath = (owner: string, repo: string) => path.join(reposDir(), ...named(`${owner}/${repo}`));
/** `<reposDir>/.worktrees/<owner>/<repo>/<n>`, lowercased: PR #n's own checkout (a GitHub owner never starts with a dot, so
 *  it can't meet a clone). */
export const worktreePath = (owner: string, repo: string, n: number) => path.join(reposDir(), '.worktrees', ...named(`${owner}/${repo}`), String(n));
const worktreesOf = (owner: string, repo: string) => path.join(reposDir(), '.worktrees', ...named(`${owner}/${repo}`));

/** Why `dir` (an absolute reposDir chosen in the hub) can't hold clones, or null. The default is never refused. */
function reposDirProblem(dir: string) {
  if (dir === defaultDir()) return null;
  const reviews = path.resolve(reviewsDir());
  if (dir === reviews || dir.startsWith(reviews + path.sep)) return 'That is inside the reviews folder.';
  let probe = dir;
  while (!fs.existsSync(probe)) probe = path.dirname(probe);
  if ((git(['rev-parse', '--is-inside-work-tree'], probe, { soft: true }) ?? '').trim() === 'true') return 'That is inside a git checkout.';
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.accessSync(dir, fs.constants.W_OK);
  } catch (e) {
    return `Can't create or write it: ${(e as Error).message}`;
  }
  return null;
}

/** What went wrong, readable: the command's last line, without git's or the CLI's prefixes; null when it isn't installed. */
export const why = (e: unknown) => {
  const err = e as { stdout?: string; stderr?: string; message?: string; code?: string };
  if (err.code === 'ENOENT') return null;
  const lines = (err.stderr || err.stdout || err.message || String(e)).trim().split('\n').filter(Boolean);
  const line = lines.findLast((line) => /^(fatal|error|reviewroom):/i.test(line)) ?? lines.at(-1) ?? '';
  return line.replace(/^(fatal|error|reviewroom):\s*/i, '');
};

/** The last progress line in git's stderr (lines end in \r while they update): "Receiving objects: 43% (3/8)". */
export function parseProgress(text: string): { phase: string; percent: number } | null {
  const m = text.split(/[\r\n]/).map((l) => /^(?:remote: )?([A-Z][a-z]+(?: [a-z]+)*):\s+(\d+)%/.exec(l)).findLast(Boolean);
  return m ? { phase: m[1], percent: +m[2] } : null;
}

/** Running and failed clones (in this process); the rest is read from disk. */
const inflightClones = new Map<string, Promise<string>>();
const ops = new Map<string, Extract<CloneState, { state: 'cloning' | 'failed' }>>();

/** What is wrong with the folder for `owner/repo` (not a git repository of its own, another origin), or null. */
function problem(dest: string, owner: string, repo: string) {
  const top = git(['rev-parse', '--show-toplevel'], dest, { soft: true })?.trim();
  if (!top || fs.realpathSync(top) !== fs.realpathSync(dest)) return 'it is not a git repository';
  if (!git(['remote', 'get-url', 'origin'], dest, { soft: true })?.trim()) return 'it has no origin remote';
  const origin = remoteName(dest, 'origin').toLowerCase();
  return origin === `${owner}/${repo}`.toLowerCase() ? null : `its origin is ${origin}, not ${owner}/${repo}`;
}

/** Where `owner/repo`'s clone stands: cloning or failed here, else missing, broken or ready (with its last fetch). */
export function cloneState(owner: string, repo: string): CloneState {
  const dest = clonePath(owner, repo);
  const op = ops.get(dest);
  if (op?.state === 'cloning' || (op && !fs.existsSync(dest))) return op;
  if (!fs.existsSync(dest)) return { state: 'missing', path: dest };
  const bad = problem(dest, owner, repo);
  if (bad) return { state: 'broken', path: dest, error: `${dest} is not a usable clone: ${bad}.` };
  const stamp = [path.join(dest, '.git', 'FETCH_HEAD'), path.join(dest, '.git')].find((f) => fs.existsSync(f))!;
  return { state: 'ready', path: dest, fetchedAt: fs.statSync(stamp).mtime.toISOString() };
}

/** The fix for a clone that isn't ready, for a person (`how`: the hub's button or the CLI's flag). */
export const cloneFix = (s: CloneState, repo: string, how: { clone: string; reclone: string }) =>
  s.state === 'missing' ? `${repo} has no local clone in ${path.dirname(path.dirname(s.path))}. ${how.clone}`
  : s.state === 'broken' ? `${s.error} ${how.reclone}`
  : s.state === 'failed' ? `Could not clone ${repo}: ${s.error} ${how.clone}` : '';

/** Folders reviewroom may delete: ones it marked when it cloned them, and anything under the default root (older clones). */
const ours = (dest: string) => dest.startsWith(defaultDir() + path.sep)
  || git(['config', '--file', path.join(dest, '.git', 'config'), '--get', 'reviewroom.clone'], dest, { soft: true })?.trim() === 'true';
/** Why the folder may not be deleted or replaced, or null. */
const notOurs = (dest: string) => (fs.existsSync(dest) && !ours(dest) ? `${dest} is not a clone reviewroom made, so it was left alone: move or delete it yourself.` : null);
function remove(dest: string) {
  const no = notOurs(dest);
  if (no) throw new Error(no);
  fs.rmSync(dest, { recursive: true, force: true });
}

type CloneOpts = { transport?: GitHubTransport; onProgress?: (p: { phase: string; percent: number }) => void };
async function repoTransport(host: string, owner: string, repo: string, cwd?: string) {
  const access = githubAccess(host, owner);
  const session = process.env.REVIEWROOM_TEST_CLONE_ROOT || access.source === 'none' ? null : await connectGitHub(access).catch((e: unknown) => {
    if (access.selection !== 'automatic' || !(e instanceof MissingGitHubCredential)) throw e;
    return null;
  });
  return githubTransport(access, `${owner}/${repo}`, session, cwd);
}

/** One clone at a time on this machine (the same key for every repository), into a temporary folder renamed into place. */
function cloneLocked(host: string, owner: string, repo: string, dest: string, o: CloneOpts) {
  ops.set(dest, { state: 'cloning', path: dest, phase: 'Waiting', percent: null });
  return serialized(path.join(os.tmpdir(), 'reviewroom-clone-queue'), async () => {
    // Derive the temporary directory from the destination so both stay on the same filesystem.
    const tmpRoot = path.join(path.dirname(path.dirname(dest)), '.tmp');
    let tmp: string | undefined;
    let transport = o.transport;
    try {
      transport ??= await repoTransport(host, owner, repo);
      fs.mkdirSync(tmpRoot, { recursive: true });
      tmp = fs.mkdtempSync(path.join(tmpRoot, 'clone-'));
      ops.set(dest, { state: 'cloning', path: dest, phase: 'Starting', percent: null });
      const args = [...transport.args, 'clone', '--progress', '--', transport.url, tmp];
      const { env, redact } = transport;
      await new Promise<void>((resolve, reject) => {
        const p = spawn('git', args, { stdio: ['ignore', 'ignore', 'pipe'], env, timeout: 10 * 60_000 });
        let err = '';
        p.stderr.setEncoding('utf8').on('data', (d: string) => {
          err = (err + d).slice(-4000);
          const at = parseProgress(d);
          if (!at) return;
          ops.set(dest, { state: 'cloning', path: dest, ...at });
          o.onProgress?.(at);
        });
        const said = () => err.split(/[\r\n]/).filter((l) => l.trim() && !parseProgress(l)).join('\n');
        p.on('error', reject).on('close', (code) => (code === 0 ? resolve() : reject(new Error(redact(said() || 'Git clone failed or timed out')))));
      });
      // marked as ours; and LFS skipped for good, so a later checkout in it downloads nothing either
      for (const [k, v] of [['reviewroom.clone', 'true'], ['reviewroom.githubHost', host], ['filter.lfs.smudge', 'git-lfs smudge --skip -- %f'], ['filter.lfs.process', 'git-lfs filter-process --skip']]) await run('git', ['-C', tmp, 'config', k, v]);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      // another process (a terminal's `reviewroom pr`) may have cloned it meanwhile: use that one
      if (fs.existsSync(dest) && !problem(dest, owner, repo)) {
        if (!process.env.REVIEWROOM_TEST_CLONE_ROOT) checkGitHubOrigin(dest, host, host, `${owner}/${repo}`);
      } else fs.renameSync(tmp, dest);
      ops.delete(dest);
    } catch (e) {
      const w = why(e);
      const detail = w ?? 'git is not installed.';
      const error = transport ? `${transport.label}: ${transport.redact(detail)}` : detail;
      ops.set(dest, { state: 'failed', path: dest, error });
      throw new Error(`Could not clone ${owner}/${repo}: ${error}`, { cause: e });
    } finally {
      if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
}

/** The clone's path, cloning it first when missing (or after a failure). A broken folder is never touched here. */
export function ensureClone(host: string, owner: string, repo: string, o: CloneOpts = {}) {
  const dest = clonePath(owner, repo);
  const key = `${host}/${dest}`;
  const pending = inflightClones.get(key);
  if (pending) return pending;
  const task = serialized(dest, async () => {
    const s = cloneState(owner, repo);
    if (s.state === 'broken') throw new Error(s.error);
    if (s.state !== 'ready') await cloneLocked(host, owner, repo, dest, o);
    return dest;
  }).finally(() => inflightClones.delete(key));
  inflightClones.set(key, task);
  return task;
}

/** Deletes the folder (only one reviewroom made) and clones again. */
export function reclone(host: string, owner: string, repo: string, o: CloneOpts = {}) {
  const dest = clonePath(owner, repo);
  return serialized(dest, async () => {
    remove(dest);
    fs.rmSync(worktreesOf(owner, repo), { recursive: true, force: true }); // they pointed into the old clone
    await cloneLocked(host, owner, repo, dest, o);
    return dest;
  });
}

/** `git fetch --prune origin` in a ready clone, after any clone or fetch of it. */
export function fetchClone(owner: string, repo: string, host?: string) {
  const dest = clonePath(owner, repo);
  return serialized(dest, async () => {
    const s = cloneState(owner, repo);
    if (s.state !== 'ready') throw new Error(cloneFix(s, `${owner}/${repo}`, { clone: '', reclone: '' }).trim());
    try {
      const transport = await repoTransport(host ?? remoteHost(dest, 'origin') ?? 'github.com', owner, repo, dest);
      await run('git', [...transport.args, '-C', dest, 'fetch', '--prune', '--quiet', '--', transport.url, '+refs/heads/*:refs/remotes/origin/*'], { env: transport.env, timeout: 10 * 60_000 }).catch((e) => {
        throw new Error(`${transport.label}: ${transport.redact(why(e) ?? 'Git fetch failed')}`);
      });
    } catch (e) {
      throw new Error(`Could not fetch ${owner}/${repo} in ${dest}: ${why(e) ?? 'git is not installed.'}`, { cause: e });
    }
  });
}


/** PR #n's worktree, checked out at `rev` exactly (made on first use; later runs move it, dropping anything written in
 *  it: it is reviewroom's). The clone must be ready. */
export function ensureWorktree(owner: string, repo: string, n: number, rev: string) {
  const clone = clonePath(owner, repo), dest = worktreePath(owner, repo, n);
  return serialized(clone, async () => {
    const git = (cwd: string, ...args: string[]) => run('git', ['-C', cwd, ...args], { env: GIT_ENV, timeout: 10 * 60_000 });
    try {
      if (fs.existsSync(path.join(dest, '.git'))) {
        await git(dest, 'checkout', '--quiet', '--force', '--detach', rev);
        await git(dest, 'clean', '--quiet', '-fd');
      } else {
        fs.rmSync(dest, { recursive: true, force: true }); // a half-made one: .worktrees is ours
        await git(clone, 'worktree', 'prune');
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        await git(clone, 'worktree', 'add', '--quiet', '--force', '--detach', dest, rev);
      }
    } catch (e) {
      throw new Error(`Could not check out ${owner}/${repo}#${n} in ${dest}: ${why(e) ?? 'git is not installed.'}`, { cause: e });
    }
    return dest;
  });
}

/** Deletes PR #n's worktree (the clone stays). */
export function removeWorktree(owner: string, repo: string, n: number) {
  const clone = clonePath(owner, repo), dest = worktreePath(owner, repo, n);
  return serialized(clone, async () => {
    fs.rmSync(dest, { recursive: true, force: true });
    if (fs.existsSync(clone)) await run('git', ['-C', clone, 'worktree', 'prune']).catch(() => undefined);
  });
}

/** Deletes the clone (only one reviewroom made). */
export function deleteClone(owner: string, repo: string) {
  const dest = clonePath(owner, repo);
  return serialized(dest, async () => {
    remove(dest);
    fs.rmSync(worktreesOf(owner, repo), { recursive: true, force: true });
    ops.delete(dest);
  });
}

/** The clone's size on disk in bytes (du), or null. */
async function cloneSize(owner: string, repo: string) {
  const dest = clonePath(owner, repo);
  if (!fs.existsSync(dest)) return null;
  const out = await run('du', ['-sk', dest]).then((r) => r.stdout, () => '');
  return /^\d+/.test(out) ? parseInt(out, 10) * 1024 : null;
}

/** The same, by `owner/name` (the tracker's names; cli/hub/tracker). */
const split = named;
export const clonesByName = {
  notOurs: (name: string) => notOurs(clonePath(...split(name))),
  state: (name: string) => cloneState(...split(name)),
  ensure: (host: string, name: string) => ensureClone(host, ...split(name)),
  fetch: (name: string, host?: string) => fetchClone(...split(name), host),
  reclone: (host: string, name: string) => reclone(host, ...split(name)),
  remove: (name: string) => deleteClone(...split(name)),
  size: (name: string) => cloneSize(...split(name)),
  dir: reposDir,
  /** Saves reposDir ('' for the default); why not, or null. Existing clones stay where they are. */
  setDir(text: string): string | null {
    const t = text.trim();
    if (t && !/^[~/]/.test(t)) return 'Give an absolute path (or one starting with ~).';
    const problem = t ? reposDirProblem(expandDir(t)) : null;
    if (!problem) saveSetting('reposDir', t || null);
    return problem;
  },
};
export type Clones = typeof clonesByName;
