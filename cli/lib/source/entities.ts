// The code entities of one revision (functions, types, methods, ...) and the calls between them, from `sem graph`
// (Tree-sitter, every language it parses). It runs once per revision in a frozen snapshot and exits: nothing stays
// resident. Its cache, config and telemetry seed live in the snapshot's temporary directory, so nothing is written to
// the reviewed repository or the reviewer's home, and it is deleted with the snapshot.
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { z } from 'zod';
import { PKG } from '../paths';
import { withSnapshot } from './snapshot';
import { WORKTREE } from '../git';

const execute = promisify(execFile);

const Entity = z.object({
  id: z.string(), name: z.string(), entityType: z.string(), filePath: z.string(),
  parentId: z.string().optional(), startLine: z.number().int().nonnegative(), endLine: z.number().int().nonnegative(), // 0 on a few odd entities
});
const Graph = z.object({
  entities: z.array(Entity),
  edges: z.array(z.object({ fromEntity: z.string(), toEntity: z.string(), refType: z.string() })),
});

/** One code entity. Lines are 1-based and inclusive. */
export type CodeEntity = { id: string; name: string; kind: string; path: string; line: number; endLine: number; parent?: string };
/** Entities by id, and who calls whom (both directions), for one revision. */
export type EntityGraph = { entities: Map<string, CodeEntity>; callers: Map<string, string[]>; callees: Map<string, string[]> };

/** The shipped platform binary (`@ataraxy-labs/sem` downloads it on install), independent of PATH. */
export const semBinary = () =>
  path.join(path.dirname(Bun.resolveSync('@ataraxy-labs/sem/package.json', PKG)), 'vendor', process.platform === 'win32' ? 'sem.exe' : 'sem');

// sem also emits prose and data (Markdown headings, YAML/JSON/TOML keys), object-literal keys, re-exports and test
// cases named by their titles. The palette lists declarations only.
const DATA = /\.(md|markdown|mdx|json|jsonc|json5|ya?ml|toml|xml|svg|html?|txt|csv|ini|cfg|lock)$/i;
const NOT_CODE = new Set(['heading', 'section', 'preamble', 'chunk', 'element', 'property', 'export', 'test', 'test_suite', 'test_hook']);
const isCode = (e: z.infer<typeof Entity>) => !NOT_CODE.has(e.entityType) && !DATA.test(e.filePath);

/** Parse `sem graph --json` output into the code-only graph. Exported for tests. */
export function parseGraph(json: string): EntityGraph {
  const g = Graph.parse(JSON.parse(json));
  const entities = new Map<string, CodeEntity>();
  for (const e of g.entities) if (isCode(e))
    entities.set(e.id, { id: e.id, name: e.name, kind: e.entityType, path: e.filePath.replaceAll('\\', '/'), line: Math.max(1, e.startLine), endLine: Math.max(1, e.startLine, e.endLine), ...(e.parentId && { parent: e.parentId }) });
  const callers = new Map<string, string[]>(), callees = new Map<string, string[]>();
  const add = (m: Map<string, string[]>, k: string, v: string) => (m.get(k) ?? m.set(k, []).get(k)!).push(v);
  for (const e of g.edges) {
    if (e.refType !== 'calls' || !entities.has(e.fromEntity) || !entities.has(e.toEntity) || e.fromEntity === e.toEntity) continue;
    add(callees, e.fromEntity, e.toEntity);
    add(callers, e.toEntity, e.fromEntity);
  }
  return { entities, callers, callees };
}

/** Run sem on a snapshot root. Offline and isolated: a minimal environment, HOME and every cache in `scratch`. */
async function runSem(root: string, scratch: string) {
  const env = {
    PATH: process.env.PATH ?? '', HOME: scratch, XDG_CONFIG_HOME: path.join(scratch, 'config'), XDG_CACHE_HOME: path.join(scratch, 'cache'),
    XDG_DATA_HOME: path.join(scratch, 'data'), SEM_CACHE_DIR: path.join(scratch, 'sem'), DO_NOT_TRACK: '1',
    // Windows needs its system root to start a process; its profile and temp directories go to scratch too
    ...(process.platform === 'win32' && { SystemRoot: process.env.SystemRoot ?? '', USERPROFILE: scratch, APPDATA: scratch, LOCALAPPDATA: scratch, TEMP: scratch, TMP: scratch }),
  };
  const { stdout } = await execute(semBinary(), ['graph', '--json'], { cwd: root, env, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024, timeout: 120_000 });
  return stdout;
}

const MAX = 4, TTL = 30_000;
type Entry = { graph: Promise<EntityGraph>; settled?: number; failed?: boolean };
const graphs = new Map<string, Entry>();
/** A run in flight is shared; a commit's graph is kept; a failure, or a working tree's graph, for TTL. */
const fresh = (e: Entry, revision: string) => e.settled === undefined || (!e.failed && revision !== WORKTREE) || Date.now() - e.settled < TTL;

/** The entity graph of `revision` (a commit, or the working tree), cached per repository and revision. */
export function entityGraph(repo: string, revision: string): Promise<EntityGraph> {
  const key = repo + '\0' + revision, hit = graphs.get(key);
  graphs.delete(key);
  if (hit && fresh(hit, revision)) {
    graphs.set(key, hit); // most recently used last
    return hit.graph;
  }
  const entry: Entry = { graph: withSnapshot(repo, revision, async (s) => parseGraph(await runSem(s.root, path.dirname(s.root)))) };
  entry.graph.then(() => { entry.settled = Date.now(); }, () => { entry.settled = Date.now(); entry.failed = true; });
  graphs.set(key, entry);
  while (graphs.size > MAX) graphs.delete(graphs.keys().next().value!);
  return entry.graph;
}
