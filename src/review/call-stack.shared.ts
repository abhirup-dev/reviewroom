// The call stack's rows, worked out from a call graph without the DOM: CallStack draws them (call-stack.ts). Callers
// hang above the root and callees below it, as indented frames with tree guides; the reader's switches decide what is
// listed. Test files are left out (counted), calls inside the same struct or class can give way to what they reach,
// "only changed" folds the rest away, and a side can group its callers by file.
import type { CallGraph, CallNode, CallSide } from '../kernel/state/model.shared';
import { isTestFile } from './files.shared';

export type Side = 'up' | 'down';
export interface StackOptions {
  /** Leave test files out, counting them. */
  skipTests: boolean;
  /** Pass through unchanged methods of the frame's own struct or class, to what they reach. */
  skipSelf: boolean;
  /** List only what the diff touches; fold the rest. */
  onlyChanged: boolean;
  /** Put the callers from one file under that file. */
  byFile: boolean;
}
/** What the reader opened or folded, by row key; a key not here takes its default. */
export type Opened = ReadonlyMap<string, boolean>;
type Root = NonNullable<CallGraph['root']>;
type Owner = Pick<CallNode, 'id' | 'name' | 'container' | 'owner' | 'path'>;

/** Where a frame's call happens, for its hover card: the caller's line, or the frame's own declaration when the
 *  caller's text never names it. */
export interface Site {
  path: string;
  line: number;
  caller: string;
  callee: string;
  /** No call in the text: the declaration is shown, and why. */
  declaration?: boolean;
  /** The diff touches that line (the call's) or that declaration: it opens in the diff, else in the file. */
  changed: boolean;
}
interface Base {
  key: string;
  depth: number;
  /** Per ancestor depth, whether its guide runs on past this row. */
  guides: boolean[];
  last: boolean;
}
export interface FrameRow extends Base {
  type: 'frame';
  side: Side;
  node: CallNode;
  /** The name as the frame above calls it: `.install` for its own struct's method. */
  name: string;
  /** The unchanged own methods it was reached through, with skipSelf. */
  via: { name: string; mark: Mark }[];
  /** Kept with skipSelf though it is an own method: the diff touches it. */
  kept?: 'new' | 'changed' | 'removed';
  kids: boolean;
  open: boolean;
  /** The folded frame's summary: callers or callees past it, or a change further in. */
  hint?: { text: string; changed: boolean };
  /** Its file, when not the one above it. */
  file?: string;
  site: Site;
  touched: boolean;
}
export interface GroupRow extends Base {
  type: 'group';
  path: string;
  /** The file's folder, or "same file" for the root's own. */
  where: string;
  open: boolean;
  note: string;
  noteTone: 'new' | 'changed' | '';
  mark: Mark;
}
export interface FoldRow extends Base {
  type: 'fold';
  text: string;
}
export interface LeafRow extends Base {
  type: 'leaf';
  text: string;
}
export type StackRow = FrameRow | GroupRow | FoldRow | LeafRow;
type Body<T> = T extends unknown ? Omit<T, 'depth' | 'guides' | 'last'> : never;
type Tail = Body<FoldRow | LeafRow>;
export type Mark = '' | '+' | '\u2212' | '\u00b1';

export const mark = (n: Pick<CallNode, 'change' | 'changed'>): Mark => (n.change === 'added' ? '+' : n.change === 'removed' ? '\u2212' : n.changed ? '\u00b1' : '');
export const fullName = (n: Pick<CallNode, 'name' | 'container'>) => (n.container ? `${n.container}.${n.name}` : n.name);
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
/** A path's last part. */
export const fileName = (p: string) => p.split('/').pop() ?? p;
const dirOf = (p: string) => { const a = p.split('/'); return a.length > 1 ? a[a.length - 2] + '/' : ''; };

/** The same struct or class as the frame above it: a self call. */
export const sameOwner = (n: Pick<CallNode, 'owner'>, above: Pick<CallNode, 'owner'> | undefined) => !!(above && n.owner && n.owner === above.owner);
/** A frame's name as the frame above it calls it: `.install` for its own struct's method. */
export const callName = (n: Pick<CallNode, 'name' | 'container' | 'owner'>, above?: Pick<CallNode, 'owner'>) => (sameOwner(n, above) ? '.' + n.name : fullName(n));

