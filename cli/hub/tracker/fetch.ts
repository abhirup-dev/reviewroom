// Runs the tracker's documents (queries.ts) and flattens GitHub's PR shape into TrackedPr. One alias failing (an org
// behind SSO, a team that was renamed) leaves the others' data: GraphQL answers with partial `data` plus `errors`
// whose `path` names the alias, and each becomes a SourceError instead of blanking the inbox.
import type { CheckState, RepoInfo, RepoList, SourceError, TrackedPr } from '../../../src/hub/tracker.shared.ts';
import { REPO_LIST, REPO_PR_CAP, repoDocuments, repoPageDocument, searchDocument, type Search } from './queries.ts';

/** The slice of Octokit the tracker uses, so tests pass a fake. */
export interface GitHubApi {
  graphql<T>(query: string, variables?: Record<string, unknown>): Promise<T>;
  request(route: string, params?: Record<string, unknown>): Promise<{ data: unknown; headers: Record<string, string | number | undefined> }>;
}

type GqlError = { message: string; path?: (string | number)[]; type?: string };
/** Data and per-alias errors, whether GitHub answered fully, partly (GraphqlResponseError) or not at all. */
async function runGraphql<T extends object>(gh: GitHubApi, query: string, variables: Record<string, unknown>): Promise<{ data: Partial<T>; errors: GqlError[] }> {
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
  latestOpinionatedReviews: { nodes: (Review | null)[] } | null;
  viewerLatestReview: { commit: { oid: string } | null } | null;
  commits: { nodes: ({ commit: { statusCheckRollup: Rollup | null } } | null)[] } | null;
};
type TeamNode = { slug?: string; name?: string; organization?: { login: string } } | null;
type Review = { state: string; author: { login: string; avatarUrl: string } | null; onBehalfOf?: { nodes: TeamNode[] } | null };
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

const teamOf = (t: TeamNode) => (t?.slug && t.organization ? { slug: `${t.organization.login}/${t.slug}`, name: t.name ?? t.slug } : null);

/** Each reviewer's latest approving or changes-requested review, and the teams it stands for. */
function reviewers(n: Partial<Node>): TrackedPr['reviewers'] {
  return (n.latestOpinionatedReviews?.nodes ?? []).flatMap((r) =>
    r?.author && (r.state === 'APPROVED' || r.state === 'CHANGES_REQUESTED')
      ? [{ login: r.author.login, avatarUrl: r.author.avatarUrl || null, state: r.state, teams: (r.onBehalfOf?.nodes ?? []).map(teamOf).filter((t) => t !== null) }]
      : [],
  );
}

/** Who review is asked of: user logins, and teams as `org/slug` with their display name. */
function requested(n: Partial<Node>): TrackedPr['requested'] {
  const users: string[] = [];
  const teams: { slug: string; name: string }[] = [];
  for (const r of n.reviewRequests?.nodes ?? []) {
    const who = r?.requestedReviewer;
    if (who?.__typename === 'User' && who.login) users.push(who.login);
    const team = who?.__typename === 'Team' ? teamOf(who) : null;
    if (team) teams.push(team);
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
    reviewers: reviewers(n),
    checks: checks(n.commits?.nodes?.[0]?.commit.statusCheckRollup),
    requested: requested(n),
    myReviewOid: n.viewerLatestReview?.commit?.oid ?? null,
  };
}

