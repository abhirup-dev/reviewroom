// The hub's PR tracker (the Open PRs tab): what the reviewer watches on GitHub, the PRs it finds in tracked repos, and
// what tracks each (Tracking). cli/hub/tracker/ fetches and classifies; the page (src/hub/) shows. What to watch is
// ~/.reviewroom/tracker.json, which the reviewer, the agent and the hub's settings views edit (TrackerConfig).
// Types and constants only, so the page bundles no schema library: the zod schemas live with the server, tracker.json's
// in cli/hub/tracker/files.ts and the request bodies' in cli/hub/tracker/routes.ts.

// ------------------------------------------------------------ tracker.json
/** Which of a tracked repo's open PRs the inbox lists. */
export const REPO_SHOWS = ['all', 'my-teams', 'mine'] as const;
export type RepoShow = (typeof REPO_SHOWS)[number];

export interface TrackerConfig {
  host: string;
  /** `org/team-slug`s that count as "mine": a PR asking one of them is in My teams, with that team's chip. Absent: every
   *  team GitHub lists for the viewer, until one is unticked (then the file keeps the list). */
  teams?: string[];
  /** `owner/name`s, each with which of its open PRs the inbox lists. */
  repos: { repo: string; show: RepoShow }[];
  /** Keys this version doesn't know survive a rewrite. */
  [unknown: string]: unknown;
}

// ------------------------------------------------------------ what the API serves
/** The inbox's buckets, in strip order. A PR is in every bucket it matches. */
export const BUCKETS = ['mine-to-review', 'my-teams', 'returned', 'tracked', 'authored'] as const;
export type Bucket = (typeof BUCKETS)[number];

/** What tracks a PR besides its repo, shown as chips: asked of me directly, of one of my teams, returned to me, mine. */
export type Tracking =
  | { kind: 'me' }
  | { kind: 'team'; team: string /* org/slug */; name: string }
  | { kind: 'via-team' } // asked of one of several teams, none of which you are known to be in (a nested team)
  | { kind: 'returned' } // I reviewed and the author pushed since
  | { kind: 'author' }; // I opened it

/** GitHub's search qualifiers for open PRs and for each bucket a search fills, as the tracker asks them
 *  (cli/hub/tracker/queries.ts) and the page links to github.com/pulls with them. */
export const OPEN_PRS = 'is:pr is:open archived:false';
export const BUCKET_SEARCH = { 'mine-to-review': 'review-requested:@me', returned: 'reviewed-by:@me -author:@me', authored: 'author:@me' } as const;

/** Repo and team names compare as GitHub compares them: ignoring case. */
export const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
/** `list` with `name` in it (`on`) or not. */
export const toggled = (list: readonly string[], name: string, on: boolean) => [...list.filter((x) => !sameName(x, name)), ...(on ? [name] : [])];

export type CheckState = 'success' | 'failure' | 'pending' | 'none';

/** A PR the tracker found, flattened from GitHub's GraphQL shape (cli/hub/tracker/fetch.ts). */
export interface TrackedPr {
  /** `https://github.com/owner/name/pull/n`: the key everywhere (the review join, the snapshot). */
  url: string;
  repo: string; // owner/name
  number: number;
  title: string;
  author: { login: string; avatarUrl: string | null } | null;
  isDraft: boolean;
  createdAt: string;
  updatedAt: string;
  baseRef: string;
  headRef: string;
  headOid: string;
  additions: number;
  deletions: number;
  changedFiles: number;
  /** APPROVED, CHANGES_REQUESTED, REVIEW_REQUIRED, or null when the repo requires no review. */
  reviewDecision: string | null;
  /** Each reviewer's latest approving or changes-requested review (GitHub's latestOpinionatedReviews), with the teams
   *  it was made on behalf of: a member's review takes the team off `requested`. None is "no review yet". */
  reviewers: Reviewer[];
  checks: { state: CheckState; passed: number; failed: number; pending: number };
  /** Who review is asked of right now: user logins and team `org/slug`s. */
  requested: { users: string[]; teams: { slug: string; name: string }[] };
  /** The commit my latest review was on; null when I haven't reviewed it. */
  myReviewOid: string | null;
}

export interface Reviewer {
  login: string;
  avatarUrl: string | null;
  state: 'APPROVED' | 'CHANGES_REQUESTED';
  teams: { slug: string; name: string }[];
}
export const approvals = (p: Pick<TrackedPr, 'reviewers'>) => p.reviewers.filter((r) => r.state === 'APPROVED').length;

/** The reviewroom review of a PR, when there is one (joined by Review ID from the folders on disk). */
export interface PrReview {
  routeId: string;
  stopped: boolean;
  round: number | null;
  generation: 'idle' | 'generating' | 'ready' | 'stopped';
  waitingOn: 'agent' | 'reviewer' | null;
  /** The PR has commits the review hasn't fetched. */
  newCommits: boolean;
}

/** One row of the inbox: the PR, its buckets and reasons, and what the reviewer and reviewroom know about it. */
export interface InboxRow {
  pr: TrackedPr;
  buckets: Bucket[];
  tracking: Tracking[];
  review: PrReview | null;
}

