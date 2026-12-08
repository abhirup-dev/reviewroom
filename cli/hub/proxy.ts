import { Hono } from 'hono';
import { basePath } from 'hono/route';
import type { Hub } from './hub.ts';
import { VIA_HUB } from '../lib/assistant.ts';
import { reviewPath } from '../lib/registry.ts';
import { fetchWorker, workerHost } from '../lib/review-transport.ts';
import { directHubRequest } from './access.ts';

export function reviewRoutes(review: Hub['review']) {
  const route = '/r/:routeId{[0-9a-f]{12}}';
  const proxy = new Hono().all('/*', async (c) => {
    const u = new URL(c.req.url);
    const prefix = basePath(c);
    if (!u.pathname.startsWith(prefix + '/')) return c.notFound();
    const s = await review(c.req.param('routeId')!);
    if (!s) return c.json({ error: 'no running review with that route ID' }, 404);
    const up = workerHost(s);
    const headers = new Headers(c.req.raw.headers);
    headers.set('host', up);
    headers.delete(VIA_HUB);
    if (!s.socket || !directHubRequest(c)) headers.set(VIA_HUB, '1');
    if (!headers.has('accept-encoding')) headers.set('accept-encoding', 'identity'); // else fetch adds its own, and the body is passed on as encoded
    if (headers.has('origin')) headers.set('origin', `http://${up}`);
    try {
      const res = await fetchWorker(s, u.pathname.slice(prefix.length) + u.search, { method: c.req.method, headers, body: c.req.raw.body, signal: c.req.raw.signal, decompress: false });
      // The endpoint may have been taken over since the last poll.
      if (res.headers.get('x-reviewroom-pid') !== String(s.pid)) return (void res.body?.cancel(), c.json({ error: 'the review server is gone' }, 502));
      // as the review sent it: its cache, pid and build headers, and its encoding (the browser's Accept-Encoding went
      // through, so the client build arrives as the review's Brotli files; the hub's compress() skips encoded bodies)
      return new Response(res.body, res);
    } catch (e) {
      return c.json({ error: `the review server did not answer: ${(e as Error).message}` }, 502);
    }
  });
  return new Hono()
    .all(route, (c) => c.redirect(reviewPath(c.req.param('routeId')) + new URL(c.req.url).search))
    .route(route, proxy);
}
