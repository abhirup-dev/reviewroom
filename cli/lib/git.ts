// git runner + the git-backed provider. Everything user-supplied that reaches git argv is validated here.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { ChangedFile, Commit, ReviewMeta, SearchHit } from '../../src/kernel/state/model.shared.ts';
import { ReviewroomError } from '../../src/kernel/state/ops.shared.ts';
import type { GitHubTransport } from './github-transport.ts';
import type { ReviewConfig } from './config.ts';

type GitOpts = { soft?: boolean; encoding?: BufferEncoding };
export function git(args: string[], cwd: string, opts: GitOpts & { soft: true }): string | null;
export function git(args: string[], cwd: string, opts?: GitOpts & { soft?: false }): string;
export function git(args: string[], cwd: string, opts?: GitOpts): string | null;
export function git(args: string[], cwd: string, opts: GitOpts = {}): string | null {
  try {
    return execFileSync('git', args, { cwd, encoding: opts.encoding ?? 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    if (opts.soft) return null;
    const { stderr, message } = e as Error & { stderr?: Buffer | string }; // execFileSync's error
    throw new ReviewroomError(`git ${args.join(' ')}: ${(stderr || message).toString().trim()}`, 500, { cause: e }); // the CLI prints one line, not a stack
  }
}
// Network fetches must never hang on an SSH passphrase / host-key prompt or a dead VPN.
export const gitNetworkEnv = () => ({
  ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND || 'ssh -o BatchMode=yes -o ConnectTimeout=10',
});

export function fetchRef(remote: string, refspec: string, cwd: string, transport?: GitHubTransport): string | null {
  try {
    execFileSync('git', [...transport?.args ?? [], 'fetch', '--quiet', '--end-of-options', transport?.url ?? remote, refspec], {
      cwd, stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000, env: transport?.env ?? gitNetworkEnv(),
    });
    return null;
  } catch (e) {
    const err = e as { stderr?: Buffer; code?: string };
    const detail = err.stderr?.toString().trim() || (err.code === 'ETIMEDOUT' ? 'Git fetch timed out' : 'Git fetch failed');
    return transport?.redact(detail) ?? detail;
  }
}
// `git grep --max-count` needs git >= 2.38 (Ubuntu 22.04 ships 2.34); cap in JS otherwise.
const GREP_MAX = (() => {
  const m = (git(['--version'], process.cwd(), { soft: true }) || '').match(/(\d+)\.(\d+)/);
  return !!m && (+m[1] > 2 || (+m[1] === 2 && +m[2] >= 38));
})();
const maxCount = (n: number) => (GREP_MAX ? [`--max-count=${n}`] : []);
const capPerFile = (hits: SearchHit[], n: number) => {
  if (GREP_MAX) return hits;
  const seen = new Map<string, number>();
  return hits.filter((h) => { const c = (seen.get(h.path) || 0) + 1; seen.set(h.path, c); return c <= n; });
};
// Every rev that reaches git argv passes through here: a leading `-` would be read as an option
// (`--output=...` writes files), so revs are restricted to ref/sha syntax.
export const isRev = (r: unknown): r is string => typeof r === 'string' && /^[\w@][\w./~^@{}+-]*$/.test(r);
/** A full SHA-1 can identify immutable file content. */
export const isFullSha = (rev: string) => /^[0-9a-f]{40}$/.test(rev);
export const checkRev = (r: unknown) => {
  if (isRev(r)) return r;
  throw new ReviewroomError(`invalid revision ${JSON.stringify(r)}`);
};
export const hasRef = (ref: string, cwd: string) => isRev(ref) && !!git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], cwd, { soft: true });
export const repoRoot = (from: string) => (git(['rev-parse', '--show-toplevel'], from, { soft: true }) || '').trim() || null;
export const WORKTREE = 'worktree';

export function defaultBase(repo: string) {
  for (const b of ['origin/main', 'origin/master', 'main', 'master', 'origin/app_master', 'app_master']) {
    if (git(['rev-parse', '--verify', '--quiet', b], repo, { soft: true })) return b;
  }
  return 'HEAD~1';
}

export const remoteUrl = (repo: string, remote: string) => git(['remote', 'get-url', remote], repo, { soft: true })?.trim() ?? '';

export function gitUrlHost(url: string): string | undefined {
  // Parse the scp form separately. URL.parse treats host:path as a URL scheme.
  return (url.includes('://') ? URL.parse(url)?.hostname : /^(?:[^@/:]+@)?([^/:]+):[^/]/.exec(url)?.[1])?.toLowerCase();
}

