// The hub's PR tracker: asks GitHub only while a page is looking. Every GET /api/tracker marks the tracker watched and
// returns what it has at once; when that is older than REFRESH_MS (or the page's Refresh forced it), a fetch runs in the
// background and the page's next poll sees it. No timer of its own: an unwatched hub makes no GitHub requests.
//   identity   /user, /user/orgs, /user/teams; kept IDENTITY_MS
//   fetch      three searches over the tracked repos, and their open PRs (queries.ts, fetch.ts)
//   classify   rows, buckets, reasons; joined with the reviews on this machine (by Review ID)
//   jobs       the Review button: addPr, then play for a walkthrough; in memory (a hub restart forgets the steps,
//              not the review)
//   clones     each tracked repository's clone (cli/lib/repos.ts): made when it is tracked, and on the first fetch for
//              one that has none; each fetch also fetches the ready ones
import { jobRunning, type CloneState, type Identity, type PrDetail, type PrReview, type RepoList, type ReviewJob, type ReviewMode, type TrackedPr, type TrackerConfig, type TrackerSnapshot, resolveConfig } from '../../../src/hub/tracker.shared.ts';
import type { SessionInfo } from '../../../src/hub/model.shared.ts';
import type { GenerateResult } from '../reviews.ts';
import type { Clones } from '../../lib/repos.ts';
import { formatReviewRepository, parseReviewId } from '../../lib/review-id.ts';
import { ReviewroomError } from '../../../src/kernel/state/ops.shared.ts';
import { readProgress } from '../../lib/progress.ts';
import { settingsFile, trackerFile } from '../../lib/paths.ts';
import { setGitHubDefault, type GitHubAccess } from '../../lib/github-access.ts';
import { reviewStore } from '../../lib/review-store.ts';
import { classify } from './classify.ts';
import { fetchAll, fetchRepoList, type Fetched, type GitHubApi } from './fetch.ts';
import { readConfig, writeConfig, type ConfigRead } from './files.ts';
import { readIdentity } from './identity.ts';
import { searches } from './queries.ts';

export const REFRESH_MS = 2 * 60_000;
export const FORCE_MIN_MS = 10_000;
const IDENTITY_MS = 10 * 60_000;
const JOBS_KEPT = 20;

type AddResult = { ok: true; routeId: string } | { ok: false; error: string };
type Done = { ok: true } | { ok: false; error: string };
type TrackerCredential = { login: string; source: GitHubAccess['source'] };
/** Play's answer: whether it started the server, and what asking it to generate did (null: not asked). */
type Played = { ok: true; started: boolean; generate: GenerateResult | null } | { ok: false; error: string };

export interface TrackerDeps {
  accountFor?(host: string, owner?: string): string | undefined;
  githubDefaults?(host: string): TrackerSnapshot['githubAccess'];
  /** API for a host (cli/lib/github.ts githubClient). */
  api(host: string, owner?: string): Promise<{ api: GitHubApi } & TrackerCredential>;
  /** Drop that client (cli/lib/github.ts forgetGithubClient): the token was refused, or Refresh asked. */
  forgetApi?(host: string): void;
  /** The hub's sessions, polled when stale (Hub.fresh()): reviews on this machine, running or stopped. */
  sessions(): Promise<SessionInfo[]>;
  /** The hub's Add a PR and Play (cli/hub/reviews.ts). */
  addPr(url: string, host: string): Promise<AddResult>;
  play(routeId: string): Promise<Played>;
  /** Stop the built-in assistant's running turn in a review (its own loopback api/assistant/stop). */
  stopGeneration(routeId: string): Promise<Done>;
  /** Tracked repositories' clones (cli/lib/repos.ts clonesByName). */
  clones: Clones;
  now?: () => number;
  /** Override tracker.json's path (tests). */
  configFile?: string;
}

const reviewKey = (pr: Pick<TrackedPr, 'repo' | 'number'>) => `${pr.repo}#${pr.number}`.toLowerCase();

