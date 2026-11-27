// The desktop's palette (⌘P, ⌘K): go to anything in the review, or narrow it by a prefix (@ symbols, # threads,
// > commands, / code text). Rows come from palette.ts; the phone keeps the shared palette (overlays.ts) and its variant.
import { h, icon, icons, debounce, backdropCloses, avatarUrl, plural } from '../kernel/dom';
import { CLAWD } from '../kernel/clawd';
import { keyLabel } from '../kernel/commands';
import { ensurePanel } from '../kernel/dock';
import { plainExcerpt } from '../kernel/markdown';
import { parseRef } from '../kernel/refs/refs.shared';
import type { SymbolTier } from '../kernel/state/model.shared';
import type { ReviewApp } from '../app';
import { listKeys, reportSections } from './overlays';
import { catalogue, parseQuery, PREFIXES, rank, symbolTargets, textTargets, type Mode, type Ranked, type Reveal } from './palette';

type Kind = Ranked['kind'];
const KIND_NAME: Record<Kind, string> = { command: 'Command', file: 'File', document: 'Document', section: 'Section', thread: 'Thread', slide: 'Walkthrough slide', symbol: 'Symbol', text: 'Code', link: 'Link' };
const KIND_ICON: Record<Kind, keyof typeof icons> = { command: 'chevron', file: 'files', document: 'doc', section: 'section', thread: 'thread', slide: 'play', symbol: 'symbol', text: 'search', link: 'link' };
const HEADING: Record<Kind, string> = { command: 'Commands', file: 'Files', document: 'Review', section: 'Sections', thread: 'Threads', slide: 'Walkthrough', symbol: 'Symbols', text: 'Code', link: 'Link' };
// A symbol's kind (as sem names it) as a letter, coloured by family; the kind is also in the row's name
type Family = 'fn' | 'type' | 'value';
const GLYPH = new Map<string, [string, Family]>([
  ['function', ['ƒ', 'fn']], ['method', ['m', 'fn']], ['getter', ['g', 'fn']], ['setter', ['s', 'fn']], ['constructor', ['c', 'fn']],
  ['class', ['C', 'type']], ['interface', ['I', 'type']], ['type', ['T', 'type']], ['struct', ['S', 'type']], ['enum', ['E', 'type']], ['trait', ['T', 'type']], ['module', ['M', 'type']], ['namespace', ['N', 'type']],
  ['constant', ['K', 'value']], ['variable', ['v', 'value']], ['field', ['f', 'value']], ['property', ['p', 'value']], ['array', ['a', 'value']], ['object', ['o', 'value']],
]);
/** Why a symbol ranks high, as a tag; the rest of the repository has none. */
const TIER: Partial<Record<SymbolTier, [label: string, title: string]>> = {
  changed: ['changed', 'This change touches it'],
  documented: ['in review', 'The report or walkthrough links it'],
  nearby: ['nearby', 'Within two calls of changed or linked code'],
};
const MODE_LABEL: Record<Mode, string> = { all: 'All', symbols: 'Symbols', threads: 'Threads', commands: 'Commands', text: 'Code text' };
const PREFIX_OF = Object.fromEntries(PREFIXES.map(([p, m]) => [m, p])) as Record<Mode, string | undefined>;
const isRemote = (m: Mode) => m === 'symbols' || m === 'text';

/** The row's leading mark: who wrote it, what file type, which symbol kind. */
function rowMark(it: Ranked): HTMLElement {
  const o = it.origin;
  if (o?.kind === 'github')
    return h('span', { class: 'rr-palette__kind', title: o.login ?? 'GitHub' }, o.avatar ? h('img', { class: 'rr-palette__avatar', src: avatarUrl(o.avatar, 36), alt: '', loading: 'lazy' }) : icon('github', 14));
  if (o?.kind === 'agent') return h('span', { class: 'rr-palette__kind', title: 'With the agent' }, h('img', { class: 'rr-palette__avatar rr-palette__avatar--agent', src: CLAWD, alt: '' }));
  if (o?.kind === 'review') return h('span', { class: 'rr-palette__kind rr-palette__kind--mark', title: 'Review document' }, 'rr');
  if (it.kind === 'symbol') {
    const [g, fam] = GLYPH.get(it.symbolKind ?? '') ?? [it.symbolKind?.[0] ?? '•', 'value'];
    return h('span', { class: `rr-palette__kind rr-palette__kind--sym rr-palette__kind--${fam}`, title: it.symbolKind }, g);
  }
  if (it.kind === 'file' && it.lang) return h('span', { class: 'rr-palette__kind rr-palette__kind--lang', title: '.' + it.lang }, it.lang.slice(0, 4));
  return h('span', { class: `rr-palette__kind rr-palette__kind--${it.kind}` }, icon(KIND_ICON[it.kind], 12));
}

