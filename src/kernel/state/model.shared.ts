// Shared data model. Everything persisted lives in ReviewState (see schema/state.schema.json).
import type { Author, StoredMessage, StoredState, StoredThread } from './schema.shared';

export type Rev = string; // 'base' | 'head' | a git sha / ref

export interface ReviewMeta {
  /** Stable id for local persistence (layout, viewed files). */
  routeId: string;
  /** Stable PR identity in owner/repo#n form. */
  reviewId?: string;
  title: string;
  repo?: string; // owner/name; without a GitHub remote, the checkout's folder name
  /** The checkout the diff is read from (its worktree path). */
  path?: string;
  number?: number | string;
  author?: string;
  url?: string;
  /** git refs the diff is computed between. */
  base: Rev;
  head: Rev;
  baseLabel?: string;
  headLabel?: string;
  /** The server runs the experimental assistant (on for this review: `assistant` in its config.json) and this page reached it directly, not through the hub. */
  assistant?: boolean;
  assistantHarness?: 'claude' | 'codex';
  /** POST api/generate can run here (the assistant runs and this page reached the server directly). */
  generate?: boolean;
  /** This review accepts direct clarification requests from the current page. */
  clarification?: boolean;
}

export type FileStatus = 'added' | 'modified' | 'deleted' | 'renamed';

export interface ChangedFile {
  path: string;
  prevPath?: string;
  status: FileStatus;
  additions: number;
  deletions: number;
  binary?: boolean;
}

export interface Commit {
  sha: string;
  short: string;
  subject: string;
  author?: string;
  date?: string;
}

/** A diff range. 'all' = meta.base..meta.head; a commit sha = sha^..sha. */
export interface DiffRange {
  base: Rev;
  head: Rev;
  label: string;
  key: string;
}

export interface SearchHit {
  path: string;
  line: number;
  text: string;
  rev: Rev;
  kind?: 'definition' | 'reference' | 'text';
}

/** Why a symbol ranks where it does: the diff changed it, the agent's report or walkthrough links it, it is within two
 *  calls of either, or it is elsewhere in the repository. */
export type SymbolTier = 'changed' | 'documented' | 'nearby' | 'repo';

/** A declaration at the head of the review's range (from a syntax index: no type checking). Lines are 1-based, inclusive. */
export interface CodeSymbol {
  name: string;
  /** As the indexer names it: function, method, class, type, interface, variable, ... */
  kind: string;
  path: string;
  line: number;
  endLine: number;
  /** The enclosing declaration's name (a method's class). */
  container?: string;
  tier: SymbolTier;
}

/** Symbol search results, best first. `error`: the index could not be built (the rows are then empty). */
export interface SymbolSearch {
  symbols: CodeSymbol[];
  /** How many symbols each tier holds, before the query filters them. */
  tiers: Record<SymbolTier, number>;
  error?: string;
}

// ---------------------------------------------------------------- call graph

/** Where a call graph is rooted: an entity's id (from an earlier answer), an `rr:sym` name (the declaration the diff
 *  touches when several share it), or the declaration around a head line. How far it reaches each way: 0 for none. */
export interface CallQuery {
  id?: string;
  name?: string;
  path?: string;
  line?: number;
  up?: number;
  down?: number;
}

/** Why sem could not prove a caller set complete, as its reason code (`untyped_member_calls`, `value_refs`,
 *  `string_keys`, `unresolved_calls`, ...) and how many uses it counted. */
export interface CallReason {
  code: string;
  count: number;
}

/** What hangs off one side of a declaration: its callers (outwards) or its callees. */
export interface CallSide {
  nodes: CallNode[];
  /** Links not listed (each side lists a few). */
  hidden?: number;
  /** Of those, how many are in test files. */
  hiddenTests?: number;
  /** Callers only: callers the index could not resolve, beyond those listed. `reasons` is empty when it could not tell
   *  which declaration this is. */
  unproven?: { reasons: CallReason[]; possible: number };
}

