// GitHub side of a PR review: read the PR's human comment threads and post to them, through GitHub's
// GraphQL API (Octokit) as the review's selected GitHub account. GitHub stays the source
// of truth: nothing here is written to state.json, only cached in github.json for the CLI.
//
// New comments go into the viewer's pending review (GitHub's own drafts, also visible on github.com)
// until submitted; replies and PR conversation comments post at once.
import { Octokit } from '@octokit/core';
import { paginateGraphQL } from '@octokit/plugin-paginate-graphql';
import { retry } from '@octokit/plugin-retry';
import type { IssueComment, Maybe, PullRequest, PullRequestCommit, PullRequestReview, PullRequestReviewComment, Query, Mutation } from '@octokit/graphql-schema';
import { anchorOf, githubThread, parseRef } from '../../src/kernel/refs/refs.shared.ts';
import { isFullSha, type Provider } from './git.ts';
import type { CiCommit, CiState, GitHubComment, GitHubSnapshot, Message, Thread } from '../../src/kernel/state/model.shared.ts';
import { ReviewroomError } from '../../src/kernel/state/ops.shared.ts';
import type { GitHubAction } from '../../src/kernel/state/schema.shared.ts';
import { fail } from './args.ts';
import { formatReviewId, formatReviewRepository, pullUrl, type ReviewId } from './review-id.ts';
import { reviewStore } from './review-store.ts';
import { accessLabel, githubAccess, githubToken, saveGitHubAccess, type GitHubAccess } from './github-access.ts';

// GitHub's own GraphQL types: they describe every field, PR_QUERY decides which are fetched.
type Connection<T> = { nodes?: Maybe<Maybe<T>[]> } | null | undefined;
const list = <T>(c: Connection<T>) => (c?.nodes ?? []).filter((x): x is T => x != null);
/** What the server keeps and serves: the snapshot plus the PR's node id for mutations. */
export type Snapshot = GitHubSnapshot & { pr?: string };
type GitHubThread = Thread & { gh: NonNullable<Thread['gh']>; messages: (Message & { gh: GitHubComment })[] };

/** The last fetched GitHub threads of a review dir (the CLI reads them; only the server fetches). */
export const cachedThreads = (dir: string): Thread[] => reviewStore(dir).github.read()?.threads ?? [];

const GH = Octokit.plugin(paginateGraphQL, retry);

// github.com and GHE.com serve the API on api.<host>; GitHub Enterprise Server on <host>/api/v3.
const apiUrl = (host: string) => (host === 'github.com' || host.endsWith('.ghe.com') ? `https://api.${host}` : `https://${host}/api/v3`);
function client(host: string, token: string) {
  const api = new GH({ auth: token, baseUrl: apiUrl(host), retry: { retries: 1 } });
  api.hook.before('request', (o) => void (o.request = { ...o.request, signal: AbortSignal.timeout(30_000) }));
  return api;
}

export type GitHubSession = { access: GitHubAccess; token: string; login: string; api: ReturnType<typeof client> };

export async function connectGitHub(access: GitHubAccess): Promise<GitHubSession> {
  const token = await githubToken(access);
  const api = client(access.host, token);
  const { data } = await api.request('GET /user').catch(() => {
    throw new ReviewroomError(`Could not verify GitHub access as ${accessLabel(access)}. Check the credential and connection.`, 502);
  });
  if (access.login && data.login.toLowerCase() !== access.login.toLowerCase()) {
    throw new ReviewroomError(`GitHub credential for ${accessLabel(access)} belongs to ${data.login}. Select the correct account.`, 403);
  }
  return { api, token, access, login: data.login };
}

export async function connectReviewGitHub(dir: string, host: string, owner: string) {
  const store = reviewStore(dir);
  const saved = store.config.read()?.github;
  const session = await connectGitHub(githubAccess(host, owner, saved));
  const previous = saved ? saved.login : store.github.read()?.viewer;
  requireReviewViewer(previous, session.login);
  return session;
}

