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
    const snap = {
      ok: true as const,
      url: 'https://github.com/acme/api/pull/1',
      description: { body: descMarkdown, login: 'abhirup', at: '2026-12-01T00:00:00Z' },
      ci: [],
      threads: [],
    };
    f.app.backend = { ...f.app.backend, github: async () => snap };
    await f.app.services.github.refresh();
  }
  const toc = panelDef('toc')!.create(f.app, {}, 'toc');
  document.body.append(toc.element);
  cleanup = () => {
    toc.dispose?.();
    toc.element.remove();
  };
  const group = (docId: string) => toc.element.querySelector<HTMLElement>(`.rr-toc-group[data-doc="${docId}"]`);
  return { f, toc, group };
}

test('Contents folds inactive docs, auto-syncs on active-doc, and peeks via chevron without switching', async () => {
  const { f, group } = await setupToc(
    '<section id="summary"><h2>Summary</h2></section><section id="findings"><h2>Findings</h2><h3 id="f1">Lock</h3></section>',
    '## Motivation\n\nWhy\n\n### Details\n\nMore',
  );
  const desc = () => group(PR_DESCRIPTION)!;
  const rep = () => group('')!;

  // Default: Report expanded, Description folded
  expect(rep().classList.contains('is-folded')).toBe(false);
  expect(desc().classList.contains('is-folded')).toBe(true);

  // Chevron peeks at Description without changing activeDoc
  desc().querySelector<HTMLButtonElement>('.rr-toc-group__toggle')!.click();
  expect(desc().classList.contains('is-folded')).toBe(false);
  expect(rep().classList.contains('is-folded')).toBe(false);
  expect(f.app.activeDoc).toBe('');

  // Switching active-doc to Description expands Description and auto-folds Report (clearing peeks)
  f.app.bus.emit('active-doc', PR_DESCRIPTION);
  expect(desc().classList.contains('is-folded')).toBe(false);
  expect(rep().classList.contains('is-folded')).toBe(true);

  // Clicking Report's group title switches back and folds Description
  const shown: string[] = [];
  f.app.mountSurface({
    has: () => true,
    show: (id) => {
      shown.push(id);
      return true;
    },
    close: () => {},
    setTitle: () => {},
    find: () => undefined,
    toFront: () => true,
    add: () => {},
    float: () => {},
    putBack: () => {},
    onEscape: () => {},
    front: () => 'narrative',
  });
  rep().querySelector<HTMLButtonElement>('.rr-toc-group__title')!.click();
  expect(shown).toEqual(['narrative']);
  expect(f.app.activeDoc).toBe('');
  expect(rep().classList.contains('is-folded')).toBe(false);
  expect(desc().classList.contains('is-folded')).toBe(true);
});

test('Contents marks the active reading trail for both Report sections and Description headings', async () => {
  const { f, toc } = await setupToc(
    '<section id="findings"><h2>Findings</h2><h3 id="f1">Lock</h3></section>',
    '## Design\n\nIntro\n\n### Token bucket\n\nBody',
  );
  // Report trail
  f.app.bus.emit('active-section', 'f1');
  expect(toc.element.querySelector('.rr-toc-item[data-id="findings"]')?.classList.contains('is-trail')).toBe(true);
  expect(toc.element.querySelector('.rr-toc-item[data-id="f1"]')?.classList.contains('is-active')).toBe(true);

  // Description trail (addressed by path)
  const h2 = f.app.descDoc.querySelector('h2')!;
  const h3 = f.app.descDoc.querySelector('h3')!;
  const h2Key = `${PR_DESCRIPTION}:${cssPathWithin(f.app.descDoc, h2)}`;
  const h3Key = `${PR_DESCRIPTION}:${cssPathWithin(f.app.descDoc, h3)}`;
  f.app.bus.emit('active-doc', PR_DESCRIPTION);
  f.app.bus.emit('active-section', h3Key);
  expect(toc.element.querySelector(`.rr-toc-item[data-id="${CSS.escape(h2Key)}"]`)?.classList.contains('is-trail')).toBe(true);
  expect(toc.element.querySelector(`.rr-toc-item[data-id="${CSS.escape(h3Key)}"]`)?.classList.contains('is-active')).toBe(true);
});

test('Contents omits Description when there is no PR description and shows thread roll-up chips only when threads exist', async () => {
  const { f, group } = await setupToc('<section id="s1"><h2>One</h2></section>');
  expect(group(PR_DESCRIPTION)).toBeNull();
  expect(group('')!.classList.contains('is-folded')).toBe(false);
  expect(group('')!.querySelector('.rr-toc-group__counts')).toBeNull();

  // Adding an open thread on the report renders the roll-up counts span
  f.app.state = {
    ...f.app.state,
    threads: [
      {
        id: 't1',
        status: 'open',
        createdRound: 1,
        anchor: { kind: 'doc', target: 's1' },
        messages: [{ id: 'm1', author: 'you', body: 'Check this', at: '2026-12-01T00:00:00Z', round: 1 }],
      },
    ],
  };
  f.app.bus.emit('state', f.app.state);
  expect(group('')!.querySelector('.rr-toc-group__counts--folded')).not.toBeNull();
});

test('Contents places a sub-section thread badge on that sub-section rather than its parent section', async () => {
  const { f, toc } = await setupToc(
    '<section id="summary"><h2>Summary</h2><section id="request-path"><h3>Request path</h3></section></section>',
  );
  f.app.state = {
    ...f.app.state,
    threads: [
      {
        id: 't_sub',
        status: 'open',
        createdRound: 1,
        anchor: { kind: 'doc', target: 'request-path' },
        messages: [{ id: 'm1', author: 'you', body: 'Question', at: '2026-12-01T00:00:00Z', round: 1 }],
      },
    ],
  };
  f.app.bus.emit('state', f.app.state);
  expect(toc.element.querySelector('.rr-toc-item[data-id="summary"] .rr-count-chip')).toBeNull();
  expect(toc.element.querySelector('.rr-toc-item[data-id="request-path"] .rr-count-chip')?.textContent?.trim()).toBe('1');
});