export class Tracker {
  private fetched: { repos: string[]; fetched: Fetched; teams: Identity['teams']; primary: boolean }[] = [];
  private groupErrors: TrackerSnapshot['errors'] = [];
  private syncedAt: number | null = null;
  /** The fetch running now, and the tracker.json version it fetches for. */
  private syncing: { version: number | null; done: Promise<void> } | null = null;
  private lastForced = 0;
  /** Ask gh for its token again before the next request (a 401, or Refresh). */
  private renew = false;
  private identity: { at: number; value: Identity } | null = null;
  private fetchError: string | null = null;
  private repoList: { at: number; value: RepoList } | null = null;
  private readonly jobs = new Map<string, ReviewJob>();
  /** The first fetch cloned what had no clone. */
  private cloned = false;
  private readonly now: () => number;
  private readonly deps: TrackerDeps;

  constructor(deps: TrackerDeps) {
    this.deps = deps;
    this.now = deps.now ?? (() => Date.now());
  }

  private config(): ConfigRead {
    return readConfig(this.deps.configFile);
  }

  /** The GitHub tracker.json names: the only one a PR URL may be on. */
  host(): string {
    return this.config().config.host;
  }

  /** gh's user's API; a 401 (the token was revoked or rotated) renews the client and who you are for the next request. */
  private async gh(host = this.config().config.host, owner?: string): Promise<GitHubApi & TrackerCredential> {
    if (this.renew) {
      this.renew = false;
      this.deps.forgetApi?.(host);
    }
    const { api, login, source } = await this.deps.api(host, owner);
    const check = (e: unknown): never => {
      if ((e as { status?: number }).status === 401) {
        this.renew = true;
        this.identity = null;
      }
      throw e;
    };
    return { login, source, graphql: <T>(query: string, variables?: Record<string, unknown>) => api.graphql<T>(query, variables).catch(check), request: (route, params) => api.request(route, params).catch(check) };
  }

  /** What the page shows; starts a background fetch when the last one is stale (or `force`, at most every FORCE_MIN_MS). */
  async snapshot({ force = false } = {}): Promise<TrackerSnapshot> {
    const stale = this.syncedAt === null || this.now() - this.syncedAt > REFRESH_MS;
    const forced = force && this.now() - this.lastForced > FORCE_MIN_MS;
    if (forced) {
      this.lastForced = this.now();
      // Refresh re-checks the token and who you are: one just refreshed or rotated (read:org, SSO) shows at once
      this.identity = null;
      this.renew = true;
    }
    if ((stale || forced) && !this.syncing) void this.sync();
    return this.view();
  }

  /**
   * Fetch now and wait (tests, and the first load after a config change). One fetch at a time: a call while one runs
   * for the same tracker.json joins it; one after the file changed waits for it, then fetches for the file as it is.
   */
  async sync(): Promise<void> {
    const read = this.config();
    if (this.syncing?.version === read.version) return this.syncing.done;
    if (this.syncing) {
      await this.syncing.done;
      return this.sync();
    }
    const done = this.fetch(read).then((current) => {
      this.syncing = null;
      if (!current) void this.sync(); // tracker.json changed during it (the agent, an editor): fetch for the new one
    });
    this.syncing = { version: read.version, done };
    return done;
  }

