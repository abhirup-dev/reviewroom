// What Active reviews shows, as pure functions of the hub's sessions (GET api/sessions): each review's subject and
// state in words, the snapshot tiles (each also a filter), the facets of the rail, and the groups. reviews.ts renders it.
import { plural } from '../kernel/dom';
import type { GenerationState, SessionInfo } from './model.shared';
import type { WhyEmpty } from './table';

export type ReviewsGroup = 'repo' | 'author' | 'tool' | 'none';
export type ReviewsFacet = 'repo' | 'author' | 'tool';

export const TOOLS: Record<string, string> = { reviewroom: 'reviewroom', crit: 'Crit', plannotator: 'Plannotator' };

const base = (p: string | null) => p?.split('/').filter(Boolean).pop() ?? '';
export const prettyKind = (k: string) => k.split('-').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');

/** What the review is about, in a few words. */
export function subject(s: SessionInfo): string {
  if (s.tool === 'reviewroom' && s.label) return s.label;
  if (s.reviewId) return s.reviewId;
  if (s.target && !/^https?:\/\//.test(s.target)) return base(s.target) || s.target;
  if (s.kind === 'code-review') return s.branch || s.repository || 'Code changes';
  return s.target || s.label || s.project || s.branch || s.repository || base(s.cwd) || s.id;
}

/** Tabs open on it: reviewroom counts them, Crit only knows whether any is. */
export const tabs = (s: SessionInfo) => (s.browserClients === true ? 1 : typeof s.browserClients === 'number' ? s.browserClients : 0);
/** Last activity: reviewroom's state.json, the others' registry file; the start when neither is known. */
export const activity = (s: SessionInfo) => s.updatedAt ?? s.startedAt;

const GENERATION: Record<GenerationState, string> = { idle: 'not generated', generating: 'generating', ready: 'ready', stopped: 'generation stopped' };
/** Whose move it is, in words (Active reviews, and a PR's review in Open PRs). */
export const WAITING = { agent: 'waiting on the agent', reviewer: 'waiting on you' } as const;
/** Running or stopped, where generation stands and whose move it is (reviewroom only). */
export const stateText = (s: SessionInfo) => [s.stopped ? 'Stopped' : 'Running', s.generation && GENERATION[s.generation], s.waitingOn && WAITING[s.waitingOn]].filter(Boolean).join(' · ');

export const facetOf: Record<ReviewsFacet, (s: SessionInfo) => string> = {
  repo: (s) => s.repository ?? 'No repository',
  author: (s) => s.author ?? 'No PR author',
  tool: (s) => TOOLS[s.tool] ?? s.tool,
};

/** Everything the text filter matches. */
export const haystack = (s: SessionInfo) =>
  [s.id, subject(s), stateText(s), s.tool, s.category, s.kind, s.reviewId, prettyKind(s.kind), s.target, s.repository, s.repoRoot, s.branch, s.cwd, s.pid, s.parentAgentPid, s.origin, s.author, s.mode, s.label, s.project].join(' ');

export interface Tile {
  id: string;
  label: string;
  tip: string;
  tone?: 'comment' | 'risk';
  test: (s: SessionInfo) => boolean;
  /** The number shown: how many match, unless the tile counts something else. */
  value?: (all: SessionInfo[]) => number;
  sub: (all: SessionInfo[]) => string;
}

const openThreads = (s: SessionInfo) => s.unresolvedCommentCount ?? 0;

/** The snapshot's counts, each also a filter. */
export const TILES: Tile[] = [
  { id: 'all', label: 'All', tip: 'Every review on this machine: reviewroom’s, running or stopped, and Crit and Plannotator sessions', test: () => true, sub: (all) => `${all.filter((s) => !s.stopped).length} running` },
  { id: 'tab', label: 'Open in a tab', tip: 'A browser tab is connected to it', test: (s) => tabs(s) > 0, sub: () => 'being read' },
  { id: 'threads', label: 'Open threads', tip: 'Reviews with unresolved threads', tone: 'comment', test: (s) => openThreads(s) > 0, value: (all) => all.reduce((n, s) => n + openThreads(s), 0), sub: (all) => `in ${plural(all.filter((s) => openThreads(s) > 0).length, 'review')}` },
  { id: 'round', label: 'Round 2+', tip: 'Reviews past their first round', test: (s) => (s.reviewRound ?? 0) >= 2, sub: () => 'reviews' },
  { id: 'down', label: 'Unreachable', tip: 'The session’s server did not answer the last check', tone: 'risk', test: (s) => s.health === 'unreachable', sub: () => 'not answering' },
];

/** The sessions the tile and the rail's facets let through (the text filter and the sort are the table's). */
export function filterSessions(all: readonly SessionInfo[], tile: string, facet: Partial<Record<ReviewsFacet, string>>): SessionInfo[] {
  const test = (TILES.find((t) => t.id === tile) ?? TILES[0]).test;
  const picked = Object.entries(facet) as [ReviewsFacet, string][];
  return all.filter((s) => test(s) && picked.every(([k, v]) => facetOf[k](s) === v));
}

type ReviewsPatch = { facet?: Partial<Record<ReviewsFacet, string>>; query?: string; tile?: string };
/** Why the list shows nothing: the facets and text filter on, and All when the tile hides some. Null when nothing is. */
export function whyEmpty(all: readonly SessionInfo[], r: { tile: string; facet: Partial<Record<ReviewsFacet, string>>; query: string }): WhyEmpty<ReviewsPatch, string> | null {
  const on: WhyEmpty<ReviewsPatch, string>['on'] = (Object.keys(r.facet) as ReviewsFacet[]).map((k) => ({ label: `${k} filter`, patch: { facet: Object.fromEntries(Object.entries(r.facet).filter(([x]) => x !== k)) } }));
  if (r.query) on.push({ label: 'text filter', patch: { query: '' } });
  const n = filterSessions(all, 'all', r.facet).length;
  const elsewhere = r.tile !== 'all' && n ? { tile: 'all', n } : null;
  return on.length || elsewhere ? { on, elsewhere } : null;
}

/** Each facet's values with their counts, most first; a picked value no session has any more is dropped. */
export function facetCounts(all: readonly SessionInfo[], k: ReviewsFacet): [string, number][] {
  const counts = new Map<string, number>();
  for (const s of all) counts.set(facetOf[k](s), (counts.get(facetOf[k](s)) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

/** A group's totals for its header. */
export function groupTotals(rows: readonly SessionInfo[]) {
  return {
    open: rows.reduce((n, s) => n + openThreads(s), 0),
    down: rows.filter((s) => s.health === 'unreachable').length,
    latest: rows.map(activity).filter((t): t is string => !!t).sort().pop() ?? null,
  };
}
