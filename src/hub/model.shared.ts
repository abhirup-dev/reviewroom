// The hub's sessions (`reviewroom hub`: every review running on this machine, from reviewroom, Crit and
// Plannotator), as cli/hub/ serves them and the hub page (src/hub/) shows them.

export type ToolName = 'crit' | 'plannotator' | 'reviewroom';
export type SessionCategory = 'review' | 'annotate' | 'live-artifact' | 'browse' | 'other';
export type SessionKind =
  | 'code-review'
  | 'pull-request-review'
  | 'merge-request-review'
  | 'commit-range-review'
  | 'plan-review'
  | 'story-review'
  | 'artifact-annotation'
  | 'folder-annotation'
  | 'web-page-annotation'
  | 'last-message-annotation'
  | 'live-web-review'
  | 'html-preview'
  | 'guided-review'
  | 'archive-browser'
  | 'goal-setup'
  | 'unknown';

/** reviewroom: where generation stands, from the review's progress log. */
export type GenerationState = 'idle' | 'generating' | 'ready' | 'stopped';
/** reviewroom: whose move it is; null when nobody's (approved, or nothing asked for yet). */
export type WaitingOn = 'agent' | 'reviewer' | null;

/** Did the session's server answer a short loopback request? */
export type Health = 'ok' | 'unreachable' | 'unknown';

/** `~/.crit/sessions/<key>.json` (schema per crit 0.18.1). */
export interface RawCritEntry {
  /** Registry filename key (12 hex chars on current crit; tolerant to other lengths). */
  key: string;
  pid: number | null;
  port: number | null;
  host: string;
  publicUrl: string | null;
  cwd: string | null;
  args: string[];
  branch: string | null;
  reviewPath: string | null;
  startedAt: string | null;
  registryUpdatedAt: string | null;
}

/** `<plannotator-data-dir>/sessions/<pid>.json`. */
export interface RawPlanEntry {
  pid: number | null;
  port: number | null;
  url: string | null;
  mode: string | null;
  project: string | null;
  startedAt: string | null;
  registryUpdatedAt: string | null;
  label: string | null;
}

/** A session as the API and page show it: live, or (reviewroom) a review folder whose server is stopped. */
export interface SessionInfo {
  /** Stable across polls: `<tool>:<registry-key-or-pid>`. */
  id: string;
  tool: ToolName;
  pid: number | null;
  port: number | null;
  /** Loopback-validated click target; null when no safe URL is known. */
  url: string | null;
  /** Why `url` is null, when it is. */
  urlNote: string | null;
  cwd: string | null;
  branch: string | null;
  worktree: boolean | null;
  /** Git repository root when the cwd is inside a repository. */
  repoRoot: string | null;
  repository: string | null;
  /** What kind of review, from launch metadata only. */
  category: SessionCategory;
  kind: SessionKind;
  target: string | null;
  classificationSource: string;
  /** The agent that started the session: recorded by reviewroom, guessed from process ancestry for the others. */
  /** GitHub login of the PR's author, for a review of a PR; null otherwise. */
  author: string | null;
  origin: string | null;
  originSource: string | null;
  parentAgentPid: number | null;
  parentAgentGroup: string | null;
  mode: string | null;
  label: string | null;
  project: string | null;
  reviewPath: string | null;
  startedAt: string | null;
  /** Registry or round timestamp: a proxy for activity. */
  updatedAt: string | null;
  commentCount: number | null;
  resolvedCommentCount: number | null;
  unresolvedCommentCount: number | null;
  reviewRound: number | null;
  browserClients: number | boolean | null;
  /** reviewroom: the size of the reviewed diff (lines added and removed, files changed); null for the other tools. */
  additions: number | null;
  deletions: number | null;
  changedFiles: number | null;
  /** reviewroom: the review has a walkthrough ready to play (validated, not still being written) */
  walkthrough?: boolean;
  /** reviewroom: first 12 hex of sha1(review dir); the hub serves the review at /r/<routeId>/ */
  routeId?: string;
  /** The review worker's listener, from its current or last recorded launch. */
  transport?: 'hub' | 'standalone';
  /** reviewroom: a review folder on disk with no server running (Play starts one) */
  stopped?: boolean;
  generation?: GenerationState;
  waitingOn?: WaitingOn;
  /** reviewroom, stopped: it holds work Remove would lose (documents, threads, the assistant's transcript) */
  hasWork?: boolean;
  /** Stable PR identity in owner/repo#n form. */
  reviewId?: string;
  interacted: boolean | null;
  /** When the hub first saw this session (kept across polls). */
  firstSeenAt: string;
  lastSeenAt: string;
  health: Health;
  notes: string[];
}

export interface HubSnapshot {
  assistantDefaults?: { harness: 'claude' | 'codex'; families?: string[]; model: string; effort?: string };
  generatedAt: string;
  pollIntervalMs: number;
  count: number;
  sessions: SessionInfo[];
  /** Non-fatal discovery errors from the latest poll. */
  lastError: string | null;
}

/** The x-reviewroom-action each of the hub's writes needs (a header a cross-site form cannot send). */
export const HUB_ACTIONS = {
  close: 'close-session', add: 'add-review', play: 'play-review', remove: 'remove-review',
  config: 'tracker-config', review: 'tracker-review', stop: 'tracker-stop', clone: 'tracker-clone', reposDir: 'repos-dir',
} as const;
