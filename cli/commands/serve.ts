import fs from 'node:fs';
import path from 'node:path';
import { type Global, fail } from '../lib/args.ts';
import { loadConfig, needCheckout, readConfig, shellArg } from '../lib/config.ts';
import { readState, commitOps } from '../lib/state.ts';
import { randomUUID } from 'node:crypto';
import { clarificationPrompt } from '../lib/clarifications.ts';
import { reapAssistantGroup } from '../lib/assistant-process.ts';
import { stopAssistantWork } from '../lib/progress.ts';
import { takeLock, releaseLock } from '../lib/lock.ts';
import { OpError, undelivered } from '../../src/kernel/state/ops.shared.ts';
import { startServer, listen, openBrowser } from '../lib/server.ts';
import { DIST, PKG, hubLog } from '../lib/paths.ts';
import { ensureHub, type ServerRecord, liveServer, register, reviewPath, reviewUrl, routeId, runningServer, startDetached, unregister } from '../lib/registry.ts';
import { prepareReviewSocket } from '../lib/review-transport.ts';
import { reviewStore } from '../lib/review-store.ts';
import { agentAncestor } from '../hub/proc.ts';

export { runningServer };

export type StartOpts = Global & { port?: string; open: boolean; browser?: boolean; foreground?: boolean; timeout?: string };

async function reviewHub() {
  const hub = await ensureHub();
  if (!hub) fail(`the hub did not start - see ${hubLog()}`);
  return hub;
}

async function reuseServer(dir: string, live: ServerRecord) {
  if (!live.socket) return live;
  const hub = await reviewHub();
  if (!hub.reviewSockets) fail('the running hub needs an update to serve this review; restart it with the current reviewroom CLI');
  return { ...live, url: reviewUrl(dir, live, hub) };
}

export async function ensureServer(repo: string | null, dir: string, o: StartOpts): Promise<ServerRecord> {
  const live = await runningServer(dir);
  if (live) return reuseServer(dir, live);
  const checkout = needCheckout(repo, dir);
  const args = [];
  if (o.port) args.push('--port', o.port);
  if (!o.open) args.push('--no-open');
  if (o.browser) args.push('--browser');
  return (await startDetached(checkout, dir, args)).server;
}

export async function cmdStart(repo: string | null, dir: string, o: StartOpts) {
  const rec = o.foreground ? await serve(repo, dir, o) : await ensureServer(repo, dir, o);
  if (rec) console.log(rec.url);
}

export async function cmdWait(repo: string | null, dir: string, o: StartOpts) {
  const { id } = readConfig(dir);
  const minutes = o.timeout === undefined ? Infinity : Number(o.timeout);
  if (!(minutes > 0)) fail(`--timeout takes a number of minutes above 0, not \`${o.timeout}\``, 2);
  const deadline = Date.now() + minutes * 60_000;
  const { url } = await ensureServer(repo, dir, o);
  console.error(`reviewroom: waiting for feedback | ${dir} | ${url}`);
  for (;; await Bun.sleep(500)) {
    const state = readState(dir, { repair: false });
    const cfg = readConfig(dir);
    if (cfg.id !== id) fail(`review ID changed in ${dir} while waiting`);
    const clarification = cfg.assistant || state.threads.some((t) => t.clarification?.status === 'working') ? undefined : state.threads.find((t) => t.clarification?.status === 'queued');
    if (clarification) {
      const attempt = randomUUID();
      try {
        await commitOps(dir, [{ op: 'claimClarification', threadId: clarification.id, attempt }]);
      } catch (error) {
        if (error instanceof OpError && error.code === 'conflict') continue;
        throw error;
      }
      const prompt = clarificationPrompt(dir, clarification, attempt);
      try {
        await new Promise<void>((resolve, reject) => process.stdout.write(prompt + '\n', (error) => error ? reject(error) : resolve()));
      } catch (error) {
        await commitOps(dir, [{ op: 'failClarification', threadId: clarification.id, attempt, error: 'The waiting agent did not receive the question.' }]);
        throw error;
      }
      return;
    }
    const [round] = undelivered(state);
    if (!round) {
      // closed on purpose (`stop`, the hub's Close): no round can come; a crashed server leaves no marker, so keep waiting
      if (reviewStore(dir).closed.exists() && !liveServer(dir)) {
        const msg = `REVIEW CLOSED: the review's server was stopped (\`reviewroom stop\` or the hub's Close), so no feedback will come.\nhelp:\n  Tell the reviewer; run \`reviewroom wait ${shellArg(id ?? dir)}\` again only if they ask (it reopens the review)\n`;
        await new Promise<void>((resolve) => process.stdout.write(msg, () => resolve()));
        process.exit(3);
      }
      // the agent's own limit, under its shell's: a definite answer instead of a killed call
      if (Date.now() > deadline) {
        console.log(`no round yet after ${o.timeout} min (no-op): the reviewer is still reviewing\nhelp:\n  Run \`reviewroom wait ${shellArg(id ?? dir)} --timeout ${o.timeout}\` again now, the same way`);
        return;
      }
      continue;
    }
    if (readConfig(dir).id !== id) fail(`review ID changed in ${dir} while waiting`);
    const feedback = reviewStore(dir).round(round.n).feedback, file = feedback.file;
    const md = feedback.read() ?? `(round ${round.n} was ${round.status} but ${file} is missing)`;
    // Record delivery only after stdout flushes. On interruption, a retry can print the round again.
    await new Promise<void>((resolve, reject) => process.stdout.write(md + '\n', (e) => e ? reject(e) : resolve()));
    await commitOps(dir, [{ op: 'markDelivered', round: round.n }]);
    console.error(`reviewroom: round ${round.n} ${round.status === 'approved' ? 'approved' : 'feedback saved'} -> ${file}`);
    return;
  }
}

