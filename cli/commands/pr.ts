import { REPORT_FILE, WALKTHROUGH_FILE } from '../../src/kernel/state/files.shared.ts';
// pr: the one-step entry point
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { importToRetry, readProgress, recordArtifact, requestGeneration, resetGeneration, staleArtifacts } from '../lib/progress.ts';
import { printSummary, summary } from './status.ts';
import { ARTIFACTS, pendingArtifact } from '../../src/kernel/state/progress.shared.ts';
import { WAIT_HOW, fail, hint } from '../lib/args.ts';
import { git, fetchRef, hasRef, defaultBase, isFullSha, remoteDefaultBranch, makeProvider, remoteHost } from '../lib/git.ts';
import { DEFAULT_PROFILE, profileSections, scaffold } from '../lib/scaffold.ts';
import { type ReviewConfig, resolveReview, reviewArgs, loadConfig, readConfig } from '../lib/config.ts';
import { formatReviewId, formatReviewRepository, parseReviewId, type ReviewId } from '../lib/review-id.ts';
import { cloneFix, cloneState, ensureClone, ensureWorktree, reclone } from '../lib/repos.ts';
import { fetchPr } from '../lib/github.ts';
import { reviewStore } from '../lib/review-store.ts';
import { pickBlock } from '../lib/slides-file.ts';
import { parseWalkthrough } from '../../src/slides/model.shared.ts';
import { ensureServer, runningServer, type StartOpts } from './serve.ts';

function prMetadata(repo: string, remote: string, pr: ReviewId) {
  const host = remoteHost(repo, remote);
  if (!host) return null;
  const args = ['pr', 'view', String(pr.number), '--repo', `${host}/${formatReviewRepository(pr)}`, '--json', 'title,author,baseRefName,baseRefOid,headRefName,url'];
  let info;
  try {
    info = JSON.parse(execFileSync('gh', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10_000 }));
  } catch {
    return null;
  }
  if (info?.url && formatReviewId(parseReviewId(info.url)) !== formatReviewId(pr)) fail(`GitHub returned ${info.url} for ${formatReviewId(pr)}`);
  return info;
}

export type PrOpts = StartOpts & { base?: string; head?: string; title?: string; remote?: string; force?: boolean; profile?: string; agent?: boolean; serve?: boolean; assistant?: boolean; reclone?: boolean };
/** `pr <n>`: fetch the PR head and its recorded base, keeping the fetched PR ref for offline use. */
function prNumberConfig(repo: string, o: PrOpts, remote: string, pr: ReviewId, saved: ReturnType<typeof readConfig>): ReviewConfig {
  const n = String(pr.number);
  const info = prMetadata(repo, remote, pr);
  console.error(`reviewroom: fetching PR #${n}${info ? ` "${info.title}"` : ''} from ${remote}...`);
  const head = `refs/reviewroom/pr/${Buffer.from(formatReviewId(pr)).toString('base64url')}`;
  const fetched = fetchRef(remote, `+refs/pull/${n}/head:${head}`, repo);
  if (!fetched) {
    if (!hasRef(head, repo)) fail(`could not fetch ${formatReviewId(pr)} from ${remote} and found no cached PR ref`);
    console.error(`reviewroom: fetch failed; using cached ${formatReviewId(pr)} (may be behind the PR)`);
  }
  const baseLabel = (o.base ?? info?.baseRefName ?? saved.baseLabel) || remoteDefaultBranch(repo, remote);
  // GitHub compares against the PR's merge base. After a merge, force-push or branch deletion,
  // today's branch tip may no longer share the history that GitHub used.
  const recordedBase: unknown = info?.baseRefOid ?? saved.base;
  let base: string | undefined;
  if (!o.base && typeof recordedBase === 'string' && isFullSha(recordedBase)) {
    if (!hasRef(recordedBase, repo)) fetchRef(remote, recordedBase, repo);
    if (!hasRef(recordedBase, repo)) fail(`could not fetch PR base commit ${recordedBase} from ${remote} (pass --base <ref>)`);
    base = recordedBase;
  } else {
    if (fetched && !isFullSha(baseLabel)) fetchRef(remote, `+refs/heads/${baseLabel}:refs/remotes/${remote}/${baseLabel}`, repo);
    base = [`${remote}/${baseLabel}`, baseLabel].find((r) => hasRef(r, repo));
    if (!base) fail(`base ref ${baseLabel} not found locally or on ${remote} (pass --base <ref>)`);
  }
  return { base, head, title: o.title ?? info?.title, author: info?.author?.login, baseLabel, headLabel: info?.headRefName || saved.headLabel || `PR #${n}` };
}

