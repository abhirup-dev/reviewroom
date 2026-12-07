import { afterEach, expect, test } from 'bun:test';
import { mountReview } from '../testing/mount-review';
import { panelDef } from '../kernel/dock';
import { PR_DESCRIPTION } from '../kernel/refs/refs.shared';
import { cssPathWithin } from '../kernel/refs/browser';

let fixture: Awaited<ReturnType<typeof mountReview>> | undefined;
let cleanup: (() => void) | undefined;

afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  fixture?.dispose();
  fixture = undefined;
});

async function setupToc(reportHtml: string, descMarkdown?: string) {
  const f = (fixture = await mountReview(reportHtml));
  await import('./contents');
  if (descMarkdown !== undefined) {
    const snap = { ok: true as const, url: 'https://github.com/acme/api/pull/1', description: { body: descMarkdown, login: 'abhirup', at: '2026-12-01T00:00:00Z' }, ci: [], threads: [] };
    f.app.backend = { ...f.app.backend, github: async () => snap };
    await f.app.services.github.refresh();
  }
  const toc = panelDef('toc')!.create(f.app, {}, 'toc');
  document.body.append(toc.element);
  cleanup = () => { toc.dispose?.(); toc.element.remove(); };
  return { f, toc, group: (id: string) => toc.element.querySelector<HTMLElement>(`.rr-toc-group[data-doc="${id}"]`) };
}

test('Contents folds inactive docs, peeks via chevron, and switches cleanly on title click', async () => {
  const { f, group } = await setupToc(
    '<section id="summary"><h2>Summary</h2></section>',
    '## Motivation\n\nWhy\n\n### Details\n\nMore',
  );
  const folded = (id: string) => group(id)!.classList.contains('is-folded');
  expect([folded(''), folded(PR_DESCRIPTION)]).toEqual([false, true]);

  // Chevron peeks without switching activeDoc
  group(PR_DESCRIPTION)!.querySelector<HTMLButtonElement>('.rr-toc-group__toggle')!.click();
  expect([folded(''), folded(PR_DESCRIPTION), f.app.activeDoc]).toEqual([false, false, '']);

  // Switching active-doc expands the active doc and clears peeks
  f.app.bus.emit('active-doc', PR_DESCRIPTION);
  expect([folded(''), folded(PR_DESCRIPTION)]).toEqual([true, false]);

  // Clicking a group title ensures its panel and switches back
  const shown: string[] = [];
  f.app.mountSurface({ has: () => true, show: (id) => { shown.push(id); return true; }, close: () => {}, setTitle: () => {}, find: () => undefined, toFront: () => true, add: () => {}, float: () => {}, putBack: () => {}, onEscape: () => {}, front: () => 'narrative' });
  group('')!.querySelector<HTMLButtonElement>('.rr-toc-group__title')!.click();
  expect([shown, f.app.activeDoc, folded(''), folded(PR_DESCRIPTION)]).toEqual([['narrative'], '', false, true]);
});

test('Contents marks Report and Description trails and places a sub-section’s thread mark on its sub-section', async () => {
  const { f, toc, group } = await setupToc(
    '<section id="summary"><h2>Summary</h2><section id="request-path"><h3>Request path</h3></section></section>',
    '## Design\n\n### Token bucket',
  );
  f.app.state = {
    ...f.app.state,
    threads: [{ id: 't1', status: 'open', createdRound: 1, anchor: { kind: 'doc', target: 'request-path' }, messages: [{ id: 'm1', author: 'you', body: 'Q', at: '2026-12-01T00:00:00Z', round: 1 }] }],
  };
  f.app.bus.emit('state', f.app.state);
  expect(toc.element.querySelector('.rr-toc-item[data-id="summary"] .rr-talk-dot')).toBeNull();
  expect(toc.element.querySelector('.rr-toc-item[data-id="request-path"] .rr-talk-dot')?.getAttribute('aria-label')).toBe('1 open thread with the agent in this section');
  expect(group('')!.querySelector('.rr-toc-group__head .rr-talk-dot')).toBeNull();

  const h2Key = `${PR_DESCRIPTION}:${cssPathWithin(f.app.descDoc, f.app.descDoc.querySelector('h2')!)}`;
  const h3Key = `${PR_DESCRIPTION}:${cssPathWithin(f.app.descDoc, f.app.descDoc.querySelector('h3')!)}`;
  f.app.bus.emit('active-doc', PR_DESCRIPTION);
  f.app.bus.emit('active-section', h3Key);
  expect(toc.element.querySelector(`.rr-toc-item[data-id="${CSS.escape(h2Key)}"]`)?.classList.contains('is-trail')).toBe(true);
  expect(toc.element.querySelector(`.rr-toc-item[data-id="${CSS.escape(h3Key)}"]`)?.classList.contains('is-active')).toBe(true);
});
