// The build id and the service worker's precache list (scripts/build.ts).
import { expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dist = new URL('../dist/', import.meta.url).pathname;
const id = () => JSON.parse(fs.readFileSync(dist + 'build-info.json', 'utf8')).id;

test('the worker carries the build id and precaches only files that exist', () => {
  const sw = fs.readFileSync(dist + 'sw.js', 'utf8');
  expect(id()).toMatch(/^[0-9a-f]{12}$/);
  expect(sw).toContain(id());
  const list: string[] = JSON.parse(sw.match(/\["\/_rr\/[^\]]*\]/)![0]);
  expect(list).toContain('/_rr/reviewroom.js');
  // The shell includes the shared hub/review chunk, the three presentations and the editor. Grammars load lazily.
  const chunks = list.filter((p) => p.startsWith('/_rr/chunks/'));
  for (const form of ['presentation', 'phone', 'turned', 'editor']) expect(chunks.some((p) => p.startsWith(`/_rr/chunks/${form}-`))).toBe(true);
  expect(chunks.length).toBeLessThanOrEqual(10);
  expect(sw).not.toMatch(/\bexport\b/); // registered as a classic worker
  for (const p of list) expect(fs.existsSync(dist + p.slice('/_rr/'.length))).toBe(true);
});

test('rebuilding the same source gives the same id', () => {
  // as `bun run build` does: from the package root (chunk hashes follow the cwd) and without bun test's NODE_ENV=test,
  // into a temp dir so the dist/ other test files use stays intact
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-build-'));
  const { NODE_ENV: _, ...env } = process.env;
  try {
    expect(Bun.spawnSync(['bun', 'scripts/build.ts'], { cwd: new URL('..', import.meta.url).pathname, env: { ...env, RR_DIST: out } }).exitCode).toBe(0);
    expect(JSON.parse(fs.readFileSync(path.join(out, 'build-info.json'), 'utf8')).id).toBe(id());
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
});