export function requireReviewViewer(previous: string | undefined, login: string) {
  if (previous && previous.toLowerCase() !== login.toLowerCase()) {
    throw new ReviewroomError(`This review uses GitHub as ${previous}, but the credential belongs to ${login}. Reopen with --github-account to change it.`, 409);
  }
}

function saveFirstViewer(dir: string, session: GitHubSession) {
  const file = reviewStore(dir).config;
  const config = file.read();
  if (config?.id && !config.github) file.write({ ...config, github: saveGitHubAccess(session.access, session.login) });
}

/** The tracker-wide viewer uses the host default. Repo operations may supply an owner. */
export async function githubClient(host: string, owner?: string) {
  const access = githubAccess(host, owner);
  const { api, login } = await connectGitHub(access);
  return { api, login, source: access.source };
}

async function gql<T extends object>({ api, token, login, access }: GitHubSession, query: string, variables: Record<string, unknown>, { paginate = false } = {}): Promise<T> {
  try {
    const vars = query.startsWith('mutation') ? { ...variables, request: { retries: 0 } } : variables; // it may already have landed
    return await (paginate ? api.graphql.paginate<T>(query, vars) : api.graphql<T>(query, vars));
  } catch (err) {
    const e = err as Error & { status?: number; errors?: { message: string }[] };
    const detail = (e.errors?.length ? e.errors.map((x) => x.message).join('. ') : e.message).replaceAll(token, '[redacted]');
    throw new ReviewroomError(`GitHub as ${login} (${access.source}) on ${access.host}: ${detail}`, 502);
  }
}

export async function prMetadata(session: GitHubSession, id: ReviewId) {
  const { repository } = await gql<Pick<Query, 'repository'>>(session, `query($owner: String!, $name: String!, $number: Int!) {
    repository(owner: $owner, name: $name) { pullRequest(number: $number) { title author { login } baseRefName baseRefOid headRefName } }
  }`, { owner: id.owner, name: id.repo, number: id.number });
  if (!repository?.pullRequest) throw new Error(`GitHub as ${session.login} (${session.access.source}) cannot see ${pullUrl(id, session.access.host)}. Check the PR and account.`);
  return repository.pullRequest;
}

const AUTHOR = 'author { login avatarUrl }';
const COMMENT = `id databaseId body createdAt url viewerCanUpdate viewerCanDelete ${AUTHOR}`;
const PR_QUERY = `query($owner: String!, $name: String!, $number: Int!, $cursor: String) {
  viewer { login }
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      id headRefOid body createdAt ${AUTHOR}
      reviewThreads(first: 100, after: $cursor) {
        pageInfo { hasNextPage endCursor }
        nodes {
          id isResolved path line startLine diffSide startDiffSide originalLine originalStartLine subjectType
          viewerCanResolve viewerCanUnresolve viewerCanReply
          comments(first: 100) { nodes { ${COMMENT} state pullRequestReview { id } } }
        }
      }
      reviews(last: 100) { nodes { id databaseId body state createdAt url viewerCanUpdate ${AUTHOR} } }
      commits(last: 30) { nodes { commit { oid abbreviatedOid messageHeadline committedDate url statusCheckRollup { contexts(first: 100) { nodes {
        __typename
        ... on CheckRun { name status conclusion detailsUrl checkSuite { workflowRun { workflow { name } } } }
        ... on StatusContext { context state targetUrl }
      } } } } } }
    }
  }
}`;

// the conversation is its own query: a pagination follows one connection, and "newest guided walkthrough wins" needs them all
const COMMENTS_QUERY = `query($owner: String!, $name: String!, $number: Int!, $cursor: String) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) { comments(first: 100, after: $cursor) { pageInfo { hasNextPage endCursor } nodes { ${COMMENT} } } }
  }
}`;

