// Confirmations on the kernel's dialog (kernel/dialog.ts): Close sessions, Remove a review with work in it, Untrack a
// repository with a clone, and Use my own agent's prompt to copy.
import { noteDialog } from '../../kernel/dialog';
import { h } from '../../kernel/dom';
import type { SessionInfo } from '../model.shared';
import { ownAgentPrompt } from '../prompt';
import { subject, TOOLS } from '../reviews.model';
import { copyOnClick } from './bits';

const spacer = () => h('span', { class: 'rr-toolbar__spacer' });

/** Two lines (what happens, then what stays) and Cancel or `yes`, which runs `go`. */
function confirm(title: string, lines: [string, string], yes: string, go: () => void) {
  const ok = h('button', { class: 'rr-btn rr-btn--primary', type: 'button' }, yes);
  noteDialog(title.replace(/\?$/, ''), title, ok, (act, close) => {
    ok.onclick = act(async () => {
      go();
      return true;
    });
    return [[h('p', null, lines[0]), h('p', { class: 'rr-muted' }, lines[1])], [spacer(), h('button', { class: 'rr-btn', type: 'button', onclick: close }, 'Cancel'), ok]];
  });
}

export function confirmClose(items: SessionInfo[], close: (ids: string[]) => void) {
  const [one] = items;
  confirm(
    items.length === 1 ? 'Close session?' : 'Close sessions?',
    [items.length === 1 ? `Stop “${subject(one)}” (${TOOLS[one.tool] ?? one.tool}, pid ${one.pid})?` : `Stop ${items.length} sessions?`, 'Its server stops; a tab still open on it disconnects. A reviewroom review keeps its threads and rounds.'],
    items.length === 1 ? 'Close session' : `Close ${items.length} sessions`,
    () => close(items.map((s) => s.id)),
  );
}

export const confirmRemove = (s: SessionInfo, remove: () => void) =>
  confirm(
    'Remove review?',
    [`Review artifacts will be lost: the walkthrough, report, threads and assistant conversation of “${subject(s)}”.`, 'The repository and its clone stay. Adding the PR again starts a fresh review.'],
    'Remove review',
    remove,
  );

/** Untrack asks each time what becomes of the repository's clone: `go(true)` deletes it. */
export function confirmUntrack(repo: string, bytes: number, go: (del: boolean) => void) {
  const size = bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`;
  const keep = h('button', { class: 'rr-btn', type: 'button' }, 'Keep clone');
  const del = h('button', { class: 'rr-btn rr-btn--primary', type: 'button' }, 'Delete clone');
  const choose = (d: boolean) => async () => {
    go(d);
    return true;
  };
  noteDialog(`Untrack ${repo}`, `Untrack ${repo}`, keep, (act, close) => {
    keep.onclick = act(choose(false));
    del.onclick = act(choose(true));
    return [
      [h('p', null, `Keep its local clone (${size}) or delete it?`), h('p', { class: 'rr-muted' }, 'Reviews of its pull requests read the clone; after a delete, the next one clones it again.')],
      [spacer(), h('button', { class: 'rr-btn', type: 'button', onclick: close }, 'Cancel'), keep, del],
    ];
  });
}

/** The prompt that has the reviewer's own agent write the review instead of the built-in assistant. */
export function ownAgent(s: SessionInfo) {
  const text = ownAgentPrompt(s.reviewId ?? s.reviewPath ?? '', s.repoRoot ?? s.cwd ?? '.');
  const copy = h('button', { class: 'rr-btn rr-btn--primary', type: 'button', onclick: copyOnClick(text) }, 'Copy');
  noteDialog('Use my own agent', 'Use my own agent', copy, (_act, close) => [
    [h('p', null, 'Paste this into your agent (Claude Code, Codex, …). Your agent writes the review.'), h('pre', { class: 'rr-hb-prompt' }, text)],
    [spacer(), h('button', { class: 'rr-btn', type: 'button', onclick: close }, 'Close'), copy],
  ]);
}
