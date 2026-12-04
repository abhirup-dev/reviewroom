// Test fixtures for the tracker's data, shared by the page's tests and the CLI's (cli/hub/tracker/*.test.ts).
import type { TrackedPr } from './tracker.shared';

/** The tests' clock: 2026-12-05, noon UTC. */
export const NOW = Date.parse('2026-12-05T12:00:00Z');
export const DAY = 86_400_000;
export const ago = (days: number) => new Date(NOW - days * DAY).toISOString();

/** Open PR #n in acme/api, opened a day ago and updated today (a higher n later), asking nobody, CI green. */
export const trackedPr = (n: number, over: Partial<TrackedPr> = {}): TrackedPr => ({
  url: `https://github.com/acme/api/pull/${n}`,
  repo: 'acme/api',
  number: n,
  title: `PR ${n}`,
  author: { login: 'ana', avatarUrl: null },
  isDraft: false,
  createdAt: ago(1),
  updatedAt: ago(0.5 - n / 1000),
  baseRef: 'main',
  headRef: `b${n}`,
  headOid: `head${n}`,
  additions: 1,
  deletions: 1,
  changedFiles: 1,
  reviewDecision: null,
  approvals: 0,
  reviews: 0,
  checks: { state: 'success', passed: 1, failed: 0, pending: 0 },
  requested: { users: [], teams: [] },
  myReviewOid: null,
  ...over,
});
