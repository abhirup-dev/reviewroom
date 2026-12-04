// Pure: what the tracker asks GitHub, in as few requests as it can. Three GitHub searches (the same syntax as
// github.com/pulls), one request each (a search costs GitHub seconds; several in one document cross its 10 s limit), and
// tracked repos as one aliased GraphQL document per REPO_BATCH of them: a refresh is 3 + ceil(repos / REPO_BATCH)
// requests, in parallel, however many teams are ticked. "My teams" needs no search of its own: review-requested:@me
// already returns requests to every team the viewer is in, and each PR's reviewRequests says which (classify.ts).
// GitHub limits a search to 5 AND/OR/NOT operators and 256 characters of terms; ours use qualifiers only.
import type { Bucket } from '../../../src/hub/tracker.shared.ts';

/** One GitHub search: its alias in the document, and what its results count toward. */
export interface Search {
  alias: string;
  /** The bucket its results count toward. */
  source: Bucket;
  query: string;
}

const OPEN = 'is:pr is:open archived:false';
/** Repos per GraphQL document: each fetches up to REPO_PRS open PRs; GitHub caps a document at 500k nodes. */
export const REPO_BATCH = 25;
export const REPO_PRS = 50;
/** Results per search (GitHub's page maximum); the bucket's total comes from issueCount. */
export const SEARCH_PAGE = 100;

export function searches(): Search[] {
  return [
    // includes requests to my teams (GitHub's own definition): the "my teams" bucket is those asking a ticked team
    { alias: 's_mine', source: 'mine-to-review', query: `${OPEN} review-requested:@me` },
    // reviewed by me, not mine: "returned" when the head moved past my latest review (classify.ts)
    { alias: 's_returned', source: 'returned', query: `${OPEN} reviewed-by:@me -author:@me` },
    { alias: 's_authored', source: 'authored', query: `${OPEN} author:@me` },
  ];
}

/** GitHub's limit on boolean operators in one search; a query over it fails the whole search. */
export const operatorCount = (query: string) => (query.match(/\b(?:AND|OR|NOT)\b/g) ?? []).length;

const PR_FIELDS = `
  url number title isDraft createdAt updatedAt baseRefName headRefName headRefOid additions deletions changedFiles reviewDecision
  repository { nameWithOwner }
  author { login avatarUrl }
  reviewRequests(first: 20) { nodes { requestedReviewer { __typename ... on User { login } ... on Team { slug name organization { login } } } } }
  latestOpinionatedReviews(first: 20) { nodes { state } }
  viewerLatestReview { commit { oid } }
  commits(last: 1) { nodes { commit { statusCheckRollup { state contexts {
    checkRunCountsByState { state count }
    statusContextCountsByState { state count }
  } } } } }`;

export const PR_FRAGMENT = `fragment TrackedPr on PullRequest {${PR_FIELDS}\n}`;

/** A document with these searches, each under its alias; variables `$q_<alias>` hold the query strings. */
export function searchDocument(list: Search[]) {
  const vars = list.map((s) => `$q_${s.alias}: String!`).join(', ');
  const body = list.map((s) => `  ${s.alias}: search(type: ISSUE, query: $q_${s.alias}, first: ${SEARCH_PAGE}) { issueCount nodes { ...TrackedPr } }`).join('\n');
  return {
    query: `query(${vars}) {\n  viewer { login }\n${body}\n}\n${PR_FRAGMENT}`,
    variables: Object.fromEntries(list.map((s) => [`q_${s.alias}`, `${s.query} sort:updated-desc`])),
  };
}

/** Tracked repos in batches of REPO_BATCH, each one aliased `r<i>` with its own owner/name variables. */
export function repoDocuments(repos: readonly string[]) {
  const docs: { repos: string[]; query: string; variables: Record<string, string> }[] = [];
  for (let at = 0; at < repos.length; at += REPO_BATCH) {
    const batch = repos.slice(at, at + REPO_BATCH);
    const vars = batch.map((_, i) => `$o${i}: String!, $n${i}: String!`).join(', ');
    const body = batch
      .map((_, i) => `  r${i}: repository(owner: $o${i}, name: $n${i}) { pullRequests(states: OPEN, first: ${REPO_PRS}, orderBy: { field: UPDATED_AT, direction: DESC }) { totalCount nodes { ...TrackedPr } } }`)
      .join('\n');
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
