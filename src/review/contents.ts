// Walkthrough contents, description headings, and pins.
import { h, icon, threadCounts } from '../kernel/dom';
import { cssPathWithin } from '../kernel/refs/browser';
import { PR_DESCRIPTION } from '../kernel/refs/refs.shared';
import { openCentered } from './focus';
import { definePanel, ensurePanel, type PanelInstance } from '../kernel/dock';
import type { ReviewApp } from '../app';

interface DocGroup {
  id: string;
  panel: string;
  title: string;
  items: HTMLElement[];
  counts: Node[];
  /** Report sections carry per-section thread chips; only show the roll-up chip while folded. */
  countsWhenFolded?: boolean;
}

// ======================================================================= Contents
/** A Contents entry: a click opens its doc and scrolls to `at`, a double-click opens it big. */
const tocItem = (app: ReviewApp, at: { id: string; path?: string }, title: string, attrs: Record<string, string>, ...extra: (Node | null)[]) =>
  h(
    'button',
    {
      ...attrs,
      onclick: () => {
        ensurePanel(app, at.id === PR_DESCRIPTION ? 'description' : 'narrative');
        app.bus.emit('reveal-doc', at);
      },
      ondblclick: () => openCentered(app, { type: 'doc', ...at }),
    },
    h('span', { class: 'rr-toc-item__title' }, title),
    ...extra,
  );

class TocPanel implements PanelInstance {
  element: HTMLElement;
  private body: HTMLElement;
  private offs: (() => void)[] = [];
  private active = '';
  private activeDoc = '';
  /** Manual chevron overrides (true = peeked open, false = collapsed); cleared when active-doc changes. */
  private peek = new Map<string, boolean>();
  constructor(private app: ReviewApp) {
    this.active = app.activeSection;
    this.activeDoc = app.activeDoc;
    this.body = h('div', { class: 'rr-scroll rr-toc' });
    this.element = h('div', { class: 'rr-side' }, this.body);
    const r = () => this.render();
    this.offs.push(
      app.bus.on('state', r),
      app.bus.on('prefs', r),
      app.bus.on('doc-ready', r),
      app.bus.on('active-doc', (docId) => {
        this.activeDoc = docId;
        this.peek.clear();
        this.syncGroups();
      }),
      app.bus.on('active-section', (id) => {
        this.active = id;
        this.mark();
      }),
    );
    this.render();
  }

  private isExpanded(docId: string, groupCount: number) {
    if (this.peek.has(docId)) return this.peek.get(docId)!;
    return groupCount === 1 || docId === this.activeDoc;
  }

