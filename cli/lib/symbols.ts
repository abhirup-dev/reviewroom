// Symbol search for the palette's @ mode: every declaration at the review's head, ranked by how close it is to the
// review. Tiers: what the diff changed, what the agent's report and walkthrough link (rr:sym, or rr:code/rr:file line
// ranges), what is within two calls of either, then the rest of the repository. The index is syntax only (sem).
import { snapshot as fuzzySnapshot, go, type SnapshotKeys } from 'fuzzysort';
import { parseRef, symbolQuery } from '../../src/kernel/refs/refs.shared.ts';
import type { CodeSymbol, SymbolSearch, SymbolTier } from '../../src/kernel/state/model.shared.ts';
import type { CodeEntity, EntityGraph } from './source/entities.ts';

type Spans = Map<string, [start: number, end: number][]>;
const HOPS = 2;
const ORDER: SymbolTier[] = ['changed', 'documented', 'nearby', 'repo'];
// Closeness to the review nudges the fuzzy score; a much better name match still wins.
const BONUS: Record<SymbolTier, number> = { changed: 0.15, documented: 0.1, nearby: 0.05, repo: 0 };

/** A path as git prints it in a diff header: C-quoted when it holds `"`, `\` or control characters, and followed by
 *  a tab when it holds a space. */
function headerPath(raw: string) {
  const p = raw.replace(/\t$/, '');
  if (!p.startsWith('"')) return p;
  const esc: Record<string, number> = { n: 10, t: 9, r: 13, '"': 34, '\\': 92 }, bytes: number[] = [];
  for (let i = 1; i < p.length - 1; i++) {
    const oct = p[i] === '\\' && /^[0-7]{3}/.exec(p.slice(i + 1));
    if (oct) { bytes.push(parseInt(oct[0], 8)); i += 3; }
    else if (p[i] === '\\') { i++; bytes.push(esc[p[i]] ?? p.charCodeAt(i)); }
    else bytes.push(...Buffer.from(p[i]));
  }
  return Buffer.from(bytes).toString('utf8');
}

/** Head-side lines each file's hunks add, or delete at, from a unified diff (git format); context lines don't count.
 *  A deletion marks the head line now in its place. Deleted files have no head side. */
