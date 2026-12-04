// The tracker tests' fake GitHub: each answer is the test's own; whatever it leaves out answers empty.
import type { GitHubApi } from './fetch.ts';

/** GitHub's answer to the three searches, with `mine` as review-requested's results. */
export const searchAnswer = (mine: object[] = []) =>
  ({ viewer: { login: 'me' }, s_mine: { issueCount: mine.length, nodes: mine }, s_returned: { issueCount: 0, nodes: [] }, s_authored: { issueCount: 0, nodes: [] } }) as never;

/** Signed in as `me` with read:org, in no orgs or teams, and every search empty, unless `over` answers otherwise. */
export const fakeGitHub = (over: Partial<GitHubApi> = {}): GitHubApi => ({
  graphql: async () => searchAnswer(),
  request: async (route) => (route === 'GET /user' ? { data: { login: 'me' }, headers: { 'x-oauth-scopes': 'read:org' } } : { data: [], headers: {} }),
  ...over,
});