export interface Team {
  slug: string; // org/slug
  name: string;
  org: string;
  members: number | null;
  parent: string | null; // org/slug
}
/** A team's name from the viewer's teams, else its slug's last part. */
export const teamName = (teams: readonly Team[], slug: string) => teams.find((t) => sameName(t.slug, slug))?.name ?? slug.split('/')[1];

/** Who the tracker is on GitHub, and what stops it seeing everything. */
export interface Identity {
  host: string;
  login: string | null;
  /** The token's scopes include read:org (needed for teams). Null when GitHub didn't say (fine-grained tokens). */
  readOrg: boolean | null;
  teams: Team[];
  /** Orgs whose SAML single sign-on hides their data until the token is authorized for them. */
  ssoOrgs: { org: string; url: string | null }[];
  /** Why identity couldn't be read at all (gh not installed or not logged in), else null. */
  error: string | null;
}

/** What to run to fix what identity found, shown as a copyable command. */
export const identityFixes = (id: Identity) => ({
  readOrg: id.readOrg === false ? `gh auth refresh -h ${id.host} -s read:org` : null,
  sso: id.ssoOrgs.length ? `gh auth refresh -h ${id.host}` : null,
});

/** A search or repo batch that failed while the others worked (an SSO org, a renamed team). */
export interface SourceError {
  source: string; // a bucket, a team slug, or `repos`
  message: string;
}

/** tracker.json with `teams` filled in: as the file has it, or every team GitHub lists for the viewer. */
export type ResolvedConfig = TrackerConfig & { teams: string[] };
export const resolveConfig = (config: TrackerConfig, teams: readonly Team[]): ResolvedConfig => ({ ...config, teams: config.teams ?? teams.map((t) => t.slug) });

export interface TrackerSnapshot {
  /** When GitHub was last asked; null before the first fetch. */
  syncedAt: string | null;
  /** A fetch is running now. */
  syncing: boolean;
  config: ResolvedConfig;
  /** tracker.json doesn't parse: shown as a banner, never overwritten. */
  configError: string | null;
  identity: Identity | null;
  githubAccess?: {
    accounts: { name: string; login?: string; source: string; git: string }[];
    defaults: Record<string, string>;
  };
  rows: InboxRow[];
  /** Rows per bucket. */
  totals: Partial<Record<Bucket, number>>;
  errors: SourceError[];
  jobs: ReviewJob[];
  /** Where tracker.json is (it may not exist yet: the first change writes it). */
  configPath: string;
  /** tracker.json's mtime as read (null: no file yet, the first run); a write passes it back (409 when it changed). */
  configVersion: number | null;
  /** Each tracked repository's clone, by its name in tracker.json. */
  clones: Record<string, CloneState>;
  /** Where clones live (config.json's reposDir, or the default). */
  reposDir: string;
}

// ------------------------------------------------------------ clones
/** A tracked repository's local clone (cli/lib/repos.ts), where every review of its PRs reads the code. `cloning` and
 *  `failed` are the hub's own operations; the rest is read from the folder. */
export type CloneState =
  | { state: 'missing'; path: string }
  | { state: 'cloning'; path: string; phase: string; percent: number | null }
  | { state: 'ready'; path: string; fetchedAt: string }
  | { state: 'failed'; path: string; error: string }
  | { state: 'broken'; path: string; error: string };

// ------------------------------------------------------------ the Review button
export type ReviewMode = 'walkthrough' | 'setup';
export type JobStep = 'fetching' | 'starting' | 'generating' | 'ready' | 'failed';
/** Starting a review from the inbox: Add (clone, set up), then Play (start, generate) for `walkthrough`. In hub memory. */
export interface ReviewJob {
  id: string;
  url: string;
  mode: ReviewMode;
  step: JobStep;
  /** Set once Add made the folder. */
  routeId: string | null;
  /** It waits for its repository's clone, which is still running. */
  cloning?: boolean;
  error: string | null;
  startedAt: string;
  /** While generating: saves of the walkthrough so far (each is checked), and its chapters in the latest one. */
  drafts: number;
  chapters: number | null;
}

/** The latest job for a PR, and whether it is still running. */
export const jobFor = (t: Pick<TrackerSnapshot, 'jobs'> | null, url: string) => t?.jobs.findLast((j) => j.url === url);
export const jobRunning = (j: ReviewJob | undefined): j is ReviewJob => !!j && j.step !== 'ready' && j.step !== 'failed';

// ------------------------------------------------------------ Track repos
/** A repository the viewer can see, as Track repos lists it. */
export interface RepoInfo {
  repo: string;
  pushedAt: string | null;
  private: boolean;
  openPrs: number;
}
/** GET api/tracker/repos: the viewer's most recently pushed repositories, or why GitHub didn't list them. */
export interface RepoList {
  repos: RepoInfo[];
  error: string | null;
}

// ------------------------------------------------------------ the PR snapshot
/** What the snapshot fetches for the PR it shows (GET api/tracker/pr): the PR's description, as its author wrote it (markdown). */
export interface PrDetail {
  body: string;
}
