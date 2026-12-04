// The new hub page: routes (#prs, #reviews, #track, #settings), polling, and the actions views call. Views never fetch
// or keep state of their own: they render State and call Actions, which update the store (store.ts) and the server.
//   poll    api/sessions every 2 s on Reviews; api/tracker every 5 s elsewhere (the server asks GitHub only when
//           its copy is older than 2 min, cli/hub/tracker/tracker.ts); nothing while the tab is hidden
import { render } from 'lit-html';
import { api, ApiError } from './api';
import { createStore, initialState, ROUTES, type Notice, type Route, type State, type Store } from './store';
import { shell } from './views/shell';
import { inApp, remote } from './where';
import type { SessionInfo } from '../model.shared';
import { facetOf, type ReviewsFacet, TOOLS } from './reviews.model';
import type { ReviewMode, TrackerConfig } from '../tracker.shared';

const SESSIONS_MS = 2000;
const TRACKER_MS = 5000;
const BROWSE_DEBOUNCE_MS = 300;


type ConfigPatch = Partial<TrackerConfig> | ((config: TrackerConfig) => Partial<TrackerConfig>);

export interface Actions {
  go(route: Route): void;
  update: Store['update'];
  /** Merge into one tab's slice of State. */
  inbox(patch: Partial<State['inbox']>): void;
  reviews(patch: Partial<State['reviews']>): void;
  /** Ask the server to fetch from GitHub now (at most every 10 s). */
  refresh(): Promise<void>;
  /** Open a PR's drawer (fetching its description once), or close it with null. */
  openDrawer(url: string | null): void;
  startReview(url: string, mode: ReviewMode): Promise<void>;
  stopReview(url: string): Promise<void>;
  setHidden(urls: string[], hidden: boolean): Promise<void>;
  /** Patch tracker.json. A function patch is recomputed and retried once when someone else changed the file first. */
  setConfig(patch: ConfigPatch): Promise<void>;
  /** Search an org's repos for Browse & track (debounced). */
  browse(patch: Partial<Pick<State['browse'], 'org' | 'query'>>): void;
  // Active reviews
  say(n: Notice | null): void;
  addReview(url: string): Promise<boolean>;
  play(s: SessionInfo): Promise<void>;
  remove(s: SessionInfo, confirmed: boolean): Promise<void>;
  close(ids: string[]): Promise<void>;
  /** Run a request, show its failure as the banner, then poll at once. */
  run(fn: () => Promise<unknown>): Promise<void>;
}

/** Drop a picked facet value no review has any more (its sessions all ended). */
const liveFacets = (facet: State['reviews']['facet'], all: SessionInfo[]) =>
  Object.fromEntries(Object.entries(facet).filter(([k, v]) => all.some((s) => facetOf[k as ReviewsFacet](s) === v)));
const routeOf = (hash: string): Route => ((ROUTES as readonly string[]).includes(hash.slice(1)) ? (hash.slice(1) as Route) : ROUTES[0]);
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

type Compat = Record<string, { installed: string | null; verifiedAgainst: string; status: string }>;