  /** One fetch for this read of tracker.json; false (and nothing kept) when the file changed while it ran. */
  private async fetch({ config, version }: ConfigRead): Promise<boolean> {
    this.keepClones(config);
    try {
      const defaultAccount = this.deps.accountFor?.(config.host);
      const groups = new Map<string | undefined, { owner?: string; repos: string[] }>([[defaultAccount, { repos: [] }]]);
      for (const { repo } of config.repos) {
        const owner = repo.split('/')[0];
        const account = this.deps.accountFor?.(config.host, owner);
        const group = groups.get(account) ?? { owner, repos: [] };
        group.repos.push(repo);
        groups.set(account, group);
      }
      const fetched: typeof this.fetched = [];
      const errors: typeof this.groupErrors = [];
      for (const [account, { owner, repos }] of groups) {
        const primary = account === defaultAccount;
        try {
          const gh = await this.gh(config.host, owner);
          const cached = primary ? this.identity : null;
          const identity = cached && !cached.value.error && this.now() - cached.at <= IDENTITY_MS
            ? cached.value : await readIdentity(gh, config.host);
          if (primary) this.identity = { at: this.now(), value: identity };
          const repoData = await fetchAll(gh, searches(repos), repos);
          repoData.viewer ??= identity.login;
          fetched.push({ repos, fetched: repoData, teams: identity.teams, primary });
        } catch (e) {
          errors.push({ source: account ?? 'github', message: (e as Error).message });
          if (primary) this.identity = { at: this.now(), value: { host: config.host, login: null, readOrg: null, teams: [], ssoOrgs: [], error: (e as Error).message } };
        }
      }
      if (this.config().version !== version) return false;
      this.fetched = fetched;
      this.groupErrors = errors;
      this.fetchError = null;
    } catch (e) {
      this.fetchError = (e as Error).message;
    }
    this.syncedAt = this.now();
    return true;
  }

  /** A tracked repository's clone; a name repos.ts refuses reads as broken. */
  private clone(repo: string): CloneState {
    try {
      return this.deps.clones.state(repo);
    } catch (e) {
      return { state: 'broken', path: '', error: (e as Error).message };
    }
  }

  /** Fetches each ready clone; the first time, also clones each tracked repository that has none (one at a time). */
  private keepClones(config: TrackerConfig) {
    for (const { repo } of config.repos) {
      const s = this.clone(repo).state;
      if (s === 'ready') void this.deps.clones.fetch(repo, config.host).catch(() => {}); // a failed fetch shows as an older "updated"
      else if (s === 'missing' && !this.cloned) void this.deps.clones.ensure(config.host, repo).catch(() => {}); // its state shows the failure
    }
    this.cloned = true;
  }

  private async view(): Promise<TrackerSnapshot> {
    const read = this.config();
    const { error: configError, version: configVersion } = read;
    const config = resolveConfig(read.config, this.identity?.value.teams ?? []);
    const sessions = await this.deps.sessions(); // a review's generation moves on without the hub being asked
    const byReview = new Map(sessions.filter((s) => s.tool === 'reviewroom' && s.reviewId && s.routeId).map((s) => [s.reviewId!.toLowerCase(), s]));
    const reviewOf = (pr: TrackedPr): PrReview | null => {
      const s = byReview.get(reviewKey(pr));
      if (!s?.routeId) return null;
      const localHead = s.reviewPath ? safe(() => reviewStore(s.reviewPath!).github.read()?.localHead ?? null) : null;
      return {
        routeId: s.routeId, stopped: !!s.stopped, round: s.reviewRound, generation: s.generation ?? 'idle', waitingOn: s.waitingOn ?? null,
        newCommits: !!localHead && !!pr.headOid && localHead !== pr.headOid,
      };
    };
    const rows = this.fetched.flatMap(({ repos, fetched, teams, primary }) => classify({
      fetched, teams, reviewOf,
      config: { ...config, repos: config.repos.filter((r) => repos.includes(r.repo)), teams: primary ? config.teams : teams.map((team) => team.slug) },
    }).rows).sort((a, b) => b.pr.updatedAt.localeCompare(a.pr.updatedAt));
    const totals: TrackerSnapshot['totals'] = {};
    for (const row of rows) for (const bucket of row.buckets) totals[bucket] = (totals[bucket] ?? 0) + 1;
    return {
      syncedAt: this.syncedAt === null ? null : new Date(this.syncedAt).toISOString(),
      syncing: !!this.syncing,
      config, configError,
      identity: this.identity?.value ?? null,
      rows, totals,
      errors: [...(this.fetchError ? [{ source: 'github', message: this.fetchError }] : []), ...this.groupErrors, ...this.fetched.flatMap(({ fetched }) => fetched.errors)],
      githubAccess: safe(() => this.deps.githubDefaults?.(config.host)) ?? undefined,
      jobs: this.jobList(sessions),
      configPath: this.deps.configFile ?? trackerFile(),
      configVersion,
      clones: Object.fromEntries(config.repos.map((r) => [r.repo, this.clone(r.repo)])),
      reposDir: safe(() => this.deps.clones.dir()) ?? '', // a broken config.json: each clone's state says so
    };
  }

