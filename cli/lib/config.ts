// Explicit review selection and its saved configuration.
import fs from 'node:fs';
import path from 'node:path';
import { defaultBase, remoteHost, remoteName, repoRoot } from './git.ts';
import {
  formatReviewId, formatReviewRepository, idFromFolder, localReviewFolder,
  allReviewFolders, parseReviewId, reviewFolder, reviewFoldersForRepository, type ReviewId,
} from './review-id.ts';
import { ReviewroomError } from '../../src/kernel/state/ops.shared.ts';
import { cloneFix, clonePath, cloneState, worktreePath } from './repos.ts';
import { type ConfigFile, reviewStore } from './review-store.ts';

/** config.json, with --base/--head/--title applied (loadConfig). */
export type ReviewConfig = ConfigFile & { base: string; head: string };
export const shellArg = (value: string) => /^[\w./][\w./-]*$/.test(value) ? value : `'${value.replaceAll("'", "'\\''")}'`;

export function reviewArgs(_repo: string, dir: string, cfg = readConfig(dir)): string {
  return shellArg(cfg.id ?? dir);
}

export function readConfig(dir: string): ConfigFile {
  const cfg = reviewStore(dir).config.read() ?? {};
  const folderId = idFromFolder(dir);
  if ((cfg.id || fs.existsSync(dir)) && cfg.id !== (folderId ? formatReviewId(folderId) : undefined)) {
    throw new ReviewroomError(`review ID mismatch in ${dir}: saved ${cfg.id ?? 'no PR ID'}, folder expects ${folderId ? formatReviewId(folderId) : 'a local review'}`, 409);
  }
  return cfg;
}

/** `--repo` with a PR target must name that PR's repository. */
function checkPullRepo(pr: ReviewId, repo: string | null, remote: string) {
  const actual = repo ? remoteName(repo, remote).toLowerCase() : 'none';
  const expected = formatReviewRepository(pr);
  if (actual !== expected) throw new ReviewroomError(`review ${formatReviewId(pr)} belongs to ${expected}, selected repository is ${actual}`);
}

function requiredTarget(repo: string | null, target: string | undefined, command: string, remote = 'origin'): string {
  if (!target) {
    const reviews = repo ? reviewFoldersForRepository(remoteName(repo)) : allReviewFolders();
    const calls = reviews.filter((dir) => reviewStore(dir).config.exists()).map((dir) => `  reviewroom ${command} ${shellArg(readConfig(dir).id ?? dir)}`);
    throw new ReviewroomError(`missing review: reviewroom ${command} <review>, where <review> is 'owner/repo#n', a PR URL, a branch or a review folder${calls.length ? `\nhelp: reviews here:\n${calls.join('\n')}` : ''}`, 2);
  }
  if (/^#\d+$/.test(target) || (command !== 'pr' && /^\d+$/.test(target))) {
    throw new ReviewroomError('use a full PR review ID (owner/repo#n), URL, branch, or review-folder path; bare numbers are only accepted by pr', 2);
  }
  if (/^\d+$/.test(target) && (!repo || !remoteHost(repo, remote))) {
    throw new ReviewroomError("A bare PR number needs a GitHub remote. Use the 'owner/repo#n' form.");
  }
  return target;
}

/** A path target, or a bare name that is a review folder here (not a branch). */
const isFolder = (target: string) => target.startsWith('/') || target.startsWith('./') || reviewStore(path.resolve(target)).config.exists();

/** A PR is read in its own worktree of its repository's clone (repos.ts), never the reviewer's checkout: `pr` works in
 *  the clone, fetches the PR and makes the worktree; every other command reads the worktree (none before:
 *  `needCheckout` says how to make it). */
function prCheckout(pr: ReviewId, command: string) {
  if (command === 'pr') return clonePath(pr.owner, pr.repo);
  const tree = worktreePath(pr.owner, pr.repo, pr.number);
  return cloneState(pr.owner, pr.repo).state === 'ready' && fs.existsSync(path.join(tree, '.git')) ? tree : null;
}

/** The review's checkout, or a failure saying why there is none: a PR review's clone or worktree isn't there, or (a local
 *  review) no git repository was selected. */
export function needCheckout(repo: string | null, dir: string): string {
  if (repo) return repo;
  const id = readConfig(dir).id;
  const pr = id ? parseReviewId(id) : null;
  if (!id || !pr) throw new ReviewroomError('not inside a git repository (use --repo <path>)');
  const s = cloneState(pr.owner, pr.repo), again = `reviewroom pr ${shellArg(id)}`, name = formatReviewRepository(pr);
  if (s.state === 'ready') throw new ReviewroomError(`${id} has no checkout yet (${worktreePath(pr.owner, pr.repo, pr.number)}). Run \`${again}\` to make it.`);
  throw new ReviewroomError(cloneFix(s, name, { clone: `Run \`${again}\` to clone it.`, reclone: `Run \`${again} --reclone\` to replace it.` })
    || `${name} is still being cloned into ${s.path}: try again once it is done.`);
}

export function resolveReview(repo: string | null, o: { dir?: string; repo?: string; remote?: string }, input: string | undefined, command: string) {
  if (o.dir !== undefined) throw new ReviewroomError('--dir was removed; use reviewroom <command> <review-folder> instead');
  const target = requiredTarget(repo, input, command, o.remote);
  const isPath = isFolder(target);
  const selected = repo ? remoteName(repo, o.remote) : undefined;
  const targetId = isPath ? null : parseReviewId(target, selected, true);
  if (!isPath && !targetId && !repo) throw new ReviewroomError('branch targets require a git repository (use --repo <path>)');
  const dir = isPath ? path.resolve(target) : targetId ? reviewFolder(targetId) : localReviewFolder(remoteName(repo!), target);
  if ((isPath || command !== 'pr') && !reviewStore(dir).config.exists()) {
    throw new ReviewroomError(`no review in ${dir} - run \`reviewroom pr ${shellArg(target)}\` first`);
  }
  const cfg = readConfig(dir);
  if (cfg.id && !isPath && !targetId) {
    throw new ReviewroomError(`cannot use a branch target for ${cfg.id} in ${dir}; pass its PR review ID`);
  }
  const pr = targetId ?? (cfg.id ? parseReviewId(cfg.id) : null);
  let checkout = !pr && cfg.repoPath ? repoRoot(cfg.repoPath) : repo; // a local review keeps its checkout
  if (pr) {
    if (o.repo) checkPullRepo(pr, repo, o.remote ?? cfg.remote ?? 'origin');
    if (command !== 'pr' && !cfg.id) {
      const id = formatReviewId(pr);
      throw new ReviewroomError(`no review for ${id} - run \`reviewroom pr ${id}\` first`);
    }
    checkout = prCheckout(pr, command);
  }
  return { repo: checkout, dir, cfg, pr, isPath };
}

export function loadConfig(dir: string, repo: string, o: { base?: string; head?: string; title?: string } = {}): ReviewConfig {
  const cfg = readConfig(dir) as ReviewConfig; // base and head are filled in below
  for (const k of ['base', 'head', 'title'] as const) if (o[k] !== undefined) cfg[k] = o[k];
  cfg.base ||= defaultBase(repo);
  cfg.head ||= 'HEAD';
  cfg.repoPath ||= repo;
  return cfg;
}