export function remoteHost(repo: string, remote: string): string | undefined {
  return gitUrlHost(git(['config', '--get', `remote.${remote}.url`], repo, { soft: true })?.trim() ?? '');
}

export function remoteName(repo: string, remote = 'origin') {
  const url = remoteUrl(repo, remote);
  const m = url.match(/[:/]([^/:]+\/[^/]+?)(\.git)?$/);
  if (m) return m[1];
  // no remote: the main checkout's name, so every worktree of the repo gets the same one
  const common = (git(['rev-parse', '--path-format=absolute', '--git-common-dir'], repo, { soft: true }) || '').trim();
  return path.basename(common ? path.dirname(common) : repo);
}

export function remoteDefaultBranch(repo: string, remote: string) {
  const r = (git(['symbolic-ref', '--quiet', `refs/remotes/${remote}/HEAD`], repo, { soft: true }) || '').trim();
  if (r) return r.replace(`refs/remotes/${remote}/`, '');
  for (const b of ['main', 'master', 'app_master']) if (git(['rev-parse', '--verify', '--quiet', `${remote}/${b}`], repo, { soft: true })) return b;
  return 'main';
}



const STATUS: Record<string, ChangedFile['status'] | undefined> = { A: 'added', D: 'deleted', R: 'renamed' };
/** `git diff -M -z --numstat` and `--name-status` of the same range -> changed files (status from the latter). */
export function parseDiff(numstat: string, nameStatus: string): ChangedFile[] {
  const status = new Map<string, ChangedFile['status']>();
  const ns = nameStatus.split('\0');
  for (let i = 0; i < ns.length; i++) {
    const st = ns[i];
    if (!st) continue;
    const p1 = ns[++i];
    const p2 = /^[RC]/.test(st) ? ns[++i] : null; // renames and copies list old, then new
    status.set(p2 || p1, STATUS[st[0]] ?? 'modified');
  }
  const files: ChangedFile[] = [];
  const parts = numstat.split('\0');
  for (let i = 0; i < parts.length; i++) {
    if (!parts[i]) continue;
    const [, a, d, name] = /^([^\t]*)\t([^\t]*)\t(.*)$/s.exec(parts[i])!; // a path may itself contain tabs
    const prev = name === '' ? parts[++i] : undefined; // a rename: old and new path follow as their own fields
    const file = name === '' ? parts[++i] : name;
    files.push({ path: file, prevPath: prev, additions: a === '-' ? 0 : +a, deletions: d === '-' ? 0 : +d, binary: a === '-', status: status.get(file) ?? (prev ? 'renamed' : 'modified') });
  }
  return files;
}

export type Provider = ReturnType<typeof makeProvider>;

