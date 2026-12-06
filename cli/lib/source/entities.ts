// The code entities of one revision (functions, types, methods, ...) and the calls between them, from `sem graph`
// (Tree-sitter, every language it parses), and on demand who may call one of them (`sem find --callers`). sem runs per
// query and exits: no process stays resident. Each cached revision keeps its frozen snapshot (sem answers from its
// files); sem's cache, config and telemetry seed live in the snapshot's temporary directory, so nothing is written to
// the reviewed repository or the reviewer's home, and all of it is deleted with the snapshot.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { z } from 'zod';
import { PKG } from '../paths';
import { holdSnapshot } from './snapshot';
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

const semPackage = () => path.dirname(Bun.resolveSync('@ataraxy-labs/sem/package.json', PKG));
const semBinary = () => path.join(semPackage(), 'vendor', process.platform === 'win32' ? 'sem.exe' : 'sem');
let semReady: Promise<string> | undefined;

/** The shipped platform binary, independent of PATH. `@ataraxy-labs/sem` downloads it in its postinstall, which a
 *  package manager blocks unless the installing project trusts it (a global `bun add`, an npm install): then its
 *  installer runs once here, on first use. */
function ensureSem(): Promise<string> {
  return (semReady ??= (async () => {
    const bin = semBinary();
    if (fs.existsSync(bin)) return bin;
    await execute(process.execPath, [path.join(semPackage(), 'scripts', 'postinstall.mjs')], { cwd: semPackage(), timeout: 120_000 }).catch(() => undefined);
    if (fs.existsSync(bin)) return bin;
    semReady = undefined; // try again next time: the network may be back
    throw new Error('sem is not installed (its install step was blocked): run `bun pm trust @ataraxy-labs/sem` where reviewroom is installed');
  })());
}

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
async function runSem(root: string, scratch: string, args: string[]) {
  const env = {
    PATH: process.env.PATH ?? '', HOME: scratch, XDG_CONFIG_HOME: path.join(scratch, 'config'), XDG_CACHE_HOME: path.join(scratch, 'cache'),
    XDG_DATA_HOME: path.join(scratch, 'data'), SEM_CACHE_DIR: path.join(scratch, 'sem'), DO_NOT_TRACK: '1',
    // Windows needs its system root to start a process; its profile and temp directories go to scratch too
    ...(process.platform === 'win32' && { SystemRoot: process.env.SystemRoot ?? '', USERPROFILE: scratch, APPDATA: scratch, LOCALAPPDATA: scratch, TEMP: scratch, TMP: scratch }),
  };
  const { stdout } = await execute(await ensureSem(), args, { cwd: root, env, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024, timeout: 120_000 });
  return stdout;
}

/** What sem says of an entity's callers beyond the graph's calls: whether that set is complete, why not (reason codes
 *  with how many uses each), and the places that may call it (a name used as a value, an untyped `x.name()`, ...). */
export type CallerEvidence = {
  complete: boolean;
  reasons: { code: string; count: number }[];
  possible: { path: string; line: number; sites: string[] }[];
};
const Found = z.array(z.object({
  complete: z.boolean(),
  incomplete_because: z.array(z.object({ code: z.string(), detail: z.string().default('') })).default([]),
  possible_callers: z.array(z.object({ file: z.string(), start_line: z.number(), sites: z.array(z.object({ kind: z.string() })).default([]) })).default([]),
}));

/** Parse `sem find --callers --json`; null when sem couldn't tell which entity was meant. Exported for tests. */
export function parseCallers(json: string): CallerEvidence | null {
  const raw: unknown = JSON.parse(json);
  if (!Array.isArray(raw)) return null; // { resolved: false, candidates | near_matches }
  const [f] = Found.parse(raw);
  if (!f) return null;
  return {
    complete: f.complete,
    // sem's detail starts with how many uses it counted ("7 call by bare name not bound ...")
    reasons: f.incomplete_because.map((r) => ({ code: r.code, count: parseInt(r.detail, 10) || 0 })),
    possible: f.possible_callers.map((p) => ({ path: p.file.replaceAll('\\', '/'), line: Math.max(1, p.start_line), sites: [...new Set(p.sites.map((s) => s.kind))] })),
  };
}

/** A revision's graph, and caller evidence on demand (cached per entity; null if sem can't answer). */
export type SemIndex = { graph: EntityGraph; callers(id: string): Promise<CallerEvidence | null> };

// at most this many `sem find` processes at once, across revisions
const LANES = 6;
let busy = 0;
const waiting: (() => void)[] = [];
async function lane<T>(run: () => Promise<T>): Promise<T> {
  if (busy >= LANES) await new Promise<void>((r) => waiting.push(r));
  busy++;
  try {
    return await run();
  } finally {
    busy--;
    waiting.shift()?.();
  }
}

/** Build a revision's index: its snapshot is held until `release`. */
async function build(repo: string, revision: string, own: { release?: () => void }): Promise<SemIndex> {
  const { snapshot, release } = holdSnapshot(repo, revision);
  own.release = release;
  const scratch = path.dirname(snapshot.root), sem = (args: string[]) => runSem(snapshot.root, scratch, args);
  const graph = parseGraph(await sem(['graph', '--json']));
  const asked = new Map<string, Promise<CallerEvidence | null>>();
  const callers = (id: string) => {
    const e = graph.entities.get(id);
    if (!e) return Promise.resolve(null);
    // `Owner.name` within its file narrows it as far as sem can; a failure is an unknown, not an error
    const owner = e.parent ? graph.entities.get(e.parent)?.name : undefined;
    const ask = () => lane(() => sem(['find', owner ? `${owner}.${e.name}` : e.name, '--in', e.path, '--callers', '--json'])).then(parseCallers).catch(() => null);
    return asked.get(id) ?? asked.set(id, ask()).get(id)!;
  };
  return { graph, callers };
}

const MAX = 4, TTL = 30_000;
type Entry = { index: Promise<SemIndex>; settled?: number; failed?: boolean; release?: () => void };
const indexes = new Map<string, Entry>();
/** A build in flight is shared; a commit's index is kept; a failure, or a working tree's index, for TTL. */
const fresh = (e: Entry, revision: string) => e.settled === undefined || (!e.failed && revision !== WORKTREE) || Date.now() - e.settled < TTL;
const drop = (key: string) => { indexes.get(key)?.release?.(); indexes.delete(key); };

/** The sem index of `revision` (a commit, or the working tree), cached per repository and revision: the last few are
 *  kept, each with its snapshot on disk. */
export function semIndex(repo: string, revision: string): Promise<SemIndex> {
  const key = repo + '\0' + revision, hit = indexes.get(key);
  if (hit && fresh(hit, revision)) {
    indexes.delete(key);
    indexes.set(key, hit); // most recently used last
    return hit.index;
  }
  drop(key);
  // build() sets `release` on the entry before its first await
  const own: Pick<Entry, 'release'> = {};
  const entry: Entry = Object.assign(own, { index: build(repo, revision, own) });
  entry.index.then(() => { entry.settled = Date.now(); }, () => { entry.settled = Date.now(); entry.failed = true; entry.release?.(); });
  indexes.set(key, entry);
  while (indexes.size > MAX) drop(indexes.keys().next().value!);
  return entry.index;
}

/** The entity graph of `revision`. */
export const entityGraph = (repo: string, revision: string): Promise<EntityGraph> => semIndex(repo, revision).then((i) => i.graph);
