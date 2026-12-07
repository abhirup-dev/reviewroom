// What the desktop's palette (⌘P) can jump to: typed targets gathered from the review, its prefix modes and ranking.
// No DOM: the overlay (palette.desktop.ts) renders these rows and runs them; the phone's palette shares the headings.
import { single } from 'fuzzysort';
import { formatRef, PR_DESCRIPTION } from '../kernel/refs/refs.shared';
import type { ChangedFile, CodeSymbol, SearchHit, SymbolTier, Thread } from '../kernel/state/model.shared';
import type { Anchor } from '../kernel/state/schema.shared';
import type { Command } from '../kernel/commands';
import type { Walkthrough } from '../slides/model.shared';
import type { icons } from '../kernel/dom';
import { AGENT } from '../kernel/agent';

export type Mode = 'all' | 'symbols' | 'threads' | 'commands' | 'text';
/** Typed first, a prefix narrows the palette to one mode. `#` was symbols before ⌘P; it is threads now. */
export const PREFIXES: [string, Exclude<Mode, 'all'>][] = [['@', 'symbols'], ['#', 'threads'], ['>', 'commands'], ['/', 'text']];

export function parseQuery(q: string): { mode: Mode; text: string } {
  const mode = PREFIXES.find(([p]) => q.startsWith(p))?.[1];
  return mode ? { mode, text: q.slice(1).trim() } : { mode: 'all', text: q.trim() };
}

/** Who a row comes from: a GitHub user (avatar), the agent (Clawd), you, or reviewroom itself (the review document). */
export type Origin = { kind: 'github'; login?: string; avatar?: string } | { kind: 'agent' } | { kind: 'you' } | { kind: 'review' };

export interface Target {
  kind: 'command' | 'file' | 'document' | 'section' | 'thread' | 'slide' | 'symbol' | 'text' | 'link';
  label: string;
  detail?: string;
  /** What the query is matched against. */
  hay: string;
  /** The rr: link a pick (link picker) returns; rows without one can't be linked. */
  ref?: string;
  keys?: string[];
  /** Rows of one group (a thread's messages) show once: the best match. */
  group?: string;
  origin?: Origin;
  /** File extension, for a file's or symbol's mark. */
  lang?: string;
  /** A symbol's kind, as the indexer names it (function, method, class, ...). */
  symbolKind?: string;
  /** Why a symbol ranks where it does. */
  tier?: SymbolTier;
  /** A resolved thread: shown muted. */
  resolved?: boolean;
  run(): void;
}
export type Ranked = Target & { score: number };

type Kind = Target['kind'];
export const KIND_ICON: Record<Kind, keyof typeof icons> = { command: 'chevron', file: 'files', document: 'doc', section: 'section', thread: 'thread', slide: 'play', symbol: 'symbol', text: 'search', link: 'link' };
export const HEADING: Record<Kind, string> = { command: 'Commands', file: 'Files', document: 'Review', section: 'Sections', thread: 'Threads', slide: 'Walkthrough', symbol: 'Symbols', text: 'Code', link: 'Link' };

// A symbol's kind (as sem names it) as a letter, coloured by family; the kind is also in the row's name. A kind not
// here gets a neutral dot: a first letter misleads (`s` for static reads as setter).
type Family = 'fn' | 'type' | 'value';
const GLYPH = new Map<string, [string, Family]>([
  ['function', ['ƒ', 'fn']], ['method', ['m', 'fn']], ['getter', ['g', 'fn']], ['setter', ['s', 'fn']], ['constructor', ['c', 'fn']],
  ['class', ['C', 'type']], ['interface', ['I', 'type']], ['type', ['T', 'type']], ['struct', ['S', 'type']], ['enum', ['E', 'type']], ['trait', ['T', 'type']], ['impl', ['i', 'type']], ['module', ['M', 'type']], ['namespace', ['N', 'type']],
  ['constant', ['K', 'value']], ['static', ['K', 'value']], ['variable', ['v', 'value']], ['field', ['f', 'value']],
]);
/** A symbol kind's mark and colour family. */
export const symbolGlyph = (kind?: string): [string, Family] => GLYPH.get(kind ?? '') ?? ['•', 'value'];

