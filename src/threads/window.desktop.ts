// The Threads window (desktop): every thread in one place. A list on the left (this round's, Open, Resolved), the
// thread on the right; one thread on its own opens narrow and centred, and "All threads" widens it to the list. It
// replaces the Threads panel, the recap and the thread popup for threads that exist (a new comment still composes in
// the popup, view.ts). Its entry sits at the foot of Contents: how many threads, and whether the agent answered.
import { agentMark, h, icon } from '../kernel/dom';
import { AGENT } from '../kernel/agent';
import { plainExcerpt } from '../kernel/markdown';
import { anchorRef, parseRef, PR_DESCRIPTION } from '../kernel/refs/refs.shared';
import type { Thread } from '../kernel/state/model.shared';
import { currentRound, recapThreads } from '../kernel/state/ops.shared';
import { popMenu, menuItem, menuLabel } from '../kernel/menus';
import { canAnimate, grow, opener, settle, shrink } from '../kernel/morph';
import { busyDots } from '../review/generation';
import type { ReviewApp } from '../app';
import { threadView } from './view';
import { provideThreadsHost, type ThreadsTab } from './host';

type Where = 'code' | 'report' | 'walkthrough' | 'pr';
type By = 'me' | 'others';
const WHERE: Record<Where, string> = { code: 'Code', report: 'Report', walkthrough: 'Walkthrough', pr: 'PR' };
const BY: Record<By, string> = { me: 'Me', others: 'Others' };

const whereOf = (t: Thread): Where =>
  t.anchor.kind === 'tour' ? 'walkthrough'
  : t.anchor.kind === 'code' || t.anchor.kind === 'symbol' ? 'code'
  : t.anchor.kind === 'doc' && t.anchor.target !== PR_DESCRIPTION ? 'report'
  : 'pr';
const byOf = (t: Thread): By => {
  const m = t.messages[0];
  return m && (m.gh ? m.gh.canEdit : m.author === 'you') ? 'me' : 'others';
};
const who = (m: Thread['messages'][number]) => (m.gh ? m.gh.login : m.author === 'agent' ? AGENT.name : 'You');
const editing = (e: Event) => !!(e.target as Element).closest?.('input, textarea, [contenteditable="true"], .cm-editor');

/** This round's threads: open ones the agent answered this round, or that you wrote in last round. */
/** The round whose recap the reader has opened: the pill goes back to idle until the next one. */
const seenKey = (app: ReviewApp) => `reviewroom:recap-seen:${app.meta.routeId}`;
const recapSeen = (app: ReviewApp) => localStorage.getItem(seenKey(app)) === String(app.state.round);
const markRecapSeen = (app: ReviewApp) => {
  if (recapSeen(app)) return;
  localStorage.setItem(seenKey(app), String(app.state.round));
  app.bus.emit('state', app.state); // the pill repaints
};

function roundThreads(app: ReviewApp, ts: Thread[]) {
  if (app.state.round < 2) return [];
  const active = new Set(recapThreads(app.state).active.map((t) => t.id));
  return ts.filter((t) => t.status === 'open' && (app.services.threads.unreadAgent(t) || active.has(t.id)));
}

/** One thread in the list: where it is (a jump there), the question, the latest answer. */
/** Where a thread is (its ref, if it is anywhere, and its label) and what it asks. */
function placeOf(app: ReviewApp, t: Thread) {
  if (t.gh?.conversation) return { ref: null, code: false, where: 'PR conversation', question: plainExcerpt(t.messages[0]?.body ?? '', 140) };
  const ref = anchorRef(t.anchor);
  const r = ref ? parseRef(ref) : null;
  return {
    ref,
    code: !!r && (r.type === 'code' || r.type === 'sym'),
    where: ref ? app.label(ref) : (t.title ?? app.anchorLabel(t.anchor)),
    question: t.title ?? plainExcerpt(t.messages[0]?.body ?? '', 140),
  };
}

/** How much of the latest reply a list row shows (two lines at most). */
const REPLY_CHARS = 50;

