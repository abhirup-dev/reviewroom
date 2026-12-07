// Call graphs for a review: one question, "the graph around this declaration, so many hops each way", answered from
// the sem index of the range's head and marked against its base. A further hop is the same question rooted at a node's
// id. See tree.ts for the walk; source/entities.ts for the index.
import type { CallGraph, CallQuery } from '../../../src/kernel/state/model.shared.ts';
import { semIndex, type SemIndex } from '../source/entities.ts';
import { changedSpans, declarationsNamed } from '../symbols.ts';
import { markSites } from './sites.ts';
import { annotate, describe, entityAt, entityById, evidenceIds, walk, type WalkOptions } from './tree.ts';

/** Hops each way when a query doesn't say, and the most it may ask for. */
export const HOPS = 5, MAX_HOPS = 16;

export type CallSource = {
  repo: string;
  /** A revision as the index names it; throws on a bad one. */
  resolve: (rev: string) => string;
  patch: (base: string, head: string) => string;
  /** Files the range adds, untracked ones included. */
  added: (base: string, head: string) => string[];
  /** A file at a revision, null when it isn't there: where each call happens is read from the head's text. */
  read?: (rev: string, path: string) => string | null;
};

const hops = (n: number | undefined) => Math.min(Math.max(Number.isFinite(n) ? Math.trunc(n!) : HOPS, 0), MAX_HOPS);
const empty = (up: number, down: number, error: string): CallGraph => ({ root: null, callers: { nodes: [] }, callees: { nodes: [] }, up, down, error });

/** The review's call graphs: resolves the range (a bad revision throws), then answers from the head's index and the
 *  base's (when it has one). A graph that can't be built is reported in `error`. */
export function reviewCalls(src: CallSource, indexOf: (repo: string, rev: string) => Promise<SemIndex> = semIndex) {
  let spans: { key: string; changed: Map<string, [number, number][]> } | null = null;
  const changedIn = (b: string, h: string) => {
    if (spans?.key !== b + '\0' + h) {
      const changed = changedSpans(src.patch(b, h));
      for (const p of src.added(b, h)) changed.set(p, [[1, Number.MAX_SAFE_INTEGER]]);
      spans = { key: b + '\0' + h, changed };
    }
    return spans.changed;
  };
  return async (q: CallQuery, base: string, head: string): Promise<CallGraph> => {
    const b = src.resolve(base), h = src.resolve(head), up = hops(q.up), down = hops(q.down);
    try {
      const [index, before] = await Promise.all([indexOf(src.repo, h), b === h ? null : indexOf(src.repo, b).catch(() => null)]);
      const { graph } = index;
      const changed = changedIn(b, h);
      const o: WalkOptions = { base: before?.graph, changed: (e) => !!changed.get(e.path)?.some(([s, t]) => e.line <= t && e.endLine >= s) };
      // a name that several declarations share: the one the diff touches, else the first by path
      const byName = () => declarationsNamed(graph, q.name!).sort((x, y) => Number(o.changed!(y)) - Number(o.changed!(x)) || x.path.localeCompare(y.path) || x.line - y.line)[0];
      const root = q.id ? entityById(graph, q.id) : q.name ? byName() : q.path && q.line ? entityAt(graph, q.path, q.line) : undefined;
      if (!root) return empty(up, down, q.id ? 'That declaration is no longer in the code' : q.name ? `No declaration of ${q.name}` : 'No declaration there');
      const callers = walk(graph, root, 'callers', up, o), callees = walk(graph, root, 'callees', down, o);
      if (up > 0) {
        const ids = evidenceIds(callers);
        annotate(graph, callers, new Map(await Promise.all(ids.map(async (id) => [id, await index.callers(id)] as const))), o);
      }
      if (src.read) {
        const files = new Map<string, string[] | null>();
        const read = (p: string) => (files.has(p) ? files.get(p)! : files.set(p, src.read!(h, p)?.split('\n') ?? null).get(p)!);
        const touches = (p: string, line: number) => !!changed.get(p)?.some(([s, t]) => s <= line && line <= t);
        markSites(graph, root, callers.side, 'callers', { read, changed: touches });
        markSites(graph, root, callees.side, 'callees', { read, changed: touches });
      }
      return { root: describe(graph, root, o.changed?.(root)), callers: callers.side, callees: callees.side, up, down };
    } catch (e) {
      return empty(up, down, e instanceof Error ? e.message : String(e));
    }
  };
}
