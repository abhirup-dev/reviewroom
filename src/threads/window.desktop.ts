// The Threads window (desktop): every thread in one place. A list on the left (this round's, Open, Resolved), the
// thread on the right; one thread on its own opens narrow and centred, and "All threads" widens it to the list. It
// shows threads that exist; a new comment composes in the popup (view.ts). Its entry sits at the foot of Contents:
// how many threads, and whether the agent answered.
import { agentMark, authorMark, authorName, h, icon } from '../kernel/dom';
import { AGENT } from '../kernel/agent';
import { plainExcerpt } from '../kernel/markdown';
import { anchorRef, parseRef } from '../kernel/refs/refs.shared';
import type { Thread } from '../kernel/state/model.shared';
import { currentRound, recapThreads } from '../kernel/state/ops.shared';
import { canAnimate, grow, opener, settle, shrink } from '../kernel/morph';
import { busyDots } from '../review/generation';
import type { ReviewApp } from '../app';
import { threadView } from './view';
import { isSendQueue, provideThreadsHost, type SendQueue, type ThreadsTab } from './host';
import { ThreadFilter, WHERE, whereOf, type Where } from './filter';
import { authorOf, shows } from '../kernel/state/threads.shared';
import { otherQueue, queueCount, queueMark, queueName, queueSummary, stagedThreads, summaryTitle } from './staging';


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
  return ts.filter((t) => t.status === 'open' && (app.services.threads.hasReply(t) || active.has(t.id)));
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
  const by = last && authorOf(last);
  const unread = app.services.threads.hasReply(t);
  return h(
    'div',
    { class: 'rr-tw-item' + (on ? ' is-on' : ''), role: 'button', tabindex: '0', 'aria-current': on ? 'true' : null, 'data-thread': t.id, onclick: select, onkeydown: (e: KeyboardEvent) => e.key === 'Enter' && e.target === e.currentTarget && select() },
    h('span', { class: 'rr-talk-dot' + (unread ? ' is-new' : ''), title: unread ? 'New reply this round' : null }),
    h(
      'div',
      { class: 'rr-tw-item__main' },
      ref
        ? h('button', { class: 'rr-jump' + (code ? ' is-code' : ''), title: 'Go to ' + where, onclick: (e: Event) => { e.stopPropagation(); void app.open(ref); jumped(); } }, where, h('span', { class: 'rr-jump__go', 'aria-hidden': 'true' }, '↗'))
        : h('span', { class: 'rr-jump is-static' }, where),
      h('div', { class: 'rr-tw-item__q' }, question),
      // the latest reply under the question, after an elbow: the agent by its mark alone, anyone else by name
      last && by
        ? h('div', { class: 'rr-tw-item__a', title: `${authorName(by)} replied` }, by.kind === 'agent' ? authorMark(by, 12) : h('b', null, authorName(by)), h('span', { class: 'rr-tw-item__said' }, plainExcerpt(last.body, REPLY_CHARS)))
        : null,
    ),
  );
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
  const [say, hint] = any ? ['Pick a thread on the left', '']
    : narrowed ? ['No thread matches', 'Clear the search or the filter to see the rest']
    : [tab === 'resolved' ? 'No resolved threads yet' : 'No open threads', 'Select text or a line of code and comment to start one'];
  return h('div', { class: 'rr-empty rr-tw__none' }, icon('thread', 24), h('p', null, say), hint ? h('p', { class: 'rr-tw__none-hint' }, hint) : null);
}

function summaryRow(tab: SendQueue, active: boolean, select: () => void) {
  return h('button', {
    class: 'rr-tw-item rr-tw-summary' + (active ? ' is-on' : ''),
    'aria-current': active ? 'true' : null,
    onclick: select,
  }, queueMark(tab, 14), summaryTitle(tab));
}

