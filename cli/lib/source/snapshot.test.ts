import { afterAll, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { holdSnapshot } from './snapshot.ts';

const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rr-snapshot-')));
afterAll(() => fs.rmSync(repo, { recursive: true, force: true }));
const g = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'ignore' });

test("a commit's text files, byte for byte; binaries, files over 4 MB, symlinks and the working tree's edits left out", () => {
  g('init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(repo, 'a.go'), 'package a\n');
  fs.mkdirSync(path.join(repo, 'sub'));
  fs.writeFileSync(path.join(repo, 'sub', 'b.ts'), 'export const b = "\u00e9";\n');
  fs.writeFileSync(path.join(repo, 'big.txt'), 'x'.repeat(5 * 1024 * 1024));
  fs.writeFileSync(path.join(repo, 'bin.dat'), Buffer.from([1, 0, 2]));
  fs.symlinkSync('a.go', path.join(repo, 'link.go'));
  g('add', '.');
  g('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '-m', 'a');
  fs.writeFileSync(path.join(repo, 'a.go'), 'package edited\n');
  const { snapshot, release } = holdSnapshot(repo, 'HEAD');
  try {
    expect(snapshot.files.map((f) => f.path).sort()).toEqual(['a.go', 'sub/b.ts']);
    expect(fs.readFileSync(path.join(snapshot.root, 'a.go'), 'utf8')).toBe('package a\n');
    expect(fs.readFileSync(path.join(snapshot.root, 'sub', 'b.ts'), 'utf8')).toBe('export const b = "\u00e9";\n');
    expect(snapshot.excluded.sort()).toEqual(['big.txt', 'bin.dat']);
    expect(snapshot.skipped).toEqual(['link.go']);
  } finally {
    release();
  }
  expect(fs.existsSync(snapshot.root)).toBe(false);
});
