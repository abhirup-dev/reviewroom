// publish-slides: ship walkthrough.json with the PR, as a comment `reviewroom pr` picks up.
import { type Global, fail } from '../lib/args.ts';
import { readConfig } from '../lib/config.ts';
import { connectReviewGitHub, upsertComment } from '../lib/github.ts';
import { parseReviewId } from '../lib/review-id.ts';
import { remoteHost } from '../lib/git.ts';
import { report } from '../lib/links.ts';
import { BLOCK_MARK, encodeBlock, type Walkthrough } from '../../src/slides/model.shared.ts';
import { runCheck, schemaReport } from './check.ts';

const COMMENT_LIMIT = 65_536; // GitHub's maximum comment body

/** The comment body: the block plus a line for people reading the PR on GitHub. */
export function publishBody(w: Walkthrough, pr?: number) {
  const body = `${encodeBlock(w)}\n_A walkthrough of this PR: \`reviewroom pr ${pr ?? '<number>'}\` plays it in reviewroom._\n`;
  if (body.length > COMMENT_LIMIT) fail(`the walkthrough is ${body.length} characters as a comment; GitHub takes at most ${COMMENT_LIMIT}. Shorten the prose (leads and step text).`);
  return body;
}

type WalkthroughOpts = Global & { dryRun?: boolean; allowStale?: boolean };

export async function cmdPublishSlides(repo: string | null, dir: string, o: WalkthroughOpts) {
  const c = await runCheck(repo, dir, { store: !o.dryRun, notes: false });
  if ('issues' in c) fail(schemaReport(c.issues));
  if (c.bad.length && !o.allowStale) fail(`${c.bad.length} link(s) need attention (fix them, or publish anyway with --allow-stale):\n${report(c.bad)}`);
  const cfg = readConfig(dir);
  const t = cfg.id ? parseReviewId(cfg.id) : null;
  const body = publishBody(c.tour!, t?.number);
  if (o.dryRun) {
    console.log(body);
    return;
  }
  if (!t) fail('this review is not about a GitHub PR (start it with `reviewroom pr <number>`)');
  const host = cfg.github?.host ?? (repo && remoteHost(repo, cfg.remote ?? 'origin')) ?? 'github.com';
  const session = await connectReviewGitHub(dir, host, t.owner);
  console.log(await upsertComment(session, t, BLOCK_MARK, body));
}