/** Rows under headings (a command's group, else its kind), groups in the order their best row ranks. */
const byHeading = (rows: Ranked[]): [string, Ranked[]][] => {
  const groups = new Map<string, Ranked[]>();
  for (const it of rows) {
    const g = (it.kind === 'command' && it.detail) || HEADING[it.kind];
    groups.set(g, [...(groups.get(g) ?? []), it]);
  }
  return [...groups];
};

export function mountDesktopPalette(app: ReviewApp) {
  const input = h('input', { class: 'rr-palette__input', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'rr-palette-list', 'aria-label': 'Go to anything', autocomplete: 'off', spellcheck: 'false' });
  const modes = h('div', { class: 'rr-palette__modes', role: 'group', 'aria-label': 'Search in' });
  const notice = h('div', { class: 'rr-palette__notice', role: 'status', hidden: true });
  const list = h('div', { class: 'rr-palette__list', id: 'rr-palette-list', role: 'listbox', 'aria-label': 'Results' });
  const hint = h('div', { class: 'rr-palette__hint' });
  // Esc and the backdrop close it too, without a pick
  const box = h('dialog', { class: 'rr-palette', 'aria-label': 'Go to anything', onmousedown: backdropCloses, onclose: () => close() }, input, modes, notice, list, hint);
  document.body.append(box);
  let items: Ranked[] = [];
  let sel = 0;
  let pick: ((ref: string | null) => void) | null = null;
  // server results (symbols, code text) for the query `remoteFor`; a newer query aborts the older request
  let remote: Ranked[] = [];
  let remoteFor = '';
  let note = '';
  let ctl: AbortController | undefined;
  let reqId = 0;

  const close = (result: string | null = null) => {
    const p = pick;
    pick = null;
    ctl?.abort();
    box.close();
    p?.(result);
  };

  const at: Reveal = {
    inDiff: (path) => app.files.some((f) => f.path === path),
    reveal: (path, line, view) => app.bus.emit('reveal-code', { path, side: 'head', start: line, end: line, view }),
  };

  const local = (q: string): Ranked[] => {
    const { mode, text } = parseQuery(q);
    const desc = app.github?.description;
    const found = rank(
      catalogue(
        {
          commands: pick ? [] : app.commands.all(),
          files: app.files,
          // an id-only section is named by what it is ("Table in Proto & storage"), not its bare id
          sections: reportSections(app).map((s) => (s.title === s.id ? { id: s.id, title: app.describeDoc(s.id) } : s)),
          threads: app.services.threads.threads(),
          anchorLabel: (a) => app.anchorLabel(a),
          walkthrough: app.walkthrough,
          title: app.meta.title,
          description: desc ? { login: desc.login, avatar: desc.avatar } : null,
          plain: (md) => plainExcerpt(md, 4000),
          open: (ref) => void app.open(ref),
          showReport: () => ensurePanel(app, 'narrative'),
        },
        mode,
      ),
      text,
    );
    if (mode === 'all' && text.startsWith('rr:') && parseRef(text))
      found.unshift({ kind: 'link', label: 'Open ' + app.label(text), hay: text, ref: text, score: 999, run: () => void app.open(text) });
    return found;
  };

  /** Symbols for `text` (empty: what the review touches), and a line saying what the list is or why it's empty. */
  const findSymbols = async (text: string, signal: AbortSignal): Promise<[Ranked[], string]> => {
    const res = await app.services.code.symbols(text, { limit: 100, signal });
    if (!res) return [[], 'Symbols need the local reviewroom server: this review has no symbol index.'];
    if (res.error) return [[], 'Could not index the repository’s symbols: ' + res.error];
    const total = Object.values(res.tiers).reduce((a, b) => a + b, 0);
    const rows = symbolTargets(res.symbols, at);
    if (text) return [rows, rows.length ? '' : 'No symbol matches.'];
    if (!total) return [rows, 'The repository declares no symbols.'];
    return [rows, (rows.length ? 'Closest to this change first. ' : 'This change touches no symbols. ') + `Type to search ${plural(total, 'symbol')} in the repository.`];
  };

  const searchRemote = debounce(async (q: string, id: number) => {
    const { mode, text } = parseQuery(q);
    const key = app.range.key;
    const c = (ctl = new AbortController());
    let rows: Ranked[] = [];
    let msg = '';
    try {
      if (mode === 'symbols') [rows, msg] = await findSymbols(text, c.signal);
      else if (text.length >= 2) rows = textTargets((await app.services.code.search(text)).slice(0, 40), at);
      else msg = 'Type to search the code…';
    } catch (e) {
      if (c.signal.aborted) return;
      msg = 'Search failed: ' + (e instanceof Error ? e.message : String(e));
    }
    // a newer query, or another diff range, owns the list now
    if (id !== reqId || key !== app.range.key || !box.open) return;
    remote = rows;
    remoteFor = q;
    note = msg;
    paint();
  }, 160);

  const row = (it: Ranked, n: number) => {
    const tier = it.tier && TIER[it.tier];
    // a command's heading says what it is: no mark, no group beside it
    const command = it.kind === 'command';
    return h(
      'div',
      {
        id: 'rr-palette-opt-' + n,
        class: 'rr-palette__item' + (n === sel ? ' is-sel' : ''),
        role: 'option',
        'aria-selected': String(n === sel),
        'aria-label': [KIND_NAME[it.kind] + (it.symbolKind ? ` (${it.symbolKind})` : ''), it.label, it.detail, tier?.[0]].filter(Boolean).join(', '),
        onmousemove: () => n !== sel && ((sel = n), paint()),
        onclick: () => choose(n),
      },
      command ? null : rowMark(it),
      h('span', { class: 'rr-palette__label' }, it.label),
      tier ? h('span', { class: 'rr-palette__tag', title: tier[1] }, tier[0]) : null,
      it.detail && !command ? h('span', { class: 'rr-palette__detail', title: it.detail }, it.detail) : null,
      it.keys?.length ? h('kbd', null, keyLabel(it.keys[0])) : null,
    );
  };

  const paint = () => {
    const q = input.value;
    const { mode, text } = parseQuery(q);
    const remoteMode = isRemote(mode);
    const waiting = remoteMode && remoteFor !== q;
    const found = (remoteMode ? remote : local(q)).filter((i) => !pick || i.ref).slice(0, 60);
    // everything, and commands, under headings; one kind (and the server's order) without
    const groups: [string, Ranked[]][] = mode === 'all' || mode === 'commands' ? byHeading(found) : [['', found]];
    items = groups.flatMap(([, g]) => g);
    sel = Math.min(sel, Math.max(0, items.length - 1));
    let n = 0;
    list.replaceChildren(...groups.flatMap(([label, g]) => [...(label ? [h('div', { class: 'rr-group-label rr-palette__group' }, label)] : []), ...g.map((it) => row(it, n++))]));
    input.setAttribute('aria-activedescendant', items.length ? 'rr-palette-opt-' + sel : '');
    const typing = mode === 'text' && text.length < 2;
    const msg = waiting ? (typing ? 'Type to search the code…' : mode === 'symbols' ? 'Finding symbols… the first search indexes the repository' : 'Searching…') : note;
    notice.hidden = !msg || !remoteMode;
    notice.classList.toggle('is-busy', waiting && !typing);
    notice.textContent = msg;
    if (!items.length && notice.hidden) list.append(h('div', { class: 'rr-empty' }, 'No matches'));
    list.querySelector('.is-sel')?.scrollIntoView({ block: 'nearest' });
    // the modes as chips: the same as typing their prefix
    modes.replaceChildren(
      ...(['all', ...PREFIXES.map(([, m]) => m)] as Mode[])
        .filter((m) => !pick || m !== 'commands')
        .map((m) =>
          h('button', { class: 'rr-palette__mode', type: 'button', 'aria-pressed': String(m === mode), title: PREFIX_OF[m] ? `Type ${PREFIX_OF[m]} to search ${MODE_LABEL[m].toLowerCase()}` : 'Files, sections, threads, slides and commands', onclick: () => setMode(m) },
            PREFIX_OF[m] ? h('kbd', null, PREFIX_OF[m]) : null,
            MODE_LABEL[m],
          ),
        ),
    );
    hint.replaceChildren(pick ? 'Pick something to link' : '', h('span', { class: 'rr-palette__keys' }, h('kbd', null, '↑↓'), ' move ', h('kbd', null, '↵'), pick ? ' link ' : ' open ', h('kbd', null, 'Esc'), ' close'));
  };

  const update = () => {
    sel = 0;
    reqId++;
    ctl?.abort();
    if (isRemote(parseQuery(input.value).mode)) searchRemote(input.value, reqId);
    paint();
  };
  const setMode = (m: Mode) => {
    input.value = (PREFIX_OF[m] ?? '') + parseQuery(input.value).text;
    input.focus();
    update();
  };

  const choose = (i: number) => {
    const it = items[i];
    if (!it) return;
    if (pick) return close(it.ref ?? null);
    close();
    it.run();
  };

  input.addEventListener('input', update);

  const move = listKeys(input, { count: () => items.length, enter: () => choose(sel), sel: () => sel, select: (i) => { sel = i; paint(); } });

  const open = (initial = '') => {
    if (box.open && !initial) return move(-1); // ⌘P again, or Ctrl+P ("up") off a Mac: keep the query
    input.value = initial;
    [remote, remoteFor, note] = [[], '', ''];
    input.placeholder = pick ? 'Link to a file, section, thread, slide or symbol…' : 'Go to a file, section, thread, slide or command…';
    if (!box.open) box.showModal();
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
    update();
  };
  app.openPalette = open;
  app.palettePrefixes = { commands: PREFIX_OF.commands!, symbols: PREFIX_OF.symbols!, threads: PREFIX_OF.threads, text: PREFIX_OF.text! };
  app.pickRef = () =>
    new Promise<string | null>((resolve) => {
      pick = resolve;
      open();
    });
  app.onDispose(() => { pick?.(null); ctl?.abort(); box.remove(); });
}
