// The hub server's API as the page calls it (cli/hub/server.ts, cli/hub/tracker/routes.ts). Paths are relative so
// the page works wherever the hub serves it. Every write names its action (a header a cross-site form cannot send).
import { HUB_ACTIONS, type HubSnapshot } from './model.shared';
import type { PrDetail, RepoList, ReviewJob, ReviewMode, TrackerConfig, TrackerSnapshot } from './tracker.shared';

export class ApiError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function call<T>(path: string, init: RequestInit = {}, action?: string): Promise<T> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (action) headers['x-reviewroom-action'] = action;
  const res = await fetch(path, { ...init, headers });
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new ApiError(body.error ?? `${res.status} ${res.statusText}`, res.status);
  return body;
}
const post = <T>(path: string, body: unknown, action: string) => call<T>(path, { method: 'POST', body: JSON.stringify(body) }, action);

export const api = {
  sessions: () => call<HubSnapshot>('api/sessions'),
  tracker: (refresh = false) => call<TrackerSnapshot>(`api/tracker${refresh ? '?refresh=1' : ''}`),
  /** 409 (ApiError.status) when tracker.json changed since `version`: reload and retry. */
  setConfig: (patch: Partial<TrackerConfig>, version: number | null) =>
    call<{ config: TrackerConfig; configVersion: number | null }>('api/tracker/config', { method: 'PUT', body: JSON.stringify({ patch, version }) }, HUB_ACTIONS.config),
  /** The repo `text` names (owner/repo or its GitHub URL), as GitHub spells it; 404 when there is none the token sees. */
  repos: () => call<RepoList>('api/tracker/repos'),
  checkRepo: (text: string) => call<{ repo: string }>(`api/tracker/repo?${new URLSearchParams({ name: text })}`),
  startReview: (url: string, mode: ReviewMode) => post<ReviewJob>('api/tracker/review', { url, mode }, HUB_ACTIONS.review),
  stopReview: (url: string) => post<{ ok: true }>('api/tracker/review/stop', { url }, HUB_ACTIONS.stop),
  prDetail: (url: string) => call<PrDetail>(`api/tracker/pr?${new URLSearchParams({ url })}`),
  cloneAction: (repo: string, action: 'clone' | 'reclone' | 'delete') => post<{ ok: true }>('api/tracker/clone', { repo, action }, HUB_ACTIONS.clone),
  cloneSize: (repo: string) => call<{ bytes: number | null }>(`api/tracker/clone/size?${new URLSearchParams({ repo })}`),
  setGitHubDefault: (owner: string | null, account: string | null) =>
    call<{ ok: true }>('api/tracker/github-default', { method: 'PUT', body: JSON.stringify({ owner, account }) }, HUB_ACTIONS.config),
  setReposDir: (dir: string) => call<{ ok: true }>('api/tracker/repos-dir', { method: 'PUT', body: JSON.stringify({ dir }) }, HUB_ACTIONS.reposDir),
  // Active reviews
  health: () => call<{ compatibility?: Record<string, unknown> }>('api/health'),
  addReview: (url: string) => post<{ ok: true; routeId: string; running: boolean }>('api/reviews', { url }, HUB_ACTIONS.add),
  play: (routeId: string) =>
    post<{ ok: true; url: string; generate: { ok: boolean; started?: boolean; error?: string } | null }>(`api/reviews/${encodeURIComponent(routeId)}/play`, {}, HUB_ACTIONS.play),
  remove: (routeId: string, confirmed: boolean) => post<{ ok: true }>(`api/reviews/${encodeURIComponent(routeId)}/remove`, { confirmed }, HUB_ACTIONS.remove),
  close: (id: string) => post<{ ok: true }>(`api/sessions/${encodeURIComponent(id)}/close`, {}, HUB_ACTIONS.close),
};
