// The page's one state object and its render loop: views are pure functions of State returning lit-html templates;
// `update` replaces state and schedules one render per frame. lit-html patches the DOM in place (keyed rows through
// `repeat`), so focus, selection and open popups survive the 2 s polls that rebuilt the old page's table.
import type { HubSnapshot } from '../model.shared';
import type { RepoInfo, TrackerSnapshot } from '../tracker.shared';
import type { InboxFilter, InboxGroup } from './inbox.model';
import type { ReviewsFacet, ReviewsGroup } from './reviews.model';

export type Route = 'prs' | 'reviews' | 'track' | 'settings';
export const ROUTES: readonly Route[] = ['prs', 'reviews', 'track', 'settings'];

export type SortDir = 'asc' | 'desc';
export interface Sort {
  column: string;
  dir: SortDir;
}

export interface State {
  route: Route;
  /** GET api/sessions: the reviews on this machine (Active reviews, and each PR's review). */
  sessions: HubSnapshot | null;
  /** GET api/tracker: the Open PRs tab, Browse & track, Identity & teams. */
  tracker: (TrackerSnapshot & { configVersion: number | null }) | null;
  /** The last request that failed, shown as a banner until the next one succeeds. */
  error: string | null;
  /** Active reviews: filter, sort, grouping, the tile and facets chosen, selection, folded groups. */
  reviews: ReviewsView;
  /** GET api/health: tools whose installed version the hub wasn't checked against. */
  warnings: string[];
  /** What the last action on Active reviews did (Add, Play, Remove), until the next one. */
  notice: Notice | null;
  /** The Open PRs tab: bucket, text, sort, grouping, the rail's filters, folded groups. */
  inbox: InboxFilter & { query: string; sort: Sort; group: InboxGroup; collapsed: string[]; allRepos: boolean };
  /** The PR url whose drawer is open, and each opened PR's description (rendered, sanitized HTML) once fetched. */
  drawer: string | null;
  details: Record<string, { html: string } | { error: string }>;
  /** Browse & track: the org searched, the text, its results. */
  browse: { org: string | null; query: string; results: RepoInfo[] | null; loading: boolean; error: string | null; withPrs: boolean; sort: 'activity' | 'name' | 'prs' };
}

export interface ReviewsView {
  /** List Crit's and Plannotator's sessions too (the All tools switch), not only reviewroom's. */
  allTools: boolean;
  query: string;
  sort: Sort;
  group: ReviewsGroup;
  tile: string;
  facet: Partial<Record<ReviewsFacet, string>>;
  selected: string[];
  collapsed: string[];
  dialog: ReviewsDialog;
  /** An Add PR request is on its way. */
  adding: boolean;
}

/** A confirmation open on Active reviews: Close sessions, Remove a review with work in it, or Use my own agent. */
export type ReviewsDialog = { kind: 'close'; ids: string[] } | { kind: 'remove' | 'agent'; id: string } | null;
export type Notice = { text: string; risk?: boolean; link?: string };

export const initialState = (route: Route): State => ({
  route,
  sessions: null,
  tracker: null,
  error: null,
  reviews: { allTools: false, query: '', sort: { column: 'activity', dir: 'desc' }, group: 'repo', tile: 'all', facet: {}, selected: [], collapsed: [], dialog: null, adding: false },
  warnings: [],
  notice: null,
  inbox: { bucket: 'mine-to-review', query: '', sort: { column: 'updated', dir: 'desc' }, group: 'repo', ready: true, drafts: false, failing: false, team: null, repos: [], collapsed: [], allRepos: false },
  drawer: null,
  details: {},
  browse: { org: null, query: '', results: null, loading: false, error: null, withPrs: false, sort: 'activity' },
});

export interface Store {
  get(): State;
  /** Shallow-merge `patch` (or the result of a function of the current state) and render on the next frame. */
  update(patch: Partial<State> | ((s: State) => Partial<State>)): void;
  subscribe(fn: (s: State) => void): () => void;
}

export function createStore(initial: State, schedule: (fn: () => void) => void = requestAnimationFrame): Store {
  let state = initial;
  let queued = false;
  const subs = new Set<(s: State) => void>();
  const flush = () => {
    queued = false;
    for (const fn of subs) fn(state);
  };
  return {
    get: () => state,
    update(patch) {
      state = { ...state, ...(typeof patch === 'function' ? patch(state) : patch) };
      if (!queued) {
        queued = true;
        schedule(flush);
      }
    },
    subscribe(fn) {
      subs.add(fn);
      return () => subs.delete(fn);
    },
  };
}
