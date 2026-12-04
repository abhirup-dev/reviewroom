// The tracker's schemas: its two files in ~/.reviewroom/ and the API's request bodies. The types they check are the
// shared contract's (src/hub/tracker.shared.ts), which the page imports without zod.
import { z } from 'zod';
import { REPO_SHOWS, type ReviewMode, type TrackerConfig as Config, type TrackerState as State } from '../../../src/hub/tracker.shared.ts';

const RepoShow = z.enum(REPO_SHOWS as ['all', 'my-teams', 'mine']);
/** `owner/name`, as GitHub spells it; `org/team-slug`, the form `team-review-requested:` takes. */
const Pair = z.string().regex(/^[\w.-]+\/[\w.-]+$/);

// hand-edited: a field of the wrong type falls back to its default; unknown keys survive a rewrite
export const TrackerConfig = z.looseObject({
  host: z.string().default('github.com').catch('github.com'),
  teams: z.array(Pair).default([]).catch([]),
  repos: z.array(z.object({ repo: Pair, show: RepoShow.default('all').catch('all') })).default([]).catch([]),
}) satisfies z.ZodType<Config>;
export const emptyConfig = (): Config => TrackerConfig.parse({});

export const TrackerState = z.object({
  hidden: z.array(z.string()).default([]),
}) satisfies z.ZodType<State>;

// ------------------------------------------------------------ request bodies
export const ConfigBody = z.object({
  patch: z.object({ host: z.string(), teams: z.array(Pair), repos: z.array(z.object({ repo: Pair, show: RepoShow })) }).partial(),
  version: z.number().nullable(),
});
export const PrUrl = z.object({ url: z.string().url().regex(/^https:\/\/[^/]+\/[\w.-]+\/[\w.-]+\/pull\/\d+$/) });
export const PrUrls = z.object({ urls: z.array(z.string().url()).min(1).max(500) });
export const HideBody = PrUrls.extend({ hidden: z.boolean().default(true) });
export const StartReview = z.object({ url: z.string().url(), mode: z.enum(['walkthrough', 'setup'] satisfies ReviewMode[]).default('walkthrough') });
