// Where each call in a call graph happens. The index links declarations without positions, so this reads the caller's
// text: the first line of its body that names the callee as a whole word, outside a line comment. A text search, not a
// parse: a shadowing local or a call split across lines can pick the wrong line, and a link through a type or an
// interface names nothing (then `at` stays unset and the reader sees the declaration instead).
import type { CallSide } from '../../../src/kernel/state/model.shared.ts';
import type { EntityGraph } from '../source/entities.ts';
import type { Direction } from './tree.ts';

const COMMENT = /^\s*(\/\/|#|\*|\/\*|--)/;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The first line in `start`..`end` (1-based, after the declaration's own first line) naming `name`; undefined if none. */
export function callLine(lines: readonly string[], start: number, end: number, name: string): number | undefined {
  const word = new RegExp(`(?<![\\w$])${escape(name)}(?![\\w$])`);
  for (let i = start + 1; i <= Math.min(end, lines.length); i++) if (!COMMENT.test(lines[i - 1]) && word.test(lines[i - 1])) return i;
  return undefined;
}

/** Set `at` on every node of a side, rooted at `root`: the caller is the node on the callers side, the node above on the
 *  callees side. `head.read`: a head file's lines, null when it isn't there; `head.changed`: whether the diff changes a
 *  head line (then `atChanged`). Removed calls (at the base) are left alone. */
export function markSites(graph: EntityGraph, root: { id: string; name: string }, side: CallSide, dir: Direction, head: { read: (path: string) => readonly string[] | null; changed?: (path: string, line: number) => boolean }) {
  const visit = (parent: { id: string; name: string }, s: CallSide) => {
    for (const n of s.nodes) {
      if (n.change !== 'removed') {
        const [caller, name] = dir === 'callers' ? [n.id, parent.name] : [parent.id, n.name];
        const e = graph.entities.get(caller), lines = e && head.read(e.path);
        const at = e && lines ? callLine(lines, e.line, e.endLine, name) : undefined;
        if (at && e) {
          n.at = at;
          if (head.changed?.(e.path, at)) n.atChanged = true;
        }
      }
      visit(n, n.side);
    }
  };
  visit(root, side);
}