/** The PR's repository clone (repos.ts): made on first use, never the reviewer's checkout. `--reclone` replaces it. */
async function cloneFor(pr: ReviewId, selected: string | null, o: PrOpts, arg?: string) {
  // the URL's host, else the selected checkout's
  const host = (arg && URL.parse(arg)?.hostname) || (selected && remoteHost(selected, o.remote ?? 'origin')) || 'github.com';
  const again = !!o.reclone;
  const s = cloneState(pr.owner, pr.repo);
  const name = formatReviewRepository(pr);
  if (s.state === 'broken' && !again) fail(cloneFix(s, name, { clone: '', reclone: 'Run again with --reclone to replace it.' }));
  if (s.state === 'ready' && !again) return;
  console.error(`reviewroom: cloning ${name} into ${s.path} (a full clone, once: later runs fetch)...`);
  let shown = '';
  const onProgress = (p: { phase: string; percent: number }) => {
    const t = `${p.phase} ${Math.floor(p.percent / 25) * 25}%`;
    if (t !== shown) console.error(`reviewroom: ${(shown = t)}`);
  };
  await (again ? reclone : ensureClone)(host, pr.owner, pr.repo, { onProgress }).catch((e: Error) => fail(e.message));
}

/** `pr <branch>`: a local branch, or one fetched from the remote, against --base or the default branch. */
function branchConfig(repo: string, o: PrOpts, branch: string, remote: string): ReviewConfig {
  let head = branch;
  if (!git(['rev-parse', '--verify', '--quiet', branch], repo, { soft: true })) {
    fetchRef(remote, `+refs/heads/${branch}:refs/remotes/${remote}/${branch}`, repo);
    head = `${remote}/${branch}`;
    if (!git(['rev-parse', '--verify', '--quiet', head], repo, { soft: true })) fail(`no branch or PR called "${branch}"`);
  }
  return { base: o.base ?? defaultBase(repo), head: o.head ?? head, title: o.title };
}

/** A PR's own walkthrough (a ```reviewroom-walkthrough block in a comment or the description) when there is no local one. */
async function pullWalkthrough(repo: string, dir: string, cfg: ReviewConfig, force: boolean, head: string) {
  const file = reviewStore(dir).walkthrough;
  const t = cfg.id ? parseReviewId(cfg.id) : null;
  // a local file is kept, unless it is still an earlier import not validated now (a refresh whose fetch failed): retried
  if (!t || (file.exists() && !force && !importToRetry(dir, head))) return;
  const read = file.read;
  const before = read();
  let pick;
  try {
    pick = pickBlock(await fetchPr(repo, t, null, remoteHost(repo, cfg.remote ?? 'origin') ?? 'github.com'));
  } catch (e) {
    return console.error(`reviewroom: could not look for a walkthrough on the PR: ${(e as Error).message}`);
  }
  if (!pick) return;
  const r = parseWalkthrough(pick.text);
  if (!r.ok) return console.error(`reviewroom: the walkthrough in ${pick.from} is invalid, not used:\n  ${r.issues.join('\n  ')}`);
  // an edit saved while GitHub answered wins: recheck right before writing
  if (!force && read() !== before) return console.error(`reviewroom: ${WALKTHROUGH_FILE} changed while fetching the PR's walkthrough; kept yours`);
  file.write(JSON.stringify(r.value, null, 2) + '\n');
  recordArtifact(dir, 'walkthrough', 'validated', { source: 'pr', ...(isFullSha(head) ? { head } : {}) });
  console.error(`reviewroom: walkthrough from ${pick.from}`);
}

/** A fresh or forced review asks its agent for both documents. --no-agent (the hub) sets up only: generation goes idle
 *  until someone asks (api/generate); on a re-add, each document validated or requested for another head goes idle too (on
 *  disk), the others are kept. Going stale never imports the PR's walkthrough over the file: pullWalkthrough decides. */
function settleGeneration(dir: string, o: PrOpts, fresh: boolean, head: string) {
  if (o.agent !== false) {
    if (fresh || o.force) requestGeneration(dir, 'agent', head);
  } else resetGeneration(dir, fresh || o.force ? ARTIFACTS : staleArtifacts(dir, head));
}

