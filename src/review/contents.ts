// Report contents and description headings.
import { trackScrollEdges } from '../kernel/scroll-edges';
import { h, icon, threadDot } from '../kernel/dom';
import { cssPathWithin } from '../kernel/refs/browser';
import { PR_DESCRIPTION } from '../kernel/refs/refs.shared';
import { openCentered } from './focus';
import { definePanel, ensurePanel, type PanelInstance } from '../kernel/dock';
import type { ReviewApp } from '../app';

/** A top-level report section's entries: its nested sections and its h3/h4 headings with ids. A nested section's own
 *  heading (its first h3/h4) is the section itself, so it is one entry, not two. */
export function reportSubsections(s: Element): Element[] {
  return [...s.querySelectorAll(':scope section[id], :scope h3[id], :scope h4[id]')].filter((el) => {
    const sec = el.parentElement;
    return !(el.tagName !== 'SECTION' && sec !== s && sec?.matches('section[id]') && sec.querySelector(':scope > h3, :scope > h4') === el);
  });
}

/** A Contents entry: a click opens its doc and scrolls to `at`, a double-click opens it big. */
const tocItem = (app: ReviewApp, at: { id: string; path?: string }, title: string, attrs: Record<string, string>, ...extra: (Node | null)[]) =>
  h(
    'button',
    { ...attrs, onclick: () => void app.open({ type: 'doc', ...at }), ondblclick: () => openCentered(app, { type: 'doc', ...at }) },
    h('span', { class: 'rr-toc-item__title' }, title),
    ...extra,
  );

/** What leads the Contents panel, above the outline: the presentation's (the desktop's walkthrough card). */
export interface ContentsLead {
  element: HTMLElement;
  dispose(): void;
}
const leadByApp = new WeakMap<ReviewApp, () => ContentsLead | null>();
/** Compose once during boot, before the layout mounts its panels. */
export function provideContentsLead(app: ReviewApp, make: () => ContentsLead | null) {
  leadByApp.set(app, make);
}

/** The walkthrough card's height as a pill, its slot's padding included, less a margin (slides.css). */
const LEAD_PILL = 40;

class TocPanel implements PanelInstance {
  element: HTMLElement;
  private body: HTMLElement;
  private offs: (() => void)[] = [];
  /** Manual chevron overrides (true = peeked open, false = collapsed); cleared when active-doc changes. */
  private peek = new Map<string, boolean>();
  constructor(private app: ReviewApp) {
    this.body = h('div', { class: 'rr-scroll rr-toc' });
    const lead = leadByApp.get(app)?.() ?? null;
    if (lead) this.offs.push(() => lead.dispose());
    this.element = h('div', { class: 'rr-side' }, lead?.element ?? null, this.body);
    this.offs.push(trackScrollEdges(this.body)); // its fades at the edges
    if (lead) this.compactLead(lead.element);
    const r = () => this.render();
    this.offs.push(
      app.bus.on('state', r),
      app.bus.on('prefs', r),
      app.bus.on('doc-ready', r),
      app.bus.on('active-doc', () => { this.peek.clear(); this.syncGroups(); }),
      app.bus.on('active-section', () => this.mark()),
    );
    this.render();
  }

  /** The lead (the walkthrough card) narrows to a pill once the outline is well scrolled, and opens out again back at
   *  the top. The outline holds still meanwhile: the room the card gives up comes off the scroll, so no line jumps. */
  private compactLead(lead: HTMLElement) {
    const b = this.body;
    let compact = false;
    const onScroll = () => {
      // narrow once scrolled past the room the card gives back (so the scroll it leaves is still above 0: no flip back)
      const next = compact ? b.scrollTop >= 1 : b.scrollTop > lead.offsetHeight - LEAD_PILL;
      if (next === compact) return;
      const before = lead.offsetHeight;
      compact = next;
      this.element.classList.toggle('is-scrolled', compact);
      if (compact) b.scrollTop = Math.max(2, b.scrollTop + lead.offsetHeight - before); // never quite the top: that opens it
    };
    b.addEventListener('scroll', onScroll, { passive: true });
    this.offs.push(() => b.removeEventListener('scroll', onScroll));
  }

  private isExpanded(docId: string, groupCount: number) {
    return this.peek.get(docId) ?? (groupCount === 1 || docId === this.app.activeDoc);
  }

