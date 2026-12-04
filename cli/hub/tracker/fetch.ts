// Runs the tracker's documents (queries.ts) and flattens GitHub's PR shape into TrackedPr. One alias failing (an org
// behind SSO, a team that was renamed) leaves the others' data: GraphQL answers with partial `data` plus `errors`
// whose `path` names the alias, and each becomes a SourceError instead of blanking the inbox.
import type { CheckState, SourceError, TrackedPr } from '../../../src/hub/tracker.shared.ts';
import { repoDocuments, searchDocument, type Search } from './queries.ts';

/** The slice of Octokit the tracker uses, so tests pass a fake. */
export interface GitHubApi {
  graphql<T>(query: string, variables?: Record<string, unknown>): Promise<T>;
  request(route: string, params?: Record<string, unknown>): Promise<{ data: unknown; headers: Record<string, string | number | undefined> }>;
}

type GqlError = { message: string; path?: (string | number)[]; type?: string };
/** Data and per-alias errors, whether GitHub answered fully, partly (GraphqlResponseError) or not at all. */
export async function runGraphql<T extends object>(gh: GitHubApi, query: string, variables: Record<string, unknown>): Promise<{ data: Partial<T>; errors: GqlError[] }> {
  try {
    return { data: await gh.graphql<T>(query, variables), errors: [] };
  } catch (err) {
    const e = err as Error & { data?: Partial<T>; errors?: GqlError[] };
    if (e.data && e.errors) return { data: e.data, errors: e.errors };
    throw err; // network, auth, rate limit: nothing to salvage
  }
}

// ------------------------------------------------------------ GitHub's shape -> TrackedPr
type Node = {
  url: string; number: number; title: string; isDraft: boolean; createdAt: string; updatedAt: string;
  baseRefName: string; headRefName: string; headRefOid: string; additions: number; deletions: number; changedFiles: number;
  reviewDecision: string | null;
  repository: { nameWithOwner: string };
  author: { login: string; avatarUrl: string } | null;
  reviewRequests: { nodes: ({ requestedReviewer: { __typename: string; login?: string; slug?: string; name?: string; organization?: { login: string } } | null } | null)[] } | null;
  latestOpinionatedReviews: { nodes: ({ state: string } | null)[] } | null;
  viewerLatestReview: { commit: { oid: string } | null } | null;
  commits: { nodes: ({ commit: { statusCheckRollup: Rollup | null } } | null)[] } | null;
};
type Count = { state: string; count: number };
type Rollup = { state: string; contexts: { checkRunCountsByState: Count[] | null; statusContextCountsByState: Count[] | null } };

const PASSED = new Set(['SUCCESS', 'NEUTRAL', 'SKIPPED']);
const FAILED = new Set(['FAILURE', 'ERROR', 'TIMED_OUT', 'CANCELLED', 'ACTION_REQUIRED', 'STARTUP_FAILURE']);

function checks(rollup: Rollup | null | undefined): TrackedPr['checks'] {
  const c = { passed: 0, failed: 0, pending: 0 };
  for (const { state, count } of [...(rollup?.contexts.checkRunCountsByState ?? []), ...(rollup?.contexts.statusContextCountsByState ?? [])]) {
    if (PASSED.has(state)) c.passed += count;
    else if (FAILED.has(state)) c.failed += count;
    else c.pending += count;
  }
  const state: CheckState = !rollup ? 'none' : c.failed ? 'failure' : c.pending ? 'pending' : 'success';
  return { state, ...c };
}

/** Who review is asked of: user logins, and teams as `org/slug` with their display name. */
function requested(n: Partial<Node>): TrackedPr['requested'] {
  const users: string[] = [];
  const teams: { slug: string; name: string }[] = [];
  for (const r of n.reviewRequests?.nodes ?? []) {
    const who = r?.requestedReviewer;
    if (who?.__typename === 'User' && who.login) users.push(who.login);
    if (who?.__typename === 'Team' && who.slug && who.organization) teams.push({ slug: `${who.organization.login}/${who.slug}`, name: who.name ?? who.slug });
  }
  return { users, teams };
}

// what a field the token can't see (or GitHub left out) falls back to
const BLANK = {
  title: '', isDraft: false, createdAt: '', updatedAt: '', baseRefName: '', headRefName: '', headRefOid: '',
  additions: 0, deletions: 0, changedFiles: 0, reviewDecision: null,
} satisfies Partial<Node>;

