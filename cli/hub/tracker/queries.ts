// Pure: what the tracker asks GitHub. Three GitHub searches (the same syntax as github.com/pulls), each scoped to the
// tracked repos with repo: qualifiers, and the tracked repos' open PRs as one aliased GraphQL document per REPO_BATCH
// of them. Each search is its own request (a search costs GitHub seconds; several in one document cross its 10 s
// limit), split into as many as keep its query within SEARCH_CHARS; a repo with more than one page of PRs gets
// follow-up requests, up to REPO_PR_CAP. "My teams" needs no search of its own: review-requested:@me already returns
// requests to every team the viewer is in, and each PR's reviewRequests says which (classify.ts).
import { BUCKET_SEARCH, OPEN_PRS, type Bucket } from '../../../src/hub/tracker.shared.ts';

/** One GitHub search: its alias in the document, and what its results count toward. */
export interface Search {
  alias: string;
  /** The bucket its results count toward. */
  source: Bucket;
  query: string;
}

const SORT = ' sort:updated-desc';
/** Repos per GraphQL document: each fetches up to REPO_PRS open PRs; GitHub caps a document at 500k nodes. */
export const REPO_BATCH = 25;
export const REPO_PRS = 50;
/** Open PRs read per tracked repo, most recently updated first; past it the repo reports what was left out. */
export const REPO_PR_CAP = 200;
/** Results per search (GitHub's page maximum). */
const SEARCH_PAGE = 100;
/** GitHub reads at most 256 characters of a search; whether its qualifiers count is unclear, so the whole query fits. */
export const SEARCH_CHARS = 256;

const BASE: Search[] = [
  // includes requests to my teams (GitHub's own definition): the "my teams" bucket is those asking a ticked team
  { alias: 's_mine', source: 'mine-to-review', query: `${OPEN_PRS} ${BUCKET_SEARCH['mine-to-review']}` },
  // reviewed by me, not mine: "returned" when the head moved past my latest review (classify.ts)
  { alias: 's_returned', source: 'returned', query: `${OPEN_PRS} ${BUCKET_SEARCH.returned}` },
  { alias: 's_authored', source: 'authored', query: `${OPEN_PRS} ${BUCKET_SEARCH.authored}` },
];

/** The searches over `repos`: each of the three once per run of repo: qualifiers that fits SEARCH_CHARS (none for no repos). */
export function searches(repos: readonly string[]): Search[] {
  return BASE.flatMap((s) => {
    const out: Search[] = [];
    let query = s.query;
    for (const repo of repos) {
      const term = ` repo:${repo}`;
      if (query !== s.query && (query + term + SORT).length > SEARCH_CHARS) {
        out.push({ ...s, query });
        query = s.query;
      }
      query += term;
    }
    return query === s.query ? out : [...out, { ...s, query }];
  });
}

const PR_FIELDS = `
  url number title isDraft createdAt updatedAt baseRefName headRefName headRefOid additions deletions changedFiles reviewDecision
  repository { nameWithOwner }
  author { login avatarUrl }
  reviewRequests(first: 20) { nodes { requestedReviewer { __typename ... on User { login } ... on Team { slug name organization { login } } } } }
  latestOpinionatedReviews(first: 10) { nodes { state author { login avatarUrl } onBehalfOf(first: 5) { nodes { slug name organization { login } } } } }
  viewerLatestReview { commit { oid } }
  commits(last: 1) { nodes { commit { statusCheckRollup { state contexts {
    checkRunCountsByState { state count }
    statusContextCountsByState { state count }
  } } } } }`;

const PR_FRAGMENT = `fragment TrackedPr on PullRequest {${PR_FIELDS}\n}`;

/** A document with one search under its alias; variable `$q` holds the query string. */
export function searchDocument(s: Search) {
  return {
    query: `query($q: String!) {\n  viewer { login }\n  ${s.alias}: search(type: ISSUE, query: $q, first: ${SEARCH_PAGE}) { issueCount nodes { ...TrackedPr } }\n}\n${PR_FRAGMENT}`,
    variables: { q: s.query + SORT },
  };
}

const pulls = (after = '') =>
  `pullRequests(states: OPEN, first: ${REPO_PRS}${after}, orderBy: { field: UPDATED_AT, direction: DESC }) { totalCount pageInfo { hasNextPage endCursor } nodes { ...TrackedPr } }`;

/** Tracked repos in batches of REPO_BATCH, each one aliased `r<i>` with its own owner/name variables. */
export function repoDocuments(repos: readonly string[]) {
  const docs: { repos: string[]; query: string; variables: Record<string, string> }[] = [];
  for (let at = 0; at < repos.length; at += REPO_BATCH) {
    const batch = repos.slice(at, at + REPO_BATCH);
    const vars = batch.map((_, i) => `$o${i}: String!, $n${i}: String!`).join(', ');
    const body = batch.map((_, i) => `  r${i}: repository(owner: $o${i}, name: $n${i}) { ${pulls()} }`).join('\n');
    const variables: Record<string, string> = {};
    batch.forEach((repo, i) => {
      const [owner, name] = repo.split('/');
      variables[`o${i}`] = owner;
      variables[`n${i}`] = name;
    });
    docs.push({ repos: batch, query: `query(${vars}) {\n${body}\n}\n${PR_FRAGMENT}`, variables });
  }
  return docs;
}

/** The next page of one repo's open PRs, aliased `r0` like a batch's first repo. */
export function repoPageDocument(repo: string, cursor: string) {
  const [owner, name] = repo.split('/');
  return { query: `query($o0: String!, $n0: String!, $cursor: String!) {\n  r0: repository(owner: $o0, name: $n0) { ${pulls(', after: $cursor')} }\n}\n${PR_FRAGMENT}`, variables: { o0: owner, n0: name, cursor } };
}

/** Track repos' list: the repositories the viewer contributed to in the last year (the only listing that has an org's
 *  private repos reached through its teams), and the viewer's REPO_LIST_SIZE most recently pushed (their own, and
 *  their orgs' public ones). */
export const REPO_LIST_SIZE = 100;
const REPO_FIELDS = 'nodes { nameWithOwner pushedAt isPrivate isArchived pullRequests(states: OPEN) { totalCount } }';
export const REPO_LIST = `query {
  viewer {
    contributed: repositoriesContributedTo(first: ${REPO_LIST_SIZE}, includeUserRepositories: true, contributionTypes: [COMMIT, PULL_REQUEST, PULL_REQUEST_REVIEW, REPOSITORY], orderBy: { field: PUSHED_AT, direction: DESC }) { ${REPO_FIELDS} }
    repositories(first: ${REPO_LIST_SIZE}, ownerAffiliations: [OWNER, COLLABORATOR, ORGANIZATION_MEMBER], isArchived: false, orderBy: { field: PUSHED_AT, direction: DESC }) { ${REPO_FIELDS} }
  }
}`;