function threadsHeader(
  app: ReviewApp, tab: ThreadsTab, all: Record<'round' | 'open' | 'resolved', Thread[]>,
  { searching, selectTab, toggleSearch, close }: { searching: boolean; selectTab: (tab: ThreadsTab) => void; toggleSearch: () => void; close: () => void },
) {
  const unread = all.round.filter((t) => app.services.threads.hasReply(t)).length;
  const tabBtn = (id: ThreadsTab, label: string, n: number) =>
    h(
      'button',
      { class: 'rr-tw-tab' + (tab === id ? ' is-on' : ''), role: 'tab', 'aria-selected': String(tab === id), 'data-tab': id, onclick: () => selectTab(id) },
      id === 'round' && unread ? h('span', { class: 'rr-talk-dot is-new' }) : null,
      isSendQueue(id) ? queueMark(id, 14) : null,
      label,
      h('span', { class: 'rr-tw-tab__n' }, String(n)),
    );
  return [
    h('span', { class: 'rr-tw__title' }, icon('thread', 15), 'Threads'),
    h(
      'div',
      { class: 'rr-tw__tabs', role: 'tablist' },
      all.round.length || tab === 'round' ? tabBtn('round', `Round ${app.state.round}`, all.round.length) : null,
      tabBtn('open', 'Open', all.open.length),
      tabBtn('resolved', 'Resolved', all.resolved.length),
      ...(['agent', 'github'] as const).flatMap(to => {
        const n = queueCount(app, to);
        return n || tab === to ? [tabBtn(to, queueName(to), n)] : [];
      }),
    ),
    h('span', { class: 'rr-toolbar__spacer' }),
    ...(isSendQueue(tab) ? [] : [h('button', { class: 'rr-icon-btn' + (searching ? ' is-on' : ''), title: 'Search threads', 'aria-label': 'Search threads', onclick: toggleSearch }, icon('search', 14))]),
    h('button', { class: 'rr-icon-btn', title: 'Close', 'aria-label': 'Close', onclick: close }, icon('close', 14)),
  ];
}

const placeGroups = (ts: Thread[]) => (Object.keys(WHERE) as Where[]).map(w => ({
  label: WHERE[w], ts: ts.filter(t => whereOf(t) === w),
}));