  // ------------------------------------------------------------ writes from the page
  /** tracker.json from the settings views; `version` is the mtime the page last read (refused when it changed). */
  async setConfig(patch: Partial<TrackerConfig>, version: number | null) {
    const before = new Set(this.config().config.repos.map((r) => r.repo.toLowerCase()));
    const read = writeConfig(patch, version, this.deps.configFile);
    // a newly tracked repository is cloned at once (untracking keeps its clone: the page asks, then deletes it)
    for (const { repo } of read.config.repos) {
      if (!before.has(repo.toLowerCase()) && this.clone(repo).state === 'missing') void this.deps.clones.ensure(read.config.host, repo).catch(() => {});
    }
    this.identity = patch.host ? null : this.identity;
    await this.sync();
    return read;
  }

  /** The drawer's detail of one PR: its description. */
  async prDetail(url: string): Promise<PrDetail> {
    const { owner } = parseReviewId(url);
    const data = await (await this.gh(this.host(), owner)).graphql<{ resource: { body?: string } | null }>(PR_DETAIL, { pr: url }); // not `url`: Octokit reserves it
    return { body: data.resource?.body ?? '' };
  }

  /** Track repos' list of the viewer's repositories, read again once older than REFRESH_MS (a failed read is not kept). */
  async repos(): Promise<RepoList> {
    if (this.repoList && this.now() - this.repoList.at <= REFRESH_MS) return this.repoList.value;
    const value = await fetchRepoList(await this.gh());
    if (!value.error) this.repoList = { at: this.now(), value };
    return value;
  }

  /** The repo `owner/name` as GitHub spells it (one REST call); a 404 ReviewroomError when the token sees none. */
  async repo(owner: string, name: string): Promise<string> {
    const host = this.host();
    const credential = await this.gh(host, owner);
    try {
      const res = await credential.request('GET /repos/{owner}/{repo}', { owner, repo: name });
      return (res.data as { full_name: string }).full_name;
    } catch (e) {
      if ((e as { status?: number }).status !== 404) throw e;
      const { login, source } = credential;
      const accounts = source === 'gh' ? ` Run gh auth status --hostname ${host} to see signed-in accounts.` : '';
      const scope = `${host}/${owner.toLowerCase()}`;
      throw new ReviewroomError(
        `GitHub could not find ${owner}/${name} for ${login} on ${host} (credential source: ${source}). Check the name, repository access and organization SSO.${accounts} ` +
        `To use another account for this owner, add it under github.accounts in ${settingsFile()} and set github.defaults["${scope}"] to its account name. Then retry.`,
        404, { cause: e },
      );
    }
  }

  /** Track repos' Clone (missing or failed), Reclone (broken) and Delete of a repository's clone. Clones run in the
   *  background (the snapshot shows them); Reclone and Delete are refused while a review of the repository runs, or
   *  for a folder reviewroom didn't make. */
  async cloneAction(repo: string, action: 'clone' | 'reclone' | 'delete'): Promise<Done> {
    const c = this.deps.clones;
    if (action === 'clone') {
      void c.ensure(this.host(), repo).catch(() => {});
      return { ok: true };
    }
    const running = (await this.deps.sessions()).find((s) => s.tool === 'reviewroom' && !s.stopped && s.reviewId?.toLowerCase().startsWith(`${repo.toLowerCase()}#`));
    if (running) return { ok: false, error: `A review of ${repo} is running (${running.reviewId}): close it first.` };
    const no = c.notOurs(repo);
    if (no) return { ok: false, error: no };
    if (action === 'delete') return c.remove(repo).then(() => ({ ok: true }) as const, (e: Error) => ({ ok: false, error: e.message }) as const);
    void c.reclone(this.host(), repo).catch(() => {});
    return { ok: true };
  }

  /** The clone's size on disk, for Untrack's question. */
  cloneSize(repo: string) {
    return this.deps.clones.size(repo);
  }