/** A search can return issues too (and nulls for what the token can't see): only PRs with a url pass. */
export function toTrackedPr(node: Partial<Node> | null | undefined): TrackedPr | null {
  if (!node?.url || node.number === undefined || !node.repository) return null;
  const n = { ...BLANK, ...node };
  return {
    url: node.url, repo: node.repository.nameWithOwner, number: node.number, title: n.title,
    author: n.author ? { login: n.author.login, avatarUrl: n.author.avatarUrl || null } : null,
    isDraft: n.isDraft, createdAt: n.createdAt, updatedAt: n.updatedAt,
    baseRef: n.baseRefName, headRef: n.headRefName, headOid: n.headRefOid,
    additions: n.additions, deletions: n.deletions, changedFiles: n.changedFiles, reviewDecision: n.reviewDecision,
    approvals: (n.latestOpinionatedReviews?.nodes ?? []).filter((r) => r?.state === 'APPROVED').length,
    reviews: (n.latestOpinionatedReviews?.nodes ?? []).filter((r) => r != null).length,
    checks: checks(n.commits?.nodes?.[0]?.commit.statusCheckRollup),
    requested: requested(n),
    myReviewOid: n.viewerLatestReview?.commit?.oid ?? null,
  };
}

// ------------------------------------------------------------ running the documents
export interface Fetched {
  viewer: string | null;
  /** Each search's PRs and GitHub's total, by alias. */
  searches: Map<string, { prs: TrackedPr[]; total: number }>;
  /** Each tracked repo's open PRs (up to REPO_PRS). */
  repos: Map<string, TrackedPr[]>;
  errors: SourceError[];
}

/** A request that failed whole (network, auth, a GitHub timeout): its source gets one short error, not an HTML page. */
function failed(e: unknown): { data: Partial<Record<string, unknown>>; errors: GqlError[]; error: string | null } {
  const { status, message } = e as { status?: number; message?: string };
  const error = status ? `GitHub answered ${status}${status >= 500 ? ' (it timed out or is down; Refresh to retry)' : ''}` : (message ?? String(e));
  return { data: {}, errors: [], error };
}

const aliasOf = (e: GqlError) => (typeof e.path?.[0] === 'string' ? e.path[0] : null);

export async function fetchAll(gh: GitHubApi, list: Search[], repos: readonly string[]): Promise<Fetched> {
  const out: Fetched = { viewer: null, searches: new Map(), repos: new Map(), errors: [] };
  const sourceOf = new Map(list.map((s) => [s.alias, s.source]));
  const docs = repoDocuments(repos);
  const run = (doc: { query: string; variables: Record<string, unknown> }) => runGraphql<Record<string, unknown>>(gh, doc.query, doc.variables).then((r) => ({ ...r, error: null }), failed);
  // one request per search: each costs GitHub seconds, and together they cross its 10 s limit (a 502 for all of them)
  const [found, batches] = await Promise.all([Promise.all(list.map((s) => run(searchDocument([s])))), Promise.all(docs.map(run))]);
  list.forEach((s, i) => {
    const { data, errors, error } = found[i];
    out.viewer ??= (data.viewer as { login?: string } | undefined)?.login ?? null;
    const r = data[s.alias] as { issueCount: number; nodes: Partial<Node>[] } | null | undefined;
    if (r) out.searches.set(s.alias, { prs: r.nodes.map(toTrackedPr).filter((p) => p !== null), total: r.issueCount });
    for (const e of [...errors, ...(error ? [{ message: error }] : [])]) out.errors.push({ source: sourceOf.get(s.alias) ?? 'search', message: e.message });
  });
  docs.forEach((d, b) => {
    const { data, errors, error } = batches[b];
    if (error) out.errors.push({ source: d.repos.length === 1 ? `repo:${d.repos[0]}` : 'repos', message: error });
    d.repos.forEach((repo, i) => {
      const r = data[`r${i}`] as { pullRequests: { nodes: Partial<Node>[] } } | null | undefined;
      if (r) out.repos.set(repo, r.pullRequests.nodes.map(toTrackedPr).filter((p) => p !== null));
    });
    for (const e of errors) {
      const i = Number(aliasOf(e)?.slice(1));
      out.errors.push({ source: Number.isInteger(i) && d.repos[i] ? `repo:${d.repos[i]}` : 'repos', message: e.message });
    }
  });
  return out;
}
