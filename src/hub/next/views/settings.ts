// Identity & teams (mockup view 4): who the tracker is on GitHub (gh's user, no login of our own), what keeps it from
// seeing everything (no read:org, orgs behind SAML single sign-on) with the command that fixes each, and which of your
// teams count as "mine". Beside it, tracker.json as it stands: the file the agent may edit too. On first run (no
// tracker.json yet) the Open PRs tab sends the reviewer here, and Save writes the file.
import { html, nothing } from 'lit-html';
import type { Actions } from '../app';
import type { State } from '../store';
import { identityFixes, type Team, type TrackerConfig } from '../../tracker.shared';
import { command, plural } from './bits';

const check = (tone: 'ok' | 'warn' | 'risk', body: unknown) =>
  html`<li class=${`is-${tone}`}><span class="rr-hb-checks__mark" aria-hidden="true">${tone === 'ok' ? '✓' : '!'}</span><div>${body}</div></li>`;

/** The file's contents as the hub would write them: what it watches, and any keys it doesn't know. */
const fileText = (c: TrackerConfig) => JSON.stringify(c, null, 2);

export function settings(s: State, a: Actions) {
  const t = s.tracker;
  const id = t?.identity;
  if (!t || !id) return html`<div class="rr-empty rr-hb-empty">${t?.syncing || !t ? 'Asking GitHub who you are…' : 'Not synced with GitHub yet.'}</div>`;
  const fix = identityFixes(id);
  const firstRun = t.configVersion === null;
  const ticked = new Set(t.config.teams.map((x) => x.toLowerCase()));
  const byOrg = new Map<string, Team[]>();
  for (const team of id.teams) byOrg.set(team.org, [...(byOrg.get(team.org) ?? []), team]);
  const nameOf = (slug: string | null) => (slug ? (id.teams.find((x) => x.slug.toLowerCase() === slug.toLowerCase())?.name ?? slug.split('/')[1]) : null);
  // recomputed from the file as it is when sent, so a change made elsewhere meanwhile isn't lost (app.ts retries on 409)
  const toggle = (slug: string, on: boolean) =>
    void a.setConfig((c) => ({ teams: on ? [...c.teams.filter((x) => x.toLowerCase() !== slug.toLowerCase()), slug] : c.teams.filter((x) => x.toLowerCase() !== slug.toLowerCase()) }));
  return html`<section class="rr-hb-page rr-hb-page--split">
    <div class="rr-hb-box">
      ${firstRun
        ? html`<p class="rr-hb-lede"><b>First run.</b> The Open PRs tab lists the open pull requests of the repositories you track, and what in them asks for you. Tick the teams that count as yours, then save.</p>`
        : nothing}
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
      <p><button class="rr-btn rr-btn--small" type="button" ?disabled=${t.syncing} title="Ask GitHub again: after gh auth refresh, or a new team" @click=${() => void a.refresh()}>${t.syncing ? 'Checking…' : 'Check again'}</button></p>

      <h2 class="rr-hb-h2">Teams you’re in <span class="rr-hb-dim">· from GitHub</span></h2>
      ${id.teams.length
        ? [...byOrg].map(
            ([org, teams]) => html`<ul class="rr-hb-teams" aria-label=${`Teams in ${org}`}>
              ${teams.map(
                (team) => html`<li>
                  <label title=${`Count ${team.name} (${team.slug}) as one of your teams`}>
                    <input type="checkbox" .checked=${ticked.has(team.slug.toLowerCase())} @change=${(e: Event) => toggle(team.slug, (e.target as HTMLInputElement).checked)} />
                    <span>${org} / <b>${team.name}</b>${team.parent ? html` <span class="rr-hb-dim">(in ${nameOf(team.parent)})</span>` : nothing}</span>
                  </label>
                  <span class="rr-hb-dim">${team.members === null ? '' : plural(team.members, 'member')}</span>
                </li>`,
              )}
            </ul>`,
          )
        : html`<p class="rr-hb-dim">${id.readOrg === false ? 'Teams need read:org (above).' : 'GitHub lists no teams for you.'}</p>`}
      <p class="rr-hb-dim">A ticked team gets its own bucket, chip and rail entry. Unticked teams still count for GitHub’s own “review requested”.</p>
      ${firstRun
        ? html`<p><button class="rr-btn rr-btn--primary" type="button" title="Write tracker.json and show your pull requests"
            @click=${async () => {
              await a.setConfig((c) => ({ teams: c.teams }));
              a.go('prs');
            }}>Save and show my pull requests</button></p>`
        : nothing}
    </div>
    <div class="rr-hb-box">
      <h2 class="rr-hb-h2">tracker.json</h2>
      <p class="rr-hb-dim">${firstRun ? 'Will be saved as' : 'Saved as'} <code class="rr-hb-path">${t.configPath}</code>. What the Open PRs tab watches. The agent may edit it too; the hub keeps keys it doesn’t know, and never overwrites a file it can’t read. Hidden PRs live apart, in tracker-state.json.</p>
      <pre class="rr-hb-file">${fileText(t.config)}</pre>
    </div>
  </section>`;
}