async function serve(selected: string | null, dir: string, o: StartOpts) {
  const live = await runningServer(dir);
  if (live) return reuseServer(dir, live);
  const repo = needCheckout(selected, dir);
  const cfg = loadConfig(dir, repo);
  if (!fs.existsSync(path.join(DIST, 'reviewroom.js'))) fail(`missing build at ${DIST} - run \`bun run build\` in ${PKG}`);
  const agent = await agentAncestor(process.pid); // before the detached child's parent sees server.json and exits
  const hub = o.port === undefined && process.platform !== 'win32' ? await reviewHub() : null;
  if (hub && !hub.reviewSockets) console.error('reviewroom: the running hub predates shared review ports; using TCP for this review until the hub is restarted');
  const socket = hub?.reviewSockets ? prepareReviewSocket() : undefined;
  let seen = false; // a page (browser or app tab) connected
  const { app, watch, close, ready } = startServer({ repo, dir, cfg, socket: !!socket, onClient: () => (seen = true) });
  const server = socket ? Bun.serve({
    unix: socket,
    fetch(req, upstream) {
      upstream.timeout(req, 0); // SSE can sit idle until the next heartbeat
      return app.fetch(req, upstream);
    },
  }) : listen(app, +(o.port || 4848));
  const port = server.port ?? null;
  const endpoint = { port, ...(socket && { socket }) };
  const url = socket ? new URL(reviewPath(routeId(dir)), hub!.url).href : `http://127.0.0.1:${port}/`;
  const removeSocket = () => { if (socket) fs.rmSync(socket, { force: true }); };
  process.on('exit', removeSocket);
  const holder = await takeLock(dir, endpoint);
  if (holder) {
    await server.stop(true);
    await close();
    return liveServer(dir);
  }
  const store = reviewStore(dir);
  let stopping = false;
  const cleanup = () => {
    unregister(process.pid);
    try {
      if (stopping && store.server.read()?.pid === process.pid) {
        store.closed.write({ at: new Date().toISOString(), pid: process.pid, port });
        store.server.remove();
      }
    } catch {}
    releaseLock(dir);
  };
  process.on('exit', cleanup);
  store.closed.remove(); // open again
  reapAssistantGroup(dir); // under the lock, before allowing the new assistant to start
  stopAssistantWork(dir, 'interrupted');
  ready();
  // the assistant stops its turn, saves its session and ends its processes; a stop that hangs, or a second signal, exits
  // anyway, first reaping the assistant's private process group.
  const shutdown = () => Promise.race([Promise.resolve(close()).catch((e: unknown) => console.error(`reviewroom: assistant cleanup failed: ${(e as Error).message}`)), Bun.sleep(8000)]);
  const exit = () => {
    try {
      reapAssistantGroup(dir);
    } finally {
      process.exit(0);
    }
  };
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => {
    if (stopping) exit();
    stopping = true;
    void shutdown().finally(exit);
  });
  const s = readState(dir);
  watch();
  const rec = { pid: process.pid, ...endpoint, url, startedAt: new Date().toISOString() };
  register({ ...rec, repo, dir, title: cfg.title ?? null, reviewId: cfg.id, head: cfg.headLabel ?? cfg.head, agent, author: cfg.id ? (cfg.author ?? null) : null });
  store.server.write(rec);
  console.error(`reviewroom: ${path.relative(process.cwd(), dir) || '.'} | round ${s.round} | ${url}`);
  if (o.open) {
    // a tab from a previous server reconnects on its own; open one if nobody shows up
    setTimeout(() => !seen && openBrowser(url, !o.browser), 2500);
  }
  return rec;
}
