// The call stack's rows, worked out from a call graph without the DOM: CallStack draws them (call-stack.ts). Callers
// funnel down into the root (grand-callers sit above what they call, converging downward) and callees branch down below
// it; the reader's switches decide what is listed. Test files are left out (counted), calls inside the same struct or
// class can give way to what they reach, "only changed" folds the rest away, speculative matches stay folded until
// asked for, and callers can be grouped by file.
import type { CallGraph, CallNode, CallSide } from '../kernel/state/model.shared';
import { isTestFile } from './files.shared';

type Side = 'up' | 'down';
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
type Opened = ReadonlyMap<string, boolean>;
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
  /** Which way the row's elbow joins: `'up'` converges downward, `'down'` branches downward. */
  dir: Side;
  depth: number;
  /** Per ancestor depth, whether its vertical guide runs through this row. */
  guides: boolean[];
  /** Whether a vertical half-stem extends past the elbow (above for `'up'`, below for `'down'`). */
  stem: boolean;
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
  /** Its file, when not the one beside it. */
  file?: string;
  site: Site;
  touched: boolean;
}
interface GroupRow extends Base {
  type: 'group';
  path: string;
  /** The file's folder, or "same file" for the root's own. */
  where: string;
  open: boolean;
  note: string;
  noteTone: 'new' | 'changed' | '';
  mark: Mark;
}
interface FoldRow extends Base {
  type: 'fold';
  text: string;
  /** Current open state of the fold (false = clicking expands; true = clicking collapses). */
  open: boolean;
  /** Speculative/possible fold, quieter than an unchanged-frames fold. */
  possible?: boolean;
  /** Optional unproven metadata for hover tooltip. */
  unproven?: NonNullable<CallSide['unproven']>;
}
interface SearchRow extends Base {
  type: 'search';
  text: string;
  /** Symbol name to search in the repository via the palette. */
  query: string;
  unproven?: NonNullable<CallSide['unproven']>;
}
interface LeafRow extends Base {
  type: 'leaf';
  text: string;
}
export type StackRow = FrameRow | GroupRow | FoldRow | SearchRow | LeafRow;
type Body<T> = T extends unknown ? Omit<T, 'dir' | 'depth' | 'guides' | 'stem'> : never;
export type Mark = '' | '+' | '\u2212' | '\u00b1';

export const mark = (n: Pick<CallNode, 'change' | 'changed'>): Mark => (n.change === 'added' ? '+' : n.change === 'removed' ? '\u2212' : n.changed ? '\u00b1' : '');
export const fullName = (n: Pick<CallNode, 'name' | 'container'>) => (n.container ? `${n.container}.${n.name}` : n.name);
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
/** A path's last part. */
export const fileName = (p: string) => p.split('/').pop() ?? p;
const dirOf = (p: string) => { const a = p.split('/'); return a.length > 1 ? a[a.length - 2] + '/' : ''; };

/** The same struct or class as the frame above it: a self call. */
const sameOwner = (n: Pick<CallNode, 'owner'>, above: Pick<CallNode, 'owner'> | undefined) => !!(above && n.owner && n.owner === above.owner);
/** A frame's name as the frame above it calls it: `.install` for its own struct's method. */
const callName = (n: Pick<CallNode, 'name' | 'container' | 'owner'>, above?: Pick<CallNode, 'owner'>) => (sameOwner(n, above) ? '.' + n.name : fullName(n));

