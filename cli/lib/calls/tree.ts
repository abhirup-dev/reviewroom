// The call graph's core: walk an entity graph out from one declaration (its callers one way, its callees the other),
// mark what a diff changed, then attach what the index could not resolve. Pure and synchronous: the proven tree needs
// only the graph, so it stands even when the evidence (sem find) fails. Possible links are shown, never walked past.
import type { CallNode, CallSide } from '../../../src/kernel/state/model.shared.ts';
import type { CallerEvidence, CodeEntity, EntityGraph } from '../source/entities.ts';
import { isTestFile } from '../../../src/review/files.shared.ts';

export type Direction = 'callers' | 'callees';
export interface WalkOptions {
  /** Links listed per node; the rest are counted in `hidden`. */
  fanout?: number;
  /** Nodes per side, at most. */
  limit?: number;
  /** The diff touches it. */
  changed?: (e: CodeEntity) => boolean;
  /** The graph at the base: calls the diff added or removed are marked. */
  base?: EntityGraph;
}
const FANOUT = 8, LIMIT = 150, POSSIBLE = 3;

/** An id without the `@L<line>` the index adds to tell same-named declarations apart: stable across a diff that moves them. */
export const stableId = (id: string) => id.replace(/@L\d+/g, '');

/** The innermost declaration around a line. */
export function entityAt(graph: EntityGraph, path: string, line: number): CodeEntity | undefined {
  let best: CodeEntity | undefined;
  for (const e of graph.entities.values())
    if (e.path === path && e.line <= line && line <= e.endLine && (!best || e.endLine - e.line < best.endLine - best.line)) best = e;
  return best;
}

/** A declaration by id; a stale id (the line moved) by its stable part. */
export function entityById(graph: EntityGraph, id: string): CodeEntity | undefined {
  const hit = graph.entities.get(id);
  if (hit) return hit;
  const want = stableId(id);
  for (const e of graph.entities.values()) if (stableId(e.id) === want) return e;
  return undefined;
}

export const describe = (graph: EntityGraph, e: CodeEntity, changed?: boolean): Omit<CallNode, 'side' | 'link'> => {
  const container = e.parent ? graph.entities.get(e.parent)?.name : undefined;
  return { id: e.id, name: e.name, kind: e.kind, path: e.path, line: e.line, ...(container && { container, owner: e.parent }), ...(changed && { changed: true }) };
};

/** A node whose own side was worked out (`expanded`) or left for a further query (`frontier`). */
type Frame = { id: string; side: CallSide; node: CallNode | null; trail: Set<string> };
export interface Walk {
  side: CallSide;
  expanded: Frame[];
  frontier: Frame[];
}

type Link = { e: CodeEntity; change?: 'added' | 'removed' };
const linkMap = (g: EntityGraph, dir: Direction) => (dir === 'callers' ? g.callers : g.callees);

/** What a declaration links to on one side, marked against the base: a link it didn't have there is new; one it had
 *  there and not here is gone (taken from the base). What the diff touched comes first, then by name. */
function linksOf(graph: EntityGraph, id: string, dir: Direction, o: WalkOptions, atBase?: Map<string, CodeEntity>): Link[] {
  const ids = [...new Set(linkMap(graph, dir).get(id) ?? [])];
  const out: Link[] = ids.map((x) => ({ e: graph.entities.get(x)! }));
  const base = o.base, before = atBase?.get(stableId(id));
  if (base && before) {
    const was = [...new Set(linkMap(base, dir).get(before.id) ?? [])];
    const then = new Set(was.map(stableId)), now = new Set(ids.map(stableId));
    for (const l of out) if (!then.has(stableId(l.e.id))) l.change = 'added';
    for (const x of was) if (!now.has(stableId(x))) out.push({ e: base.entities.get(x)!, change: 'removed' });
  }
  // tests last (a change adds many), then what the diff touches first
  const weight = (l: Link) => (isTestFile(l.e.path) ? 2 : 0) + (l.change || o.changed?.(l.e) ? 0 : 1);
  return out.sort((a, b) => weight(a) - weight(b) || a.e.name.localeCompare(b.e.name));
}