export function startApp(root: HTMLElement) {
  const store = createStore(initialState(routeOf(location.hash)));
  const fail = (e: unknown) => store.update({ error: message(e) });

  const pollSessions = async () => {
    try {
      const [sessions, health] = await Promise.all([api.sessions(), api.health().catch(() => null)]);
      if (remote) for (const s of sessions.sessions) [s.url, s.urlNote] = s.routeId && !s.stopped ? [`r/${s.routeId}/`, null] : [null, 'only reachable on the machine itself'];
      const compat = Object.entries((health?.compatibility ?? {}) as Compat)
        .filter(([tool, c]) => c.status === 'unverified' || (c.status === 'unavailable' && sessions.sessions.some((s) => s.tool === tool)))
        .map(([tool, c]) => `${TOOLS[tool] ?? tool} ${c.installed ?? '(version unknown)'} is not the version the hub was checked against (${c.verifiedAgainst}); its sessions may show less.`);
      const ids = new Set(sessions.sessions.map((s) => s.id));
      store.update((st) => ({ sessions, warnings: [sessions.lastError, ...compat].filter((w): w is string => !!w), error: null, reviews: { ...st.reviews, selected: st.reviews.selected.filter((id) => ids.has(id)), facet: liveFacets(st.reviews.facet, sessions.sessions) } }));
    } catch (e) {
      store.update({ error: `The hub is not answering (${message(e)}). Start it again with \`reviewroom hub\`.` });
    }
  };
  let first = true;
  const pollTracker = (refresh = false) =>
    api.tracker(refresh).then((tracker) => {
      store.update({ tracker, error: null });
      // first run: no tracker.json yet, so Open PRs sends the reviewer to pick teams first
      if (first && tracker.configVersion === null && store.get().route === 'prs') actions.go('settings');
      first = false;
      browseDefault();
    }, fail);
  /** Browse & track searches the first org until the reviewer picks one. */
  const browseDefault = () => {
    const s = store.get();
    const org = s.tracker?.identity?.orgs[0];
    if (s.route === 'track' && !s.browse.org && org) actions.browse({ org });
  };
  const poll = () => (store.get().route === 'reviews' ? pollSessions() : pollTracker());

  const detail = (url: string) => {
    if (store.get().details[url]) return;
    // the markdown renderer (marked, DOMPurify, GitHub's emoji) loads with the first drawer, not with the page
    Promise.all([api.prDetail(url), import('../../kernel/markdown')]).then(
      ([d, { renderMarkdown }]) => store.update((st) => ({ details: { ...st.details, [url]: { html: renderMarkdown(d.body.trim() || '_No description._') } } })),
      (e: unknown) => store.update((st) => ({ details: { ...st.details, [url]: { error: message(e) } } })),
    );
  };

  let browseTimer: ReturnType<typeof setTimeout> | undefined;
  let browseSeq = 0;
  const searchRepos = () => {
    const { org, query } = store.get().browse;
    if (!org) return;
    const seq = ++browseSeq;
    store.update((st) => ({ browse: { ...st.browse, loading: true, error: null } }));
    api.repos(org, query).then(
      ({ repos }) => seq === browseSeq && store.update((st) => ({ browse: { ...st.browse, results: repos, loading: false } })),
      (e: unknown) => seq === browseSeq && store.update((st) => ({ browse: { ...st.browse, results: null, loading: false, error: message(e) } })),
    );
  };

  const actions: Actions = {
    go: (route) => {
      if (location.hash !== `#${route}`) location.hash = route; // hashchange updates the store
    },
    update: (patch) => store.update(patch),
    inbox: (patch) => store.update((st) => ({ inbox: { ...st.inbox, ...patch } })),
    reviews: (patch) => store.update((st) => ({ reviews: { ...st.reviews, ...patch } })),
    refresh: () => pollTracker(true),
    openDrawer: (url) => {
      store.update({ drawer: url });
      if (!url) return;
      detail(url);
    },
    run: async (fn) => {
      try {
        await fn();
      } catch (e) {
        fail(e);
      }
      await poll();
    },
    startReview: (url, mode) => actions.run(() => api.startReview(url, mode)),
    stopReview: (url) => actions.run(() => api.stopReview(url)),
    setHidden: (urls, hidden) => actions.run(() => api.setHidden(urls, hidden)),
    setConfig: (patch) =>
      actions.run(async () => {
        const send = () => {
          const t = store.get().tracker;
          return api.setConfig(typeof patch === 'function' ? patch(t!.config) : patch, t?.configVersion ?? null);
        };
        try {
          await send();
        } catch (e) {
          if (!(e instanceof ApiError && e.status === 409)) throw e;
          await pollTracker(); // someone (the agent, an editor) changed tracker.json: build the change on theirs
          if (typeof patch !== 'function') throw new Error('tracker.json changed on disk, so the change was not saved. The page shows the file as it is now: try again.', { cause: e });
          await send();
        }
      }),
    browse: (patch) => {
      store.update((st) => ({ browse: { ...st.browse, ...patch, ...(patch.org !== undefined && patch.org !== st.browse.org ? { results: null } : {}) } }));
      clearTimeout(browseTimer);
      browseTimer = setTimeout(searchRepos, patch.org !== undefined ? 0 : BROWSE_DEBOUNCE_MS);
    },
    say: (notice) => store.update({ notice }),
    addReview: async (url) => {
      actions.say({ text: `Adding ${url}: cloning or fetching, then setting up the review…` });
      actions.reviews({ adding: true });
      try {
        const r = await api.addReview(url);
        actions.say({ text: r.running ? 'This review is already running.' : 'Added. Play it to start its review.' });
        return true;
      } catch (e) {
        actions.say({ text: message(e), risk: true });
        return false;
      } finally {
        actions.reviews({ adding: false });
        await pollSessions();
      }
    },
    play: async (s) => {
      actions.say({ text: 'Starting the review…' });
      try {
        const r = await api.play(s.routeId ?? '');
        const url = remote ? `r/${s.routeId}/` : r.url;
        const g = r.generate;
        let notice: Notice = g && !g.ok ? { text: `Started, but the assistant is not writing it: ${g.error}`, risk: true } : { text: g?.started ? 'Started; the built-in assistant is writing the walkthrough and report.' : 'Started.' };
        // after the request the click's activation may have expired: a blocked tab gets a link instead
        const tab = window.open(url, '_blank');
        if (tab) tab.opener = null;
        else if (!inApp) notice = { ...notice, text: `${notice.text} Your browser blocked the new tab:`, link: url };
        actions.say(notice);
      } catch (e) {
        actions.say({ text: message(e) || 'The review did not start.', risk: true });
      }
      await pollSessions();
    },
    remove: async (s, confirmed) => {
      try {
        await api.remove(s.routeId ?? '', confirmed);
        actions.say({ text: 'Removed the review.' });
      } catch (e) {
        actions.say({ text: message(e), risk: true });
      }
      actions.reviews({ selected: store.get().reviews.selected.filter((id) => id !== s.id) });
      await pollSessions();
    },
    close: async (ids) => {
      const closed = new Set<string>();
      for (const id of ids) await api.close(id).then(() => closed.add(id), fail);
      actions.reviews({ selected: store.get().reviews.selected.filter((id) => !closed.has(id)) });
      setTimeout(() => void pollSessions(), 250);
    },
  };

  addEventListener('hashchange', () => {
    store.update({ route: routeOf(location.hash), drawer: null });
    browseDefault();
    void poll();
  });
  store.subscribe((s: State) => render(shell(s, actions), root));

  // one timer per source, each skipping while the tab is hidden or the source isn't on screen
  setInterval(() => !document.hidden && store.get().route === 'reviews' && void pollSessions(), SESSIONS_MS);
  setInterval(() => !document.hidden && store.get().route !== 'reviews' && void pollTracker(), TRACKER_MS);
  document.addEventListener('visibilitychange', () => !document.hidden && void poll());
  void pollSessions();
  void pollTracker();
  store.update({}); // first render
  return { store, actions };
}