/** Rows under headings (a command's group, else its kind), groups in the order their best row ranks. */
export function byHeading<T extends { kind: Kind; detail?: string }>(rows: T[]): [string, T[]][] {
  const groups = new Map<string, T[]>();
  for (const it of rows) {
    const g = (it.kind === 'command' && it.detail) || HEADING[it.kind];
    groups.set(g, [...(groups.get(g) ?? []), it]);
  }
  return [...groups];
}

const words = (q: string) => q.toLowerCase().split(/\s+/).filter(Boolean);

/** Where the query shows in a row's label, as [start, end) spans: prose and code lines by its words, the rest by
 *  fuzzy letters (as rank matches them). */
export function hitSpans(kind: Kind, label: string, text: string): [number, number][] {
  if (!text.trim()) return [];
  const lower = label.toLowerCase();
  const at = kind === 'thread' || kind === 'slide' || kind === 'text'
    ? words(text).flatMap((w) => (lower.includes(w) ? Array.from(w, (_, k) => lower.indexOf(w) + k) : []))
    : [...(single(text, label)?.indexes ?? [])];
  const spans: [number, number][] = [];
  for (const i of [...new Set(at)].sort((a, b) => a - b)) {
    const last = spans.at(-1);
    if (last?.[1] === i) last[1]++;
    else spans.push([i, i + 1]);
  }
  return spans;
}

/** Best first; ties keep catalogue order. Empty text keeps everything in order. */
export function rank(targets: Target[], text: string, limit = 60): Ranked[] {
  // one slot per row or group, in catalogue order (a group keeps its first row's place): ties stay in that order
  const slots = new Map<Target | string, Ranked>();
  for (const t of targets) {
    // prose (messages, slides) matches by words: fuzzy letters scattered over a paragraph match nearly anything
    const prose = t.kind === 'thread' || t.kind === 'slide';
    const score = !text ? 1 : prose && !words(text).every((w) => t.hay.toLowerCase().includes(w)) ? undefined : single(text, t.hay)?.score;
    if (score === undefined) continue;
    const key = t.group ?? t;
    if ((slots.get(key)?.score ?? -Infinity) < score) slots.set(key, { ...t, score });
  }
  return [...slots.values()].map((r, i) => ({ r, i })).sort((a, b) => b.r.score - a.r.score || a.i - b.i).slice(0, limit).map((x) => x.r);
}

export interface Sources {
  commands: Command[];
  files: readonly Pick<ChangedFile, 'path' | 'status'>[];
  sections: { id: string; title: string }[];
  threads: readonly Thread[];
  anchorLabel(a: Anchor): string;
  walkthrough: Walkthrough | null;
  /** The review's own title, for the review document row. */
  title: string;
  /** The PR description's author, when GitHub has one. */
  description: { login: string; avatar?: string } | null;
  /** Markdown (a message) as one line of plain text. */
  plain(markdown: string): string;
  open(ref: string): void;
  /** A changed file, opened by path (not by rr: link: a path may hold an `@`). */
  openFile(file: Pick<ChangedFile, 'path' | 'status'>): void;
  showReport(): void;
}

const excerpt = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);
/** The basename's extension; none for a dotfile (`.gitignore`). */
const ext = (path: string) => {
  const base = path.slice(path.lastIndexOf('/') + 1);
  return base.lastIndexOf('.') > 0 ? base.slice(base.lastIndexOf('.') + 1).toLowerCase() : '';
};
/** A slide's HTML as plain text. */
const htmlText = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

/** The review's own documents, files and sections. */
function contentTargets(src: Sources): Target[] {
  const go = (ref: string) => () => src.open(ref);
  const out: Target[] = [{ kind: 'document', label: src.title || 'Review', detail: 'Review document', hay: 'review document ' + src.title, origin: { kind: 'review' }, run: () => src.showReport() }];
  if (src.description) {
    const ref = formatRef({ type: 'doc', id: PR_DESCRIPTION });
    out.push({ kind: 'document', label: 'PR description', detail: 'by ' + src.description.login, hay: 'pr description ' + src.description.login, ref, origin: { kind: 'github', ...src.description }, run: go(ref) });
  }
  for (const f of src.files) {
    const ref = formatRef({ type: 'code', path: f.path, rev: f.status === 'deleted' ? 'base' : 'head' });
    const dir = f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : '';
    const status = f.status === 'added' || f.status === 'deleted' ? f.status : '';
    out.push({ kind: 'file', label: f.path.split('/').pop()!, detail: [dir, status].filter(Boolean).join(' · '), hay: f.path, ref, lang: ext(f.path), run: () => src.openFile(f) });
  }
  for (const s of src.sections) {
    const ref = formatRef({ type: 'doc', id: s.id });
    out.push({ kind: 'section', label: s.title, detail: 'Section', hay: s.title + ' ' + s.id, ref, run: go(ref) });
  }
  return out;
}