/** A frame as listed: the node, and the own methods (skipSelf) it was reached through. */
interface Entry {
  n: CallNode;
  via: CallNode[];
}
/** A side as listed under `above`: tests out and counted, own methods passed through. */
interface Listed {
  entries: Entry[];
  hidden: number;
  tests: number;
  selfs: number;
  /** Own methods passed through whose calls the graph doesn't go into. */
  cut: number;
  owner?: string;
  raw: CallSide | null;
}

/** Whether the graph has a self call anywhere: without one the switch is left out. */
export function hasSelfCalls(g: CallGraph): boolean {
  const any = (s: CallSide, above: Owner): boolean => s.nodes.some((n) => sameOwner(n, above) || any(n.side, n));
  return !!g.root && (any(g.callers, g.root) || any(g.callees, g.root));
}

export function stackRows(g: CallGraph & { root: Root }, o: StackOptions, opened: Opened) {
  const root = g.root;
  const isOpen = (key: string, dflt: boolean) => opened.get(key) ?? dflt;
  const unfolded = (key: string) => !o.onlyChanged || isOpen(key, false);

  const shown = (s: CallSide | null): Listed => {
    const empty: Listed = { entries: [], hidden: 0, tests: 0, selfs: 0, cut: 0, raw: s };
    if (!s) return empty;
    const nodes = o.skipTests ? s.nodes.filter((n) => !isTestFile(n.path)) : s.nodes;
    const hiddenTests = o.skipTests ? (s.hiddenTests ?? 0) : 0;
    return { ...empty, entries: nodes.map((n) => ({ n, via: [] })), hidden: (s.hidden ?? 0) - hiddenTests, tests: s.nodes.length - nodes.length + hiddenTests };
  };
  const listed = (s: CallSide | null, above: Owner): Listed => {
    const L = shown(s);
    if (!o.skipSelf || !s || !above.owner) return L;
    const out: Listed = { ...L, entries: [], owner: above.container };
    const seen = new Set<string>(), ids = new Set<string>();
    const go = (es: Entry[], via: CallNode[]) => {
      for (const { n } of es) {
        if (!sameOwner(n, above) || n.change || n.changed) {
          if (!ids.has(n.id)) { ids.add(n.id); out.entries.push({ n, via }); }
          continue;
        }
        if (seen.has(n.id)) continue;
        seen.add(n.id);
        out.selfs++;
        if (n.more) out.cut++;
        const sub = shown(n.side);
        out.hidden += sub.hidden;
        out.tests += sub.tests;
        go(sub.entries, [...via, n]);
      }
    };
    go(L.entries, []);
    return out;
  };
  const count = (s: CallSide, above: Owner) => { const L = listed(s, above); return L.entries.length + L.hidden; };
  const viaTouched = (e: Entry) => e.via.some((x) => x.change || x.changed);
  const below = (n: CallNode): boolean => listed(n.side, n).entries.some(touched);
  const touched = (e: Entry): boolean => !!(e.n.change || e.n.changed) || viaTouched(e) || below(e.n);
  const possibleExtra = (s: CallSide | null) => (s?.unproven ? s.unproven.possible - s.nodes.filter((n) => n.link === 'possible').length : 0);

  const place = (out: StackRow[], r: Body<StackRow>, depth: number, guides: boolean[], last: boolean) => out.push({ ...r, depth, guides, last });

  const site = (e: Entry, side: Side, above: Owner): Site => {
    const from = e.via.at(-1) ?? above, n = e.n;
    const [caller, callee] = side === 'up' ? [n, from] : [from, n];
    if (n.at) return { path: caller.path, line: n.at, caller: fullName(caller), callee: callName(callee, caller), changed: !!n.atChanged };
    return { path: n.path, line: n.line, caller: fullName(caller), callee: fullName(callee), declaration: true, changed: !!(n.changed || n.change) };
  };
  const frame = (e: Entry, key: string, side: Side, above: Owner, hideFile: string): Body<FrameRow> => {
    const n = e.n, c = count(n.side, n), kids = c > 0, open = kids && isOpen(key, true);
    const hint = n.cycle ? { text: '\u21c4 recursion', changed: false }
      : kids && !open ? (side === 'up' ? { text: `\u2191 ${c}`, changed: false } : below(n) ? { text: '\u00b1 below', changed: true } : { text: `\u2193 ${c}`, changed: false })
      : undefined;
    return {
      type: 'frame', key, side, node: n, name: callName(n, above),
      via: e.via.map((x) => ({ name: callName(x, above), mark: mark(x) })),
      ...(o.skipSelf && sameOwner(n, above) && { kept: n.change === 'added' ? 'new' as const : n.change === 'removed' ? 'removed' as const : 'changed' as const }),
      kids, open, ...(hint && { hint }), ...(n.path !== hideFile && { file: fileName(n.path) }),
      site: site(e, side, above), touched: touched(e),
    };
  };
  const leaf = (text: string): Tail => ({ type: 'leaf', key: 'leaf:' + text, text });
  const fold = (key: string, text: string): Tail => ({ type: 'fold', key, text });
  const tails = (L: Listed, depth: number, side: Side, extra: Tail[]) => {
    const t: Tail[] = [...extra];
    if (L.selfs) t.push(leaf(`${plural(L.selfs, side === 'up' ? 'caller' : 'call')} inside ${L.owner} skipped` + (L.cut ? ` \u00b7 ${L.cut} not followed further` : '')));
    if (L.hidden) t.push(leaf(`${L.hidden} more, not listed`));
    if (L.tests) t.push(leaf((!L.entries.length && depth === 0 ? (side === 'up' ? 'Only tests call it \u00b7 ' : 'Only tests \u00b7 ') : '') + plural(L.tests, 'test') + ' skipped'));
    const px = possibleExtra(L.raw);
    if (px > 0) t.push(leaf(`${px} more possible`));
    return t;
  };

  /** Frames under one parent: touched first; unless unfolded, only what the diff touches; then the tails. Where a list goes: its depth, its ancestors' guides, its parent's key, the file its parent is in, and the parent. */
  type At = { depth: number; guides: boolean[]; key: string; side: Side; hideFile: string; above: Owner };
  const list = (out: StackRow[], L: Listed, { depth, guides, key, side, hideFile, above }: At) => {
    const all = [...L.entries.filter(touched), ...L.entries.filter((e) => !touched(e))];
    const vis = unfolded(key + '*') ? all : all.filter(touched);
    const unchanged = all.length - vis.length;
    const rows = [...vis.map((e) => ({ e })), ...tails(L, depth, side, unchanged ? [fold(key + '*', `${unchanged} unchanged`)] : []).map((r) => ({ r }))];
    rows.forEach((x, i) => {
      const last = i === rows.length - 1;
      if ('r' in x) return place(out, x.r, depth, guides, last);
      const k = key + '>' + x.e.n.id, r = frame(x.e, k, side, above, hideFile);
      place(out, r, depth, guides, last);
      if (r.open) list(out, listed(x.e.n.side, x.e.n), { depth: depth + 1, guides: [...guides, !last], key: k, side, hideFile: x.e.n.path, above: x.e.n });
    });
  };

  /** Whether grouping by file groups anything: two or more frames in one file, and more than one file. */
  const groupable = (L: Listed) => {
    const by = new Map<string, number>();
    for (const { n } of L.entries) by.set(n.path, (by.get(n.path) ?? 0) + 1);
    return by.size > 1 && [...by.values()].some((c) => c >= 2);
  };

  /** One side at the root: frame by frame, or (callers) by file: a file with two or more frames becomes a group. The callers'
   *  side runs on into the root, so its last row keeps its guide. */
  const top = (s: CallSide, side: Side) => {
    const out: StackRow[] = [], L = listed(s, root), canGroup = side === 'up' && groupable(L), grouped = o.byFile && canGroup;
    type Ent = { grp: true; path: string; items: Entry[] } | { grp: false; e: Entry };
    const by = new Map<string, Entry[]>();
    for (const e of L.entries) { const k = grouped ? e.n.path : e.n.id; by.set(k, [...(by.get(k) ?? []), e]); }
    let ents: Ent[] = [...by].map(([path, items]) => (grouped && items.length >= 2 ? { grp: true, path, items } : { grp: false, e: items[0] }));
    const t = (x: Ent) => (x.grp ? x.items.some(touched) : touched(x.e));
    const size = (x: Ent) => (x.grp ? x.items.length : 1);
    ents = [...ents.filter(t), ...ents.filter((x) => !t(x))];
    if (grouped) ents.sort((a, b) => Number(t(b)) - Number(t(a)) || size(b) - size(a));
    const vis = unfolded(side + '*') ? ents : ents.filter(t);
    const unchanged = ents.filter((x) => !vis.includes(x)).reduce((a, x) => a + size(x), 0);
    const tl = tails(L, 0, side, unchanged ? [fold(side + '*', `${unchanged} unchanged`)] : []);
    if (!L.entries.length && !tl.length) tl.push(leaf(side === 'up' ? 'Nothing in the repository calls it' : 'Calls nothing in the repository'));
    const rows = [...vis.map((x) => ({ x })), ...tl.map((r) => ({ r }))];
    rows.forEach((y, i) => {
      const last = i === rows.length - 1 && side === 'down';
      if ('r' in y) return place(out, y.r, 0, [], last);
      const x = y.x;
      if (!x.grp) {
        const k = side + '>' + x.e.n.id, r = frame(x.e, k, side, root, root.path);
        place(out, r, 0, [], last);
        if (r.open) list(out, listed(x.e.n.side, x.e.n), { depth: 1, guides: [!last], key: k, side, hideFile: x.e.n.path, above: x.e.n });
        return;
      }
      const gk = side + '#' + x.path, n = x.items.length;
      const a = x.items.filter((e) => e.n.change === 'added').length, c = x.items.filter((e) => e.n.changed && !e.n.change).length, deep = x.items.some((e) => below(e.n));
      const noun = isTestFile(x.path) || x.items.every((e) => e.n.name.startsWith('Test')) ? 'tests' : side === 'up' ? 'callers' : 'calls';
      const note = (a === n ? `${n} new ${noun}` : `${n} ${noun}` + (a ? ` \u00b7 ${a} new` : '') + (c ? ` \u00b7 ${c} changed` : '')) + (deep && !a && !c ? ' \u00b7 \u00b1 below' : '');
      const open = isOpen(gk, x.items.some((e) => touched(e) || count(e.n.side, e.n) > 0));
      place(out, { type: 'group', key: gk, path: x.path, where: x.path === root.path ? 'same file' : dirOf(x.path), open, note,
        noteTone: a ? 'new' : c || deep ? 'changed' : '', mark: a === n ? '+' : a || c ? '\u00b1' : '' }, 0, [], last);
      if (open) list(out, { entries: x.items, hidden: 0, tests: 0, selfs: 0, cut: 0, raw: null }, { depth: 1, guides: [!last], key: gk, side, hideFile: x.path, above: root });
    });
    return { rows: out, listed: L, groupable: canGroup };
  };

  const up = top(g.callers, 'up'), down = top(g.callees, 'down');
  const headCount = (L: Listed) => {
    const n = L.entries.length + L.hidden, tests = o.skipTests && L.tests ? plural(L.tests, 'test') + ' skipped' : '';
    return [n || !tests ? String(n) : '', tests].filter(Boolean).join(' \u00b7 ');
  };
  const added = (L: Listed) => L.entries.filter((e) => e.n.change === 'added').length;
  return {
    up: up.rows,
    down: down.rows,
    upCount: headCount(up.listed),
    upUnproven: !!g.callers.unproven,
    upNew: added(up.listed),
    downCount: headCount(down.listed),
    downNew: added(down.listed),
    downChanged: down.listed.entries.filter((e) => !e.n.change && e.n.changed).length,
    downChangedBelow: down.listed.entries.filter((e) => !e.n.change && !e.n.changed && touched(e)).length,
    /** By file would group some callers. */
    groupable: up.groupable,
  };
}
