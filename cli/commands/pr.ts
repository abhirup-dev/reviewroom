import { REPORT_FILE, WALKTHROUGH_FILE } from '../../src/kernel/state/files.shared.ts';
// pr: the one-step entry point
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
import { connectGitHub, fetchPr, prMetadata, requireReviewViewer, type GitHubSession } from '../lib/github.ts';
import { githubAccess, MissingGitHubCredential, saveGitHubAccess } from '../lib/github-access.ts';
import { githubTransport, type GitHubTransport } from '../lib/github-transport.ts';
import { reviewStore } from '../lib/review-store.ts';
import { pickBlock } from '../lib/slides-file.ts';
import { parseWalkthrough } from '../../src/slides/model.shared.ts';
import { ensureServer, runningServer, type StartOpts } from './serve.ts';

export type PrOpts = StartOpts & { base?: string; head?: string; title?: string; remote?: string; force?: boolean; profile?: string; agent?: boolean; serve?: boolean; assistant?: boolean; reclone?: boolean; githubAccount?: string };
/** `pr <n>`: fetch the PR head and its recorded base, keeping the fetched PR ref for offline use. */
function prNumberConfig({ repo, o, pr, saved, info, transport }: {
  repo: string; o: PrOpts; pr: ReviewId; saved: ReturnType<typeof readConfig>;
  info: Awaited<ReturnType<typeof prMetadata>> | null; transport: GitHubTransport | null;
}): ReviewConfig {
  const remote = 'origin';
  const n = String(pr.number);
  console.error(`reviewroom: fetching PR #${n} from ${remote}...`);
  const head = `refs/reviewroom/pr/${Buffer.from(formatReviewId(pr)).toString('base64url')}`;
  const fetch = (ref: string) => {
    if (!transport) return 'GitHub credentials unavailable';
    const error = fetchRef(remote, ref, repo, transport);
    return error && `${transport.label}: ${error}`;
  };
  const problem = fetch(`+refs/pull/${n}/head:${head}`);
  const fetched = !problem;
  if (problem) {
    if (!hasRef(head, repo)) fail(`could not fetch ${formatReviewId(pr)} and found no cached PR ref: ${problem}`);
    console.error(`reviewroom: fetch failed (${problem}); using cached ${formatReviewId(pr)} (may be behind the PR)`);
  }
  const baseLabel = (o.base ?? info?.baseRefName ?? saved.baseLabel) || remoteDefaultBranch(repo, remote);
  // GitHub compares against the PR's merge base. After a merge, force-push or branch deletion,
  // today's branch tip may no longer share the history that GitHub used.
  const recordedBase: unknown = info?.baseRefOid ?? saved.base;
  let base: string | undefined;
  if (!o.base && typeof recordedBase === 'string' && isFullSha(recordedBase)) {
    if (!hasRef(recordedBase, repo)) fetch(recordedBase);
    if (!hasRef(recordedBase, repo)) fail(`could not fetch PR base commit ${recordedBase} from ${remote} (pass --base <ref>)`);
    base = recordedBase;
  } else {
    if (fetched && !isFullSha(baseLabel)) fetch(`+refs/heads/${baseLabel}:refs/remotes/${remote}/${baseLabel}`);
    base = [`${remote}/${baseLabel}`, baseLabel].find((r) => hasRef(r, repo));
    if (!base) fail(`base ref ${baseLabel} not found locally or on ${remote} (pass --base <ref>)`);
  }
  return { base, head, title: o.title ?? info?.title, author: info?.author?.login, baseLabel, headLabel: info?.headRefName || saved.headLabel || `PR #${n}` };
}

