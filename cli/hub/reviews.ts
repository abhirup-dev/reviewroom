// The hub starts reviews: reviews on disk (running or not), Add a PR by URL, Play. Who writes a review is chosen per
// review: Play is the built-in assistant (it turns it on for that review and generates); the page's "Use my own agent"
// hands the reviewer a prompt for an external agent instead, and the hub starts nothing for it.
//   reviews on disk   every review folder (allReviewFolders) with a config.json, read on each poll (no timer)
//   Add a PR          clone (or fetch) the repository (cli/lib/repos.ts), then `reviewroom pr <owner/repo#n> --no-agent --no-serve`
//   Play              `assistant: true` in the review's config.json, `start` in the background on the existing
//                     folder (startDetached), then POST api/generate on its own loopback URL (the proxy refuses it by design)
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { promisify } from 'node:util';
import { readConfig } from '../lib/config.ts';
import { reviewStore } from '../lib/review-store.ts';
import { reviewSummary, type ReviewSummary } from '../lib/review-summary.ts';
import { allReviewFolders, formatReviewId, parseReviewId, reviewFolder, type ReviewId } from '../lib/review-id.ts';
import { ensureClone, removeWorktree, serialized, why, worktreePath } from '../lib/repos.ts';
import { routeId, runningServer, startDetached, type ServerRecord } from '../lib/registry.ts';

const run = promisify(execFile);

/** A review's summary; undefined if its folder can't be read. */
export function summaryOf(dir: string): ReviewSummary | undefined {
  try {
    return reviewSummary(dir);
  } catch {
    return undefined;
  }
}

export type DiskReview = { dir: string; routeId: string; reviewId?: string; repo: string; title: string | null; branch: string | null; summary: ReviewSummary };

/** Every review folder with a config.json (a broken one is skipped: the hub lists, it doesn't repair). */
export function diskReviews(): DiskReview[] {
  return allReviewFolders().flatMap((dir) => {
    if (!reviewStore(dir).config.exists()) return [];
    try {
      const c = readConfig(dir);
      const pr = c.id ? parseReviewId(c.id) : null; // a PR reads its worktree (repos.ts); a local review its checkout
      return [{ dir, routeId: routeId(dir), reviewId: c.id, repo: pr ? worktreePath(pr.owner, pr.repo, pr.number) : (c.repoPath ?? ''), title: c.title ?? null, branch: c.headLabel ?? c.head ?? null, summary: reviewSummary(dir) }];
    } catch {
      return [];
    }
  });
}

// ------------------------------------------------------------ Add a PR
/** Clones (or fetches) the PR's repository (cli/lib/repos.ts) and sets its review up without a server or an agent. Returns the hub route ID.
 *  `host`: the GitHub the tracker is configured for (tracker.json), the only one a URL may name. */
export async function addPr(url: string, entry = process.argv[1], host = 'github.com'): Promise<{ ok: true; routeId: string; dir: string; running: boolean } | { ok: false; error: string }> {
  const raw = url.trim();
  const page = URL.parse(raw);
  let pr: ReviewId;
  try {
    if (page?.origin !== `https://${host}` || page.username || page.password) throw new Error('not a GitHub URL');
    pr = parseReviewId(raw);
  } catch {
    return { ok: false, error: `That is not a GitHub pull request URL (https://${host}/<owner>/<repo>/pull/<number>).` };
  }
  try {
    await ensureClone(host, pr.owner, pr.repo); // pr then fetches the PR's head and base
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
  try {
    // the Review ID names the folder: a re-add waits for a Play or close of it, and they for it
    const id = formatReviewId(pr);
    const dir = reviewFolder(pr);
    const running = await serialized(dir, async () => {
      await run(process.execPath, [entry, 'pr', id, '--no-agent', '--no-serve', '--no-open'], { maxBuffer: 1 << 24 });
      return !!(await runningServer(dir));
    });
    return { ok: true, routeId: routeId(dir), dir, running };
  } catch (e) {
    return { ok: false, error: `Could not set up the review: ${why(e) || 'reviewroom pr failed'}` };
  }
}

// ------------------------------------------------------------ Play
export type GenerateResult = { ok: true; started: boolean } | { ok: false; code: string | null; error: string };
export type PlayResult = { ok: true; url: string; pid: number; started: boolean; generate: GenerateResult | null } | { ok: false; error: string };

/** api/generate on the review's own loopback URL: `starting` (the server is still recovering) is retried a few times. */
export async function generate(rec: Pick<ServerRecord, 'url'>, timeoutMs = 5000): Promise<GenerateResult | null> {
  // each request, body included, is bounded: Play holds the review's lock, and a close or re-add waits behind it
  const call = (p: string, init: RequestInit = {}) => fetch(rec.url + p, { ...init, signal: AbortSignal.timeout(timeoutMs) })
    // a body that isn't JSON (a plain-text error) reads as {}; one that never ends is a timeout
    .then(async (r) => ({ r, body: (await r.json().catch((e: Error) => { if (e.name !== 'SyntaxError') throw e; return {}; })) as { generate?: boolean; started?: boolean; code?: string; error?: string } }));
  const meta = await call('api/meta').then(({ body }) => body, (e: Error) => e);
  if (meta instanceof Error) return { ok: false, code: null, error: `The review did not answer: ${meta.message}` };
  if (!meta.generate) return { ok: false, code: 'assistant_off', error: 'The review did not turn the built-in assistant on, so nothing was generated.' };
  for (let i = 0; ; i++) {
    const res = await call('api/generate', { method: 'POST' }).catch((e: Error) => e);
    if (res instanceof Error) return { ok: false, code: null, error: `The review did not answer: ${res.message}` };
    const { r, body } = res;
    if (r.ok) return { ok: true, started: !!body.started };
    if (body.code === 'starting' && i < 20) {
      await new Promise((res) => setTimeout(res, 250));
      continue;
    }
    return { ok: false, code: body.code ?? null, error: body.error ?? `Generate failed (HTTP ${r.status}).` };
  }
}

/** Stop the built-in assistant's running turn in a running review: its own loopback api/assistant (the hub proxy refuses
 *  the assistant by design), the turn named by activeStreamId. The review keeps running and keeps what it wrote. */
export async function stopGeneration(route: string, timeoutMs = 5000): Promise<{ ok: true } | { ok: false; error: string }> {
  const review = diskReviews().find((r) => r.routeId === route);
  const rec = review && (await runningServer(review.dir));
  if (!rec) return { ok: false, error: 'The review is not running.' };
  try {
    const signal = AbortSignal.timeout(timeoutMs);
    const now = (await (await fetch(rec.url + 'api/assistant', { signal })).json()) as { activeStreamId?: string | null };
    if (!now.activeStreamId) return { ok: false, error: 'The assistant is not writing anything now.' };
    const r = await fetch(rec.url + 'api/assistant/stop', { method: 'POST', signal, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ streamId: now.activeStreamId }) });
    return r.ok ? { ok: true } : { ok: false, error: `The review answered ${r.status}.` };
  } catch (e) {
    return { ok: false, error: `The review did not answer: ${(e as Error).message}` };
  }
}

