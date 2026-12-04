// The hub's PR tracker (the Open PRs tab): what the reviewer watches on GitHub, the PRs it finds in tracked repos, and
// what tracks each (Tracking). cli/hub/tracker/ fetches and classifies; the page (src/hub/) shows. Files in ~/.reviewroom/:
//   tracker.json        what to watch; the reviewer, the agent and the hub's settings views edit it (TrackerConfig)
//   tracker-state.json  the PRs the reviewer hid; only the hub writes it (TrackerState)
// Types and constants only, so the page bundles no schema library: the zod schemas that check the files and the
// request bodies live with the server (cli/hub/tracker/schema.ts).

// ------------------------------------------------------------ tracker.json
/** Which of a tracked repo's open PRs the inbox lists. */
export type RepoShow = 'all' | 'my-teams' | 'mine';
export const REPO_SHOWS: readonly RepoShow[] = ['all', 'my-teams', 'mine'];

export interface TrackerConfig {
  host: string;
  /** `org/team-slug`s that count as "mine": each gets its own search and its rows the team chip. */
  teams: string[];
  /** `owner/name`s, each with which of its open PRs the inbox lists. */
  repos: { repo: string; show: RepoShow }[];
  /** Keys this version doesn't know survive a rewrite. */
  [unknown: string]: unknown;
}

// ------------------------------------------------------------ tracker-state.json
export interface TrackerState {
  /** PR urls the reviewer hid; pruned once the PR leaves every search. */
  hidden: string[];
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

export type CheckState = 'success' | 'failure' | 'pending' | 'none';

/** A PR the tracker found, flattened from GitHub's GraphQL shape (cli/hub/tracker/fetch.ts). */
export interface TrackedPr {
  /** `https://github.com/owner/name/pull/n`: the key everywhere (hidden, the review join). */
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
  approvals: number;
  /** Approving or changes-requested reviews (GitHub's latest per reviewer); 0 is "no review yet". */
  reviews: number;
  checks: { state: CheckState; passed: number; failed: number; pending: number };
  /** Who review is asked of right now: user logins and team `org/slug`s. */
  requested: { users: string[]; teams: { slug: string; name: string }[] };
  /** The commit my latest review was on; null when I haven't reviewed it. */
  myReviewOid: string | null;
}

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

/** Who the tracker is on GitHub, and what stops it seeing everything. */
export interface Identity {
  host: string;
  login: string | null;
  /** The token's scopes include read:org (needed for teams). Null when GitHub didn't say (fine-grained tokens). */
  readOrg: boolean | null;
  teams: Team[];
  orgs: string[];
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

export interface TrackerSnapshot {
  /** When GitHub was last asked; null before the first fetch. */
  syncedAt: string | null;
  /** A fetch is running now. */
  syncing: boolean;
  config: TrackerConfig;
  /** tracker.json doesn't parse: shown as a banner, never overwritten. */
  configError: string | null;
  identity: Identity | null;
  rows: InboxRow[];
  /** Rows per bucket. */
  totals: Partial<Record<Bucket, number>>;
  errors: SourceError[];
  jobs: ReviewJob[];
  /** PR urls the reviewer hid (tracker-state.json), to show again. */
  hidden: string[];
  /** Where tracker.json is (it may not exist yet: the first change writes it). */
  configPath: string;
  /** tracker.json's mtime as read (null: no file yet, the first run); a write passes it back (409 when it changed). */
  configVersion: number | null;
}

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
  error: string | null;
  startedAt: string;
  /** While generating: saves of the walkthrough so far (each is checked), and its chapters in the latest one. */
  drafts: number;
  chapters: number | null;
}

// ------------------------------------------------------------ the PR drawer
/** What the drawer fetches when it opens (GET api/tracker/pr): the PR's description, as its author wrote it (markdown). */
export interface PrDetail {
  body: string;
}

// ------------------------------------------------------------ Browse & track
export interface RepoInfo {
  repo: string; // owner/name
  description: string | null;
  openPrs: number;
  pushedAt: string | null;
  isPrivate: boolean;
}

// ------------------------------------------------------------ requests
/** The x-reviewroom-action each write needs (a header a cross-site form cannot send). */
export const TRACKER_ACTIONS = { config: 'tracker-config', hide: 'tracker-hide', review: 'tracker-review', stop: 'tracker-stop' } as const;