function listItem(app: ReviewApp, t: Thread, on: boolean, select: () => void, jumped: () => void) {
  const { ref, code, where, question } = placeOf(app, t);
  const last = t.messages.length > 1 ? t.messages[t.messages.length - 1] : null;
  const agent = !!last && last.author === 'agent' && !last.gh;
  const unread = app.services.threads.unreadAgent(t);
  return h(
    'div',
    { class: 'rr-tw-item' + (on ? ' is-on' : ''), role: 'button', tabindex: '0', 'aria-current': on ? 'true' : null, 'data-thread': t.id, onclick: select, onkeydown: (e: KeyboardEvent) => e.key === 'Enter' && e.target === e.currentTarget && select() },
    h('span', { class: 'rr-tw-item__dot' + (unread ? ' is-on' : ''), title: unread ? `${AGENT.name} answered this round` : null }),
    h(
      'div',
      { class: 'rr-tw-item__main' },
      ref
        ? h('button', { class: 'rr-jump' + (code ? ' is-code' : ''), title: 'Go to ' + where, onclick: (e: Event) => { e.stopPropagation(); void app.open(ref); jumped(); } }, where, h('span', { class: 'rr-jump__go', 'aria-hidden': 'true' }, '↗'))
        : h('span', { class: 'rr-jump is-static' }, where),
      h('div', { class: 'rr-tw-item__q' }, question),
      // the latest reply under the question, after an elbow: the agent by its mark alone, anyone else by name
      last
        ? h('div', { class: 'rr-tw-item__a', title: `${who(last)} replied` }, agent ? agentMark(12) : h('b', null, who(last)), h('span', { class: 'rr-tw-item__said' }, plainExcerpt(last.body, REPLY_CHARS)))
        : null,
    ),
  );
}

type Source = 'agent' | 'github';

/** The filter's Show items on a GitHub PR: agent or GitHub threads, over what the review mode lists (null: the mode's).
 *  One always stays on. */
function sourceItems(app: ReviewApp, sources: Set<Source> | null, pick: (next: Set<Source>) => void) {
  if (!app.github?.ok) return [];
  const mode = app.prefs.reviewMode;
  const on = sources ?? new Set<Source>(mode === 'all' ? ['agent', 'github'] : [mode === 'team' ? 'github' : 'agent']);
  const toggle = (s: Source) => () => {
    const next = new Set(on);
    if (next.has(s) && next.size > 1) next.delete(s);
    else next.add(s);
    pick(next);
  };
  const all = app.services.threads.threads();
  return [
    menuLabel('Show'),
    menuItem('Agent threads', toggle('agent'), { checked: on.has('agent'), hint: String(all.filter((t) => !t.gh).length) }),
    menuItem('GitHub threads', toggle('github'), { checked: on.has('github'), hint: String(all.filter((t) => !!t.gh).length) }),
  ];
}

/** The list's search field; Escape with a query clears it and closes the field. */
const searchField = (value: string, onInput: (q: string) => void, onClear: () => void) =>
  h('input', {
    class: 'rr-input rr-input--quiet rr-tw__search', type: 'search', placeholder: 'Search threads', 'aria-label': 'Search threads', value,
    oninput: (e: Event) => onInput((e.target as HTMLInputElement).value),
    onkeydown: (e: KeyboardEvent) => { if (e.key === 'Escape' && (e.target as HTMLInputElement).value) { e.preventDefault(); e.stopPropagation(); onClear(); } },
  });

/** The thread pane with no thread picked: why, and what to do about it. */
function nonePane(any: boolean, narrowed: boolean, tab: ThreadsTab) {
  const [say, hint] = any ? ['Pick a thread on the left', 'j and k step through them']
    : narrowed ? ['No thread matches', 'Clear the search or the filter to see the rest']
    : [tab === 'resolved' ? 'No resolved threads yet' : 'No open threads', 'Select text or a line of code and comment to start one'];
  return h('div', { class: 'rr-empty rr-tw__none' }, icon('thread', 24), h('p', null, say), h('p', { class: 'rr-tw__none-hint' }, hint));
}