/** The tree `depth` hops out from `root`, breadth first, so a cut on size leaves every branch its nearest links. */
export function walk(graph: EntityGraph, root: CodeEntity, dir: Direction, depth: number, o: WalkOptions = {}): Walk {
  const atBase = o.base && new Map([...o.base.entities.values()].map((e) => [stableId(e.id), e]));
  const top: Frame = { id: root.id, side: { nodes: [] }, node: null, trail: new Set([stableId(root.id)]) };
  const expanded: Frame[] = [], cut: Frame[] = [], limit = o.limit ?? LIMIT, fanout = o.fanout ?? FANOUT;
  let level = depth > 0 ? [top] : [], count = 0;
  /** List a frame's links (as many as fit); returns the frames to go on from. */
  const expand = (f: Frame): Frame[] => {
    const links = linksOf(graph, f.id, dir, o, atBase), shown = links.slice(0, Math.min(fanout, limit - count)), next: Frame[] = [];
    count += shown.length;
    if (links.length > shown.length) {
      f.side.hidden = links.length - shown.length;
      const tests = links.slice(shown.length).filter((l) => isTestFile(l.e.path)).length;
      if (tests) f.side.hiddenTests = tests;
    }
    for (const { e, change } of shown) {
      const removed = change === 'removed', sid = stableId(e.id);
      const n: CallNode = { ...describe(removed ? o.base! : graph, e, !removed && o.changed?.(e)), link: 'proven', ...(change && { change }), side: { nodes: [] } };
      f.side.nodes.push(n);
      if (f.trail.has(sid)) n.cycle = true;
      else if (!removed) next.push({ id: e.id, side: n.side, node: n, trail: new Set([...f.trail, sid]) });
    }
    expanded.push(f);
    return next;
  };
  for (let hop = 1; hop <= depth && level.length; hop++)
    level = level.flatMap((f) => {
      if (count < limit) return expand(f);
      cut.push(f);
      return [];
    });
  // past the last hop, or past the size cap: a further query goes on from here
  const frontier = [...cut, ...level];
  for (const f of frontier) if (f.node && linkMap(graph, dir).get(f.id)?.length) f.node.more = true;
  return { side: top.side, expanded, frontier };
}

/** The ids whose caller evidence `annotate` uses: every declaration on the callers side, the root included. */
export const evidenceIds = (w: Walk) => [...w.expanded, ...w.frontier].map((f) => f.id);

/** Attach what the index could not resolve to a callers walk: on each node, why its callers may be incomplete and a few
 *  places that may call it (listed as possible links, not walked); past the last hop, more to ask for. `evidence`: per
 *  id, null when sem could not tell which declaration it was. */
export function annotate(graph: EntityGraph, w: Walk, evidence: ReadonlyMap<string, CallerEvidence | null>, o: WalkOptions = {}) {
  const byStart = new Map<string, CodeEntity>();
  for (const e of graph.entities.values()) byStart.set(e.path + ':' + e.line, e);
  const possible = (f: Frame, ev: CallerEvidence) => {
    const listed = new Set([f.id, ...f.side.nodes.map((n) => n.id)]), out: { e: CodeEntity; sites: string[] }[] = [];
    for (const p of ev.possible) {
      const e = byStart.get(p.path + ':' + p.line); // test cases and other non-declarations aren't in the graph: dropped
      if (e && !listed.has(e.id)) { listed.add(e.id); out.push({ e, sites: p.sites }); }
    }
    return out;
  };
  const mark = (f: Frame, last: boolean) => {
    const ev = evidence.get(f.id);
    if (ev === undefined || ev?.complete) return;
    if (ev === null) { f.side.unproven = { reasons: [], possible: 0 }; return; }
    const found = possible(f, ev);
    f.side.unproven = { reasons: ev.reasons, possible: found.length };
    if (last) { if (found.length && f.node) f.node.more = true; return; }
    for (const { e, sites } of found.slice(0, POSSIBLE))
      f.side.nodes.push({ ...describe(graph, e, o.changed?.(e)), link: 'possible', sites, side: { nodes: [] } });
  };
  for (const f of w.expanded) mark(f, false);
  for (const f of w.frontier) mark(f, true);
}
