import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { checkRev, git, WORKTREE } from '../git';

export type SourceFile = { path: string; absolute: string };
type Snapshot = { root: string; repo: string; revision: string; files: SourceFile[]; excluded: string[]; skipped: string[] };
type Save = (p: string, content: Buffer) => void;

function worktree(s: Snapshot, save: Save) {
  const names = new Set(git(['ls-files', '--cached', '--others', '--exclude-standard', '-z'], s.repo).split('\0').filter(Boolean));
  for (const p of names) {
    try {
      const full = fs.realpathSync(path.join(s.repo, p));
      if (!full.startsWith(s.repo + path.sep) || !fs.statSync(full).isFile()) { s.skipped.push(p); continue; }
      save(p, fs.readFileSync(full));
    } catch { s.skipped.push(p); }
  }
}

// a file larger than this is data or generated, never worth indexing; blobs are read in batches up to BATCH bytes (one
// read of every blob at once overruns the pipe's buffer on a repository with large files)
const LARGE = 4 * 1024 * 1024, BATCH = 64 * 1024 * 1024;

function commit(s: Snapshot, save: Save) {
  const entries = git(['ls-tree', '-r', '-l', '-z', s.revision], s.repo).split('\0').filter(Boolean).flatMap((entry) => {
    const tab = entry.indexOf('\t'), p = entry.slice(tab + 1), [mode, type, oid, size] = entry.slice(0, tab).split(/ +/);
    if (type !== 'blob' || mode === '120000') { s.skipped.push(p); return []; }
    if (Number(size) > LARGE) { s.excluded.push(p); return []; }
    return [{ path: p, oid, size: Number(size) }];
  });
  for (let i = 0; i < entries.length;) {
    let total = 0, j = i;
    while (j < entries.length && (j === i || total + entries[j].size <= BATCH)) total += entries[j++].size;
    readBlobs(s, entries.slice(i, j), save, total);
    i = j;
  }
}

function readBlobs(s: Snapshot, entries: { path: string; oid: string }[], save: Save, total: number) {
  const bytes = execFileSync('git', ['cat-file', '--batch'], { cwd: s.repo, input: entries.map((e) => e.oid + '\n').join(''), maxBuffer: total + entries.length * 100 + 1024 * 1024 });
  let offset = 0;
  for (const entry of entries) {
    const end = bytes.indexOf(10, offset), size = Number(bytes.subarray(offset, end).toString().split(' ')[2]);
    if (end < 0 || !Number.isSafeInteger(size) || size < 0 || end + 1 + size >= bytes.length) throw new Error('invalid git blob response');
    save(entry.path, bytes.subarray(end + 1, end + 1 + size));
    offset = end + 1 + size + 1;
  }
}

// held snapshots' directories: removed on release, or when the process exits (a signal exits through process.exit)
const held = new Set<string>();
const remove = (dir: string) => { held.delete(dir); fs.rmSync(dir, { recursive: true, force: true }); };
process.on('exit', () => { for (const dir of held) remove(dir); });

/** Capture exact bytes without checking out a revision or applying archive export-ignore/export-subst attributes. The
 *  copy lives until `release()`: for a tool that answers from its files later. */
export function holdSnapshot(repo: string, revision: string): { snapshot: Snapshot; release: () => void } {
  const real = fs.realpathSync(repo), rev = revision === WORKTREE ? WORKTREE : git(['rev-parse', checkRev(revision)], real).trim();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-source-'));
  held.add(dir);
  const root = path.join(dir, 'tree');
  fs.mkdirSync(root);
  const snapshot: Snapshot = { root, repo: real, revision: rev, files: [], excluded: [], skipped: [] };
  const save: Save = (p, content) => {
    if (content.subarray(0, 8000).includes(0)) { snapshot.excluded.push(p); return; }
    const absolute = path.join(root, p);
    fs.mkdirSync(path.dirname(absolute), { recursive: true });
    fs.writeFileSync(absolute, content);
    snapshot.files.push({ path: p, absolute });
  };
  try {
    if (rev === WORKTREE) worktree(snapshot, save);
    else commit(snapshot, save);
  } catch (e) {
    remove(dir);
    throw e;
  }
  return { snapshot, release: () => remove(dir) };
}