  async setGitHubDefault(owner: string | null, account: string | null) {
    setGitHubDefault(this.host(), owner, account);
    this.identity = null;
    this.repoList = null;
    if (this.syncing) await this.syncing.done;
    await this.sync();
  }

  /** Saves where clones live; why not, or null. */
  setReposDir(dir: string) {
    return this.deps.clones.setDir(dir);
  }

  // ------------------------------------------------------------ the Review button
  /** Start (or return the running) job for a PR url. */
  startReview(url: string, mode: ReviewMode): ReviewJob {
    const running = [...this.jobs.values()].find((j) => j.url === url && jobRunning(j));
    if (running) return running;
    const job: ReviewJob = { id: crypto.randomUUID(), url, mode, step: 'fetching', routeId: null, error: null, startedAt: new Date(this.now()).toISOString(), drafts: 0, chapters: null };
    this.jobs.set(job.id, job);
    for (const old of [...this.jobs.keys()].slice(0, Math.max(0, this.jobs.size - JOBS_KEPT))) this.jobs.delete(old);
    void this.runJob(job);
    return job;
  }

  private async runJob(job: ReviewJob) {
    const fail = (error: string) => Object.assign(job, { step: 'failed', error });
    const repo = formatReviewRepository(parseReviewId(job.url));
    if (this.clone(repo).state === 'cloning') {
      job.cloning = true; // Add would wait for it too: say so
      const error = await this.deps.clones.ensure(this.host(), repo).then(() => null, (e: Error) => e.message);
      job.cloning = false;
      if (error) return fail(error);
    }
    const added = await this.deps.addPr(job.url, this.host()).catch((e: Error) => ({ ok: false as const, error: e.message }));
    if (!added.ok) return fail(added.error);
    job.routeId = added.routeId;
    if (job.mode === 'setup') return void (job.step = 'ready');
    job.step = 'starting';
    const played = await this.deps.play(added.routeId).catch((e: Error) => ({ ok: false as const, error: e.message }));
    if (!played.ok) return fail(played.error);
    const g = played.generate;
    if (g && !g.ok) return fail(`The review started, but the built-in assistant is not writing it: ${g.error}`);
    if (g) return void (job.step = 'generating');
    // not asked to generate: its documents were ready (it started), or it was running already (then go by its state)
    const generation = played.started ? 'ready' : (await this.deps.sessions()).find((s) => s.routeId === added.routeId)?.generation;
    if (generation === 'generating' || generation === 'ready') job.step = generation;
    else fail('The review was already running and is not generating anything. Open it to ask for the walkthrough.');
  }

  /** Stop the running job's generation (the review keeps running, its drafts kept). */
  async stopReview(url: string): Promise<Done> {
    const job = [...this.jobs.values()].findLast((j) => j.url === url && j.step === 'generating');
    if (!job?.routeId) return { ok: false, error: 'Nothing is being generated for this pull request.' };
    return this.deps.stopGeneration(job.routeId);
  }

  /** Jobs as the page sees them: a generating job counts its drafts, and is ready once its review's generation is. */
  private jobList(sessions: SessionInfo[]): ReviewJob[] {
    for (const job of this.jobs.values()) {
      if (job.step !== 'generating') continue;
      const s = sessions.find((x) => x.routeId === job.routeId);
      const w = s?.reviewPath ? safe(() => readProgress(s.reviewPath!).walkthrough) : null;
      if (w) Object.assign(job, { drafts: w.passes?.length ?? 0, chapters: w.passes?.at(-1)?.chapters ?? w.chapters ?? null });
      if (s?.generation === 'ready') job.step = 'ready';
      else if (s?.generation === 'stopped') Object.assign(job, { step: 'failed', error: 'Generation stopped. Open the review to continue it.' });
    }
    return [...this.jobs.values()];
  }
}

const PR_DETAIL = `query($pr: URI!) {
  resource(url: $pr) { ... on PullRequest { body } }
}`;

function safe<T>(fn: () => T): T | null {
  try {
    return fn();
  } catch {
    return null;
  }
}