export function mountThreadsWindow(app: ReviewApp) {
  const threads = app.services.threads;
  let tab: ThreadsTab = 'open';
  let wide = false;
  let selected: string | null = null;
  const where = new Set<Where>();
  const by = new Set<By>();
  let sources: Set<Source> | null = null; // sourceItems
  let query = '';
  let searching = false;
  let pane: { id: string; el: HTMLElement; dispose(): void } | null = null;

  // it grows out of what opened it (the pill, a thread's marker) and shrinks back into it: Esc, ×, the backdrop
  let origin: Element | null = null;
  let closing = false;
  const box = h('dialog', {
    class: 'rr-modal rr-tw', 'aria-label': 'Threads', onclose: () => dropPane(),
    oncancel: (e: Event) => { e.preventDefault(); void hide(); },
    onmousedown: (e: MouseEvent) => { if (e.target === e.currentTarget) { e.preventDefault(); void hide(); } }, // the backdrop
  });
  document.body.append(box);
  async function hide() {
    if (!box.open || closing) return;
    closing = true;
    box.classList.add('is-closing');
    const pill = document.querySelector('.rr-tw-pill');
    await shrink(box, origin?.isConnected && !wide ? origin : pill);
    box.close();
    box.classList.remove('is-closing');
    closing = false;
  }
  const head = h('header', { class: 'rr-tw__head' });
  const listHead = h('div', { class: 'rr-tw__list-head' });
  const listBody = h('div', { class: 'rr-tw__items rr-scroll' });
  const list = h('section', { class: 'rr-tw__list', 'aria-label': 'Threads' }, listHead, listBody);
  const side = h('div', { class: 'rr-tw__thread' });
  box.append(head, list, side);

  /** The threads this review mode shows (Agent: the agent's, Team: GitHub's), the PR conversation among them. */
  const base = () => {
    const mode = app.github?.ok ? app.prefs.reviewMode : 'all';
    return threads.threads().filter((t) => (sources ? sources.has(t.gh ? 'github' : 'agent') : mode === 'all' || (mode === 'team') === !!t.gh));
  };
  const filtered = (ts: Thread[]) => {
    const q = query.trim().toLowerCase();
    return ts.filter(
      (t) =>
        (!where.size || where.has(whereOf(t))) &&
        (!by.size || by.has(byOf(t))) &&
        (!q || (t.title ?? '').toLowerCase().includes(q) || t.messages.some((m) => m.body.toLowerCase().includes(q))),
    );
  };
  const tabs = () => {
    const ts = filtered(base());
    return { round: roundThreads(app, ts), open: ts.filter((t) => t.status === 'open'), resolved: ts.filter((t) => t.status === 'resolved') };
  };
  /** The list's groups, in the order it shows them. */
  const groups = (): { label: string; ts: Thread[]; resolveAll?: boolean }[] => {
    const all = tabs();
    if (tab === 'round') {
      const answered = all.round.filter((t) => threads.unreadAgent(t));
      return [
        { label: 'Answered', ts: answered, resolveAll: answered.length > 1 },
        { label: 'Needs you', ts: all.round.filter((t) => !answered.includes(t)) },
      ];
    }
    const ts = all[tab];
    return (Object.keys(WHERE) as Where[]).map((w) => ({ label: WHERE[w], ts: ts.filter((t) => whereOf(t) === w) }));
  };
  const shown = () => groups().flatMap((g) => g.ts);

  const item = (t: Thread) => listItem(app, t, t.id === selected, () => { selected = t.id; render(); }, () => void hide());

  function resolveAll(ts: Thread[]) {
    for (const t of ts) void threads.setStatus(t.id, 'resolved');
    app.toast(`Resolved ${ts.length} threads`);
  }

  function filterMenu(btn: HTMLElement) {
    const ts = base();
    const toggle = <T,>(set: Set<T>, v: T) => () => { if (set.has(v)) set.delete(v); else set.add(v); render(); filterMenu(listHead.querySelector('.rr-tw__filter') as HTMLElement); };
    const n = (f: (t: Thread) => boolean) => String(ts.filter(f).length);
    const pick = (next: Set<Source>) => { sources = next; render(); filterMenu(listHead.querySelector('.rr-tw__filter') as HTMLElement); };
    popMenu(btn, () => [
      ...sourceItems(app, sources, pick),
      menuLabel('Where'),
      ...(Object.keys(WHERE) as Where[]).map((w) => menuItem(WHERE[w], toggle(where, w), { checked: where.has(w), hint: n((t) => whereOf(t) === w) })),
      menuLabel('Started by'),
      ...(Object.keys(BY) as By[]).map((b) => menuItem(BY[b], toggle(by, b), { checked: by.has(b), hint: n((t) => byOf(t) === b) })),
    ]);
  }

  function renderHead() {
    const all = tabs();
    const unread = all.round.filter((t) => threads.unreadAgent(t)).length;
    const tabBtn = (id: ThreadsTab, label: string, n: number) =>
      h(
        'button',
        { class: 'rr-tw-tab' + (tab === id ? ' is-on' : ''), role: 'tab', 'aria-selected': String(tab === id), onclick: () => { tab = id; selected = null; render(); } },
        id === 'round' && unread ? h('span', { class: 'rr-tw-item__dot is-on' }) : null,
        label,
        h('span', { class: 'rr-tw-tab__n' }, String(n)),
      );
    head.replaceChildren(
      h('span', { class: 'rr-tw__title' }, icon('thread', 15), 'Threads'),
      h(
        'div',
        { class: 'rr-tw__tabs', role: 'tablist' },
        all.round.length || tab === 'round' ? tabBtn('round', `Round ${app.state.round}`, all.round.length) : null,
        tabBtn('open', 'Open', all.open.length),
        tabBtn('resolved', 'Resolved', all.resolved.length),
      ),
      h('span', { class: 'rr-toolbar__spacer' }),
      h('button', { class: 'rr-icon-btn' + (searching ? ' is-on' : ''), title: 'Search threads', 'data-keys': '/', 'aria-label': 'Search threads', onclick: () => toggleSearch() }, icon('search', 14)),
      h('button', { class: 'rr-icon-btn', title: 'Close', 'data-keys': 'Escape', 'aria-label': 'Close', onclick: () => void hide() }, icon('close', 14)),
    );
  }

  function renderListHead() {
    const on = where.size + by.size + (sources ? 1 : 0);
    const filterBtn: HTMLElement = h(
      'button',
      { class: 'rr-btn rr-btn--small rr-btn--ghost rr-tw__filter' + (on ? ' is-on' : ''), title: 'Filter threads', 'aria-haspopup': 'menu', onclick: () => filterMenu(filterBtn) },
      icon('filter', 13),
      on ? `Filter · ${on}` : 'Filter',
    );
    const search = searching ? searchField(query, (q) => { query = q; renderList(); renderHead(); }, () => { query = ''; toggleSearch(false); }) : null;
    listHead.replaceChildren(
      ...[filterBtn,
      on ? h('button', { class: 'rr-btn rr-btn--small rr-btn--ghost', title: 'Show every thread', onclick: () => { where.clear(); by.clear(); sources = null; render(); } }, 'Clear') : null,
      search].filter((x) => x !== null),
    );
  }

  function toggleSearch(on = !searching) {
    searching = on;
    if (!on) query = '';
    render();
    if (on) listHead.querySelector<HTMLInputElement>('.rr-tw__search')?.focus();
  }

  function renderList() {
    const gs = groups().filter((g) => g.ts.length);
    const out: HTMLElement[] = [];
    for (const g of gs)
      out.push(
        h(
          'div',
          { class: 'rr-tw-group' },
          g.label,
          h('span', { class: 'rr-tw-group__n' }, String(g.ts.length)),
          g.resolveAll ? h('button', { class: 'rr-tw-group__act', title: 'Resolve answered threads', 'data-keys': 'shift+e', onclick: () => resolveAll(g.ts) }, icon('check', 12), 'Resolve all') : null,
        ),
        ...g.ts.map(item),
      );
    if (!out.length) out.push(h('div', { class: 'rr-empty' }, base().length ? 'Nothing here' : 'No threads yet'));
    listBody.replaceChildren(...out);
  }

  function dropPane() {
    pane?.dispose();
    pane = null;
  }

  function step(d: 1 | -1) {
    const ts = shown();
    const i = ts.findIndex((t) => t.id === selected);
    const next = ts[i + d];
    if (!next) return;
    selected = next.id;
    render();
    // into view within the list only: scrollIntoView would scroll the page under the dialog too
    const el = listBody.querySelector<HTMLElement>(`[data-thread="${CSS.escape(next.id)}"]`);
    if (el) {
      const top = el.offsetTop - listBody.offsetTop, bottom = top + el.offsetHeight;
      if (top < listBody.scrollTop) listBody.scrollTop = top;
      else if (bottom > listBody.scrollTop + listBody.clientHeight) listBody.scrollTop = bottom - listBody.clientHeight;
    }
  }

  function renderPane(focusComposer = false) {
    if (!selected || !threads.thread(selected)) {
      dropPane();
      side.replaceChildren(nonePane(shown().length > 0, !!(query || where.size || by.size || sources), tab));
      return;
    }
    if (pane?.id === selected && side.contains(pane.el)) return; // it keeps itself current
    dropPane();
    const id = selected;
    const v = threadView(app, {
      id,
      autofocus: focusComposer,
      onClose: wide ? undefined : () => void hide(),
      onResolve: () => void Promise.resolve(threads.setStatus(id, 'resolved')),
      window: {
        pager: () => {
          const ts = shown();
          const at = ts.findIndex((t) => t.id === id) + 1;
          return at ? { at, of: ts.length, prev: () => step(-1), next: () => step(1) } : null;
        },
        onAll: wide ? undefined : () => { wide = true; render(); settle(box); },
        onJump: () => void hide(),
      },
    });
    pane = { id, ...v };
    side.replaceChildren(v.el);
  }

  function render(focusComposer = false) {
    box.classList.toggle('is-one', !wide);
    if (wide && tab === 'round') queueMicrotask(() => markRecapSeen(app));
    // a thread that left this list (resolved, filtered out): the one now in its place
    const ts = shown();
    if (wide && (!selected || !ts.some((t) => t.id === selected))) selected = ts[Math.min(lastIndex, ts.length - 1)]?.id ?? null;
    lastIndex = Math.max(0, ts.findIndex((t) => t.id === selected));
    renderHead();
    renderListHead();
    renderList();
    renderPane(focusComposer);
  }
  let lastIndex = 0;

  /** Open it if it's closed: true when it just opened (and should grow, once laid out). */
  function show() {
    if (box.open && !closing) return false;
    if (canAnimate()) box.getAnimations().forEach((a) => a.cancel());
    box.classList.remove('is-closing');
    closing = false;
    origin = opener();
    if (!box.open) box.showModal();
    return true;
  }

  box.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || editing(e)) return;
    const t = selected ? threads.thread(selected) : undefined;
    if (e.key === 'j' || e.key === 'k') step(e.key === 'j' ? 1 : -1);
    else if (e.key === '/') toggleSearch(true);
    else if (e.key === 'e' && t?.status === 'open' && (!t.gh || t.gh.canResolve)) void threads.setStatus(t.id, 'resolved'); // as the Resolve button: not where GitHub refuses it
    else if (e.key === 'E' && tab === 'round') {
      const g = groups()[0];
      if (g.ts.length) resolveAll(g.ts);
    } else return;
    e.preventDefault();
  });

  const offs = [app.bus.on('state', () => box.open && render()), app.bus.on('prefs', () => box.open && render())];
  app.onDispose(() => { offs.forEach((f) => f()); dropPane(); box.remove(); });

  provideThreadsHost(app, {
    open(id, o) {
      const t = threads.thread(id);
      if (!t) return;
      selected = t.id;
      wide = false;
      // the tab that holds it, so the pager pages its neighbours
      tab = roundThreads(app, base()).some((x) => x.id === t.id) && tab === 'round' ? 'round' : t.status === 'resolved' ? 'resolved' : 'open';
      const fresh = show();
      render(o?.focusComposer);
      if (fresh) grow(box, origin);
    },
    list(to) {
      wide = true;
      tab = to ?? (roundThreads(app, filtered(base())).length ? 'round' : 'open');
      selected = null;
      const fresh = show();
      render();
      if (fresh) grow(box, origin);
    },
  });
}