// ------------------------------------------------------------ running the documents
export interface Fetched {
  viewer: string | null;
  /** Each search's PRs by alias (a search split over several requests is merged back). */
  searches: Map<string, TrackedPr[]>;
  /** Each tracked repo's open PRs, most recently updated first (up to REPO_PR_CAP). */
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
type Pulls = { totalCount: number; pageInfo?: { hasNextPage: boolean; endCursor: string | null }; nodes: Partial<Node>[] };
const prsOf = (nodes: Partial<Node>[]) => nodes.map(toTrackedPr).filter((p) => p !== null);

export async function fetchAll(gh: GitHubApi, list: Search[], repos: readonly string[]): Promise<Fetched> {
  const out: Fetched = { viewer: null, searches: new Map(), repos: new Map(), errors: [] };
  const run = (doc: { query: string; variables: Record<string, unknown> }) => runGraphql<Record<string, unknown>>(gh, doc.query, doc.variables).then((r) => ({ ...r, error: null }), failed);
  /** The rest of a repo's open PRs past its first page, one page at a time up to REPO_PR_CAP. */
  const rest = async (repo: string, first: Pulls) => {
    const prs = prsOf(first.nodes);
    for (let page = first; page.pageInfo?.hasNextPage && page.pageInfo.endCursor; ) {
      if (prs.length >= REPO_PR_CAP) {
        out.errors.push({ source: `repo:${repo}`, message: `${first.totalCount} open pull requests: the ${prs.length} most recently updated are listed` });
        break;
      }
      const { data, errors, error } = await run(repoPageDocument(repo, page.pageInfo.endCursor));
      const next = (data.r0 as { pullRequests: Pulls } | null | undefined)?.pullRequests;
      for (const m of [...errors.map((e) => e.message), ...(error ? [error] : [])]) out.errors.push({ source: `repo:${repo}`, message: m });
      if (!next) break;
      prs.push(...prsOf(next.nodes));
      page = next;
    }
    out.repos.set(repo, prs);
  };
  const docs = repoDocuments(repos);
  // one request per search: each costs GitHub seconds, and together they cross its 10 s limit (a 502 for all of them)
  const [found, batches] = await Promise.all([Promise.all(list.map((s) => run(searchDocument(s)))), Promise.all(docs.map(run))]);
  list.forEach((s, i) => {
    const { data, errors, error } = found[i];
    out.viewer ??= (data.viewer as { login?: string } | undefined)?.login ?? null;
    const r = data[s.alias] as { issueCount: number; nodes: Partial<Node>[] } | null | undefined;
    if (r) out.searches.set(s.alias, [...(out.searches.get(s.alias) ?? []), ...prsOf(r.nodes)]);
    if (r && r.issueCount > r.nodes.length) out.errors.push({ source: s.source, message: `GitHub found ${r.issueCount}: the ${r.nodes.length} most recently updated are listed` });
    for (const e of [...errors, ...(error ? [{ message: error }] : [])]) out.errors.push({ source: s.source, message: e.message });
  });
  const more: Promise<void>[] = [];
  docs.forEach((d, b) => {
    const { data, errors, error } = batches[b];
    if (error) out.errors.push({ source: d.repos.length === 1 ? `repo:${d.repos[0]}` : 'repos', message: error });
    d.repos.forEach((repo, i) => {
      const r = data[`r${i}`] as { pullRequests: Pulls } | null | undefined;
      if (r) more.push(rest(repo, r.pullRequests));
    });
    for (const e of errors) {
      const i = Number(aliasOf(e)?.slice(1));
      out.errors.push({ source: Number.isInteger(i) && d.repos[i] ? `repo:${d.repos[i]}` : 'repos', message: e.message });
    }
  });
  await Promise.all(more);
  return out;
}

type RepoNode = { nameWithOwner: string; pushedAt: string | null; isPrivate: boolean; isArchived: boolean; pullRequests: { totalCount: number } } | null;
type RepoNodes = { nodes: RepoNode[] } | null | undefined;

/** Track repos' list (REPO_LIST): both listings merged, each repo once, archived ones left out, most recently pushed
 *  first; and GitHub's first error (a whole failure, or an org behind SSO). */
export async function fetchRepoList(gh: GitHubApi): Promise<RepoList> {
  const { data, errors, error } = await runGraphql<{ viewer: { contributed: RepoNodes; repositories: RepoNodes } }>(gh, REPO_LIST, {}).then((r) => ({ ...r, error: null }), failed);
  const viewer = data.viewer as { contributed?: RepoNodes; repositories?: RepoNodes } | undefined;
  const seen = new Map<string, RepoInfo>();
  for (const n of [...(viewer?.contributed?.nodes ?? []), ...(viewer?.repositories?.nodes ?? [])]) {
    const key = n?.nameWithOwner.toLowerCase();
    if (n && key && !n.isArchived && !seen.has(key)) seen.set(key, { repo: n.nameWithOwner, pushedAt: n.pushedAt, private: n.isPrivate, openPrs: n.pullRequests.totalCount });
  }
  return { repos: [...seen.values()].sort((a, b) => (b.pushedAt ?? '').localeCompare(a.pushedAt ?? '')), error: error ?? errors[0]?.message ?? null };
}
