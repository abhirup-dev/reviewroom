// Who the tracker is on GitHub (gh's logged-in user) and what keeps it from seeing everything: a token without
// read:org sees no teams, and an org with SAML single sign-on hides its data until the token is authorized for it.
// GitHub says so in headers: X-OAuth-Scopes (classic tokens) and X-GitHub-SSO ("required; url=..." on a refused
// request, "partial-results; organizations=1,2" when some orgs were left out).
import type { Identity, Team } from '../../../src/hub/tracker.shared.ts';
import type { GitHubApi } from './fetch.ts';

type Headers = Record<string, string | number | undefined>;

/** read:org (or admin:org, which includes it) among the token's scopes; null when the header is absent. */
export function hasReadOrg(headers: Headers): boolean | null {
  const raw = headers['x-oauth-scopes'];
  if (raw === undefined) return null;
  const scopes = String(raw).split(',').map((s) => s.trim());
  return scopes.includes('read:org') || scopes.includes('admin:org') || scopes.includes('write:org');
}

/** The SSO header's authorize URL (on a refused request) or the ids of orgs left out of a partial answer. */
export function parseSso(headers: Headers): { url: string | null; orgIds: string[] } | null {
  const raw = headers['x-github-sso'];
  if (raw === undefined) return null;
  const v = String(raw);
  const url = /url=(\S+)/.exec(v)?.[1] ?? null;
  const orgIds = /organizations=([\d,]+)/.exec(v)?.[1]?.split(',') ?? [];
  return { url, orgIds };
}

type ApiTeam = { slug: string; name: string; members_count?: number; organization: { login: string; id?: number }; parent?: { slug: string } | null };
type ApiOrg = { login: string; id: number };

/** The viewer, their teams and orgs, and what's hidden. Never throws: a failure is `error` (and an empty team list). */
export async function readIdentity(gh: GitHubApi, host: string): Promise<Identity> {
  const id: Identity = { host, login: null, readOrg: null, teams: [], orgs: [], ssoOrgs: [], error: null };
  try {
    const user = await gh.request('GET /user');
    id.login = (user.data as { login: string }).login;
    id.readOrg = hasReadOrg(user.headers);
  } catch (e) {
    id.error = (e as Error).message;
    return id;
  }
  const orgIdToLogin = new Map<string, string>();
  try {
    const orgs = await gh.request('GET /user/orgs', { per_page: 100 });
    for (const o of orgs.data as ApiOrg[]) orgIdToLogin.set(String(o.id), o.login);
    id.orgs = [...orgIdToLogin.values()];
    const sso = parseSso(orgs.headers);
    for (const oid of sso?.orgIds ?? []) id.ssoOrgs.push({ org: orgIdToLogin.get(oid) ?? `org ${oid}`, url: sso?.url ?? null });
  } catch {} // teams still tell most orgs
  if (id.readOrg === false) return id;
  try {
    // 100 teams covers anyone; a second page would mean paginate-rest for one call
    const res = await gh.request('GET /user/teams', { per_page: 100 });
    id.teams = (res.data as ApiTeam[]).map((t): Team => ({
      slug: `${t.organization.login}/${t.slug}`, name: t.name, org: t.organization.login,
      members: t.members_count ?? null, parent: t.parent ? `${t.organization.login}/${t.parent.slug}` : null,
    }));
    for (const t of id.teams) if (!id.orgs.includes(t.org)) id.orgs.push(t.org);
    const sso = parseSso(res.headers);
    for (const oid of sso?.orgIds ?? []) {
      const org = orgIdToLogin.get(oid) ?? `org ${oid}`;
      if (!id.ssoOrgs.some((s) => s.org === org)) id.ssoOrgs.push({ org, url: sso?.url ?? null });
    }
  } catch (e) {
    const status = (e as { status?: number }).status;
    if (status === 403 && id.readOrg === null) id.readOrg = false;
    else id.error = `teams: ${(e as Error).message}`;
  }
  return id;
}