export function makeProvider(repo: string, cfg: ReviewConfig) {
  const resolve = (ref: string) => (ref === WORKTREE ? WORKTREE : git(['rev-parse', checkRev(ref)], repo).trim());
  const head = resolve(cfg.head);
  const headCommit = head === WORKTREE ? git(['rev-parse', 'HEAD'], repo).trim() : head;
  const base = (git(['merge-base', resolve(cfg.base), headCommit], repo, { soft: true }) || resolve(cfg.base)).trim();
  const isWT = (r: string) => r === WORKTREE;
  const realRepo = fs.realpathSync(repo);
  return {
    base,
    head,
    meta(): Omit<ReviewMeta, 'routeId'> {
      // Without a PR title, the oldest commit of the range describes the change better than the latest fixup.
      const subject = isWT(head) ? 'Working tree changes'
        : (git(['log', '--reverse', '--format=%s', `${base}..${head}`], repo, { soft: true }) || '').split('\n')[0].trim() || git(['log', '-1', '--format=%s', head], repo).trim();
      return {
        title: cfg.title || subject,
        repo: remoteName(repo, cfg.remote),
        path: realRepo,
        author: cfg.author || (!isWT(head) ? git(['log', '-1', '--format=%an', head], repo).trim() : undefined),
        base,
        head,
        baseLabel: cfg.baseLabel || cfg.base,
        headLabel: cfg.headLabel || (isWT(head) ? 'working tree' : (git(['rev-parse', '--abbrev-ref', cfg.head], repo, { soft: true }) || cfg.head).trim()),
      };
    },
    commits(): Commit[] {
      if (isWT(head)) return [];
      const out = git(['log', '--reverse', '--format=%H%x1f%h%x1f%s%x1f%an%x1f%aI', `${base}..${head}`], repo).trim();
      return out ? out.split('\n').map((l) => { const [sha, short, subject, author, date] = l.split('\x1f'); return { sha, short, subject, author, date }; }) : [];
    },
    files(b: string, h: string): ChangedFile[] {
      const range = isWT(h) ? [checkRev(b)] : [checkRev(b), checkRev(h)];
      const files = parseDiff(git(['diff', '--numstat', '-M', '-z', '--end-of-options', ...range], repo), git(['diff', '--name-status', '-M', '-z', '--end-of-options', ...range], repo));
      if (isWT(h)) {
        const untracked = git(['ls-files', '--others', '--exclude-standard', '-z'], repo).split('\0').filter(Boolean);
        for (const p of untracked) {
          // nested repos are listed as `dir/`
          if (p.endsWith('/') || !fs.statSync(path.join(repo, p)).isFile()) continue;
          const buf = fs.readFileSync(path.join(repo, p));
          // same heuristic as git: a NUL in the first 8000 bytes means binary
          const binary = buf.subarray(0, 8000).includes(0);
          files.push({ path: p, additions: binary ? 0 : buf.toString('utf8').split('\n').length, deletions: 0, binary, status: 'added' });
        }
      }
      return files;
    },
    /** The range's diff for the client to render from; prefixes and colour pinned against the user's git config. */
    patch(b: string, h: string, ws: boolean): string {
      const range = isWT(h) ? [checkRev(b)] : [checkRev(b), checkRev(h)];
      return git(['-c', 'core.quotePath=false', 'diff', '-M', '--no-color', '--no-ext-diff', '--src-prefix=a/', '--dst-prefix=b/', ...(ws ? ['-w'] : []), '--end-of-options', ...range], repo);
    },
    read(rev: string, p: string): string | null {
      if (isWT(rev)) {
        let full;
        try {
          full = fs.realpathSync(path.resolve(repo, p));
        } catch {
          return null;
        }
        if (!full.startsWith(realRepo + path.sep) || !fs.statSync(full).isFile()) return null;
        return fs.readFileSync(full, 'utf8');
      }
      return git(['show', '--end-of-options', `${checkRev(rev)}:${p}`], repo, { soft: true });
    },
    search(q: unknown, rev: string, symbol?: boolean, limit = 60): SearchHit[] {
      if (typeof q !== 'string') return [];
      const r = isWT(rev) ? [] : [checkRev(rev)];
      const esc = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      // -z: `[<rev>:]<path>\0<line>\0<text>`, so paths containing `:<n>:` parse correctly
      const grep = (opts: string[], pattern: string, kind: SearchHit['kind']) =>
        (git(['grep', '-n', '-z', '-I', ...opts, '-e', pattern, ...r], repo, { soft: true }) || '')
          .split('\n')
          .filter(Boolean)
          .map((l) => {
            const [name, line, ...text] = l.split('\0');
            if (!text.length) return null;
            const file = !isWT(rev) && name.startsWith(rev + ':') ? name.slice(rev.length + 1) : name;
            return { path: file, line: +line, text: text.join('\0').trim().slice(0, 240), rev, kind };
          })
          .filter((h) => h !== null);
      let hits: SearchHit[] = [];
      if (symbol) {
        const def = `(func|type|class|def|interface|struct|enum|message|service|const|let|var|fn|trait|object)[[:space:]]+(\\([^)]*\\)[[:space:]]*)?${esc}([^[:alnum:]_]|$)`;
        hits = capPerFile(grep(['-E', ...maxCount(20)], def, 'definition'), 20);
        const refs = capPerFile(grep(['-w', '-F', ...maxCount(10)], q, 'reference'), 10);
        for (const x of refs) if (!hits.some((y) => y.path === x.path && y.line === x.line)) hits.push(x);
      } else hits = capPerFile(grep(['-i', '-F', ...maxCount(20)], q, 'text'), 20);
      return hits.slice(0, limit);
    },
    tree(rev: string): string[] {
      if (isWT(rev)) return git(['ls-files'], repo).split('\n').filter(Boolean);
      return git(['ls-tree', '-r', '--name-only', '--end-of-options', checkRev(rev)], repo).split('\n').filter(Boolean);
    },
  };
}
