import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fail } from '../lib/args.ts';
import { readConfig } from '../lib/config.ts';
import { remoteHost } from '../lib/git.ts';
import { githubAccess } from '../lib/github-access.ts';
import { connectGitHub, prMetadata } from '../lib/github.ts';
import { githubTransport } from '../lib/github-transport.ts';
import { formatReviewRepository, parseReviewId } from '../lib/review-id.ts';

const run = promisify(execFile);

export async function cmdAccess(repo: string | null, dir: string, o: { json?: boolean; check?: boolean }) {
  const cfg = readConfig(dir);
  if (!cfg.id) fail('This review is not about a GitHub PR.');
  const pr = parseReviewId(cfg.id);
  const host = cfg.github?.host ?? (repo && remoteHost(repo, cfg.remote ?? 'origin')) ?? 'github.com';
  const access = githubAccess(host, pr.owner, cfg.github);
  const transport = await githubTransport(access, formatReviewRepository(pr), null, repo ?? undefined);
  const snapshot = {
    review: cfg.id, host, account: access.account ?? null, expectedLogin: access.login ?? null,
    apiSource: access.source, gitTransport: transport.protocol,
    ...(access.sshHost ? { sshHost: access.sshHost } : {}),
    selection: access.selection,
  };
  const verify = async () => {
    const session = await connectGitHub(access).catch(() => null);
    const metadata = session ? await prMetadata(session, pr).catch(() => null) : null;
    const api = access.source === 'none' ? 'not configured' : metadata ? 'ok' : session ? 'PR inaccessible' : 'credential unavailable or invalid';
    const gitTransport = await githubTransport(access, formatReviewRepository(pr), session, repo ?? undefined);
    const git = !session && snapshot.gitTransport === 'https' && access.selection !== 'automatic'
      ? 'skipped: selected credential unavailable'
      : await run('git', [...gitTransport.args, 'ls-remote', '--', gitTransport.url, 'HEAD'], { env: gitTransport.env, timeout: 20_000 }).then(() => 'ok', () => 'failed');
    return { api, git, login: session?.login ?? null, author: metadata?.author?.login ?? null };
  };
  const verification = o.check ? await verify() : 'not checked';
  if (o.json) console.log(JSON.stringify({ ...snapshot, verification }, null, 2));
  else {
    console.log(`${snapshot.host}/${snapshot.review} | ${snapshot.account ?? 'automatic account'} (${snapshot.selection})`);
    console.log(`API: ${snapshot.expectedLogin ?? 'unverified login'} via ${snapshot.apiSource} | Git: ${snapshot.gitTransport}${snapshot.sshHost ? ` via ${snapshot.sshHost}` : ''}`);
    if (typeof verification === 'string') console.log('Live access not checked. Use --check to verify.');
    else console.log(`API: ${verification.api}${verification.login ? ` as ${verification.login}` : ''} | Git: ${verification.git}`);
  }
}
