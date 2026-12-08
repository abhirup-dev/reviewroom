// Where threads open: the presentation's Threads window (the desktop's, threads/window.desktop.ts) when it has one;
// without it (the phone, a turned phone) a thread opens in the popup.
import type { ReviewApp } from '../app';

export type SendQueue = 'agent' | 'github';
export type ThreadsTab = 'round' | 'open' | 'resolved' | SendQueue;
export const isSendQueue = (tab: ThreadsTab): tab is SendQueue => tab === 'agent' || tab === 'github';
export interface ThreadsHost {
  /** Open a thread, optionally with the list scoped to its file. */
  open(id: string, o?: { focusComposer?: boolean; file?: string }): void;
  /** The list, on a tab (default: this round's while it has threads, else Open). */
  list(tab?: ThreadsTab): void;
}

const hosts = new WeakMap<ReviewApp, ThreadsHost>();
/** Compose once during boot. */
export const provideThreadsHost = (app: ReviewApp, host: ThreadsHost) => void hosts.set(app, host);
export const threadsHost = (app: ReviewApp): ThreadsHost | undefined => hosts.get(app);
