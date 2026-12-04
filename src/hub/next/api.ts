// The hub server's API as the new page calls it (cli/hub/server.ts, cli/hub/tracker/routes.ts). Paths are relative so
// the page works wherever the hub serves it. Every write names its action (a header a cross-site form cannot send).
import type { HubSnapshot } from '../model.shared';
import { TRACKER_ACTIONS, type PrDetail, type RepoInfo, type ReviewJob, type ReviewMode, type TrackerConfig, type TrackerSnapshot } from '../tracker.shared';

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
  tracker: (refresh = false) => call<TrackerSnapshot & { configVersion: number | null }>(`api/tracker${refresh ? '?refresh=1' : ''}`),
  /** 409 (ApiError.status) when tracker.json changed since `version`: reload and retry. */
  setConfig: (patch: Partial<TrackerConfig>, version: number | null) =>
    call<{ config: TrackerConfig; configVersion: number | null }>('api/tracker/config', { method: 'PUT', body: JSON.stringify({ patch, version }) }, TRACKER_ACTIONS.config),
  setHidden: (urls: string[], hidden = true) => post<{ ok: true }>('api/tracker/hide', { urls, hidden }, TRACKER_ACTIONS.hide),
  repos: (org: string, q: string) => call<{ repos: RepoInfo[] }>(`api/tracker/repos?${new URLSearchParams({ org, q })}`),
  startReview: (url: string, mode: ReviewMode) => post<ReviewJob>('api/tracker/review', { url, mode }, TRACKER_ACTIONS.review),
  stopReview: (url: string) => post<{ ok: true }>('api/tracker/review/stop', { url }, TRACKER_ACTIONS.stop),
  prDetail: (url: string) => call<PrDetail>(`api/tracker/pr?${new URLSearchParams({ url })}`),
  // Active reviews's (the old page's, same routes)
  health: () => call<{ compatibility?: Record<string, unknown> }>('api/health'),
  addReview: (url: string) => post<{ ok: true; routeId: string; running: boolean }>('api/reviews', { url }, 'add-review'),
  play: (routeId: string) =>
    post<{ ok: true; url: string; generate: { ok: boolean; started?: boolean; error?: string } | null }>(`api/reviews/${encodeURIComponent(routeId)}/play`, {}, 'play-review'),
  remove: (routeId: string, confirmed: boolean) => post<{ ok: true }>(`api/reviews/${encodeURIComponent(routeId)}/remove`, { confirmed }, 'remove-review'),
  close: (id: string) => post<{ ok: true }>(`api/sessions/${encodeURIComponent(id)}/close`, {}, 'close-session'),
};
