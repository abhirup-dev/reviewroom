// What is wrong, and where it shows: inline in the view it breaks, or the header's status panel (background health); one
// collector, so the icon, its panel and the views agree. What a click caused is a toast (State.notice, State.error).
import type { State } from './store';

/** What is wrong, and how to fix it when known (a sentence, and a command to copy). */
export type StatusItem = { text: string; tone: 'warn' | 'risk'; fix?: string; cmd?: string };

export function status(s: State): { inline: StatusItem[]; panel: StatusItem[] } {
  const t = s.tracker;
  const github = s.route === 'prs' || s.route === 'track'; // the views GitHub and tracker.json feed
  const blocking: StatusItem[] = [];
  if (t?.identity?.error) blocking.push({ text: `GitHub: ${t.identity.error}`, tone: 'risk', fix: 'The tracker uses the GitHub CLI’s login:', cmd: `gh auth login -h ${t.identity.host}` });
  if (t?.configError) blocking.push({ text: `tracker.json can’t be read, so the hub won’t change it: ${t.configError}`, tone: 'risk', fix: 'Fix the file, or delete it to start over.' });
  const fetches: StatusItem[] = (t?.errors ?? []).map((e) => ({ text: `${e.source === 'github' ? 'GitHub' : e.source}: ${e.message}`, tone: 'warn', fix: 'The hub asks again every 2 min.; Refresh on Open PRs asks now.' }));
  const fetchesInline = s.route === 'prs' && !t?.rows.length; // they break Open PRs only when nothing could be listed
  const panel: StatusItem[] = [...(github ? [] : blocking), ...s.warnings, ...(fetchesInline ? [] : fetches)];
  if (s.sessions?.lastError) panel.push({ text: `Finding reviews: ${s.sessions.lastError}`, tone: 'warn' });
  if (s.repoList?.error) panel.push({ text: `Listing your repositories: ${s.repoList.error}`, tone: 'warn', fix: 'Open Track repos again to retry; its form still tracks any repo.' });
  return { inline: [...(github ? blocking : []), ...(fetchesInline ? fetches : [])], panel };
}
