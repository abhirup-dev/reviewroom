// Agent and team threads panel.
import { h, icon, plural, seg, threadBadge } from '../kernel/dom';
import { refIcon } from '../kernel/refs/browser';
import { anchorRef, parseRef } from '../kernel/refs/refs.shared';
import { PR_DESCRIPTION } from '../kernel/refs/refs.shared';
import { plainExcerpt } from '../kernel/markdown';
import type { Thread } from '../kernel/state/model.shared';
import { definePanel, setPanelTitle, type PanelInstance } from '../kernel/dock';
import { popMenu, menuItem, menuLabel } from '../kernel/menus';
import type { ReviewApp } from '../app';
import { starter, ThreadFilter, whereOf } from './filter';

// ======================================================================= Threads
class ThreadsPanel implements PanelInstance {
  element: HTMLElement;
  private body: HTMLElement;
  private head: HTMLElement;
  private convo: HTMLElement;
  private filter: 'open' | 'resolved' | 'all' | 'mine-pending';
  /** The Threads window's filter (filter.ts): source, where, who started it. */
  private f: ThreadFilter;
  private filterBtn: HTMLElement;
  private offs: (() => void)[] = [];
  /** `fixed`: one list (a phone's Open and Resolved tabs), without the Open/Resolved/All switch. */
  constructor(private app: ReviewApp, private fixed?: 'open' | 'resolved') {
    this.filter = fixed ?? 'open';
    this.f = new ThreadFilter(app);
    this.head = h('div', { class: 'rr-side-head' });
    // kept across renders: the filter menu stays anchored to it while toggles re-render the panel
    this.filterBtn = h('button', { class: 'rr-tool', 'aria-label': 'Filter threads', title: 'Filter threads', 'aria-haspopup': 'menu', onclick: () => this.f.menu(this.filterBtn, () => this.render()) }, icon('filter', 14));
    this.body = h('div', { class: 'rr-scroll rr-thread-list' });
    // the PR conversation isn't a thread on anything: it opens from a small button by the tools, not the list
    this.convo = h('button', { class: 'rr-convo-btn', title: 'PR conversation', 'aria-label': 'PR conversation', onclick: () => app.bus.emit('open-thread', { id: 'gh_conversation' }) });
    this.element = h('div', { class: 'rr-side' }, this.head, this.body);
    this.offs.push(app.bus.on('state', () => this.render()), app.bus.on('prefs', () => this.render()));
    this.render();
  }

  private item(t: Thread) {
    const app = this.app;
    const ref = anchorRef(t.anchor);
    const r = ref ? parseRef(ref) : null;
    return h(
      'button',
      { class: 'rr-thread-item' + (t.status === 'resolved' ? ' is-resolved' : ''), title: 'Open thread', onclick: () => {
          // a walkthrough step's thread: the player at that step, the thread over it
          if (t.anchor.kind === 'tour') app.bus.emit('walkthrough-open', { chapter: t.anchor.chapter, step: t.anchor.step });
          app.bus.emit('open-thread', { id: t.id });
        } },
      h(
        'div',
        { class: 'rr-thread-item__anchor' },
        h('span', { class: 'rr-chip__icon' }, r ? refIcon(r) : '•'),
        h('span', null, t.title ?? app.anchorLabel(t.anchor)),
        starter(t).key.startsWith('gh:') ? h('span', { class: 'rr-login-tag', title: 'Started on GitHub by ' + starter(t).label }, starter(t).label) : null,
        threadBadge(t, app.services.threads.hasReply(t)),
      ),
      h('div', { class: 'rr-thread-item__text' }, plainExcerpt(t.messages[0]?.body ?? '', 120)),
      h(
        'div',
        { class: 'rr-thread-item__meta' },
        h('span', null, plural(t.messages.length, 'message')),
        app.services.threads.hasReply(t) ? h('span', { class: 'rr-unread-tag', title: 'New reply this round' }, 'unread') : null,
        t.messages.some((m) => m.gh?.pending) ? h('span', { class: 'rr-pill rr-pill--draft', title: 'Posts when you submit the review' }, 'draft') : null,
        t.gh?.outdated ? h('span', { class: 'rr-pill', title: 'Code has changed' }, 'outdated') : null,
        t.status === 'resolved' ? h('span', { class: 'rr-pill rr-pill--ok' }, 'resolved') : null,
      ),
    );
  }