/** Play, the built-in path: a running review just opens. A stopped one is marked as the built-in assistant's
 *  (`assistant: true` in its config.json), started, and asked for both documents unless they are validated already.
 *  ("Use my own agent" is the client's: a prompt to paste, and nothing started here.) */
export async function play(route: string, entry = process.argv[1]): Promise<PlayResult> {
  const found = diskReviews().find((r) => r.routeId === route);
  if (!found) return { ok: false, error: 'No such review on this machine.' };
  // one at a time with other Plays, closes and re-adds of it: only the Play that starts the server asks it to generate,
  // and a later one finds that server and just opens it
  return serialized(found.dir, async (): Promise<PlayResult> => {
    const review = diskReviews().find((r) => r.routeId === route); // as it is now, after whatever held the lock before
    if (!review) return { ok: false, error: 'No such review on this machine.' };
    const rec = await runningServer(review.dir);
    if (rec) return { ok: true, url: rec.url, pid: rec.pid, started: false, generate: null };
    if (!review.repo || !fs.existsSync(review.repo)) return { ok: false, error: `The review's repository is gone: ${review.repo || 'not recorded'}` };
    reviewStore(review.dir).config.update((c) => ({ ...c, assistant: true }));
    try {
      const { server, started } = await startDetached(review.repo, review.dir, ['--no-open'], entry);
      const gen = started && review.summary.generation !== 'ready' ? await generate(server) : null;
      return { ok: true, url: server.url, pid: server.pid, started, generate: gen };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  });
}

/** Remove a stopped review: its folder and its PR's worktree are deleted (the page asked first if it held work). The
 *  repository's clone stays: other reviews may use it. A running one is refused: Close it first. */
export async function remove(route: string, confirmed: boolean): Promise<{ ok: true } | { ok: false; error: string; status: 404 | 409 }> {
  const found = diskReviews().find((r) => r.routeId === route); // the folder comes from disk, never from the request
  if (!found) return { ok: false, error: 'No such review on this machine.', status: 404 };
  // one at a time with Plays, closes and re-adds of it: a Play waiting behind this finds nothing to start
  return serialized(found.dir, async () => {
    if (await runningServer(found.dir)) return { ok: false, error: 'It is running: Close it first.', status: 409 };
    const current = diskReviews().find((r) => r.routeId === route);
    if (!current) return { ok: false, error: 'No such review on this machine.', status: 404 };
    if (current.summary.hasWork && !confirmed) return { ok: false, error: 'This review has saved work. Choose Remove again to confirm.', status: 409 };
    fs.rmSync(found.dir, { recursive: true, force: true });
    const pr = current.reviewId ? parseReviewId(current.reviewId) : null;
    if (pr) await removeWorktree(pr.owner, pr.repo, pr.number).catch(() => undefined); // the clone stays
    return { ok: true };
  });
}