  private render() {
    const app = this.app;
    const doc = app.doc;
    if (!doc) return;
    const reportItems: HTMLElement[] = [];
    const sections = doc.querySelectorAll('section[id], [data-rr-section][id]');
    const openReportThreads = app.state.threads
      .filter((t) => t.anchor.kind === 'doc' && t.status === 'open' && t.anchor.target !== PR_DESCRIPTION)
      .map((t) => ({ t, target: t.anchor.kind === 'doc' && t.anchor.target ? doc.querySelector(`#${CSS.escape(t.anchor.target)}`) : null }));
    sections.forEach((s) => {
      if (s.parentElement?.closest('section[id]')) return; // nested handled below
      const title = app.docTitle(s.id) ?? s.id;
      const round = s.getAttribute('data-round');
      const subs = [...s.querySelectorAll(':scope section[id], :scope h3[id], :scope h4[id]')];
      // Place each thread on the deepest Contents entry that contains its anchor, so sub-sections own their own count.
      const own = new Map<Element, typeof app.state.threads>([[s, []]]);
      for (const sub of subs) own.set(sub, []);
      for (const { t, target } of openReportThreads) {
        if (!target || (s !== target && !s.contains(target))) continue;
        const owner = [...subs].reverse().find((sub) => sub === target || sub.contains(target)) ?? s;
        own.get(owner)!.push(t);
      }
      reportItems.push(
        tocItem(
          app,
          { id: s.id },
          title,
          { class: 'rr-toc-item', 'data-id': s.id, 'data-trail': s.id, title: `Jump to “${title}” (double-click to open it big)`, 'data-keys': 'n,p' },
          round && round !== '1' ? h('span', { class: 'rr-round-badge', title: `Added or changed in round ${round}` }, 'R' + round) : null,
          ...threadCounts(own.get(s)!, 'in this section'),
        ),
      );
      // sub-sections and h3s one level in, h4s a level further, each with its trail: the ids from the section down to it
      let parent = '';
      subs.forEach((sub) => {
        const deep = sub.tagName === 'H4';
        if (!deep) parent = sub.id;
        const trail = [s.id, deep && parent ? parent : '', sub.id].filter(Boolean).join(' ');
        reportItems.push(
          tocItem(
            app,
            { id: sub.id },
            app.docTitle(sub.id) ?? sub.id,
            { class: 'rr-toc-item rr-toc-item--sub' + (deep ? ' rr-toc-item--deep' : ''), 'data-id': sub.id, 'data-trail': trail },
            ...threadCounts(own.get(sub)!, 'in this section'),
          ),
        );
      });
    });
    if (!reportItems.length) reportItems.push(h('div', { class: 'rr-empty' }, 'This report has no sections.'));

    // the PR description's own headings (its ids are stripped, so they are addressed by path)
    let descTop = '';
    let descMid = '';
    const descHeads = [...app.descDoc.querySelectorAll('h1, h2, h3, h4')].map((el) => {
      const path = cssPathWithin(app.descDoc, el);
      const key = `${PR_DESCRIPTION}:${path}`;
      const title = el.textContent?.trim() || 'Heading';
      let cls = 'rr-toc-item';
      let trail: string[];
      if (/^H[12]$/.test(el.tagName)) {
        descTop = key;
        descMid = '';
        trail = [key];
      } else if (el.tagName === 'H3') {
        if (descTop) {
          cls += ' rr-toc-item--sub';
          descMid = key;
          trail = [descTop, key];
        } else {
          descTop = key;
          descMid = '';
          trail = [key];
        }
      } else if (descMid) {
        cls += ' rr-toc-item--sub rr-toc-item--deep';
        trail = [descTop, descMid, key];
      } else if (descTop) {
        cls += ' rr-toc-item--sub';
        trail = [descTop, key];
      } else {
        trail = [key];
      }
      return tocItem(app, { id: PR_DESCRIPTION, path }, title, {
        class: cls,
        'data-id': key,
        'data-trail': trail.join(' '),
        title: `Jump to “${title}” in the PR description (double-click to open it big)`,
      });
    });

    const descThreads = app.state.threads.filter((t) => t.status === 'open' && t.anchor.kind === 'doc' && t.anchor.target === PR_DESCRIPTION);
    const reportThreads = app.state.threads.filter((t) => t.status === 'open' && t.anchor.kind === 'doc' && t.anchor.target !== PR_DESCRIPTION);

    const countNodes = (ts: typeof app.state.threads, where: string) =>
      threadCounts(ts, where).filter((x): x is HTMLSpanElement => !!x);

    const groups: DocGroup[] = [];
    if (app.github?.description || descHeads.length || descThreads.length) {
      groups.push({
        id: PR_DESCRIPTION,
        panel: 'description',
        title: 'Description',
        items: descHeads.length ? descHeads : [h('div', { class: 'rr-empty' }, 'No headings in the description.')],
        counts: countNodes(descThreads, 'in the PR description'),
      });
    }
    groups.push({
      id: '',
      panel: 'narrative',
      title: 'Report',
      items: reportItems,
      counts: countNodes(reportThreads, 'in the report'),
      countsWhenFolded: true,
    });

    const pins = app.state.pins;
    const groupNodes = groups.map((g) => {
      const toggle = h(
        'button',
        {
          type: 'button',
          class: 'rr-toc-group__toggle',
          'aria-label': `Toggle ${g.title} outline`,
          onclick: () => {
            this.peek.set(g.id, !this.isExpanded(g.id, groups.length));
            this.syncGroups();
          },
        },
        icon('chevron', 12),
      );
      const titleBtn = h(
        'button',
        {
          type: 'button',
          class: 'rr-toc-group__title',
          title: `Switch to ${g.title}`,
          onclick: () => {
            this.peek.clear();
            this.activeDoc = g.id;
            ensurePanel(app, g.panel);
            app.bus.emit('active-doc', g.id);
            this.syncGroups();
          },
        },
        h('span', { class: 'rr-toc-group__name' }, g.title),
        g.counts.length
          ? h('span', { class: 'rr-toc-group__counts' + (g.countsWhenFolded ? ' rr-toc-group__counts--folded' : '') }, ...g.counts)
          : null,
      );
      return h(
        'div',
        { class: 'rr-toc-group', 'data-doc': g.id },
        h('div', { class: 'rr-toc-group__head' }, toggle, titleBtn),
        h('div', { class: 'rr-toc-group__body' }, ...g.items),
      );
    });

    this.body.replaceChildren(
      // pinned first, at the top without a heading: what the reviewer chose to keep at hand
      ...pins.map((ref) =>
        h(
          'div',
          { class: 'rr-toc-item rr-toc-item--pin' },
          // unpins on a double-click (one stray click shouldn't), or Enter/Space from the keyboard (detail 0)
          h('button', { class: 'rr-pin-btn', 'aria-label': 'Unpin', title: 'Double-click to unpin', onclick: (e: MouseEvent) => e.detail === 0 && app.togglePin(ref), ondblclick: () => app.togglePin(ref) }, icon('pin', 12)),
          h('button', { class: 'rr-toc-item__title', title: 'Open (double-click to open it big)', onclick: () => app.open(ref), ondblclick: () => openCentered(app, ref) }, app.label(ref)),
        ),
      ),
      ...groupNodes,
    );
    this.syncGroups();
    this.mark();
  }