/** One row per message, grouped by thread: the best-matching message stands for its thread. */
const threadTargets = (src: Sources): Target[] =>
  src.threads.flatMap((t) => {
    const ref = formatRef({ type: 'thread', id: t.id });
    const where = src.anchorLabel(t.anchor), resolved = t.status === 'resolved';
    return t.messages.map((m): Target => {
      const who = m.author === 'github' ? (m.gh?.login ?? 'GitHub') : m.author === 'agent' ? AGENT.name : 'You';
      const origin: Origin = m.author === 'github' || m.gh ? { kind: 'github', login: m.gh?.login, avatar: m.gh?.avatar } : { kind: m.author === 'agent' ? 'agent' : 'you' };
      const text = src.plain(m.body);
      const hay = `${text} ${who} ${where}` + (resolved ? ' resolved' : '');
      return { kind: 'thread', label: excerpt(text || '(empty)', 90), detail: `${who} · ${where}`, hay, ref, group: t.id, origin, resolved, run: () => src.open(ref) };
    });
  });

const slideTargets = (src: Sources): Target[] =>
  (src.walkthrough?.chapters ?? []).flatMap((ch) =>
    ch.steps.map((s, i): Target => {
      const ref = formatRef({ type: 'tour', chapter: ch.id, step: s.id });
      const text = htmlText(s.text);
      return { kind: 'slide', label: excerpt(text, 90), detail: `${ch.title} · slide ${i + 1}`, hay: `${ch.title} ${text}`, ref, run: () => src.open(ref) };
    }),
  );

const commandTargets = (src: Sources): Target[] =>
  src.commands.filter((c) => !c.id.startsWith('palette')).map((c) => ({ kind: 'command', label: c.title, detail: c.group, keys: c.keys, hay: c.title + ' ' + (c.group ?? ''), run: c.run }));

/** Every local target for a mode (symbols and code text come from the server: symbolTargets, textTargets). */
export function catalogue(src: Sources, mode: Mode): Target[] {
  if (mode === 'threads') return threadTargets(src);
  if (mode === 'commands') return commandTargets(src);
  if (mode !== 'all') return [];
  // commands last: an empty query leads with the review's own content
  return [...contentTargets(src), ...threadTargets(src), ...slideTargets(src), ...commandTargets(src)];
}

/** Where a row at `line` of `path` (head) opens: the diff when the change touches the file, else the whole file. */
export interface Reveal {
  inDiff(path: string): boolean;
  reveal(path: string, line: number, view: 'diff' | 'file'): void;
}
const codeRef = (at: Reveal, path: string, start: number, end?: number) => formatRef({ type: at.inDiff(path) ? 'code' : 'file', path, rev: 'head', start, end });
const revealAt = (at: Reveal, path: string, line: number) => () => at.reveal(path, line, at.inDiff(path) ? 'diff' : 'file');

/** Rows for a symbol search, in the server's order (closest to the review first, then by match). */
export function symbolTargets(symbols: readonly CodeSymbol[], at: Reveal): Target[] {
  return symbols.map((s) => ({
    kind: 'symbol',
    label: s.name,
    detail: [s.container, `${s.path}:${s.line}`].filter(Boolean).join(' · '),
    hay: s.name,
    ref: codeRef(at, s.path, s.line, s.endLine),
    lang: ext(s.path),
    symbolKind: s.kind,
    tier: s.tier,
    run: revealAt(at, s.path, s.line),
  }));
}

/** Rows for a code text search, in the server's order. */
export function textTargets(hits: readonly SearchHit[], at: Reveal): Target[] {
  return hits.map((hit) => ({
    kind: 'text',
    label: hit.text.slice(0, 120),
    detail: `${hit.path}:${hit.line}${hit.kind === 'definition' ? ' · definition' : ''}${at.inDiff(hit.path) ? '' : ' · outside diff'}`,
    hay: hit.text,
    ref: codeRef(at, hit.path, hit.line),
    run: revealAt(at, hit.path, hit.line),
  }));
}
