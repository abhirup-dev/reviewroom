// Where threads open: the presentation's Threads window (the desktop's, threads/window.desktop.ts) when it has one;
// without it a thread opens in the popup and the list is the Threads panel (the phone, a turned phone).
import type { ReviewApp } from '../app';

export type ThreadsTab = 'round' | 'open' | 'resolved';
export interface ThreadsHost {
  /** One thread, on its own; `focusComposer` puts the caret in its reply box. */
  open(id: string, o?: { focusComposer?: boolean }): void;
  /** The list, on a tab (default: this round's while it has threads, else Open). */
  list(tab?: ThreadsTab): void;
}

const hosts = new WeakMap<ReviewApp, ThreadsHost>();
/** Compose once during boot. */
export const provideThreadsHost = (app: ReviewApp, host: ThreadsHost) => void hosts.set(app, host);
export const threadsHost = (app: ReviewApp): ThreadsHost | undefined => hosts.get(app);
