import fs from 'node:fs';
import { reviewStore } from './review-store.ts';
import { fetchWorker, type ReviewEndpoint } from './review-transport.ts';

// A running server holds state.lock with its endpoint; a CLI holds it for one read-modify-write
// with a null port and no socket. CLI writes go to the server while it holds the lock.
const lockPath = (dir: string) => reviewStore(dir).lockFile;
export const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
};
/** Does this endpoint answer as that reviewroom process? null = no answer in time (git calls are synchronous). */
export async function answers({ pid, ...endpoint }: LockHolder, timeout = 800): Promise<boolean | null> {
  try {
    const r = await fetchWorker(endpoint, '/favicon.ico', { signal: AbortSignal.timeout(timeout) });
    return r.headers.get('x-reviewroom-pid') === String(pid);
  } catch (e) {
    return (e as Error).name === 'TimeoutError' ? null : false;
  }
}
/** Take state.lock. Returns null once it is ours, or the live server holding it. */
export type LockHolder = ReviewEndpoint & { pid: number };
export async function takeLock(dir: string, endpoint: ReviewEndpoint = { port: null }): Promise<LockHolder | null> {
  fs.mkdirSync(dir, { recursive: true });
  for (let i = 0; ; i++) {
    try {
      fs.writeFileSync(lockPath(dir), JSON.stringify({ pid: process.pid, ...endpoint }), { flag: 'wx' });
      return null;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    }
    let h: LockHolder | null = null, raw = '';
    try {
      h = JSON.parse((raw = fs.readFileSync(lockPath(dir), 'utf8')));
    } catch {}
    if (h?.pid === process.pid) return null;
    let busy = !h || alive(h.pid);
    if (h && busy && (h.port || h.socket)) {
      const up = await answers(h);
      if (up) return h;
      busy = up === null; // a busy server is not a dead one
    }
    if ((busy && i < 60) || !clearStale(dir, raw)) await new Promise((r) => setTimeout(r, 50));
  }
}
/** Delete a stale lock (holder died, or a server that no longer answers), if it still is the one we saw. One taker
 *  at a time: two CLIs that both saw it dead would otherwise both delete, the later one deleting the earlier one's new lock. */
function clearStale(dir: string, raw: string) {
  const claim = lockPath(dir) + '.takeover';
  try {
    fs.writeFileSync(claim, String(process.pid), { flag: 'wx' });
  } catch {
    // a taker that died mid-takeover
    if (Date.now() - (fs.statSync(claim, { throwIfNoEntry: false })?.mtimeMs ?? Date.now()) > 5000) fs.rmSync(claim, { force: true });
    return false;
  }
  try {
    if (fs.readFileSync(lockPath(dir), 'utf8') === raw) fs.rmSync(lockPath(dir));
  } catch {
  } finally {
    fs.rmSync(claim, { force: true });
  }
  return true;
}
export function releaseLock(dir: string) {
  try {
    if (JSON.parse(fs.readFileSync(lockPath(dir), 'utf8')).pid === process.pid) fs.unlinkSync(lockPath(dir));
  } catch {}
}
