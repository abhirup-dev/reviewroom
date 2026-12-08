import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export type ReviewEndpoint = { port: number | null; socket?: string };

// Keep paths short for sockaddr_un on macOS, even for reviews with long directory names.
const socketDir = () => `/tmp/reviewroom-${process.getuid?.()}`;
export function isReviewSocket(socket: unknown, pid: number): socket is string {
  return typeof socket === 'string' && path.dirname(socket) === socketDir() &&
    new RegExp(`^${pid}-[a-f0-9]{12}\\.sock$`).test(path.basename(socket));
}
export const socketHost = 'localhost';

export function prepareReviewSocket() {
  const dir = socketDir();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stat = fs.lstatSync(dir);
  if (!stat.isDirectory() || stat.uid !== process.getuid?.() || (stat.mode & 0o077) !== 0) {
    throw new Error(`reviewroom needs a private socket directory at ${dir}`);
  }
  return path.join(dir, `${process.pid}-${randomBytes(6).toString('hex')}.sock`);
}

export const workerHost = (worker: ReviewEndpoint) => worker.socket ? socketHost : `127.0.0.1:${worker.port}`;

/** The CLI and hub use the same worker transport; browser URLs are independent of it. */
export function fetchWorker(worker: ReviewEndpoint, pathname: string, init: BunFetchRequestInit = {}) {
  return fetch(`http://${workerHost(worker)}${pathname}`, { ...init, redirect: 'manual', ...(worker.socket && { unix: worker.socket }) });
}