/** One declaration in a call graph, and what hangs off it further out (`side`: its callers, or its callees). */
export interface CallNode {
  /** The indexer's id at the head (at the base for a removed call): the root of a further query. */
  id: string;
  name: string;
  kind: string;
  path: string;
  line: number;
  container?: string;
  /** The index's id for that container (a struct, a class): the same as the node it hangs from makes a self call. */
  owner?: string;
  /** The line where the call happens: in this node on the callers side, in the node it hangs from on the callees side.
   *  A text search of the caller for the callee's name; absent when its text doesn't name it (a link through a type). */
  at?: number;
  /** The diff changes that line. */
  atChanged?: boolean;
  /** The diff touches it. */
  changed?: boolean;
  /** How it links to the node it hangs from: a call the index resolved, or a use it could not (never walked past). */
  link: 'proven' | 'possible';
  /** For a possible link: how the name is used there (`call`, `member_call`, `value_ref`, ...). */
  sites?: string[];
  /** The diff added this call, or removed it (a removed one is at the base, and not walked past). */
  change?: 'added' | 'removed';
  side: CallSide;
  /** The graph goes on past this node: ask again rooted at its id. */
  more?: boolean;
  /** It is already further in on this branch (recursion): not walked again. */
  cycle?: boolean;
}

/** A call graph around one declaration: who calls it, outwards, and what it calls. A syntax index, no type checking:
 *  `proven` links are calls it resolved by name and scope. `error`: no graph (the sides are then empty). */
export interface CallGraph {
  root: Omit<CallNode, 'side' | 'link'> | null;
  callers: CallSide;
  callees: CallSide;
  up: number;
  down: number;
  error?: string;
}

// ---------------------------------------------------------------- anchors

/** A stored message, or (author 'github') a comment on the PR on GitHub; those are never stored in state.json. */
export interface Message extends Omit<StoredMessage, 'author'> {
  author: Author | 'github';
  gh?: GitHubComment;
}

export interface Thread extends Omit<StoredThread, 'messages'> {
  messages: Message[];
  /** Set on threads that live on GitHub (ids `gh_...`); they come from /api/github, not state.json. */
  gh?: { node: string; url: string; outdated?: boolean; file?: boolean; conversation?: boolean; canResolve?: boolean; canUnresolve?: boolean; canReply: boolean };
}

/** GitHub fields of a message with author 'github'. kind decides how it is edited/deleted. */
export interface GitHubComment {
  kind: 'review' | 'issue' | 'review-body';
  node: string;
  login: string;
  avatar?: string;
  url: string;
  /** In the viewer's not-yet-submitted review. */
  pending?: boolean;
  mine: boolean;
  canEdit: boolean;
  canDelete: boolean;
}

/** GET /api/github: the PR's human comment threads (cli/lib/github.ts). */
export interface GitHubSnapshot {
  ok: boolean;
  error?: string;
  at?: string;
  viewer?: string;
  url?: string;
  /** PR head on GitHub vs the commit being reviewed; stale = GitHub has moved on. */
  headSha?: string;
  localHead?: string | null;
  stale?: boolean;
  pending?: { id: string; drafts: number } | null;
  threads: Thread[];
  /** What the PR's author wrote on it (markdown). */
  description?: { body: string; login: string; avatar?: string; at: string };
  /** The PR's commits and their CI checks, newest first. */
  ci?: CiCommit[];
}

export type CiState = 'success' | 'failure' | 'pending' | 'none';
export interface CiCommit {
  sha: string;
  short: string;
  title: string;
  at: string;
  url: string;
  state: CiState;
  checks: { name: string; state: CiState; url: string | null }[];
}

export interface ReviewState extends Omit<StoredState, 'threads'> {
  threads: Thread[];
}

export const emptyState = (): ReviewState => ({
  version: 1,
  round: 1,
  rounds: [{ n: 1, status: 'open', startedAt: new Date().toISOString() }],
  threads: [],
  viewed: {},
});