export function mountThreadsWindow(app: ReviewApp) {
  const threads = app.services.threads;
  let tab: ThreadsTab = 'open';
  let wide = false;
  let selected: string | null = null;
  const f = new ThreadFilter(app);
  // kept across renders: the filter menu stays anchored to it while its toggles re-render the list
  const filterBtn: HTMLElement = h('button', { class: 'rr-btn rr-btn--small rr-btn--ghost rr-tw__filter', title: 'Filter threads', 'aria-haspopup': 'menu', onclick: () => f.menu(filterBtn, render) });
  let query = '';
  let searching = false;
  let pane: (ReturnType<typeof threadView> & { id: string; wide: boolean; position: string }) | null = null;
  const summaries = new Map<SendQueue, ReturnType<typeof queueSummary>>();
  const dropSummaries = () => {
    for (const summary of summaries.values()) summary.dispose();
    summaries.clear();
  };

  // it grows out of what opened it (the pill, a thread's marker) and shrinks back into it: Esc, ×, the backdrop
  let origin: Element | null = null;
  let closing = false;
  const box = h('dialog', {
    class: 'rr-modal rr-tw', 'aria-label': 'Threads', onclose: () => { dropPane(); dropSummaries(); },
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
    if (!closing) return; // a new open interrupted the close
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

  /** The threads the filter lets through (filter.ts: by default the review mode's), the PR conversation among them,
   *  and the search. */
  const filtered = (status?: Thread['status']) => {
    const q = query.trim().toLowerCase();
    return f.inScope(threads.threads(), status).filter(t => !q || (t.title ?? '').toLowerCase().includes(q) || t.messages.some(m => m.body.toLowerCase().includes(q)));
  };
  const tabs = () => {
    const ts = filtered();
    return { round: roundThreads(app, ts), open: filtered('open'), resolved: filtered('resolved') };
  };
  /** The list's groups, in the order it shows them. */
  const groups = (): { label: string; ts: Thread[]; resolveAll?: boolean }[] => {
    if (isSendQueue(tab)) return placeGroups(stagedThreads(app, tab));
    const all = tabs();
    if (tab === 'round') {
      const answered = all.round.filter((t) => threads.hasReply(t));
      return [
        { label: 'Answered', ts: answered, resolveAll: answered.length > 1 },
        { label: 'Needs you', ts: all.round.filter((t) => !answered.includes(t)) },
      ];
    }
    return placeGroups(all[tab]);
  };
  const shown = () => groups().flatMap((g) => g.ts);

  const item = (t: Thread) => listItem(app, t, t.id === selected, () => { selected = t.id; render(); }, () => void hide());

  function resolveAll(ts: Thread[]) {
    for (const t of ts) void threads.setStatus(t.id, 'resolved');
    app.toast(`Resolved ${ts.length} threads`);
  }

  const renderHead = () => head.replaceChildren(...threadsHeader(app, tab, tabs(), { searching, selectTab, toggleSearch, close: () => void hide() }));

  function selectTab(to: ThreadsTab, focus = true) {
    tab = to;
    selected = null;
    render();
    if (focus) head.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus();
  }

  function renderListHead() {
    const on = f.narrowed();
    filterBtn.classList.toggle('is-on', on > 0);
    filterBtn.title = f.file ? `Filter threads in ${f.file}` : 'Filter threads';
    filterBtn.replaceChildren(icon('filter', 13), f.file
      ? h('span', { class: 'rr-tw__filter-file' }, f.file.split('/').pop())
      : on ? `Filter · ${on}` : 'Filter');
    const search = searching ? searchField(query, (q) => { query = q; renderList(); renderHead(); }, () => { query = ''; toggleSearch(false); }) : null;
    listHead.replaceChildren(
      ...[filterBtn,
      on ? h('button', { class: 'rr-btn rr-btn--small rr-btn--ghost', title: 'Clear thread filters', onclick: () => { f.clear(); render(); } }, 'Clear') : null,
      search].filter((x) => x !== null),
    );
  }

  function toggleSearch(on = !searching) {
    searching = on;
    if (!on) query = '';
    render();
    if (on) listHead.querySelector<HTMLInputElement>('.rr-tw__search')?.focus();
  }

  function selectSummary() {
    selected = null;
    render();
    listBody.querySelector<HTMLButtonElement>('.rr-tw-summary')?.focus();
  }

  function renderList() {
    const gs = groups().filter((g) => g.ts.length);
    const out: HTMLElement[] = [];
    if (isSendQueue(tab)) out.push(summaryRow(tab, !selected, selectSummary));
    for (const g of gs)
      out.push(
        h(
          'div',
          { class: 'rr-tw-group' },
          g.label,
          h('span', { class: 'rr-tw-group__n' }, String(g.ts.length)),
          g.resolveAll ? h('button', { class: 'rr-tw-group__act', title: 'Resolve answered threads', onclick: () => resolveAll(g.ts) }, icon('check', 12), 'Resolve all') : null,
        ),
        ...g.ts.map(item),
      );
    // what the review mode leaves out, with the way to see it
    const hidden = !out.length && !query && !f.narrowed() && threads.threads().length > f.inScope(threads.threads()).length;
    if (!out.length)
      out.push(
        hidden ? h('div', { class: 'rr-empty' }, `No ${f.describe()}. `, h('button', { class: 'rr-link-btn', onclick: () => { f.showAll(); render(); } }, 'Show all threads'))
        : h('div', { class: 'rr-empty' }, threads.threads().length ? 'Nothing here' : 'No threads yet'),
      );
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
    if (!selected && isSendQueue(tab)) {
      dropPane();
      const destination = tab;
      let summary = summaries.get(destination);
      if (!summary || (summary.round !== undefined && summary.round !== app.state.round)) {
        summary?.dispose();
        summary = queueSummary(app, destination, () => {
          if (!box.open || closing || tab !== destination) return;
          const next = otherQueue(destination);
          if (queueCount(app, next)) selectTab(next);
          else void hide();
        });
        summaries.set(destination, summary);
      }
      if (!side.contains(summary.el)) side.replaceChildren(summary.el);
      summary.refresh();
      return;
    }
    if (selected && f.file && !shown().some(t => t.id === selected)) selected = shown()[0]?.id ?? null;
    if (!selected || !threads.thread(selected)) {
      dropPane();
      side.replaceChildren(nonePane(shown().length > 0, !!query || f.narrowed() > 0, tab));
      return;
    }
    const id = selected;
    const pager = () => {
      const ts = shown();
      const at = ts.findIndex((t) => t.id === id) + 1;
      return at ? { at, of: ts.length, prev: () => step(-1), next: () => step(1) } : null;
    };
    const pg = pager();
    const position = pg ? `${pg.at}/${pg.of}` : '';
    if (pane?.id === id && pane.wide === wide && side.contains(pane.el)) {
      if (pane.position !== position) {
        pane.position = position;
        pane.refreshHeader();
      }
      return;
    }
    dropPane();
    const v = threadView(app, {
      id,
      autofocus: focusComposer,
      onClose: wide ? undefined : () => void hide(),
      onResolve: () => void Promise.resolve(threads.setStatus(id, 'resolved')),
      pager,
      window: {
        onAll: wide ? undefined : () => { wide = true; render(); settle(box); },
        onJump: () => void hide(),
      },
    });
    pane = { id, wide, position, ...v };
    side.replaceChildren(v.el);
  }

  function render(focusComposer = false) {
    box.classList.toggle('is-one', !wide);
    box.classList.toggle('is-queue', isSendQueue(tab));
    if (wide && tab === 'round') queueMicrotask(() => markRecapSeen(app));
    // a thread that left this list (resolved, filtered out): the one now in its place
    const ts = shown();
    if (wide && (!selected || !ts.some((t) => t.id === selected))) {
      selected = isSendQueue(tab) ? null : ts[Math.min(lastIndex, ts.length - 1)]?.id ?? null;
    }
    lastIndex = Math.max(0, ts.findIndex((t) => t.id === selected));
    renderHead();
    renderListHead();
    renderList();
    renderPane(focusComposer);
  }
  let lastIndex = 0;

  /** Open it if it's closed: true when it just opened (and should grow, once laid out). */
  function show(from: Element | null = opener()) {
    if (box.open && !closing) return false;
    if (canAnimate()) box.getAnimations().forEach((a) => a.cancel());
    box.classList.remove('is-closing');
    closing = false;
    origin = from;
    if (!box.open) box.showModal();
    return true;
  }

  const offs = [app.bus.on('state', () => box.open && render()), app.bus.on('prefs', () => box.open && render())];
  app.onDispose(() => { offs.forEach((f) => f()); dropPane(); dropSummaries(); box.remove(); });

  provideThreadsHost(app, {
    open(id, o) {
      const t = threads.thread(id);
      if (!t) return;
      if (f.file) f.clear();
      selected = t.id;
      wide = !!o?.file;
      // the tab that holds it, so the pager pages its neighbours
      tab = roundThreads(app, threads.threads()).some((x) => x.id === t.id) && tab === 'round' ? 'round' : t.status === 'resolved' ? 'resolved' : 'open';
      if (o?.file) {
        f.forFile(o.file);
        query = '';
        searching = false;
        tab = 'open';
      }
      dropPane();
      const fresh = show();
      render(o?.focusComposer);
      if (fresh) grow(box, origin);
    },
    list(to) {
      if (f.file) f.clear();
      wide = true;
      tab = to ?? (roundThreads(app, filtered()).length ? 'round' : 'open');
      selected = null;
      const fresh = show(to && isSendQueue(to) ? opener() : document.querySelector('.rr-tw-pill'));
      selectTab(tab, isSendQueue(tab));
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
  const el = h('button', { class: 'rr-tw-pill', onclick: open });
  const paint = () => {
    const listed = app.services.threads.listedSources();
    const ts = app.services.threads.threads().filter((t) => shows(listed, t));
    const openN = ts.filter((t) => t.status === 'open').length;
    const answered = ts.filter((t) => t.status === 'open' && app.services.threads.hasReply(t)).length;
    const recap = answered > 0 && !recapSeen(app);
    const busy = !app.services.threads.teamMode && currentRound(app.state)?.status === 'sent';
    el.className = 'rr-tw-pill' + (recap ? ' is-recap' : '');
    el.title = recap ? `Round ${app.state.round}: ${answered} new ${answered === 1 ? 'reply' : 'replies'}. Open the recap` : busy ? `${AGENT.name} is answering your feedback` : 'All threads';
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
