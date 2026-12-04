// Browse & track: repos the viewer can read in an org, most recently pushed first, with their open PR counts. One
// GitHub repository search per request (the page debounces typing).
import type { RepoInfo } from '../../../src/hub/tracker.shared.ts';
import type { GitHubApi } from './fetch.ts';

const BROWSE = `query($q: String!) {
  search(type: REPOSITORY, query: $q, first: 50) {
    nodes { ... on Repository { nameWithOwner description pushedAt isPrivate isArchived pullRequests(states: OPEN) { totalCount } } }
  }
}`;

type Node = { nameWithOwner?: string; description: string | null; pushedAt: string | null; isPrivate: boolean; isArchived: boolean; pullRequests: { totalCount: number } };

/** `org` scopes the search (`org:` qualifier); `q` matches repo names. Search syntax in `q` is stripped to words. */
export function browseQuery(org: string, q: string) {
  const words = q.replace(/[^\w.\- ]/g, ' ').trim();
  return [words && `${words} in:name`, `org:${org}`, 'archived:false', 'sort:updated'].filter(Boolean).join(' ');
}

export async function browseRepos(gh: GitHubApi, org: string, q: string): Promise<RepoInfo[]> {
  const data = await gh.graphql<{ search: { nodes: (Node | null)[] } }>(BROWSE, { q: browseQuery(org, q) });
  return data.search.nodes.flatMap((n) =>
    n?.nameWithOwner
      ? [{ repo: n.nameWithOwner, description: n.description, openPrs: n.pullRequests.totalCount, pushedAt: n.pushedAt, isPrivate: n.isPrivate, archived: n.isArchived }]
      : [],
  );
}
