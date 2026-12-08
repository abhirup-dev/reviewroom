// Resolve a review's account before requesting secrets. Only the reference and verified login go in review state.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { z } from 'zod';
import { readSettings, saveSetting } from './paths.ts';
import type { SavedGitHubAccess } from './review-store.ts';

const run = promisify(execFile);
const hostname = z.string().regex(/^[a-z0-9]+(?:[.-][a-z0-9]+)*$/i).transform((host) => host.toLowerCase());
const name = z.string().regex(/^[\w.-]+$/);
const envName = z.string().regex(/^[A-Z_][A-Z_0-9]*$/);
const source = z.enum(['gh', 'env', 'keychain', 'none']);
const account = z.strictObject({
  host: hostname, login: name.optional(), source, variable: envName.optional(), service: name.optional(),
  git: z.enum(['https', 'ssh']).default('https'), sshHost: hostname.optional(),
}).refine((value) => value.source === 'none' ? value.git === 'ssh' : !!value.login);
const settings = z.strictObject({
  accounts: z.record(name, account).default({}),
  defaults: z.record(z.string(), name).default({}),
});
type Access = Omit<z.infer<typeof account>, 'login' | 'git'> & {
  login?: string; git: 'https' | 'ssh' | 'auto'; account?: string;
  selection: 'saved' | 'explicit' | 'organization' | 'host' | 'automatic';
};
export type GitHubAccess = Access;

const cloudTokens = ['GH_TOKEN', 'GITHUB_TOKEN'] as const;
const enterpriseTokens = ['GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN'] as const;
const authEnv = [...cloudTokens, ...enterpriseTokens];

function automaticVariable(host: string) {
  if (host === 'github.com') return cloudTokens.find((key) => process.env[key]);
  if (process.env.GH_HOST?.toLowerCase() !== host) return undefined;
  const names = host.endsWith('.ghe.com') ? cloudTokens : enterpriseTokens;
  return names.find((key) => process.env[key]);
}

function readGitHubSettings() {
  const parsed = settings.safeParse(readSettings().github ?? {});
  if (!parsed.success) throw new Error('Invalid GitHub access settings in reviewroom config.json.');
  return parsed.data;
}

export function githubDefaults(host: string) {
  const { accounts, defaults } = readGitHubSettings();
  return {
    accounts: Object.entries(accounts).filter(([, account]) => account.host === host)
      .map(([name, { login, source, git }]) => ({ name, login, source, git })),
    defaults: Object.fromEntries(Object.entries(defaults).filter(([key]) => key === host || key.startsWith(`${host}/`))),
  };
}

export function setGitHubDefault(hostnameInput: string, owner: string | null, account: string | null) {
  const host = hostname.parse(hostnameInput);
  const current = readGitHubSettings();
  if (account && (!Object.hasOwn(current.accounts, account) || current.accounts[account]?.host !== host)) {
    throw new Error(`Select a configured GitHub account on ${host}.`);
  }
  const key = owner ? `${host}/${name.parse(owner).toLowerCase()}` : host;
  if (account) current.defaults[key] = account;
  else delete current.defaults[key];
  saveSetting('github', current);
}

export function githubAccess(hostnameInput: string, owner?: string, saved?: SavedGitHubAccess, override?: string): Access {
  const host = hostname.parse(hostnameInput);
  const { accounts, defaults } = readGitHubSettings();
  const org = owner ? defaults[`${host}/${owner.toLowerCase()}`] : undefined;
  const hostDefault = Object.hasOwn(defaults, host) ? defaults[host] : undefined;
  const selected = override ?? (saved ? saved.account : org ?? hostDefault);
  const selection = override ? 'explicit' : saved ? 'saved' : org ? 'organization' : selected ? 'host' : 'automatic';
  if (selected) {
    const chosen = Object.hasOwn(accounts, selected) ? accounts[selected] : undefined;
    if (!chosen || chosen.host !== host) throw new Error(`GitHub account "${selected}" is not configured for ${host}. Check reviewroom config.json.`);
    if (saved && !override && chosen.login?.toLowerCase() !== saved.login?.toLowerCase() && saved.login) {
      throw new Error(`GitHub account "${selected}" now expects ${chosen.login}; this review uses ${saved.login}. Select an account explicitly to change it.`);
    }
    return { ...chosen, account: selected, selection };
  }
  const variable = saved ? saved.variable : automaticVariable(host);
  return { host, login: saved?.login, source: saved?.source ?? (variable ? 'env' : 'gh'), variable, git: 'auto', selection };
}

export const accessLabel = (access: Access) => `${access.login ?? access.account ?? 'the default account'} (${access.source}) on ${access.host}`;

export function saveGitHubAccess(access: Access, login?: string): SavedGitHubAccess {
  return { host: access.host, login, ...(access.account ? { account: access.account } : { source: access.source, variable: access.variable }) };
}

export class MissingGitHubCredential extends Error {}

export async function githubToken(access: Access) {
  const env: NodeJS.ProcessEnv = { ...process.env, GH_PROMPT_DISABLED: '1' };
  for (const key of authEnv) delete env[key];
  let token: string | undefined;
  try {
    switch (access.source) {
      case 'none':
        break;
      case 'env':
        token = access.variable ? process.env[access.variable] : undefined;
        break;
      case 'gh':
        token = (await run('gh', ['auth', 'token', '--hostname', access.host, ...(access.login ? ['--user', access.login] : [])], { env, timeout: 10_000 })).stdout.trim();
        break;
      case 'keychain':
        if (access.service && access.login) token = (await run('security', ['find-generic-password', '-s', access.service, '-a', access.login, '-w'], { timeout: 10_000 })).stdout.trim();
        break;
    }
  } catch {
    // Subprocess errors can include stdout, command diagnostics, or secrets.
  }
  if (!token || /[\r\n]/.test(token)) {
    const fix = access.source === 'none' ? 'Configure a GitHub API credential to use GitHub features' : access.source === 'gh' ? `Sign in with gh auth login --hostname ${access.host}` :
      access.source === 'env' ? `Set ${access.variable ?? 'the configured token variable'} in this process's launch environment` :
      'Check the configured Keychain service and account';
    throw new MissingGitHubCredential(`No GitHub credential for ${accessLabel(access)}. ${fix}.`);
  }
  return token;
}