/** The PR's repository clone (repos.ts): made on first use, never the reviewer's checkout. `--reclone` replaces it. */
async function cloneFor(pr: ReviewId, host: string, o: PrOpts, transport: GitHubTransport | null) {
  const again = !!o.reclone;
  const s = cloneState(pr.owner, pr.repo);
  const name = formatReviewRepository(pr);
  if (s.state === 'broken' && !again) fail(cloneFix(s, name, { clone: '', reclone: 'Run again with --reclone to replace it.' }));
  if (s.state === 'ready' && !again) return;
  if (!transport) fail(`Cannot clone ${host}/${name} without GitHub access.`);
  console.error(`reviewroom: cloning ${name} into ${s.path} (a full clone, once: later runs fetch)...`);
  let shown = '';
  const onProgress = (p: { phase: string; percent: number }) => {
    const t = `${p.phase} ${Math.floor(p.percent / 25) * 25}%`;
    if (t !== shown) console.error(`reviewroom: ${(shown = t)}`);
  };
  await (again ? reclone : ensureClone)(host, pr.owner, pr.repo, { onProgress, transport }).catch((e: Error) => fail(e.message));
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
async function pullWalkthrough(session: GitHubSession, dir: string, cfg: ReviewConfig, force: boolean, head: string) {
  const file = reviewStore(dir).walkthrough;
  const t = cfg.id ? parseReviewId(cfg.id) : null;
  // a local file is kept, unless it is still an earlier import not validated now (a refresh whose fetch failed): retried
  if (!t || (file.exists() && !force && !importToRetry(dir, head))) return;
  const read = file.read;
  const before = read();
  let pick;
  try {
    pick = pickBlock(await fetchPr(session, t, null));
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

async function preparePullRequest(repo: string, pr: ReviewId, saved: ReturnType<typeof readConfig>, o: PrOpts, { host: inferredHost, previousViewer }: { host?: string; previousViewer?: string }) {
  const host = saved.github?.host ?? inferredHost ?? 'github.com';
  const access = githubAccess(host, pr.owner, saved.github, o.githubAccount);
  let session: GitHubSession | null = null;
  let info: Awaited<ReturnType<typeof prMetadata>> | null = null;
  let canFetch = true;
  if (!process.env.REVIEWROOM_TEST_CLONE_ROOT && access.source !== 'none') {
    try {
      session = await connectGitHub(access);
      requireReviewViewer(saved.github || o.githubAccount ? undefined : previousViewer, session.login);
      info = await prMetadata(session, pr);
    } catch (e) {
      const anonymous = access.selection === 'automatic' && e instanceof MissingGitHubCredential;
      if (!anonymous && (o.githubAccount || !saved.head || o.reclone)) throw e;
      canFetch = anonymous || (!session && access.git === 'ssh');
      if (!anonymous) console.error(`reviewroom: ${(e as Error).message}`);
    }
  }
  const transport = await githubTransport(access, formatReviewRepository(pr), session, fs.existsSync(repo) ? repo : undefined);
  const fetchTransport = canFetch ? transport : null;
  await cloneFor(pr, host, o, fetchTransport);
  const found = prNumberConfig({ repo, o, pr, saved, info, transport: fetchTransport });
  const checkout = await ensureWorktree(pr.owner, pr.repo, pr.number, git(['rev-parse', '--verify', `${found.head}^{commit}`], repo).trim());
  const github = (session && info) || access.source === 'none' ? saveGitHubAccess(access, session?.login) : saved.github;
  return { checkout, found, github, session: info ? session : null };
}

function prHost(arg: string | undefined, repo: string, saved: ReturnType<typeof readConfig>, selected: string | null, remote: string) {
  const requested = arg ? URL.parse(arg)?.hostname : undefined;
  if (saved.github && requested && saved.github.host !== requested) fail(`This review belongs to ${saved.github.host}, not ${requested}.`);
  return requested ?? remoteHost(repo, 'origin') ?? (selected ? remoteHost(selected, remote) : undefined);
}

function setupConfig({ saved, found, repo, o, target, pr }: {
  saved: ReturnType<typeof readConfig>; found: ReviewConfig; repo: string; o: PrOpts; target?: string; pr?: ReviewId;
}): ReviewConfig {
  if (o.profile) profileSections(o.profile);
  return {
    ...saved,
    ...Object.fromEntries(Object.entries(found).filter(([, value]) => value !== undefined)),
    id: pr ? formatReviewId(pr) : saved.id,
    repoPath: pr ? undefined : repo,
    remote: pr ? 'origin' : undefined,
    target: pr ? undefined : target,
    profile: o.profile ?? saved.profile ?? DEFAULT_PROFILE,
    assistant: o.assistant || saved.assistant,
  } as ReviewConfig;
}

export async function cmdPr(selected: string | null, o: PrOpts, arg?: string) {
  const { repo: resolved, dir, cfg: saved, pr, isPath } = resolveReview(selected, o, arg, 'pr');
  if (!resolved) fail('review checkout is unavailable (use --repo <path>)');
  const host = prHost(arg, resolved, saved, selected, o.remote ?? 'origin');
  if (await showRunningReview(resolved, dir, saved, o)) return;
  const previousViewer = reviewStore(dir).github.read()?.viewer;
  const prepared = pr ? await preparePullRequest(resolved, pr, saved, o, { host, previousViewer }) : null;
  if (!pr && o.githubAccount) fail('--github-account requires a GitHub PR.');
  const repo = prepared?.checkout ?? resolved;
  const found = prepared?.found ?? (isPath ? loadConfig(dir, repo, o) : branchConfig(repo, o, arg!, o.remote ?? saved.remote ?? 'origin'));
  const cfg = setupConfig({ saved, found, repo, o, target: isPath ? saved.target : arg, pr: pr ?? undefined });
  if (prepared?.github) cfg.github = prepared.github;
  // the revisions resolve before anything is written; config.json last: a failed run leaves the previous one (or none:
  // no playable hub row, and a retry finds no half-made review)
  const prov = makeProvider(repo, cfg);
  const files = prov.files(prov.base, prov.head);
  fs.mkdirSync(dir, { recursive: true });
  const scaffoldHash = scaffold(repo, dir, cfg, !!o.force);
  if (scaffoldHash) cfg.reportScaffoldHash = scaffoldHash;
  const fresh = scaffoldHash !== undefined;
  const store = reviewStore(dir);
  store.config.write(cfg);
  if (o.githubAccount) store.github.remove();
  settleGeneration(dir, o, fresh, prov.head);
  console.error(`reviewroom: ${files.length} files changed${fresh ? `; ${REPORT_FILE} scaffolded from profile ${cfg.profile}` : ''}`);
  if (prepared?.session) await pullWalkthrough(prepared.session, dir, cfg, !!o.force, prov.head);

  const serving = o.serve !== false; // the hub's Add a PR sets up the review; Play starts its server
  if (serving) await ensureServer(repo, dir, o);
  printSummary(summary(repo, dir));
  nextSteps(reviewArgs(repo, dir, cfg), dir, serving);
}

async function showRunningReview(repo: string, dir: string, saved: ReturnType<typeof readConfig>, o: PrOpts) {
  if (!await runningServer(dir)) return false;
  const args = reviewArgs(repo, dir, saved);
  if (o.force || o.reclone || o.githubAccount) fail(`review is running; stop it first: reviewroom stop ${args}`);
  printSummary(summary(repo, dir));
  hint(`Run \`reviewroom wait ${args}\` (${WAIT_HOW}): it exits with the reviewer's next round`, `To pick up new commits: \`reviewroom stop ${args}\`, then \`reviewroom pr ${args}\``);
  return true;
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