/** Fetch everything and normalize. shortcut: reviews stop at the last 100, page them if a PR ever has more. */
export async function fetchPr(session: GitHubSession, id: ReviewId, localHead: string | null) {
  const vars = { owner: id.owner, name: id.repo, number: id.number };
  const [data, conv] = await Promise.all([gql<Pick<Query, 'viewer' | 'repository'>>(session, PR_QUERY, vars, { paginate: true }), gql<Pick<Query, 'repository'>>(session, COMMENTS_QUERY, vars, { paginate: true })]);
  const pr = data.repository?.pullRequest;
  if (!pr) throw new Error(`PR ${formatReviewId(id)} not found`);
  return normalize({ ...pr, comments: conv.repository?.pullRequest?.comments ?? pr.comments }, data.viewer.login, localHead, pullUrl(id, session.access.host));
}

const VERDICT: Record<string, string | undefined> = { APPROVED: '**Approved**', CHANGES_REQUESTED: '**Requested changes**', DISMISSED: '_Review dismissed_' };

/** GitHub's GraphQL shape -> reviewroom threads (ids `gh_<databaseId>`, never stored in state.json). Pure, for tests. */
export function normalize(pr: PullRequest, viewer: string, localHead: string | null, url: string) {
  const msg = (c: IssueComment | PullRequestReviewComment | PullRequestReview, kind: GitHubComment['kind']): Message & { gh: GitHubComment } => ({
    id: `gh_${c.databaseId}`,
    author: 'github',
    round: 0,
    body: c.body,
    at: c.createdAt,
    gh: { kind, node: c.id, login: c.author?.login ?? 'ghost', avatar: c.author?.avatarUrl, url: c.url, pending: ('state' in c && c.state === 'PENDING') || undefined, mine: c.author?.login === viewer, canEdit: c.viewerCanUpdate, canDelete: kind !== 'review-body' && c.viewerCanDelete } // no mutation deletes a review's body,
  });
  const threads: GitHubThread[] = list(pr.reviewThreads)
    .filter((t) => list(t.comments).length)
    .map((t): GitHubThread => {
      const comments = list(t.comments);
      const line = t.line ?? t.originalLine ?? 1;
      return {
        id: `gh_${comments[0].databaseId}`,
        anchor: { kind: 'code', path: t.path, rev: t.diffSide === 'LEFT' ? 'base' : 'head', start: (t.line ? t.startLine : t.originalStartLine) ?? line, end: line },
        status: t.isResolved ? 'resolved' : 'open',
        createdRound: 0,
        messages: comments.map((c) => msg(c, 'review')),
        // no current line: the code moved on (outdated) or the comment is on the whole file
        gh: { node: t.id, url: comments[0].url, outdated: t.line == null && t.subjectType !== 'FILE', file: t.subjectType === 'FILE', canResolve: t.viewerCanResolve, canUnresolve: t.viewerCanUnresolve, canReply: t.viewerCanReply },
      };
    });
  const reviews = list(pr.reviews).filter((r) => r.state !== 'PENDING');
  const conversation = [
    ...list(pr.comments).map((c) => msg(c, 'issue')),
    ...reviews.filter((r) => r.body?.trim() || VERDICT[r.state]).map((r) => ({ ...msg(r, 'review-body'), body: [VERDICT[r.state], r.body?.trim()].filter(Boolean).join('\n\n') })),
  ].sort((a, b) => a.at.localeCompare(b.at));
  if (conversation.length)
    threads.push({ id: 'gh_conversation', title: 'PR conversation', anchor: { kind: 'general' }, status: 'open', createdRound: 0, messages: conversation, gh: { node: pr.id, url, conversation: true, canReply: true } });
  const pending = list(pr.reviews).find((r) => r.state === 'PENDING');
  const drafts = threads.flatMap((t) => t.messages).filter((m) => m.gh.pending).length;
  return { ok: true as const, viewer, url, pr: pr.id, headSha: pr.headRefOid, localHead, stale: !!localHead && pr.headRefOid !== localHead, pending: pending ? { id: pending.id, drafts } : null, description: { body: pr.body ?? '', login: pr.author?.login ?? 'ghost', avatar: pr.author?.avatarUrl, at: pr.createdAt }, threads, ci: ciOf(list(pr.commits)) };
}

