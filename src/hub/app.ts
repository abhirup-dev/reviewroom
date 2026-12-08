// The hub page: routes (#prs, #reviews, #track; #settings, the old Identity page, is #track), polling, and the actions views call. Views never fetch
// or keep state of their own: they render State and call Actions, which update the store (store.ts) and the server.
//   poll    api/sessions every 2 s on Reviews; api/tracker every 5 s elsewhere (the server asks GitHub only when
//           its copy is older than 2 min, cli/hub/tracker/tracker.ts); nothing while the tab is hidden
import { render } from 'lit-html';
import { errorText } from '../kernel/errors.shared';
import { api, ApiError } from './api';
import { createStore, initialState, ROUTES, type Notice, type Route, type State } from './store';
import { shell } from './views/shell';
import { pickedRow } from './views/inbox';
import { confirmUntrack } from './views/dialogs';
import { inApp, remote } from './where';
import type { SessionInfo } from './model.shared';
import { facetOf, type ReviewsFacet, TILES, TOOLS } from './reviews.model';
import { BUCKETS, sameName, type Bucket, type ResolvedConfig, type ReviewMode, type TrackerConfig } from './tracker.shared';
import { loadLocal, saveLocal } from '../kernel/store';

const SESSIONS_MS = 2000;
const TRACKER_MS = 5000;
const NOTICE_MS = 4000;
/** The last tile picked on each list. */
const TILES_KEY = 'reviewroom:hub:tiles';

type ConfigPatch = Partial<TrackerConfig> | ((config: ResolvedConfig) => Partial<TrackerConfig>);

export interface Actions {
  /** Merge into one tab's slice of State. */
  inbox(patch: Partial<State['inbox']>): void;
  reviews(patch: Partial<State['reviews']>): void;
  repos(patch: Partial<State['repos']>): void;
  dismiss: () => void; // close the notice's toast
  /** Ask the server to fetch from GitHub now (at most every 10 s). */
  refresh(): Promise<void>;
  /** Pick a PR for the snapshot, or null for the first shown. */
  selectPr(url: string | null): void;
  startReview(url: string, mode: ReviewMode): Promise<boolean>;
  stopReview(url: string): Promise<boolean>;
  /** Patch tracker.json; true when it was saved. A function patch is recomputed and retried once when someone else
   *  changed the file first. */
  setConfig(patch: ConfigPatch): Promise<boolean>;
  /** Track a typed owner/repo (or its GitHub URL) once GitHub says it exists; true when it was. */
  trackRepo(text: string): Promise<boolean>;
  /** Untrack a repository, asking first whether to keep its clone (when it has one). */
  untrack(repo: string): Promise<void>;
  /** Clone (missing, failed) or Reclone (broken) a tracked repository's clone. */
  cloneAction(repo: string, action: 'clone' | 'reclone'): Promise<boolean>;
  /** Where clones live ('' for the default); true when it was saved. */
  setGitHubDefault(owner: string | null, account: string | null): Promise<boolean>;
  setReposDir(dir: string): Promise<boolean>;
  // Active reviews
  addReview(url: string): Promise<boolean>;
  /** Start a stopped review and open it. */
  play(routeId: string): Promise<void>;
  remove(s: SessionInfo, confirmed: boolean): Promise<void>;
  close(ids: string[]): Promise<void>;
}

/** Drop a picked facet value no review has any more (its sessions all ended). */
const liveFacets = (facet: State['reviews']['facet'], all: SessionInfo[]) =>
  Object.fromEntries(Object.entries(facet).filter(([k, v]) => all.some((s) => facetOf[k as ReviewsFacet](s) === v)));
const routeOf = (hash: string): Route => {
  const r = hash.slice(1) === 'settings' ? 'track' : hash.slice(1);
  return (ROUTES as readonly string[]).includes(r) ? (r as Route) : ROUTES[0];
};

/** Why a request failed; fetch's own TypeError (Failed to fetch, Load failed) means the hub didn't answer. */
const failure = (e: unknown) => (e instanceof TypeError ? 'The hub isn’t reachable (is `reviewroom hub` running?)' : errorText(e));

type Compat = Record<string, { installed: string | null; verifiedAgainst: string; status: string }>;