export function changedSpans(patch: string): Spans {
  const out: Spans = new Map();
  let file: string | null = null, line = 0, oldLeft = 0, newLeft = 0;
  const mark = (n: number) => {
    if (!file) return;
    const spans = out.get(file) ?? out.set(file, []).get(file)!, last = spans.at(-1);
    if (last && n <= last[1] + 1) last[1] = Math.max(last[1], n);
    else spans.push([n, n]);
  };
  for (const raw of patch.split('\n')) {
    if (oldLeft > 0 || newLeft > 0) { // a hunk body: `+++` or `@@` here is content
      if (raw[0] === '+') { mark(line++); newLeft--; }
      else if (raw[0] === '-') { mark(Math.max(1, line)); oldLeft--; }
      else if (raw[0] !== '\\') { line++; oldLeft--; newLeft--; }
      continue;
    }
    if (raw.startsWith('+++ ')) {
      const p = headerPath(raw.slice(4));
      file = p === '/dev/null' ? null : p.replace(/^b\//, '');
      continue;
    }
    const m = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(raw);
    if (m) { oldLeft = m[1] === undefined ? 1 : +m[1]; line = +m[2]; newLeft = m[3] === undefined ? 1 : +m[3]; }
  }
  return out;
}

const overlaps = (e: CodeEntity, [s, t]: [number, number]) => e.line <= t && e.endLine >= s;

/** The entities a line range points at: those inside it, else the innermost one it overlaps. */
function inRange(byPath: Map<string, CodeEntity[]>, path: string, start: number, end: number): CodeEntity[] {
  const here = byPath.get(path) ?? [];
  const inside = here.filter((e) => e.line >= start && e.endLine <= end);
  return inside.length ? inside : here.filter((e) => overlaps(e, [start, end])).sort((a, b) => a.endLine - a.line - (b.endLine - b.line)).slice(0, 1);
}

/** The entities an `rr:sym` name declares, narrowed by its path or owner like the link checker narrows hits. */
function named(graph: EntityGraph, byName: Map<string, CodeEntity[]>, name: string): CodeEntity[] {
  const { word, path, owner } = symbolQuery(name);
  return (byName.get(word) ?? []).filter((e) =>
    (!path || e.path === path || e.path.endsWith('/' + path)) &&
    (!owner || (e.parent && graph.entities.get(e.parent)?.name === owner) || e.path.split('/').includes(owner)));
}

/** The declarations an `rr:sym` name (`Name`, `Owner.Name`, `path:Name`) names. */
export function declarationsNamed(graph: EntityGraph, name: string): CodeEntity[] {
  const { word } = symbolQuery(name);
  return named(graph, new Map([[word, [...graph.entities.values()].filter((e) => e.name === word)]]), name);
}

/** Each entity's tier. `refs`: the review's rr: links; a line range counts only when it is at the indexed head. */
export function tierSymbols(graph: EntityGraph, changed: Spans, refs: readonly string[], atHead: (rev: string) => boolean): Map<string, SymbolTier> {
  const byPath = new Map<string, CodeEntity[]>(), byName = new Map<string, CodeEntity[]>();
  for (const e of graph.entities.values()) {
    (byPath.get(e.path) ?? byPath.set(e.path, []).get(e.path)!).push(e);
    (byName.get(e.name) ?? byName.set(e.name, []).get(e.name)!).push(e);
  }
  const tiers = new Map<string, SymbolTier>();
  const mark = (es: Iterable<CodeEntity>, t: SymbolTier) => { for (const e of es) if (!tiers.has(e.id)) tiers.set(e.id, t); };
  for (const [path, spans] of changed) mark((byPath.get(path) ?? []).filter((e) => spans.some((s) => overlaps(e, s))), 'changed');
  for (const ref of refs) {
    const r = parseRef(ref);
    if (r?.type === 'sym') mark(named(graph, byName, r.name), 'documented');
    else if ((r?.type === 'code' || r?.type === 'file') && r.start && atHead(r.rev)) mark(inRange(byPath, r.path, r.start, r.end ?? r.start), 'documented');
  }
  let frontier = [...tiers.keys()];
  for (let hop = 0; hop < HOPS && frontier.length; hop++) {
    const next: string[] = [];
    for (const id of frontier) for (const n of [...(graph.callers.get(id) ?? []), ...(graph.callees.get(id) ?? [])]) {
      if (tiers.has(n)) continue;
      tiers.set(n, 'nearby');
      next.push(n);
    }
    frontier = next;
  }
  return tiers;
}


/** The ranked search over one graph and its tiers; build once per review state, query per keystroke. */
export function symbolIndex(graph: EntityGraph, tiers: ReadonlyMap<string, SymbolTier>) {
  const rows: CodeSymbol[] = [...graph.entities.values()].map((e) => {
    const container = e.parent ? graph.entities.get(e.parent)?.name : undefined;
    return { name: e.name, kind: e.kind, path: e.path, line: e.line, endLine: e.endLine, ...(container && { container }), tier: tiers.get(e.id) ?? 'repo' };
  });
  const counts = Object.fromEntries(ORDER.map((t) => [t, 0])) as Record<SymbolTier, number>;
  for (const r of rows) counts[r.tier]++;
  const rank = (r: CodeSymbol) => ORDER.indexOf(r.tier);
  const near = rows.filter((r) => r.tier !== 'repo').sort((a, b) => rank(a) - rank(b) || a.path.localeCompare(b.path) || a.line - b.line);
  const searchable: SnapshotKeys<CodeSymbol> = fuzzySnapshot(rows, { keys: ['name', (r) => (r.container ? `${r.container}.${r.name}` : r.name), 'path'] });
  return (query: string, limit = 100): SymbolSearch => {
    const q = query.trim();
    // No query: what the review touches, closest first. The rest of the repository needs a query.
    if (!q) return { symbols: near.slice(0, limit), tiers: counts };
    // The name, `Container.name`, or (weaker) the path; an exact name beats any closeness to the review.
    const exact = q.toLowerCase();
    const hits = go(q, searchable, { limit: 0, threshold: 0.2, scoreFn: (r) => Math.max(r[0]?.score ?? 0, r[1]?.score ?? 0, (r[2]?.score ?? 0) * 0.6) });
    const scored = hits.map((h) => ({ row: h.obj, score: h.score + BONUS[h.obj.tier] + (h.obj.name.toLowerCase() === exact ? 0.3 : 0) }));
    scored.sort((a, b) => b.score - a.score || rank(a.row) - rank(b.row) || a.row.path.localeCompare(b.row.path) || a.row.line - b.row.line);
    return { symbols: scored.slice(0, limit).map((s) => s.row), tiers: counts };
  };
}

type Source = {
  repo: string; resolve: (rev: string) => string; refs: () => readonly string[];
  patch: (base: string, head: string) => string;
  /** Files the range adds, untracked ones included (a working tree's diff leaves those out). */
  added: (base: string, head: string) => string[];
};

/** The review's symbol search: resolves the range (a bad revision throws), builds or reuses the head's index and
 *  tiers, then queries. An index that can't be built is reported in `error`. */
export function reviewSymbols(src: Source, graphOf: (repo: string, rev: string) => Promise<EntityGraph>) {
  let last: { key: string; graph: EntityGraph; search: ReturnType<typeof symbolIndex> } | null = null;
  return async (query: string, base: string, head: string, limit?: number): Promise<SymbolSearch> => {
    const b = src.resolve(base), h = src.resolve(head);
    try {
      const graph = await graphOf(src.repo, h), refs = src.refs();
      const key = `${b}\0${h}\0${refs.join('\n')}`;
      if (last?.key !== key || last.graph !== graph) {
        const changed = changedSpans(src.patch(b, h));
        for (const p of src.added(b, h)) changed.set(p, [[1, Number.MAX_SAFE_INTEGER]]);
        const atHead = (rev: string) => rev === 'head' || rev === head || rev === h || (rev.length >= 7 && h.startsWith(rev));
        last = { key, graph, search: symbolIndex(graph, tierSymbols(graph, changed, refs, atHead)) };
      }
      return last.search(query, limit);
    } catch (e) {
      return { symbols: [], tiers: { changed: 0, documented: 0, nearby: 0, repo: 0 }, error: e instanceof Error ? e.message : String(e) };
    }
  };
}