const CHECK: Record<string, CiState | undefined> = { SUCCESS: 'success', NEUTRAL: 'success', SKIPPED: 'success', PENDING: 'pending', EXPECTED: 'pending' };

/** The PR's commits with their checks, newest first: GitHub Actions and any CI that reports a commit status (Jenkins, TeamCity, ...). */
export function ciOf(commits: PullRequestCommit[]): CiCommit[] {
  return commits
    .map(({ commit: c }) => {
      const checks = list(c.statusCheckRollup?.contexts).map((x): CiCommit['checks'][number] =>
        'context' in x // a StatusContext (Jenkins, ...); else a CheckRun (GitHub Actions)
          ? { name: x.context, state: CHECK[x.state] ?? 'failure', url: x.targetUrl }
          : { name: [x.checkSuite?.workflowRun?.workflow.name, x.name].filter(Boolean).join(' / '), state: x.status !== 'COMPLETED' ? 'pending' : (CHECK[x.conclusion!] ?? 'failure'), url: x.detailsUrl },
      );
      // running wins over failed: the commit isn't done yet
      const state: CiState = !checks.length ? 'none' : checks.some((x) => x.state === 'pending') ? 'pending' : checks.some((x) => x.state === 'failure') ? 'failure' : 'success';
      return { sha: c.oid, short: c.abbreviatedOid, title: c.messageHeadline, at: c.committedDate, url: c.url, state, checks };
    })
    .reverse();
}

/** rr: links mean nothing on github.com: code links become blob links at the reviewed commit, the rest plain text. */
export function toGitHubMarkdown(body: string, id: ReviewId, shas: { base: string; head: string }, host = 'github.com') {
  const pr = pullUrl(id, host);
  return body.replace(/(!?)\[([^\]]*)\]\((rr:[^)\s]+)\)/g, (_m, _bang, label: string, ref: string) => {
    // a link to a GitHub thread keeps pointing at it there
    const r = parseRef(ref);
    const gh = r?.type === 'thread' && githubThread(r.id);
    if (gh) return `[${label || 'thread'}](${gh === 'conversation' ? pr : `${pr}#discussion_r${gh}`})`;
    const a = anchorOf(ref);
    if (a.kind !== 'code') return label;
    const sha = a.rev === 'base' ? shas.base : shas.head;
    return `[${label || a.path}](https://${host}/${formatReviewRepository(id)}/blob/${sha}/${a.path.split('/').map(encodeURIComponent).join('/')}#L${a.start}${a.end !== a.start ? `-L${a.end}` : ''})`;
  });
}

