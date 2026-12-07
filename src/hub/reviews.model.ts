// What Active reviews shows, as pure functions of the hub's sessions (GET api/sessions): each review's subject and
// state in words, the snapshot tiles (each also a filter), the facets of the rail, and the groups. reviews.ts renders it.
import type { GenerationState, SessionInfo } from './model.shared';
import { whyEmpty, type FilterSpec } from './table';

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

/** Where a review stands, in the one vocabulary both lists and the PR snapshot use:
 *  ready     the review is written and no round has come back yet (round 1, generation ready)
 *  writing   the agent is writing round N (generating; also a Review just started from Open PRs)
 *  active    round N is under way (past round 1, or written without the assistant)
 *  stopped   no server runs for it, or its generation was stopped */
export type PhaseKind = 'ready' | 'writing' | 'active' | 'stopped';
export interface Phase {
  kind: PhaseKind;
  round: number;
}
export function phaseOf(r: { stopped?: boolean | null; generation?: GenerationState | null; round?: number | null }): Phase {
  const round = Math.max(1, r.round ?? 1);
  if (r.stopped || r.generation === 'stopped') return { kind: 'stopped', round };
  if (r.generation === 'generating') return { kind: 'writing', round };
  return { kind: r.generation === 'ready' && round === 1 ? 'ready' : 'active', round };
}
/** A session's phase: reviewroom's only (Crit and Plannotator report none). */
export const sessionPhase = (s: SessionInfo): Phase | null => (s.tool === 'reviewroom' ? phaseOf({ stopped: s.stopped, generation: s.generation, round: s.reviewRound }) : null);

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
  test: (s: SessionInfo) => boolean;
}

/** The lenses over the list: each a count and a filter; All is the default, and where picking the one on goes back to. */
export const TILES: Tile[] = [
  { id: 'tab', label: 'Open now', tip: 'Open in a browser tab right now', test: (s) => tabs(s) > 0 },
  { id: 'writing', label: 'Claude writing', tip: 'The agent is writing the review or its next round', test: (s) => sessionPhase(s)?.kind === 'writing' },
  { id: 'turn', label: 'Your turn', tip: 'Waiting on you: read the round and answer its threads', test: (s) => s.waitingOn === 'reviewer' && sessionPhase(s)?.kind !== 'writing' && sessionPhase(s)?.kind !== 'stopped' },
  { id: 'stopped', label: 'Stopped', tip: 'No server runs for it: Resume starts it again', test: (s) => sessionPhase(s)?.kind === 'stopped' },
  { id: 'all', label: 'All', tip: 'Every review on this machine', test: () => true },
];

const ALL = TILES[TILES.length - 1];

/** The sessions the tile and the rail's facets let through (the text filter and the sort are the table's). */
export function filterSessions(all: readonly SessionInfo[], tile: string, facet: Partial<Record<ReviewsFacet, string>>): SessionInfo[] {
  const test = (TILES.find((t) => t.id === tile) ?? ALL).test;
  const picked = Object.entries(facet) as [ReviewsFacet, string][];
  return all.filter((s) => test(s) && picked.every(([k, v]) => facetOf[k](s) === v));
}

type Filters = { tile: string; facet: Partial<Record<ReviewsFacet, string>>; query: string };
/** The rail's facets as filters: an empty list's reasons. */
const FILTERS: FilterSpec<Filters>[] = (Object.keys(facetOf) as ReviewsFacet[]).map((k) => ({
  label: (r) => `${k} ${r.facet[k]}`, on: (r) => r.facet[k] !== undefined, clear: (r) => ({ facet: Object.fromEntries(Object.entries(r.facet).filter(([x]) => x !== k)) }),
}));
/** Why the list shows nothing: the facets and text on, and All when the tile hides some. Null when nothing is. */
export function reviewsWhy(all: readonly SessionInfo[], r: Filters) {
  const n = filterSessions(all, 'all', r.facet).length;
  return whyEmpty(FILTERS, r, r.tile !== 'all' && n ? { tile: 'all', n } : null);
}

/** Each facet's values with their counts, most first; a picked value no session has any more is dropped. */
export function facetCounts(all: readonly SessionInfo[], k: ReviewsFacet): [string, number][] {
  const counts = new Map<string, number>();
  for (const s of all) counts.set(facetOf[k](s), (counts.get(facetOf[k](s)) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

