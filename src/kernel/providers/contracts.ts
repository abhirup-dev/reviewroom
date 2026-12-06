// Contracts shared by provider implementations and their callers. No runtime dependencies.
import type { Progress } from '../state/progress.shared';
import type { ChangedFile, Commit, ReviewMeta, ReviewState, Rev, SearchHit, SymbolSearch, CallGraph, CallQuery, DiffRange, GitHubSnapshot } from '../state/model.shared';
import type { GitHubAction } from '../state/schema.shared';
import type { LayoutStore } from '../layouts/layout.shared';
import type { Op } from '../state/schema.shared';

export interface CodeProvider {
  readonly name: string;
  meta(): Promise<Partial<ReviewMeta>>;
  commits(): Promise<Commit[]>;
  files(range: DiffRange): Promise<ChangedFile[]>;
  read(path: string, rev: Rev): Promise<string | null>;
  /** The range's unified diff (git format), so files render from their hunks and are read only when expanded. Null: read them. */
  patch?(range: DiffRange, ignoreWhitespace: boolean): Promise<string | null>;
  /** Text search at a revision. symbol=true biases to definitions. Optional: the shell falls back to searching loaded files. */
  search?(query: string, opts: { rev: Rev; symbol?: boolean; limit?: number; signal?: AbortSignal }): Promise<SearchHit[]>;
  /** Declarations across the repository at the range's head, ranked: changed, then documented by the review, then within
   *  two calls of those, then the rest. Optional: without it the palette has no symbol mode. */
  symbols?(query: string, opts: { range: DiffRange; limit?: number; signal?: AbortSignal }): Promise<SymbolSearch>;
  /** The call graph around a declaration at the range's head, marked against its base. Optional: without it there is
   *  no call graph. */
  calls?(query: CallQuery, opts: { range: DiffRange; signal?: AbortSignal }): Promise<CallGraph>;
  /** All file paths at a revision (for browsing outside the diff). */
  tree?(rev: Rev): Promise<string[]>;
}

/** Where threads/rounds live. The CLI server writes .reviewroom/state.json; the browser fallback uses localStorage. */
export interface StateBackend {
  readonly kind: 'server' | 'browser';
  /** Release live connections, actor work, and page listeners. Terminal and safe to call repeatedly. */
  dispose?(): void;
  load(): Promise<ReviewState | null>;
  /** Store an op the app has already applied locally (`next` is the state after it). */
  apply(op: Op, next: ReviewState): void;
  /** Resolves once every applied op is stored; false if some are still unsaved. */
  flush?(): Promise<boolean>;
  /** Live updates (agent replied, report.html changed, GitHub threads refetched) and save problems. */
  subscribe?(on: BackendEvents): void;
  /** End round `round`: send feedback to the agent, or approve. */
  finish?(kind: 'feedback' | 'approve', note: string | undefined, round: number): Promise<{ ok: boolean; message?: string }>;
  /** Narrative HTML as it was at the end of round n. */
  snapshot?(round: number): Promise<string | null>;
  /** Every layout: the reviewer's saved ones and their default (shared by every review), this review's last dock. */
  readonly layouts: LayoutStore;
  /** The PR's GitHub threads (cached by the server unless refresh). */
  github?(refresh?: boolean): Promise<GitHubSnapshot>;
  /** Post/edit/resolve/submit on GitHub (actions in cli/lib/github.ts); resolves to the refetched threads. */
  githubAct?(action: GitHubAction): Promise<GitHubSnapshot>;
  /** Raw walkthrough transport: server JSON (including 422 `{ issues }`), embedded text, or null if absent.
   * Schema parsing belongs to the walkthrough feature. Other HTTP failures reject. */
  walkthrough?(): Promise<unknown>;
  /** A standalone HTML walkthrough and the server's suggested download name. */
  downloadWalkthrough?(): Promise<{ file: Blob; filename: string }>;
  /** Generation progress (progress.jsonl, reduced by the server). */
  progress?(): Promise<Progress>;
  /** POST api/generate: the assistant writes both documents. Taken (`started`: false when nothing was left to write) or
   *  refused (`code`: busy, starting, assistant_off, …). What happens to the request comes over the progress events. */
  generate?(): Promise<{ ok: true; started: boolean } | { ok: false; code?: string; error?: string }>;
  /** For the update flow (src/kernel/pwa.ts): ops not stored yet, and when the server we stream from started. */
  pending?(): { unsent: boolean; started: string | null };
}
/** `started`: null until the first hello. */
export type Connection = { live: boolean; started: string | null };
export interface BackendEvents {
  progress?(p: Progress): void;
  /** The assistant's conversation changed on the server (a turn started, ended or paused). */
  assistant?(): void;
  /** The live event stream to the server: up or down, and when the server it talks to started (its hello). */
  connection?(c: Connection): void;
  state(s: ReviewState): void;
  /** The review changed under the page in a way only a reload shows (a new run, the Git range, the report's assets). */
  review(): void;
  /** Only these documents changed (validated again, or stopped): the page takes them in place. */
  changed?(documents: ('report' | 'walkthrough')[]): void;
  error(text: string): void;
  /** Some changes failed to save and are being retried (true), or all are saved again (false). */
  unsaved?(on: boolean): void;
  /** The round is approved or the server is offline. */
  status?(s: 'approved' | 'offline' | null): void;
  github?(s: GitHubSnapshot): void;
}
