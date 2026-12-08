// The tracker's API on the hub server (behind hubAccess, like the rest). Writes need their x-reviewroom-action header.
//   GET  /api/tracker               TrackerSnapshot; ?refresh=1 forces a fetch (at most every 10 s)
//   PUT  /api/tracker/config        { patch, version }: tracker.json; 409 when it changed since `version` (tracker-config)
//   GET  /api/tracker/repos         RepoList: Track repos' list of the viewer's repositories
//   GET  /api/tracker/repo          ?name=: Track repos' check that owner/repo (or its URL) exists, as GitHub spells it
//   POST /api/tracker/review        { url, mode }: start a review job (tracker-review)
//   POST /api/tracker/review/stop   { url }: stop that job's generation; the review keeps running (tracker-stop)
//   GET  /api/tracker/pr            ?url=: the drawer's detail of one PR (its description)
//   POST /api/tracker/clone         { repo, action: clone | reclone | delete }: a tracked repository's clone (tracker-clone)
//   GET  /api/tracker/clone/size    ?repo=: its size on disk in bytes, for Untrack's question
//   PUT  /api/tracker/repos-dir     { dir }: where clones live ('' for the default); 422 with why not (repos-dir)
import type { Context, Hono } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { z } from 'zod';
import { HUB_ACTIONS } from '../../../src/hub/model.shared.ts';
import { errorText } from '../../../src/kernel/errors.shared.ts';
import { ReviewroomError } from '../../../src/kernel/state/ops.shared.ts';
import type { ReviewMode } from '../../../src/hub/tracker.shared.ts';
import { jsonBody, requireAction } from '../../lib/server.ts';
import { ConfigConflict, Pair, RepoShow } from './files.ts';
import type { Tracker } from './tracker.ts';

// the request bodies, and Track repos' typed name
const ConfigBody = z.object({
  patch: z.object({ host: z.string(), teams: z.array(Pair), repos: z.array(z.object({ repo: Pair, show: RepoShow })) }).partial(),
  version: z.number().nullable(),
});
/** `owner/repo`, or a URL of it or anything under it (`https://github.com/owner/repo/pulls`); null when it is neither. */
function repoName(text: string): { owner: string; name: string } | null {
  const m = /^(?:https?:\/\/[^/]+\/)?([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:[/?#].*)?$/.exec(text.trim());
  return m ? { owner: m[1], name: m[2] } : null;
}
const prUrl = z.string().url().regex(/^https:\/\/[^/]+\/[\w.-]+\/[\w.-]+\/pull\/\d+$/);
const PrUrl = z.object({ url: prUrl });
const CloneBody = z.object({ repo: Pair, action: z.enum(['clone', 'reclone', 'delete']) });
const ReposDir = z.object({ dir: z.string() });
const StartReview = z.object({ url: prUrl, mode: z.enum(['walkthrough', 'setup'] satisfies ReviewMode[]).default('walkthrough') });

/** A read from GitHub: its answer, or its failure as a 502 (a ReviewroomError's own status). */
async function fromGitHub(c: Context, read: () => Promise<object>) {
  try {
    return c.json(await read());
  } catch (e) {
    return c.json({ error: errorText(e) }, e instanceof ReviewroomError ? (e.status as ContentfulStatusCode) : 502);
  }
}

export function trackerRoutes(app: Hono, tracker: Tracker) {
  app.get('/api/tracker', async (c) => c.json(await tracker.snapshot({ force: c.req.query('refresh') === '1' })));

  app.put('/api/tracker/config', requireAction(HUB_ACTIONS.config), jsonBody(ConfigBody), async (c) => {
    const { patch, version } = c.req.valid('json');
    try {
      const read = await tracker.setConfig(patch, version);
      return c.json({ config: read.config, configVersion: read.version });
    } catch (e) {
      if (e instanceof ConfigConflict) return c.json({ error: e.message }, 409);
      throw e;
    }
  });

  app.put('/api/tracker/github-default', requireAction(HUB_ACTIONS.config), jsonBody(z.object({
    owner: z.string().regex(/^[\w.-]+$/).nullable(),
    account: z.string().regex(/^[\w.-]+$/).nullable(),
  })), (c) => fromGitHub(c, async () => {
    const { owner, account } = c.req.valid('json');
    await tracker.setGitHubDefault(owner, account);
    return { ok: true };
  }));

  app.get('/api/tracker/repos', async (c) => c.json(await tracker.repos()));

  app.get('/api/tracker/repo', async (c) => {
    const typed = c.req.query('name') ?? '';
    const r = repoName(typed);
    if (!r) return c.json({ error: `"${typed}" is not a repository: type owner/repo, or paste its GitHub URL.` }, 400);
    return fromGitHub(c, async () => ({ repo: await tracker.repo(r.owner, r.name) }));
  });

  app.post('/api/tracker/review', requireAction(HUB_ACTIONS.review), jsonBody(StartReview), (c) => {
    const { url, mode } = c.req.valid('json');
    return c.json(tracker.startReview(url, mode), 202);
  });

  app.post('/api/tracker/review/stop', requireAction(HUB_ACTIONS.stop), jsonBody(PrUrl), async (c) => {
    const r = await tracker.stopReview(c.req.valid('json').url);
    return r.ok ? c.json({ ok: true }) : c.json({ error: r.error }, 409);
  });

  app.post('/api/tracker/clone', requireAction(HUB_ACTIONS.clone), jsonBody(CloneBody), async (c) => {
    const { repo, action } = c.req.valid('json');
    const r = await tracker.cloneAction(repo, action);
    return r.ok ? c.json({ ok: true }, action === 'delete' ? 200 : 202) : c.json({ error: r.error }, 409);
  });

  app.get('/api/tracker/clone/size', async (c) => {
    const repo = Pair.safeParse(c.req.query('repo'));
    return repo.success ? c.json({ bytes: await tracker.cloneSize(repo.data) }) : c.json({ error: 'expected ?repo=owner/name' }, 400);
  });

  app.put('/api/tracker/repos-dir', requireAction(HUB_ACTIONS.reposDir), jsonBody(ReposDir), (c) => {
    const problem = tracker.setReposDir(c.req.valid('json').dir);
    return problem ? c.json({ error: problem }, 422) : c.json({ ok: true });
  });

  app.get('/api/tracker/pr', async (c) => {
    const parsed = PrUrl.safeParse({ url: c.req.query('url') });
    if (!parsed.success) return c.json({ error: 'expected ?url=<pull request url>' }, 400);
    return fromGitHub(c, () => tracker.prDetail(parsed.data.url));
  });
}