/** A frame as listed: the node, and the own methods (skipSelf) it was reached through. */
interface Entry {
  n: CallNode;
  via: CallNode[];
}
/** A side as listed under `above`: tests out and counted, own methods passed through, possible callers split out. */
interface Listed {
  entries: Entry[];
  possible: CallNode[];
  possibleExtra: number;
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
    const empty: Listed = { entries: [], possible: [], possibleExtra: 0, hidden: 0, tests: 0, selfs: 0, cut: 0, raw: s };
    if (!s) return empty;
    const proven = s.nodes.filter((n) => n.link !== 'possible');
    const possAll = s.nodes.filter((n) => n.link === 'possible');
    const nodes = o.skipTests ? proven.filter((n) => !isTestFile(n.path)) : proven;
    const poss = o.skipTests ? possAll.filter((n) => !isTestFile(n.path)) : possAll;
    const hiddenTests = o.skipTests ? (s.hiddenTests ?? 0) : 0;
    const possibleExtra = Math.max(0, (s.unproven?.possible ?? 0) - possAll.length);
    return {
      ...empty,
      entries: nodes.map((n) => ({ n, via: [] })),
      possible: poss,
      possibleExtra,
      hidden: (s.hidden ?? 0) - hiddenTests,
      tests: proven.length - nodes.length + hiddenTests,
    };
  };
  const listed = (s: CallSide | null, above: Owner): Listed => {
    const L = shown(s);
    if (!o.skipSelf || !s || !above.owner) return L;
    const out: Listed = { ...L, entries: [], possible: [...L.possible], owner: above.container };
    const seen = new Set<string>(), ids = new Set<string>(), possIds = new Set(L.possible.map((n) => n.id));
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
        out.possibleExtra += sub.possibleExtra;
        for (const pn of sub.possible) if (!possIds.has(pn.id)) { possIds.add(pn.id); out.possible.push(pn); }
        go(sub.entries, [...via, n]);
      }
    };
    go(L.entries, []);
    return out;
  };
  const possCount = (L: Listed) => L.possible.length + L.possibleExtra;
  const provenCount = (L: Listed) => L.entries.length + L.hidden;
  const hasKids = (s: CallSide, above: Owner) => { const L = listed(s, above); return provenCount(L) > 0 || possCount(L) > 0; };
  const viaTouched = (e: Entry) => e.via.some((x) => x.change || x.changed);
  const below = (n: CallNode): boolean => listed(n.side, n).entries.some(touched);
  const touched = (e: Entry): boolean => !!(e.n.change || e.n.changed) || viaTouched(e) || below(e.n);

  const place = (out: StackRow[], r: Body<StackRow>, pos: { dir: Side; depth: number; guides: boolean[]; stem: boolean }) =>
    out.push({ ...r, ...pos });

  const site = (e: Entry, side: Side, above: Owner): Site => {
    const from = e.via.at(-1) ?? above, n = e.n;
    const [caller, callee] = side === 'up' ? [n, from] : [from, n];
    if (n.at) return { path: caller.path, line: n.at, caller: fullName(caller), callee: callName(callee, caller), changed: !!n.atChanged };
    return { path: n.path, line: n.line, caller: fullName(caller), callee: fullName(callee), declaration: true, changed: !!(n.changed || n.change) };
  };
  const frame = (e: Entry, key: string, side: Side, above: Owner, hideFile: string): Body<FrameRow> => {
    const n = e.n, sub = listed(n.side, n), pc = provenCount(sub), poss = possCount(sub);
    const kids = pc > 0 || poss > 0, open = kids && isOpen(key, true);
    const hint = n.cycle ? { text: '\u21c4 recursion', changed: false }
      : kids && !open
        ? (side === 'up'
          ? { text: pc > 0 ? `\u2191 ${pc}` : `\u2191 ${poss}?`, changed: false }
          : below(n) ? { text: '\u00b1 below', changed: true }
          : { text: pc > 0 ? `\u2193 ${pc}` : `\u2193 ${poss}?`, changed: false })
      : undefined;
    return {
      type: 'frame', key, side, node: n, name: callName(n, above),
      via: e.via.map((x) => ({ name: callName(x, above), mark: mark(x) })),
      ...(o.skipSelf && sameOwner(n, above) && { kept: n.change === 'added' ? 'new' as const : n.change === 'removed' ? 'removed' as const : 'changed' as const }),
      kids, open, ...(hint && { hint }), ...(n.path !== hideFile && { file: fileName(n.path) }),
      site: site(e, side, above), touched: touched(e),
    };
  };
  const possibleFrame = (pn: CallNode, key: string, side: Side, above: Owner, hideFile: string): Body<FrameRow> => ({
    type: 'frame', key, side, node: pn, name: callName(pn, above), via: [], kids: false, open: false,
    ...(pn.path !== hideFile && { file: fileName(pn.path) }),
    site: site({ n: pn, via: [] }, side, above), touched: !!(pn.change || pn.changed),
  });
  const leaf = (text: string): Body<LeafRow> => ({ type: 'leaf', key: 'leaf:' + text, text });
  const fold = (key: string, text: string, opts?: { open?: boolean; possible?: boolean; unproven?: NonNullable<CallSide['unproven']> }): Body<FoldRow> => ({
    type: 'fold', key, text, open: opts?.open ?? false, ...(opts?.possible && { possible: true }), ...(opts?.unproven && { unproven: opts.unproven }),
  });
  const search = (key: string, text: string, query: string, opts?: { unproven?: NonNullable<CallSide['unproven']> }): Body<SearchRow> => ({
    type: 'search', key, text, query, ...(opts?.unproven && { unproven: opts.unproven }),
  });

  /** Folded or expanded speculative (`link === 'possible'`) callers/callees. */
  const possibleBodies = (L: Listed, key: string, side: Side, above: Owner, hideFile: string): Body<StackRow>[] => {
    const total = possCount(L);
    if (!total) return [];
    const unproven = L.raw?.unproven;
    const noun = side === 'up' ? 'caller' : 'call';
    if (!L.possible.length) return [search(key + '?search', `+${total} ambiguous ${noun}${total === 1 ? '' : 's'}`, above.name, { unproven })];
    const pKey = key + '?poss';
    if (!isOpen(pKey, false)) return [fold(pKey, `+${total} ambiguous ${noun}${total === 1 ? '' : 's'}`, { possible: true, unproven })];
    const frames = L.possible.map((pn) => possibleFrame(pn, `${pKey}:${pn.id}`, side, above, hideFile));
    const more = L.possibleExtra > 0 ? [search(key + '?more', `${L.possibleExtra} more ambiguous ${noun}${L.possibleExtra === 1 ? '' : 's'}`, above.name, { unproven })] : [];
    const hide = fold(pKey, 'Hide ambiguous cases (possibly interfaces)', { open: true, possible: true });
    return side === 'up' ? [...more, ...frames, hide] : [...frames, ...more, hide];
  };

  type At = { depth: number; guides: boolean[]; key: string; hideFile: string; above: Owner };

  /** Callees below a parent: touched first, then tails (folded unchanged, skipped, possible). */
  const downList = (out: StackRow[], L: Listed, { depth, guides, key, hideFile, above }: At) => {
    const all = [...L.entries.filter(touched), ...L.entries.filter((e) => !touched(e))];
    const vis = unfolded(key + '*') ? all : all.filter(touched);
    const unchanged = all.length - vis.length;
    const tails: Body<StackRow>[] = [];
    if (unchanged) tails.push(fold(key + '*', `${unchanged} unchanged`));
    if (L.selfs) tails.push(leaf(`${plural(L.selfs, 'call')} inside ${L.owner} skipped` + (L.cut ? ` \u00b7 ${L.cut} not followed further` : '')));
    if (L.hidden) tails.push(leaf(`${L.hidden} more, not listed`));
    if (L.tests) tails.push(leaf((!L.entries.length && depth === 0 ? 'Only tests \u00b7 ' : '') + plural(L.tests, 'test') + ' skipped'));
    tails.push(...possibleBodies(L, key, 'down', above, hideFile));
    const rows = [...vis.map((e) => ({ e })), ...tails.map((r) => ({ r }))];
    rows.forEach((x, i) => {
      const last = i === rows.length - 1;
      if ('r' in x) return place(out, x.r, { dir: 'down', depth, guides, stem: !last });
      const k = key + '>' + x.e.n.id, r = frame(x.e, k, 'down', above, hideFile);
      place(out, r, { dir: 'down', depth, guides, stem: !last });
      if (r.open) downList(out, listed(x.e.n.side, x.e.n), { depth: depth + 1, guides: [...guides, !last], key: k, hideFile: x.e.n.path, above: x.e.n });
    });
  };

  /** Outer meta/fold rows placed at the top of an upstream caller list. */
  const upNotes = (L: Listed, at: At, unchanged: number) => {
    const notes: Body<StackRow>[] = [];
    if (L.tests) notes.push(leaf((!L.entries.length && at.depth === 0 ? 'Only tests call it \u00b7 ' : '') + plural(L.tests, 'test') + ' skipped'));
    if (L.hidden) notes.push(leaf(`${L.hidden} more, not listed`));
    if (L.selfs) notes.push(leaf(`${plural(L.selfs, 'caller')} inside ${L.owner} skipped` + (L.cut ? ` \u00b7 ${L.cut} not followed further` : '')));
    if (unchanged) notes.push(fold(at.key + '*', `${unchanged} unchanged`));
    notes.push(...possibleBodies(L, at.key, 'up', at.above, at.hideFile));
    return notes;
  };

  /** Callers above a parent (Chronological Funnel): notes/folds outermost at top, grand-callers above their caller. */
  const upList = (out: StackRow[], L: Listed, at: At) => {
    const { depth, guides, key, hideFile, above } = at;
    const all = [...L.entries.filter(touched), ...L.entries.filter((e) => !touched(e))];
    const vis = unfolded(key + '*') ? all : all.filter(touched);
    const rows = [...upNotes(L, at, all.length - vis.length).map((r) => ({ r })), ...vis.map((e) => ({ e }))];
    rows.forEach((x, i) => {
      const first = i === 0;
      if ('r' in x) return place(out, x.r, { dir: 'up', depth, guides, stem: !first });
      const k = key + '>' + x.e.n.id, r = frame(x.e, k, 'up', above, hideFile);
      if (r.open) upList(out, listed(x.e.n.side, x.e.n), { depth: depth + 1, guides: [...guides, !first], key: k, hideFile: x.e.n.path, above: x.e.n });
      place(out, r, { dir: 'up', depth, guides, stem: !first });
    });
  };

  /** Whether grouping by file groups anything: two or more frames in one file, and more than one file. */
  const groupable = (L: Listed) => {
    const by = new Map<string, number>();
    for (const { n } of L.entries) by.set(n.path, (by.get(n.path) ?? 0) + 1);
    return by.size > 1 && [...by.values()].some((c) => c >= 2);
  };

  /** Top-level callers: Chronological Funnel frame by frame, or grouped by file (header above members, converging down). */
  const topUp = () => {
    const out: StackRow[] = [], L = listed(g.callers, root), canGroup = groupable(L), grouped = o.byFile && canGroup;
    const rootAt: At = { depth: 0, guides: [], key: 'up', hideFile: root.path, above: root };
    if (!grouped) {
      upList(out, L, rootAt);
      if (!out.length) place(out, leaf('Nothing in the repository calls it'), { dir: 'up', depth: 0, guides: [], stem: false });
      return { rows: out, listed: L, groupable: canGroup };
    }
    type Ent = { grp: true; path: string; items: Entry[] } | { grp: false; e: Entry };
    const by = new Map<string, Entry[]>();
    for (const e of L.entries) by.set(e.n.path, [...(by.get(e.n.path) ?? []), e]);
    let ents: Ent[] = [...by].map(([path, items]) => (items.length >= 2 ? { grp: true, path, items } : { grp: false, e: items[0] }));
    const isT = (x: Ent) => (x.grp ? x.items.some(touched) : touched(x.e));
    const size = (x: Ent) => (x.grp ? x.items.length : 1);
    ents.sort((a, b) => Number(isT(b)) - Number(isT(a)) || size(b) - size(a));
    const vis = unfolded('up*') ? ents : ents.filter(isT);
    const unchanged = ents.filter((x) => !vis.includes(x)).reduce((a, x) => a + size(x), 0);
    const rows = [...upNotes(L, rootAt, unchanged).map((r) => ({ r })), ...vis.map((x) => ({ x }))];
    rows.forEach((y, i) => {
      const first = i === 0;
      if ('r' in y) return place(out, y.r, { dir: 'up', depth: 0, guides: [], stem: !first });
      const x = y.x;
      if (!x.grp) {
        const k = 'up>' + x.e.n.id, r = frame(x.e, k, 'up', root, root.path);
        if (r.open) upList(out, listed(x.e.n.side, x.e.n), { depth: 1, guides: [!first], key: k, hideFile: x.e.n.path, above: x.e.n });
        place(out, r, { dir: 'up', depth: 0, guides: [], stem: !first });
        return;
      }
      const gk = 'up#' + x.path, n = x.items.length;
      const a = x.items.filter((e) => e.n.change === 'added').length, c = x.items.filter((e) => e.n.changed && !e.n.change).length, deep = x.items.some((e) => below(e.n));
      const noun = isTestFile(x.path) || x.items.every((e) => e.n.name.startsWith('Test')) ? 'tests' : 'callers';
      const note = (a === n ? `${n} new ${noun}` : `${n} ${noun}` + (a ? ` \u00b7 ${a} new` : '') + (c ? ` \u00b7 ${c} changed` : '')) + (deep && !a && !c ? ' \u00b7 \u00b1 below' : '');
      const open = isOpen(gk, x.items.some((e) => touched(e) || hasKids(e.n.side, e.n)));
      if (open) {
        const gAll = [...x.items.filter(touched), ...x.items.filter((e) => !touched(e))];
        const gVis = unfolded(gk + '*') ? gAll : gAll.filter(touched);
        const gUnch = gAll.length - gVis.length;
        const gRows = [...(gUnch ? [{ r: fold(gk + '*', `${gUnch} unchanged`) }] : []), ...gVis.map((e) => ({ e }))];
        gRows.forEach((gx, mi) => {
          const mFirst = mi === 0;
          if ('r' in gx) return place(out, gx.r, { dir: 'up', depth: 1, guides: [!first], stem: !mFirst });
          const k = gk + '>' + gx.e.n.id, r = frame(gx.e, k, 'up', root, x.path);
          if (r.open) upList(out, listed(gx.e.n.side, gx.e.n), { depth: 2, guides: [!first, !mFirst], key: k, hideFile: gx.e.n.path, above: gx.e.n });
          place(out, r, { dir: 'up', depth: 1, guides: [!first], stem: !mFirst });
        });
      }
      place(out, {
        type: 'group', key: gk, path: x.path, where: x.path === root.path ? 'same file' : dirOf(x.path), open, note,
        noteTone: a ? 'new' : c || deep ? 'changed' : '', mark: a === n ? '+' : a || c ? '\u00b1' : '',
      }, { dir: 'up', depth: 0, guides: [], stem: !first });
    });
    return { rows: out, listed: L, groupable: canGroup };
  };

  const topDown = () => {
    const out: StackRow[] = [], L = listed(g.callees, root);
    downList(out, L, { depth: 0, guides: [], key: 'down', hideFile: root.path, above: root });
    if (!out.length) place(out, leaf('Calls nothing in the repository'), { dir: 'down', depth: 0, guides: [], stem: false });
    return { rows: out, listed: L };
  };

  const up = topUp(), down = topDown();
  const headCount = (L: Listed) => String(L.entries.length + L.hidden);
  const added = (L: Listed) => L.entries.filter((e) => e.n.change === 'added').length;
  const upHasCallers = up.listed.entries.length > 0 || (possCount(up.listed) > 0 && isOpen('up?poss', false));
  return {
    up: up.rows,
    down: down.rows,
    upCount: headCount(up.listed),
    upHasCallers,
    upUnproven: !!g.callers.unproven,
    upNew: added(up.listed),
    downCount: headCount(down.listed),
    downNew: added(down.listed),
    downChanged: down.listed.entries.filter((e) => !e.n.change && touched(e)).length,
    /** By file would group some callers. */
    groupable: up.groupable,
  };
}