  private render() {
    const { app } = this;
    const doc = app.doc;
    if (!doc) return;

    const dot = (ts: typeof app.state.threads) => threadDot(ts, 'in this section', ts.filter((t) => app.services.threads.hasReply(t)).length);
    const openReportThreads = app.state.threads
      .filter((t) => t.anchor.kind === 'doc' && t.status === 'open' && t.anchor.target !== PR_DESCRIPTION)
      .map((t) => ({ t, target: t.anchor.kind === 'doc' && t.anchor.target ? app.docElement(t.anchor.target) : null }));

    const reportItems: HTMLElement[] = [];
    for (const s of doc.querySelectorAll('section[id], [data-rr-section][id]')) {
      if (s.parentElement?.closest('section[id]')) continue; // nested handled below
      const subs = reportSubsections(s);
      const own = new Map<Element, typeof app.state.threads>([s, ...subs].map((el) => [el, []]));
      for (const { t, target } of openReportThreads) {
        if (!target || (s !== target && !s.contains(target))) continue;
        own.get([...subs].reverse().find((sub) => sub === target || sub.contains(target)) ?? s)!.push(t);
      }
      const title = app.docTitle(s.id) ?? s.id;
      // the round a section was added in, shown on hover only (toc.css)
      const added = (el: Element) => {
        const round = el.getAttribute('data-round');
        return round && round !== '1' ? h('span', { class: 'rr-toc-item__round' }, `round ${round}`) : null;
      };
      reportItems.push(
        tocItem(
          app,
          { id: s.id },
          title,
          { class: 'rr-toc-item', 'data-id': s.id, 'data-trail': s.id, title, 'data-keys': 'n,p' },
          added(s),
          dot(own.get(s)!),
        ),
      );
      let parent = '';
      for (const sub of subs) {
        const deep = sub.tagName === 'H4';
        if (!deep) parent = sub.id;
        const trail = [s.id, deep && parent ? parent : '', sub.id].filter(Boolean).join(' ');
        reportItems.push(
          tocItem(
            app,
            { id: sub.id },
            app.docTitle(sub.id) ?? sub.id,
            { class: 'rr-toc-item rr-toc-item--sub' + (deep ? ' rr-toc-item--deep' : ''), 'data-id': sub.id, 'data-trail': trail },
            added(sub),
            dot(own.get(sub)!),
          ),
        );
      }
    }
    if (!reportItems.length) reportItems.push(h('div', { class: 'rr-empty' }, 'This report has no sections.'));

    // the PR description's own headings (its ids are stripped, so they are addressed by path)
    let descTop = '', descMid = '';
    const descHeads = [...app.descDoc.querySelectorAll('h1, h2, h3, h4')].map((el) => {
      const path = cssPathWithin(app.descDoc, el);
      const key = `${PR_DESCRIPTION}:${path}`;
      const title = el.textContent?.trim() || 'Heading';
      const depth = /^H[12]$/.test(el.tagName) ? 0 : el.tagName === 'H3' ? (descTop ? 1 : 0) : descMid ? 2 : descTop ? 1 : 0;
      if (depth === 0) { descTop = key; descMid = ''; }
      else if (depth === 1) descMid = el.tagName === 'H3' ? key : '';
      const trail = depth === 0 ? [key] : depth === 1 ? [descTop, key] : [descTop, descMid, key];
      const cls = 'rr-toc-item' + (depth >= 1 ? ' rr-toc-item--sub' : '') + (depth === 2 ? ' rr-toc-item--deep' : '');
      return tocItem(app, { id: PR_DESCRIPTION, path }, title, { class: cls, 'data-id': key, 'data-trail': trail.join(' '), title });
    });

    const groups = [
      ...(app.github?.description || descHeads.length
        ? [{ id: PR_DESCRIPTION, panel: 'description', title: 'Description', items: descHeads.length ? descHeads : [h('div', { class: 'rr-empty' }, 'No headings in the description.')] }]
        : []),
      { id: '', panel: 'narrative', title: 'Report', items: reportItems },
    ];

    this.body.replaceChildren(
      ...groups.map((g) =>
        h(
          'div',
          { class: 'rr-toc-group', 'data-doc': g.id },
          h(
            'div',
            { class: 'rr-toc-group__head' },
            h(
              'button',
              { type: 'button', class: 'rr-toc-group__title', title: g.title, onclick: () => { this.peek.clear(); ensurePanel(app, g.panel); app.bus.emit('active-doc', g.id); } },
              g.title,
            ),
            h(
              'button',
              { type: 'button', class: 'rr-toc-group__toggle', 'aria-label': `Toggle ${g.title} outline`, onclick: () => { this.peek.set(g.id, !this.isExpanded(g.id, groups.length)); this.syncGroups(); } },
              icon('chevron', 12),
            ),
          ),
          h('div', { class: 'rr-toc-group__body' }, ...g.items),
        ),
      ),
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
      g.classList.toggle('is-current', docId === this.app.activeDoc);
      const toggle = g.querySelector<HTMLButtonElement>('.rr-toc-group__toggle');
      if (toggle) {
        toggle.setAttribute('aria-expanded', String(open));
        toggle.title = open ? 'Collapse outline' : 'Peek outline';
      }
    }
  }

  private mark() {
    const active = this.app.activeSection;
    const rows = [...this.body.querySelectorAll<HTMLElement>('.rr-toc-item[data-trail]')];
    const trail = rows.find((r) => r.dataset.id === active)?.dataset.trail?.split(' ') ?? [];
    for (const r of rows) {
      const t = r.dataset.trail!.split(' ');
      r.classList.toggle('is-active', r.dataset.id === active);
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