  private syncGroups() {
    const groups = [...this.body.querySelectorAll<HTMLElement>('.rr-toc-group')];
    for (const g of groups) {
      const docId = g.dataset.doc ?? '';
      const open = this.isExpanded(docId, groups.length);
      g.classList.toggle('is-folded', !open);
      g.classList.toggle('is-current', docId === this.activeDoc);
      const toggle = g.querySelector<HTMLButtonElement>('.rr-toc-group__toggle');
      if (toggle) {
        toggle.setAttribute('aria-expanded', String(open));
        toggle.title = open ? 'Collapse outline' : 'Peek outline';
      }
    }
  }

  /** Where the reader is: the leaf underlined, it and the headings above it bold, and the guides of its section (and of
   *  its h3, for an h4) firmer (toc.css). */
  private mark() {
    const rows = [...this.body.querySelectorAll<HTMLElement>('.rr-toc-item[data-trail]')];
    const trail = rows.find((r) => r.dataset.id === this.active)?.dataset.trail?.split(' ') ?? [];
    for (const r of rows) {
      const t = r.dataset.trail!.split(' ');
      r.classList.toggle('is-active', r.dataset.id === this.active);
      r.classList.toggle('is-trail', trail.includes(r.dataset.id!));
      r.classList.toggle('is-in', t.length > 1 && t[0] === trail[0]);
      r.classList.toggle('is-in-deep', t.length > 2 && t[1] === trail[1]);
    }
  }
  dispose() {
    this.offs.forEach((f) => f());
  }
}

definePanel({ id: 'toc', title: 'Contents', icon: 'toc', create: (app) => new TocPanel(app) });
