// The page's one state object and its render loop: views are pure functions of State returning lit-html templates;
// `update` replaces state and schedules one render per frame. lit-html patches the DOM in place (keyed rows through
// `repeat`), so focus, selection and open popups survive the 2 s polls.
import type { HubSnapshot } from './model.shared';
import type { RepoList, TrackerSnapshot } from './tracker.shared';
import type { InboxFilter, InboxGroup } from './inbox.model';
import type { ReviewsFacet, ReviewsGroup } from './reviews.model';
import type { StatusItem } from './status';

export type Route = 'prs' | 'reviews' | 'track';
export const ROUTES: readonly Route[] = ['prs', 'reviews', 'track'];

export interface Sort {
  column: string;
  dir: 'asc' | 'desc';
}

export interface State {
  route: Route;
  /** GET api/sessions: the reviews on this machine (Active reviews, and each PR's review). */
  sessions: HubSnapshot | null;
  /** GET api/tracker: the Open PRs tab, Track repos, Identity & teams. */
  tracker: TrackerSnapshot | null;
  /** The last poll that failed, a toast until the next one succeeds. */
  error: string | null;
  /** Active reviews: filter, sort, grouping, the tile and facets chosen, selection, folded groups. */
  reviews: ReviewsView;
  /** GET api/health: tools whose installed version the hub wasn't checked against (the status panel). */
  warnings: StatusItem[];
  /** What the last action did (a toast for 4 s) or why it failed (until closed, the next action or a change of tab). */
  notice: Notice | null;
  /** The Open PRs tab: bucket, text, sort, grouping, the rail's filters, folded groups. */
  inbox: InboxFilter & { query: string; sort: Sort; group: InboxGroup; collapsed: string[]; allRepos: boolean };
  /** Open PRs: the PR url picked for the snapshot (null: the first shown), the one it showed last (it keeps showing
   *  while shown, so a sync that re-sorts the rows doesn't swap it), and each shown PR's description (rendered,
   *  sanitized HTML) once fetched. */
  picked: string | null;
  shown: string | null;
  details: Record<string, { html: string } | { error: string }>;
  /** Track repos: a repo being checked, why the last one wasn't tracked, or the one just tracked. */
  repoForm: { busy: boolean; error: string | null; done: string | null };
  /** Track repos: the list's text filter, sort and folded owners; the repositories tracked or untracked on this visit,
   *  each with whether it was tracked before (it sorts as it was until the list is sorted again); the viewer's
   *  repositories once fetched. */
  repos: { query: string; sort: Sort; collapsed: string[]; held: Record<string, boolean> };
  repoList: RepoList | null;
}

interface ReviewsView {
  /** List Crit's and Plannotator's sessions too (the All tools switch), not only reviewroom's. */
  allTools: boolean;
  query: string;
  sort: Sort;
  group: ReviewsGroup;
  tile: string;
  facet: Partial<Record<ReviewsFacet, string>>;
  selected: string[];
  collapsed: string[];
  /** An Add PR request is on its way. */
  adding: boolean;
}

export type Notice = { text: string; risk?: boolean; link?: string };

export const initialState = (route: Route): State => ({
  route,
  sessions: null,
  tracker: null,
  error: null,
  reviews: { allTools: false, query: '', sort: { column: 'activity', dir: 'desc' }, group: 'repo', tile: 'all', facet: {}, selected: [], collapsed: [], adding: false },
  warnings: [],
  notice: null,
  inbox: { bucket: 'mine-to-review', query: '', sort: { column: 'updated', dir: 'desc' }, group: 'repo', ready: true, drafts: false, failing: false, team: null, repos: [], collapsed: [], allRepos: false },
  picked: null,
  shown: null,
  details: {},
  repoForm: { busy: false, error: null, done: null },
  repos: { query: '', sort: { column: 'track', dir: 'asc' }, collapsed: [], held: {} },
  repoList: null,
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
