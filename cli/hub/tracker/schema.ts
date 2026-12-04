// The tracker's schemas: tracker.json and the API's request bodies. The types they check are the
// shared contract's (src/hub/tracker.shared.ts), which the page imports without zod.
import { z } from 'zod';
import { REPO_SHOWS, type ReviewMode, type TrackerConfig as Config } from '../../../src/hub/tracker.shared.ts';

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

// ------------------------------------------------------------ request bodies
export const ConfigBody = z.object({
  patch: z.object({ host: z.string(), teams: z.array(Pair), repos: z.array(z.object({ repo: Pair, show: RepoShow })) }).partial(),
  version: z.number().nullable(),
});
/** `owner/repo`, or a URL of it or anything under it (`https://github.com/owner/repo/pulls`); null when it is neither. */
export function repoName(text: string): { owner: string; name: string } | null {
  const m = /^(?:https?:\/\/[^/]+\/)?([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:[/?#].*)?$/.exec(text.trim());
  return m ? { owner: m[1], name: m[2] } : null;
}
export const PrUrl = z.object({ url: z.string().url().regex(/^https:\/\/[^/]+\/[\w.-]+\/[\w.-]+\/pull\/\d+$/) });
export const StartReview = z.object({ url: z.string().url(), mode: z.enum(['walkthrough', 'setup'] satisfies ReviewMode[]).default('walkthrough') });