  private render() {
    const app = this.app;
    const every = app.services.threads.threads().filter((t) => !t.gh?.conversation);
    const all = every.filter((t) => this.f.matches(t));
    const convo = app.services.threads.threads().find((t) => t.gh?.conversation);
    this.convo.hidden = !convo;
    if (convo) this.convo.replaceChildren(threadBadge(convo));
    const count = (f: typeof this.filter) => all.filter((t) => this.match(t, f)).length;
    this.filterBtn.classList.toggle('is-on', this.f.narrowed() > 0);
    this.head.replaceChildren(
      h(
        'div',
        { class: 'rr-side-head__row' },
        this.fixed
          ? h('span', { class: 'rr-side-head__count' }, `${count(this.filter)} ${this.f.describe().replace('threads', count(this.filter) === 1 ? 'thread' : 'threads')}`)
          : seg(
          (['open', 'resolved', 'all'] as const).map((f) => ({ label: `${f[0].toUpperCase() + f.slice(1)} ${count(f)}`, title: { open: 'Open threads', resolved: 'Resolved threads', all: 'All threads' }[f], on: this.filter === f, onclick: () => { this.filter = f; this.render(); } })),
          { class: 'rr-seg rr-seg--small rr-seg--fill', 'aria-label': 'Which threads' },
        ),
        this.newBtn(),
        this.filterBtn,
        this.convo,
      ),
    );
    // the tab says how many are open, as Files says how many are viewed
    if (!this.fixed) setPanelTitle(app, 'threads', `Threads ${count('open')}`);
    const list = all.filter((t) => this.match(t, this.filter));
    // one list, in the order of where they are (the PR description, the report, the code, the walkthrough, the whole
    // PR), agent and GitHub threads together; each item's icon and badge say which, so no headings
    const place = (t: Thread) => (t.anchor.kind === 'doc' && t.anchor.target === PR_DESCRIPTION ? 0 : { report: 1, code: 2, walkthrough: 3, pr: 4 }[whereOf(t)]);
    const out: HTMLElement[] = list.map((t, i) => [place(t), i, t] as const).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(([, , t]) => this.item(t));
    if (!out.length)
      out.push(
        all.length ? h('div', { class: 'rr-empty' }, 'Nothing here.')
        : every.length ? h('div', { class: 'rr-empty' }, `No ${this.f.describe()}. `, h('button', { class: 'rr-link-btn', onclick: () => { this.f.showAll(); this.render(); } }, 'Show all threads'))
        : h('div', { class: 'rr-empty' }, 'No threads yet'),
      );
    this.body.replaceChildren(...out);
  }

  /** A comment about the whole PR: straight to the composer when only the agent can take it, else a menu of where it
   *  goes (the agent, or the PR conversation on GitHub), the side the review mode leaves out greyed with the reason. */
  private newBtn() {
    const app = this.app, targets = app.services.threads.commentTargets({ kind: 'general' });
    const go = (to: 'agent' | 'github') => app.compose({ kind: 'general' }, undefined, to);
    const btn: HTMLElement = h('button', {
      class: 'rr-tool', 'aria-label': 'Comment on the whole PR', title: 'Comment on PR',
      'aria-haspopup': targets.length > 1 ? 'menu' : null,
      onclick: () => targets.length > 1
        ? popMenu(btn, () => [menuLabel('Comment on the whole PR'), ...targets.map((b) => {
          const it = menuItem(b.label, () => go(b.to), { icon: b.to === 'agent' ? 'send' : 'github' });
          it.title = b.off ?? b.title;
          it.disabled = !!b.off;
          return it;
        })])
        : go('agent'),
    }, icon('chat', 14));
    return btn;
  }
  private match(t: Thread, f: typeof this.filter) {
    return f === 'all' || (f === 'open' ? t.status === 'open' : f === 'resolved' ? t.status === 'resolved' : true);
  }
  dispose() {
    this.offs.forEach((f) => f());
  }
}

definePanel({ id: 'threads', title: 'Threads', icon: 'thread', create: (app, params) => new ThreadsPanel(app, params.filter as 'open' | 'resolved' | undefined) });
