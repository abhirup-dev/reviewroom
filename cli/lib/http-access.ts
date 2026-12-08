import { getBunServer } from '@hono/bun';
import type { Context, MiddlewareHandler } from 'hono';
import { buildId } from './pwa.ts';
import { socketHost } from './review-transport.ts';

/** What the access checks look at in a request. */
export type AccessRequest = { host?: string; origin?: string; site?: string; method: string; path: string };
export const accessRequest = (c: Context): AccessRequest => ({ host: c.req.header('host'), origin: c.req.header('origin'), site: c.req.header('sec-fetch-site'), method: c.req.method, path: c.req.path });
export const serverPort = (c: Context) => getBunServer<Bun.Server<undefined>>(c)?.port;

/** Host is one of `hosts`; API requests (`isApi`) are not cross-site, and writes carry no Origin or one of `origins`. */
export function sameSite(r: AccessRequest, hosts: string[], origins: string[], isApi = (p: string) => p.startsWith('/api/')) {
  if (!hosts.includes(r.host ?? '')) return false;
  if (!isApi(r.path.replace(/\/{2,}/g, '/'))) return true; // the router reads //api/ops as /api/ops
  if (r.site && r.site !== 'same-origin' && r.site !== 'none') return false;
  return r.method === 'GET' || r.method === 'HEAD' || r.origin === undefined || origins.includes(r.origin);
}

export const loopbackHosts = (port: number | undefined) => [`127.0.0.1:${port}`, `localhost:${port}`];
/** Every response says which process and which client build sent it (lock.ts `answers`); requests `ok` refuses get a 403.
 *  The hub's server uses this too, with its own check (hubAccess). */
export const guarded = (ok: (c: Context) => boolean): MiddlewareHandler => async (c, next) => {
  if (ok(c)) await next();
  else c.res = c.json({ error: 'forbidden' }, 403);
  // Raw Responses (including assistant streams) skip Hono's prepared headers.
  // A proxied review response already identifies its worker and its build.
  if (!c.res.headers.has('x-reviewroom-pid')) c.header('x-reviewroom-pid', String(process.pid));
  const id = buildId();
  if (id && !c.res.headers.has('x-reviewroom-build')) c.header('x-reviewroom-build', id);
  if (!c.res.headers.has('cache-control')) c.header('cache-control', 'no-store');
};
export const workerAccess = (socket?: boolean) => guarded((c) => {
  const hosts = socket ? [socketHost] : loopbackHosts(serverPort(c));
  return sameSite(accessRequest(c), hosts, hosts.map((h) => `http://${h}`));
});