const M = {
  startReview: 'mutation($pr: ID!, $commit: GitObjectID) { addPullRequestReview(input: {pullRequestId: $pr, commitOID: $commit}) { pullRequestReview { id } } }',
  thread: 'mutation($review: ID!, $path: String!, $line: Int!, $side: DiffSide!, $startLine: Int, $startSide: DiffSide, $body: String!) { addPullRequestReviewThread(input: {pullRequestReviewId: $review, path: $path, line: $line, side: $side, startLine: $startLine, startSide: $startSide, body: $body}) { thread { id } } }',
  reply: 'mutation($thread: ID!, $body: String!) { addPullRequestReviewThreadReply(input: {pullRequestReviewThreadId: $thread, body: $body}) { comment { id } } }',
  comment: 'mutation($pr: ID!, $body: String!) { addComment(input: {subjectId: $pr, body: $body}) { clientMutationId } }',
  'edit:review': 'mutation($id: ID!, $body: String!) { updatePullRequestReviewComment(input: {pullRequestReviewCommentId: $id, body: $body}) { clientMutationId } }',
  'edit:issue': 'mutation($id: ID!, $body: String!) { updateIssueComment(input: {id: $id, body: $body}) { clientMutationId } }',
  'edit:review-body': 'mutation($id: ID!, $body: String!) { updatePullRequestReview(input: {pullRequestReviewId: $id, body: $body}) { clientMutationId } }',
  'delete:review': 'mutation($id: ID!) { deletePullRequestReviewComment(input: {id: $id}) { clientMutationId } }',
  'delete:issue': 'mutation($id: ID!) { deleteIssueComment(input: {id: $id}) { clientMutationId } }',
  resolve: 'mutation($thread: ID!) { resolveReviewThread(input: {threadId: $thread}) { clientMutationId } }',
  unresolve: 'mutation($thread: ID!) { unresolveReviewThread(input: {threadId: $thread}) { clientMutationId } }',
  submit: 'mutation($review: ID!, $event: PullRequestReviewEvent!, $body: String) { submitPullRequestReview(input: {pullRequestReviewId: $review, event: $event, body: $body}) { clientMutationId } }',
  review: 'mutation($pr: ID!, $commit: GitObjectID, $event: PullRequestReviewEvent!, $body: String) { addPullRequestReview(input: {pullRequestId: $pr, commitOID: $commit, event: $event, body: $body}) { clientMutationId } }',
  discard: 'mutation($review: ID!) { deletePullRequestReview(input: {pullRequestReviewId: $review}) { clientMutationId } }',
} as const;

const EVENT = { comment: 'COMMENT', approve: 'APPROVE', request_changes: 'REQUEST_CHANGES' } as const;
type Live = Snapshot & { ok: true; pr: string; headSha: string };
const live = (s: Snapshot | null): s is Live => !!s?.ok && !!s.pr && !!s.headSha;

