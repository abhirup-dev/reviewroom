import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { git, gitNetworkEnv, gitUrlHost, remoteUrl } from './git.ts';
import { accessLabel, type GitHubAccess } from './github-access.ts';
import type { GitHubSession } from './github.ts';

const run = promisify(execFile);
export type GitHubTransport = { protocol: 'https' | 'ssh'; url: string; args: string[]; env: NodeJS.ProcessEnv; label: string; redact: (text: string) => string };

// Git's credential protocol sends each attribute on its own line. Answer only for the selected origin and path.
// The helper's command line contains variable references, and neither it nor Git stores the token.
const helper = `!f() {
  [ "$1" = get ] || return 0
  protocol= host= path=
  while IFS= read -r line && [ -n "$line" ]; do
    case "$line" in
      protocol=*) protocol=\${line#protocol=} ;;
      host=*) host=\${line#host=} ;;
      path=*) path=\${line#path=} ;;
    esac
  done
  if [ "$protocol" = https ] && [ "$host" = "$REVIEWROOM_GIT_HOST" ] && [ "$path" = "$REVIEWROOM_GIT_PATH" ]; then
    printf 'username=x-access-token\\npassword=%s\\n\\n' "$REVIEWROOM_GIT_TOKEN"
  fi
}; f`;

export function checkGitHubOrigin(cwd: string, host: string, alias: string, repo: string) {
  const stored = git(['config', '--get', 'remote.origin.url'], cwd, { soft: true })?.trim() ?? '';
  const storedHost = git(['config', '--local', '--get', 'reviewroom.githubHost'], cwd, { soft: true })?.trim() || gitUrlHost(stored);
  const storedRepo = stored.match(/[:/]([^/:]+\/[^/]+?)(?:\.git)?$/)?.[1];
  if ((storedHost !== host && storedHost !== alias) || storedRepo?.toLowerCase() !== repo.toLowerCase()) {
    throw new Error(`The existing clone's origin does not match ${host}/${repo}. Check the host and SSH alias before retrying.`);
  }
}

async function gitEndpoint(access: GitHubAccess, repo: string, cwd?: string) {
  const fixture = process.env.REVIEWROOM_TEST_CLONE_ROOT;
  const { host, sshHost = host } = access;
  if (fixture) return { protocol: 'https' as const, url: `${fixture}/${repo}.git`, fixture: true };
  const origin = cwd ? remoteUrl(cwd, 'origin') : '';
  if (cwd && origin) checkGitHubOrigin(cwd, host, sshHost, repo);
  if (access.git === 'ssh') return { protocol: 'ssh' as const, url: `git@${sshHost}:${repo}.git` };
  if (access.git === 'auto' && origin && /^(?:ssh:\/\/|[^/@]+@[^:]+:)/.test(origin)) return { protocol: 'ssh' as const, url: origin };
  if (access.git === 'auto' && !origin) {
    const result = await run('gh', ['config', 'get', 'git_protocol', '--host', host], { timeout: 3_000 }).then((r) => r.stdout.trim(), () => '');
    if (result === 'ssh') return { protocol: 'ssh' as const, url: `git@${sshHost}:${repo}.git` };
  }
  return { protocol: 'https' as const, url: `https://${host}/${repo}.git` };
}

export async function githubTransport(access: GitHubAccess, repo: string, session: GitHubSession | null, cwd?: string): Promise<GitHubTransport> {
  const { protocol, url, fixture } = await gitEndpoint(access, repo, cwd);
  const { host } = access;
  const ssh = protocol === 'ssh';
  const label = `${ssh ? `SSH via ${gitUrlHost(url) ?? host}` : 'HTTPS'} for ${session ? accessLabel({ ...access, login: session.login }) : accessLabel(access)}`;
  const env = { ...gitNetworkEnv(), GIT_LFS_SKIP_SMUDGE: '1' };
  const token = !fixture && !ssh ? session?.token : undefined;
  const redact = (message: string) => token ? message.replaceAll(token, '[redacted]') : message;
  if (fixture || ssh) return { protocol, url, args: [], env, label, redact };
  const args = ['-c', 'http.followRedirects=false'];
  if (!token) return { protocol, url, args, env, label, redact };
  Object.assign(env, {
    REVIEWROOM_GIT_HOST: host, REVIEWROOM_GIT_PATH: `${repo}.git`, REVIEWROOM_GIT_TOKEN: token, GIT_ALLOW_PROTOCOL: 'https',
  });
  args.push('-c', 'http.extraHeader=', '-c', 'credential.helper=', '-c', 'credential.useHttpPath=true', '-c', `credential.helper=${helper}`);
  return { protocol, url, args, env, label, redact };
}
