// The tracker's API on the hub server (behind hubAccess, like the rest). Writes need their x-reviewroom-action header.
//   GET  /api/tracker               TrackerSnapshot (+ configVersion); ?refresh=1 forces a fetch (at most every 10 s)
//   PUT  /api/tracker/config        { patch, version }: tracker.json; 409 when it changed since `version` (tracker-config)
//   POST /api/tracker/hide          { urls, hidden? }: hide (or with hidden: false, show again) (tracker-hide)
//   GET  /api/tracker/repos         ?org=&q=: Browse & track
//   POST /api/tracker/review        { url, mode }: start a review job (tracker-review)
//   POST /api/tracker/review/stop   { url }: stop that job's generation; the review keeps running (tracker-stop)
//   GET  /api/tracker/pr            ?url=: the drawer's detail of one PR (its description)
import type { Context, Hono } from 'hono';
import type { z } from 'zod';
import { TRACKER_ACTIONS } from '../../../src/hub/tracker.shared.ts';
import { ConfigConflict } from './files.ts';
import { ConfigBody, HideBody, PrUrl, StartReview } from './schema.ts';
import type { Tracker } from './tracker.ts';

export function trackerRoutes(app: Hono, tracker: Tracker) {
  const refused = (c: Context) => c.json({ error: 'missing action confirmation header' }, 403);
  const body = async <T>(c: Context, schema: z.ZodType<T>) => {
    const parsed = schema.safeParse(await c.req.json().catch(() => null));
    return parsed.success ? parsed.data : null;
  };
  const action = (c: Context, name: string) => c.req.header('x-reviewroom-action') === name;

  app.get('/api/tracker', (c) => c.json({ ...tracker.snapshot({ force: c.req.query('refresh') === '1' }), configVersion: tracker.configVersion() }, 200, { 'cache-control': 'no-store' }));

  app.put('/api/tracker/config', async (c) => {
    if (!action(c, TRACKER_ACTIONS.config)) return refused(c);
    const b = await body(c, ConfigBody);
    if (!b) return c.json({ error: 'expected { patch, version }' }, 400);
    try {
      const read = await tracker.setConfig(b.patch, b.version);
      return c.json({ config: read.config, configVersion: read.version });
    } catch (e) {
      if (e instanceof ConfigConflict) return c.json({ error: e.message }, 409);
      throw e;
    }
  });

  app.post('/api/tracker/hide', async (c) => {
    if (!action(c, TRACKER_ACTIONS.hide)) return refused(c);
    const b = await body(c, HideBody);
    if (!b) return c.json({ error: 'expected { urls, hidden? }' }, 400);
    tracker.setHidden(b.urls, b.hidden);
    return c.json({ ok: true });
  });

  app.get('/api/tracker/repos', async (c) => {
    const org = c.req.query('org') ?? '';
    if (!/^[\w.-]+$/.test(org)) return c.json({ error: 'expected ?org=<login>' }, 400);
    try {
      return c.json({ repos: await tracker.repos(org, c.req.query('q') ?? '') });
    } catch (e) {
      return c.json({ error: (e as Error).message }, 502);
    }
  });

  app.post('/api/tracker/review', async (c) => {
    if (!action(c, TRACKER_ACTIONS.review)) return refused(c);
    const b = await body(c, StartReview);
    if (!b) return c.json({ error: 'expected { url, mode }' }, 400);
    return c.json(tracker.startReview(b.url, b.mode), 202);
  });

  app.post('/api/tracker/review/stop', async (c) => {
    if (!action(c, TRACKER_ACTIONS.stop)) return refused(c);
    const b = await body(c, PrUrl);
    if (!b) return c.json({ error: 'expected { url }' }, 400);
    const r = await tracker.stopReview(b.url);
    return r.ok ? c.json({ ok: true }) : c.json({ error: r.error }, 409);
  });

  app.get('/api/tracker/pr', async (c) => {
    const parsed = PrUrl.safeParse({ url: c.req.query('url') });
    if (!parsed.success) return c.json({ error: 'expected ?url=<pull request url>' }, 400);
    try {
      return c.json(await tracker.prDetail(parsed.data.url));
    } catch (e) {
      return c.json({ error: (e as Error).message }, 502);
    }
  });
}
