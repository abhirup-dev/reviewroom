// Identity & teams, the left column of Repos & teams: who the tracker is on GitHub (gh's user, no login of our own), what keeps it from
// seeing everything (no read:org, orgs behind SAML single sign-on) with the command that fixes each, and which of your
// teams count as "mine", saved in tracker.json (the first tick writes it; agents may edit it too). Below, Storage: where
// tracked repositories' clones live (reposDir in config.json).
import { html, nothing } from 'lit-html';
import type { Actions } from '../app';
import type { State } from '../store';
import { identityFixes, sameName, teamName, toggled, type Team } from '../tracker.shared';
import { plural } from '../../kernel/dom';
import { command } from './bits';

const check = (tone: 'ok' | 'warn' | 'risk', body: unknown) =>
  html`<li class=${`is-${tone}`}><span class="rr-hb-checks__mark" aria-hidden="true">${tone === 'ok' ? '✓' : '!'}</span><div>${body}</div></li>`;

export function settings(s: State, a: Actions) {
  const t = s.tracker;
  const id = t?.identity;
  if (!t || !id) return html`<aside class="rr-hb-setup" aria-label="Identity & teams"><div class="rr-hb-box rr-hb-dim">${t?.syncing || !t ? 'Asking GitHub who you are…' : 'Not synced with GitHub yet.'}</div></aside>`;
  const fix = identityFixes(id);
  const ticked = (slug: string) => t.config.teams.some((x) => sameName(x, slug));
  const byOrg = new Map<string, Team[]>();
  for (const team of id.teams) byOrg.set(team.org, [...(byOrg.get(team.org) ?? []), team]);
  const nameOf = (slug: string | null) => (slug ? teamName(id.teams, slug) : null);
  // recomputed from the file as it is when sent, so a change made elsewhere meanwhile isn't lost (app.ts retries on 409)
  const toggle = (slug: string, on: boolean) => void a.setConfig((c) => ({ teams: toggled(c.teams, slug, on) }));
  return html`<aside class="rr-hb-setup" aria-label="Identity & teams">
    <div class="rr-hb-box">
      <h2 class="rr-hb-h2">Who you are on GitHub</h2>
      <ul class="rr-hb-checks">
        ${id.login
          ? check('ok', html`Signed in through <code>gh</code> as <b>${id.login}</b> (${id.host})`)
          : check('risk', html`${id.error ?? 'Not signed in.'} ${command(`gh auth login -h ${id.host}`)}`)}
        ${id.readOrg === false
          ? check('warn', html`The token can’t read your org membership (<code>read:org</code>), so teams don’t show. ${command(fix.readOrg!)}`)
          : id.readOrg
            ? check('ok', html`The token can read org membership (<code>read:org</code>)`)
            : id.login
              ? check('ok', html`GitHub didn’t list the token’s scopes (a fine-grained token); teams show if it can read them`)
              : nothing}
        ${id.ssoOrgs.map((o) =>
          check('warn', html`<b>${o.org}</b> requires SAML single sign-on: its pull requests and teams stay hidden until you authorize the token for it.
            ${o.url ? html` <a href=${o.url} target="_blank" rel="noopener">Authorize for ${o.org}</a>, or run` : ' Run'} ${command(fix.sso!)}
            <span class="rr-hb-dim">then approve single sign-on for ${o.org} at the link <code>gh</code> prints.</span>`),
        )}
      </ul>
      <p><button class="rr-btn rr-btn--small" type="button" ?disabled=${t.syncing} title="Refresh GitHub access" @click=${() => void a.refresh()}>${t.syncing ? 'Checking…' : 'Check again'}</button></p>

      <h2 class="rr-hb-h2">Teams you’re in <span class="rr-hb-dim">· from GitHub</span></h2>
      ${id.teams.length
        ? [...byOrg].map(
            ([org, teams]) => html`<ul class="rr-hb-teams" aria-label=${`Teams in ${org}`}>
              ${teams.map(
                (team) => html`<li>
                  <label title=${`Count ${team.name} (${team.slug}) as one of your teams`}>
                    <input type="checkbox" .checked=${ticked(team.slug)} @change=${(e: Event) => toggle(team.slug, (e.target as HTMLInputElement).checked)} />
                    <span>${org} / <b>${team.name}</b>${team.parent ? html` <span class="rr-hb-dim">(in ${nameOf(team.parent)})</span>` : nothing}</span>
                  </label>
                  <span class="rr-hb-dim">${team.members === null ? '' : plural(team.members, 'member')}</span>
                </li>`,
              )}
            </ul>`,
          )
        : html`<p class="rr-hb-dim">${id.readOrg === false ? 'Teams need read:org (above).' : 'GitHub lists no teams for you.'}</p>`}
      <p class="rr-hb-dim">A ticked team gets its own bucket, chip and rail entry. Unticked teams still count for GitHub’s own “review requested”.</p>
      <p class="rr-hb-dim">${t.configVersion === null ? 'Will be saved in' : 'Saved in'} <code class="rr-hb-mono rr-hb-path">${t.configPath}</code>; agents may edit it too.</p>
    </div>
    <div class="rr-hb-box">
      <h2 class="rr-hb-h2">Storage</h2>
      <p>Each tracked repository has a full clone in <code class="rr-hb-mono rr-hb-path">${t.reposDir}</code>; every review of its pull requests reads the code there.</p>
      <details>
        <summary class="rr-btn rr-btn--small" title="Change clone folder">Edit</summary>
        <form class="rr-hb-form" @submit=${(e: SubmitEvent) => {
          e.preventDefault();
          void a.setReposDir(((e.target as HTMLFormElement).elements.namedItem('dir') as HTMLInputElement).value);
        }}>
          <input class="rr-input rr-hb-mono" name="dir" .value=${t.reposDir} placeholder="Empty: the default folder" aria-label="Folder for clones" />
          <button class="rr-btn rr-btn--small rr-btn--primary" type="submit">Save</button>
        </form>
      </details>
      <p class="rr-hb-dim">An absolute path, outside any git checkout. Changing it moves no clone: the repositories show “Not cloned” until you clone them again. Saved as <code>reposDir</code> in config.json.</p>
    </div>
  </aside>`;
}