/** Per-server GitHub link: cached snapshot (also written to <dir>/github.json), refresh, actions. */
export function makeGitHub({ dir, id, host, prov, onChange }: { dir: string; id: ReviewId | null; host: string; prov: Provider; onChange?: (snap: Snapshot) => void }) {
  const localHead = isFullSha(prov.head) ? prov.head : null;
  const file = reviewStore(dir).github;
  let snap: Snapshot | null = file.read();
  let inflight: Promise<Snapshot> | null = null;

  const refresh = (): Promise<Snapshot> =>
    (inflight ??= (async () => {
      try {
        if (!id) return (snap = { ok: false, threads: [], error: 'not a GitHub pull request' });
        const session = await connectReviewGitHub(dir, host, id.owner);
        snap = { ...(await fetchPr(session, id, localHead)), at: new Date().toISOString() };
        saveFirstViewer(dir, session);
        file.write(snap);
      } catch (e) {
        // keep showing the last good threads; say why they may be old
        snap = { ...(snap?.ok ? snap : { ok: false, threads: [] }), error: (e as Error).message };
      } finally {
        inflight = null;
      }
      onChange?.(snap);
      return snap;
    })());

  // a failed action may still have changed something (a half-made review): refetch either way
  const act = (a: GitHubAction) => perform(a).then(refresh, async (e) => { await refresh(); throw e; });
  async function perform(a: GitHubAction) {
    if (!id) throw new ReviewroomError('this review is not about a GitHub pull request', 400);
    const session = await connectReviewGitHub(dir, host, id.owner);
    if (snap?.ok && snap.viewer && snap.viewer.toLowerCase() !== session.login.toLowerCase()) {
      throw new ReviewroomError('GitHub account changed. Refresh the review before sending an action.', 409);
    }
    const s = await fetchPr(session, id, localHead);
    saveFirstViewer(dir, session);
    if (!live(s)) throw new ReviewroomError('GitHub is not reachable', 502);
    const run = (query: string, vars: Record<string, unknown>) => gql<Mutation>(session, query, vars);
    const md = (body: string) => toGitHubMarkdown(body, id, { base: prov.base, head: localHead || s.headSha }, host);
    const thread = (id: string) => s.threads.find((t) => t.id === id)?.gh?.node ?? fail(`no GitHub thread ${id}`, 404);
    const comment = (id: string) => s.threads.flatMap((t) => t.messages).find((m) => m.id === id)?.gh ?? fail(`no GitHub comment ${id}`, 404);
    switch (a.action) {
      case 'comment': {
        // a new line comment: a draft in the viewer's pending review (started on the commit being reviewed)
        const an = a.anchor;
        const review = s.pending?.id ?? (await run(M.startReview, { pr: s.pr, commit: localHead })).addPullRequestReview?.pullRequestReview?.id;
        const side = an.rev === 'base' ? 'LEFT' : 'RIGHT';
        const multi = an.start < an.end;
        const r = await run(M.thread, { review, path: an.path, line: an.end, side, startLine: multi ? an.start : null, startSide: multi ? side : null, body: md(a.body) });
        // GitHub answers a line outside the diff with no thread and no error
        if (!r.addPullRequestReviewThread?.thread) {
          if (!s.pending) await run(M.discard, { review }).catch(() => {});
          fail(`GitHub only takes comments on lines in the PR's diff (changed lines and the few around them); ${an.path}:${an.end} is not one`, 422);
        }
        return;
      }
      case 'reply':
        return void (await run(M.reply, { thread: thread(a.thread), body: md(a.body) }));
      case 'conversation':
        return void (await run(M.comment, { pr: s.pr, body: md(a.body) }));
      case 'edit': {
        const c = comment(a.message);
        if (!c.canEdit || !Object.hasOwn(M, `edit:${c.kind}`)) fail('you cannot edit that comment', 403); // github.json is a cache: check the kind
        return void (await run(M[`edit:${c.kind}`], { id: c.node, body: md(a.body) }));
      }
      case 'delete': {
        const c = comment(a.message);
        if (!c.canDelete || c.kind === 'review-body' || !Object.hasOwn(M, `delete:${c.kind}`)) fail('you cannot delete that comment', 403);
        return void (await run(M[`delete:${c.kind}`], { id: c.node }));
      }
      case 'resolve':
        return void (await run(a.resolved ? M.resolve : M.unresolve, { thread: thread(a.thread) }));
      case 'submit': {
        const vars = { event: EVENT[a.event], body: a.body?.trim() ? md(a.body.trim()) : null };
        return void (await (s.pending ? run(M.submit, { review: s.pending.id, ...vars }) : run(M.review, { pr: s.pr, commit: localHead, ...vars })));
      }
      case 'discard':
        if (s.pending) await run(M.discard, { review: s.pending.id });
    }
  }

  return { cached: () => snap, snapshot: () => snap ?? refresh(), refresh, act };
}

/** The viewer's own newest PR conversation comment containing `marker` (someone else's is never theirs to update). */
export const ownMarked = (s: Pick<GitHubSnapshot, 'threads'>, marker: string) =>
  s.threads.find((t) => t.gh?.conversation)?.messages.findLast((m) => m.gh?.kind === 'issue' && m.gh.mine && m.body.includes(marker));

/** Post `body` to the PR conversation, or update the viewer's comment carrying `marker` in place; the comment's URL.
 */
export async function upsertComment(session: GitHubSession, id: ReviewId, marker: string, body: string) {
  const s = await fetchPr(session, id, null);
  const mine = ownMarked(s, marker);
  if (mine?.gh) {
    const r = await gql<Mutation>(session, 'mutation($id: ID!, $body: String!) { updateIssueComment(input: {id: $id, body: $body}) { issueComment { url } } }', { id: mine.gh.node, body });
    return r.updateIssueComment?.issueComment?.url ?? mine.gh.url;
  }
  const r = await gql<Mutation>(session, 'mutation($pr: ID!, $body: String!) { addComment(input: {subjectId: $pr, body: $body}) { commentEdge { node { url } } } }', { pr: s.pr, body });
  return r.addComment?.commentEdge?.node?.url ?? s.url;
}