export async function cmdPr(selected: string | null, o: PrOpts, arg?: string) {
  const { repo: resolved, dir, cfg: saved, pr, isPath } = resolveReview(selected, o, arg, 'pr');
  if (!resolved) fail('review checkout is unavailable (use --repo <path>)');
  let repo = resolved;
  const live = await runningServer(dir);
  if (live) {
    const args = reviewArgs(repo, dir, saved);
    if (o.force || o.reclone) fail(`review is running; stop it first: reviewroom stop ${args}`);
    printSummary(summary(repo, dir));
    return hint(`Run \`reviewroom wait ${args}\` (${WAIT_HOW}): it exits with the reviewer's next round`, `To pick up new commits: \`reviewroom stop ${args}\`, then \`reviewroom pr ${args}\``);
  }
  if (pr) await cloneFor(pr, selected, o, arg);
  const remote = pr ? 'origin' : (o.remote ?? saved.remote ?? 'origin'); // a clone's origin is the PR's repository
  const found = pr ? prNumberConfig(repo, o, remote, pr, saved) : isPath ? loadConfig(dir, repo, o) : branchConfig(repo, o, arg!, remote);
  // the PR's own worktree, at its head: everything from here on (the diff, the server, the assistant) reads it
  if (pr) repo = await ensureWorktree(pr.owner, pr.repo, pr.number, git(['rev-parse', '--verify', `${found.head}^{commit}`], repo).trim()).catch((e: Error) => fail(e.message));
  const id = pr ? formatReviewId(pr) : undefined;
  // what this run found wins over config.json; what it did not find (undefined) keeps the file's value
  const cfg = { ...saved, ...Object.fromEntries(Object.entries(found).filter(([, v]) => v !== undefined)), repoPath: pr ? undefined : repo, remote: pr ? remote : undefined, target: pr ? undefined : (isPath ? saved.target : arg), id: saved.id ?? id } as ReviewConfig;
  if (o.profile) profileSections(o.profile); // an unknown profile fails before anything is written
  cfg.profile = o.profile ?? cfg.profile ?? DEFAULT_PROFILE;
  if (o.assistant) cfg.assistant = true; // never cleared here: a later plain `pr` (an external agent) leaves it as it was
  // the revisions resolve before anything is written; config.json last: a failed run leaves the previous one (or none:
  // no playable hub row, and a retry finds no half-made review)
  const prov = makeProvider(repo, cfg);
  const files = prov.files(prov.base, prov.head);
  fs.mkdirSync(dir, { recursive: true });
  const scaffoldHash = scaffold(repo, dir, cfg, !!o.force);
  if (scaffoldHash) cfg.reportScaffoldHash = scaffoldHash;
  const fresh = scaffoldHash !== undefined;
  reviewStore(dir).config.write(cfg);
  settleGeneration(dir, o, fresh, prov.head);
  console.error(`reviewroom: ${files.length} files changed${fresh ? `; ${REPORT_FILE} scaffolded from profile ${cfg.profile}` : ''}`);
  await pullWalkthrough(repo, dir, cfg, !!o.force, prov.head);

  const serving = o.serve !== false; // --no-serve: set up only (the hub's Add a PR): its Play starts the server
  if (serving) await ensureServer(repo, dir, o);
  printSummary(summary(repo, dir));
  nextSteps(reviewArgs(repo, dir, cfg), dir, serving);
}

function nextSteps(args: string, dir: string, serving: boolean) {
  const { walkthrough, report } = readProgress(dir);
  hint(
    serving && `Run \`reviewroom wait ${args}\`: it exits with the reviewer's feedback. Start it now if your shell runs background tasks and tells you when they exit; otherwise, once the walkthrough and report pass, run it in the foreground with --timeout 25, again each time it prints no round yet; never with &`,
    serving && 'Tell the reviewer the url above, verbatim',
    pendingArtifact(walkthrough) && `Once you have read the changed files (not only the stat): \`reviewroom progress ${args} read\`; then write ${WALKTHROUGH_FILE} and run \`reviewroom slide-lint ${args}\` until it passes`,
    pendingArtifact(report) && `Then fill ${REPORT_FILE} and run \`reviewroom check ${args} --fix\` until it passes`,
  );
}