export function startApp(root: HTMLElement) {
  const store = createStore(initialState(routeOf(location.hash)));
  // the last tile picked; else Assigned to me if it has rows (the first poll decides), and All on Active reviews
  const picked = loadLocal<{ prs?: Bucket; reviews?: string }>(TILES_KEY, {});
  const pick = (patch: { prs?: Bucket; reviews?: string }) => saveLocal(TILES_KEY, { ...loadLocal(TILES_KEY, {}), ...patch });
  store.update((st) => ({
    inbox: { ...st.inbox, bucket: BUCKETS.find((b) => b === picked.prs) ?? st.inbox.bucket },
    reviews: { ...st.reviews, tile: TILES.find((t) => t.id === picked.reviews)?.id ?? st.reviews.tile },
  }));

  const pollSessions = async () => {
    try {
      const [raw, health] = await Promise.all([api.sessions(), api.health().catch(() => null)]);
      const reach = (s: SessionInfo) => (s.routeId && !s.stopped ? { url: `r/${s.routeId}/`, urlNote: null } : { url: null, urlNote: 'only reachable on the machine itself' });
      const sessions = remote ? { ...raw, sessions: raw.sessions.map((s) => ({ ...s, ...reach(s) })) } : raw;
      const compat = Object.entries((health?.compatibility ?? {}) as Compat)
        .filter(([tool, c]) => c.status === 'unverified' || (c.status === 'unavailable' && sessions.sessions.some((s) => s.tool === tool)))
        .map(([tool, c]) => ({ text: `${TOOLS[tool] ?? tool} ${c.installed ?? '(version unknown)'} is not the version the hub was checked against (${c.verifiedAgainst}); its sessions may show less.`, tone: 'warn' as const, fix: `Install ${TOOLS[tool] ?? tool} ${c.verifiedAgainst}, or a reviewroom checked against yours.` }));
      const ids = new Set(sessions.sessions.map((s) => s.id));
      store.update((st) => ({ sessions, warnings: compat, error: null, reviews: { ...st.reviews, selected: st.reviews.selected.filter((id) => ids.has(id)), facet: liveFacets(st.reviews.facet, sessions.sessions) } }));
    } catch (e) {
      store.update({ error: failure(e) });
    }
  };
  let first = true;
  const pollTracker = (refresh = false) =>
    api.tracker(refresh).then((tracker) => {
      store.update({ tracker, error: null });
      if (!first || tracker.syncedAt === null) return; // the default tile waits for GitHub's first answer
      first = false;
      if (!picked.prs && !tracker.totals['mine-to-review']) store.update((st) => ({ inbox: { ...st.inbox, bucket: 'tracked' } }));
    }, (e: unknown) => store.update({ error: failure(e) }));
  const poll = () => (store.get().route === 'reviews' ? pollSessions() : pollTracker());
  /** Track repos' list, read when the page opens (the server keeps it as long as the inbox's fetch). */
  const loadRepos = () =>
    store.get().route === 'track' && api.repos().then((repoList) => store.update({ repoList }), (e: unknown) => store.update({ repoList: { repos: [], error: failure(e) } }));

  const asked = new Set<string>(); // descriptions on their way (renders ask while one loads)
  const detail = (url: string) => {
    if (store.get().details[url] || asked.has(url)) return;
    asked.add(url);
    // the markdown renderer (marked, DOMPurify, GitHub's emoji) loads with the first snapshot, not with the page
    Promise.all([api.prDetail(url), import('../kernel/markdown')]).then(
      ([d, { renderMarkdown }]) => store.update((st) => ({ details: { ...st.details, [url]: { html: renderMarkdown(d.body.trim() || '_No description._') } } })),
      (e: unknown) => store.update((st) => ({ details: { ...st.details, [url]: { error: failure(e) } } })),
    );
  };

  /** Track repos: a repository tracked or untracked here sorts as it was (`wasTracked`) until the list is sorted again. */
  const hold = (repo: string, wasTracked: boolean) =>
    store.update((st) => (repo in st.repos.held ? {} : { repos: { ...st.repos, held: { ...st.repos.held, [repo]: wasTracked } } }));
  /** A notice's toast; one that isn't a failure goes after NOTICE_MS unless another replaced it. */
  const say = (notice: Notice | null) => {
    store.update({ notice });
    if (notice && !notice.risk) setTimeout(() => store.get().notice === notice && store.update({ notice: null }), NOTICE_MS);
  };
  /** Run an action's request, then poll at once; true when it worked. Its failure is the notice, which polls leave
   *  alone (their own failures are State.error, cleared by the next poll that works). */
  const run = async (fn: () => Promise<unknown>) => {
    say(null);
    let ok = true;
    try {
      await fn();
    } catch (e) {
      ok = false;
      say({ text: failure(e), risk: true });
    }
    await poll();
    return ok;
  };
  /** Patch tracker.json, or throw why not. */
  const writeConfig = async (patch: ConfigPatch) => {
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
  };

  const actions: Actions = {
    inbox: (patch) => {
      if (patch.bucket) pick({ prs: patch.bucket });
      store.update((st) => ({ inbox: { ...st.inbox, ...patch } }));
    },
    reviews: (patch) => {
      if (patch.tile) pick({ reviews: patch.tile });
      store.update((st) => ({ reviews: { ...st.reviews, ...patch } }));
    },
    repos: (patch) => store.update((st) => ({ repos: { ...st.repos, ...patch } })),
    dismiss: () => say(null),
    refresh: () => pollTracker(true),
    selectPr: (picked) => store.update({ picked }),
    startReview: (url, mode) => run(() => api.startReview(url, mode)),
    stopReview: (url) => run(() => api.stopReview(url)),
    setConfig: (patch) => run(() => writeConfig(patch)),
    trackRepo: async (text) => {
      store.update({ repoForm: { busy: true, error: null, done: null } });
      let [error, done]: (string | null)[] = [null, null];
      try {
        const { repo } = await api.checkRepo(text);
        hold(repo, false);
        await writeConfig((c) => ({ repos: [...c.repos.filter((r) => !sameName(r.repo, repo)), { repo, show: 'all' }] }));
        done = repo;
      } catch (e) {
        error = failure(e);
      }
      store.update({ repoForm: { busy: false, error, done } });
      await pollTracker();
      return !error;
    },
    untrack: async (repo) => {
      const drop = () => {
        hold(repo, true);
        return writeConfig((c) => ({ repos: c.repos.filter((r) => !sameName(r.repo, repo)) }));
      };
      const { bytes } = await api.cloneSize(repo).catch(() => ({ bytes: null }));
      if (bytes === null) return void (await run(drop));
      // the clone first: a refused delete (a review of it runs) leaves the repository tracked
      confirmUntrack(repo, bytes, (del) => void run(async () => {
        if (del) await api.cloneAction(repo, 'delete');
        await drop();
      }));
    },
    cloneAction: (repo, action) => run(() => api.cloneAction(repo, action)),
    setGitHubDefault: (owner, account) => run(() => api.setGitHubDefault(owner, account)),
    setReposDir: (dir) => run(() => api.setReposDir(dir)),
    addReview: async (url) => {
      say({ text: `Adding ${url}: cloning or fetching, then setting up the review…` });
      actions.reviews({ adding: true });
      try {
        const r = await api.addReview(url);
        say({ text: r.running ? 'This review is already running.' : 'Added. Play it to start its review.' });
        return true;
      } catch (e) {
        say({ text: failure(e), risk: true });
        return false;
      } finally {
        actions.reviews({ adding: false });
        await pollSessions();
      }
    },
    play: async (routeId) => {
      say({ text: 'Starting the review…' });
      try {
        const r = await api.play(routeId);
        const url = remote ? `r/${routeId}/` : r.url;
        const g = r.generate;
        let notice: Notice = g && !g.ok ? { text: `Started, but the assistant is not writing it: ${g.error}`, risk: true } : { text: g?.started ? 'Started; the built-in assistant is writing the walkthrough and report.' : 'Started.' };
        // after the request the click's activation may have expired: a blocked tab gets a link instead
        const tab = window.open(url, '_blank');
        if (tab) tab.opener = null;
        else if (!inApp) notice = { ...notice, text: `${notice.text} Your browser blocked the new tab:`, link: url };
        say(notice);
      } catch (e) {
        say({ text: failure(e) || 'The review did not start.', risk: true });
      }
      await poll();
    },
    remove: async (s, confirmed) => {
      try {
        await api.remove(s.routeId ?? '', confirmed);
        say({ text: 'Removed the review.' });
      } catch (e) {
        say({ text: failure(e), risk: true });
      }
      actions.reviews({ selected: store.get().reviews.selected.filter((id) => id !== s.id) });
      await pollSessions();
    },
    close: async (ids) => {
      const closed = new Set<string>();
      for (const id of ids) await api.close(id).then(() => closed.add(id), (e: unknown) => say({ text: failure(e), risk: true }));
      actions.reviews({ selected: store.get().reviews.selected.filter((id) => !closed.has(id)) });
      setTimeout(() => void pollSessions(), 250);
    },
  };

  const onHash = () => {
    store.update((st) => ({ route: routeOf(location.hash), picked: null, notice: null, repoForm: { busy: false, error: null, done: null }, repos: { ...st.repos, held: {} } }));
    void poll();
    void loadRepos();
  };
  const onVisible = () => !document.hidden && void poll();
  addEventListener('hashchange', onHash);
  const unsubscribe = store.subscribe((s: State) => {
    render(shell(s, actions), root);
    // the snapshot shows the PR picked or the first shown, whichever it is: fetch its description once, and keep it
    // showing through syncs that re-sort the rows
    const url = s.route === 'prs' ? pickedRow(s)?.pr.url : undefined;
    if (url && !s.details[url]) detail(url);
    if (url && url !== s.shown) queueMicrotask(() => store.update({ shown: url }));
  });

  // one timer per source, each skipping while the tab is hidden or the source isn't on screen
  const timers = [
    setInterval(() => !document.hidden && store.get().route === 'reviews' && void pollSessions(), SESSIONS_MS),
    setInterval(() => !document.hidden && store.get().route !== 'reviews' && void pollTracker(), TRACKER_MS),
  ];
  document.addEventListener('visibilitychange', onVisible);
  void pollSessions();
  void pollTracker();
  void loadRepos();
  store.update({}); // first render
  const dispose = () => {
    removeEventListener('hashchange', onHash);
    document.removeEventListener('visibilitychange', onVisible);
    timers.forEach(clearInterval);
    unsubscribe();
  };
  return { store, actions, dispose };
}