/** The pill floating at the bottom right, over the panels: Threads and a few words on where they stand. In the comment
 *  colour once a round the agent answered is in, until its recap is opened; busy while the agent works on your feedback. */
/** The row at the bottom right the floating pills share: Threads, then Send on its right (when there is a queue). */
export function pillDock(): HTMLElement {
  return document.querySelector<HTMLElement>('body > .rr-pill-dock') ?? document.body.appendChild(h('div', { class: 'rr-pill-dock' }));
}

export function mountThreadsPill(app: ReviewApp, open: () => void) {
  const el = h('button', { class: 'rr-tw-pill', 'data-keys': 'g t', onclick: open });
  const paint = () => {
    const mode = app.github?.ok ? app.prefs.reviewMode : 'all';
    const ts = app.services.threads.threads().filter((t) => mode === 'all' || (mode === 'team') === !!t.gh);
    const openN = ts.filter((t) => t.status === 'open').length;
    const answered = ts.filter((t) => t.status === 'open' && app.services.threads.unreadAgent(t)).length;
    const recap = answered > 0 && !recapSeen(app);
    const busy = !app.services.threads.teamMode && currentRound(app.state)?.status === 'sent';
    el.className = 'rr-tw-pill' + (recap ? ' is-recap' : '') + (ts.length ? '' : ' is-none');
    el.title = recap ? `Round ${app.state.round}: ${AGENT.name} answered ${answered}. Open the recap` : busy ? `${AGENT.name} is answering your feedback` : 'All threads';
    el.replaceChildren(
      recap || busy ? agentMark(16, { working: busy && !recap }) : icon('thread', 14),
      h('span', { class: 'rr-tw-pill__label' }, recap ? `Round ${app.state.round} recap` : 'Threads'),
      h(
        'span',
        { class: 'rr-tw-pill__note' },
        recap ? `${answered} answered` : busy ? h('span', null, 'answering ', busyDots()) : ts.length ? `${openN} open` : 'none yet',
      ),
    );
  };
  paint();
  pillDock().prepend(el);
  const offs = [app.bus.on('state', paint), app.bus.on('prefs', paint)];
  app.onDispose(() => { offs.forEach((f) => f()); el.remove(); });
}
