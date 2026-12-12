// Action menus and interactive popovers shared by shell and feature views.
import { h, icon, placeNear } from './dom';

type MenuOptions = {
  point?: { x: number; y: number };
  onClose?: () => void;
  returnFocus?: HTMLElement;
  placement?: Parameters<typeof placeNear>[2];
  focus?: boolean;
  ready?: Promise<void>;
  /** Stable owner when a virtualized opener may be replaced during loading. */
  owner?: HTMLElement;
};

type Build = (close: () => void) => (HTMLElement | null)[];

let activeMenu: (() => void) | undefined;

export function popMenu(anchor: HTMLElement, build: Build, options: MenuOptions = {}) {
  activeMenu?.();
  const context = options.point;
  const rect = anchor.getBoundingClientRect();
  const owner = options.owner ?? anchor;
  const dialog = owner.closest('dialog');
  let closed = false;
  let selected: (() => void) | undefined;
  const abort = new AbortController();
  const pending = new AbortController();
  const close = () => {
    if (closed) return;
    closed = true;
    if (activeMenu === close) activeMenu = undefined;
    pending.abort();
    abort.abort();
    if (!context) anchor.setAttribute('aria-expanded', 'false');
    options.onClose?.();
  };
  activeMenu = close;
  const nodes = build(close).filter((node): node is HTMLElement => node !== null);
  cancelPendingOnDismiss(owner, close, pending.signal);
  void open().catch(close);
  return close;

  async function open() {
    if (options.ready) await options.ready;
    if (!canPresent()) { close(); return; }
    const rows = menuRows(nodes);
    if (!rows.some((row) => actions.has(row))) { close(); return; }
    const invoke = (window as { __TAURI_INTERNALS__?: { invoke: (cmd: string, args: object) => Promise<number | null> } }).__TAURI_INTERNALS__?.invoke;
    if (invoke) {
      const point = context ?? { x: rect.left, y: options.placement?.startsWith('top') ? rect.top : rect.bottom };
      if (!context) anchor.setAttribute('aria-expanded', 'true');
      try {
        const index = await invoke('popup_page_menu', {
          rows: rows.map((row) => {
            const action = actions.get(row);
            return action ? { label: action.nativeLabel, checked: action.checked ?? false, enabled: true }
              : { label: row.textContent, checked: false, enabled: false };
          }),
          ...point,
        });
        if (!canPresent()) { close(); return; }
        selected = index === null ? undefined : actions.get(rows[index])?.run;
        finish();
        return;
      } catch {
        // Older app builds and pages outside the native capability use the web menu.
      }
    }
    await openWeb(rows);
  }

  function canPresent() {
    return !closed && owner.isConnected && (!dialog || dialog.open);
  }

  async function openWeb(rows: HTMLElement[]) {
    await import('@ui-sdk/web/menu');
    if (!canPresent()) { close(); return; }

    const [side, align] = (options.placement ?? (context ? 'bottom-start' : 'bottom-end')).split('-');
    const content = h('ui-menu-content', { class: 'rr-menu', side, align, 'side-offset': 6, 'collision-padding': 8 });
    const menu = h('ui-menu', { onaction: (e: CustomEvent<{ value: string }>) => {
      selected = actions.get(rows[Number(e.detail.value)])?.run;
    } }, content);
    let group: HTMLElement = content;
    rows.forEach((row, index) => {
      const action = actions.get(row);
      if (!action) {
        group = h('ui-menu-group', null, h('ui-menu-group-label', { class: row.className }, row.textContent));
        content.append(group);
        return;
      }
      const attributes = { class: row.className, value: index, label: action.label, title: row.title || undefined };
      const item = action.checked === undefined
        ? h('ui-menu-item', attributes, ...row.childNodes)
        : h('ui-menu-checkbox-item', { ...attributes, checked: action.checked, 'close-on-select': true }, ...row.childNodes);
      if (action.checked !== undefined) item.addEventListener('checkedchange', () => { selected = action.run; });
      group.append(item);
    });
    pending.abort();
    (dialog ?? document.body).append(menu);
    if (!context) anchor.setAttribute('aria-expanded', 'true');
    // A virtualized row can be replaced while the menu chunk loads.
    const reference = context ?? (anchor.isConnected ? anchor : { getBoundingClientRect: () => rect });
    await menu.api.open({ anchor: reference, signal: abort.signal, focus: options.focus === false ? 'none' : 'first' });
    const restore = content.contains(document.activeElement) || document.activeElement === document.body;
    menu.remove();
    finish(restore);
  }

  function finish(restore = false) {
    if (closed) return;
    // Action callbacks may open another menu or dismiss their owning panel.
    const run = selected;
    if (restore && options.focus !== false) (options.returnFocus ?? anchor).focus({ preventScroll: true });
    try { run?.(); } finally { close(); }
  }
}

/** A pending menu has no popup for the platform to dismiss. */
function cancelPendingOnDismiss(owner: HTMLElement, close: () => void, signal: AbortSignal) {
  const options = { capture: true, signal };
  document.addEventListener('pointerdown', close, options);
  document.addEventListener('click', close, options);
  document.addEventListener('focusin', (event) => {
    if (event.target instanceof Node && !owner.contains(event.target)) close();
  }, options);
  document.addEventListener('contextmenu', close, options);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') close();
  }, options);
  window.addEventListener('pagehide', close, options);
  window.addEventListener('popstate', close, options);
  window.addEventListener('hashchange', close, options);
  const observer = new MutationObserver(() => { if (!owner.isConnected) close(); });
  observer.observe(document, { childList: true, subtree: true });
  signal.addEventListener('abort', () => observer.disconnect(), { once: true });
}

/** Interactive controls which need to keep their own DOM and focus. */
export function popControls(anchor: HTMLElement, build: Build, options: MenuOptions = {}) {
  activeMenu?.();
  document.querySelectorAll<HTMLElement>('.rr-menu[popover]').forEach((m) => m.hidePopover());
  // a popover: click-away and Esc close it; it's removed once closed
  const menu = h('div', { class: 'rr-menu', role: 'group', popover: 'auto', onkeydown: (e: KeyboardEvent) => {
    arrows(e);
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
      (options.returnFocus ?? anchor).focus({ preventScroll: true });
    }
  }, ontoggle: (e: ToggleEvent) => {
    if (!options.point) anchor.setAttribute('aria-expanded', String(e.newState === 'open'));
    if (e.newState === 'closed') {
      menu.remove();
      options.onClose?.();
    }
  } });
  const close = () => { if (menu.matches(':popover-open')) menu.hidePopover(); };
  menu.append(...(build(close).filter(Boolean) as HTMLElement[]));
  (anchor.closest('dialog') ?? document.body).append(menu); // outside an open modal dialog it would be inert
  menu.showPopover();
  const point = options.point;
  const ref = point ? { contextElement: anchor, getBoundingClientRect: () => new DOMRect(point.x, point.y, 0, 0) } : anchor;
  void placeNear(ref, menu, options.placement ?? (point ? 'bottom-start' : 'bottom-end'), 6, 8);
  if (options.focus !== false) (menu.querySelector('button') as HTMLElement | null)?.focus();
  return close;
}
/** Up/Down/Home/End between a menu's items. */
function arrows(e: KeyboardEvent) {
  const items = [...(e.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('[role=menuitem]:not(:disabled)')];
  const i = items.indexOf(document.activeElement as HTMLElement);
  const to = ({ ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: -1 } as Record<string, number>)[e.key];
  if (to === undefined || !items.length) return;
  e.preventDefault();
  items.at(to % items.length)?.focus();
}
/** A menu row: its icon or check, the label, a hint after it. With `field`, a value shown under its name instead: the
 *  name on the left, the value (cut short, mono for refs and paths), the icon on the right, as the row's action. */
const actions = new WeakMap<HTMLElement, { label: string; nativeLabel: string; checked?: boolean; run: () => void }>();
const headings = new WeakSet<HTMLElement>();

function menuRows(nodes: Iterable<Element>): HTMLElement[] {
  const rows: HTMLElement[] = [];
  for (const node of nodes) {
    if (!(node instanceof HTMLElement)) continue;
    if (actions.has(node) || headings.has(node)) rows.push(node);
    else rows.push(...menuRows(node.children));
  }
  return rows;
}

export const menuItem = (label: string | Node, fn: () => void, opts: { hint?: string; nativeHint?: string; checked?: boolean; icon?: Parameters<typeof icon>[0]; field?: string; mono?: boolean; title?: string } = {}) => {
  const text = typeof label === 'string' ? label : label.textContent ?? '';
  const row = opts.field
    ? h('button', { class: 'rr-menu__item rr-menu__item--field', role: 'menuitem', title: opts.title, onclick: fn }, h('span', { class: 'rr-menu__field' }, opts.field), h('span', { class: 'rr-menu__value' + (opts.mono ? ' rr-menu__value--mono' : '') }, label), opts.icon ? icon(opts.icon, 14) : null)
    : h('button', { class: 'rr-menu__item', role: 'menuitem', title: opts.title, onclick: fn }, h('span', { class: 'rr-menu__check' }, opts.checked ? icon('check', 12) : opts.icon ? icon(opts.icon, 14) : ''), h('span', { class: 'rr-menu__label' }, label), opts.hint ? h('span', { class: 'rr-menu__hint' }, opts.hint) : null);
  const accessibleLabel = opts.field ? `${opts.field}: ${text}` : text;
  const nativeHint = opts.nativeHint ?? opts.hint;
  const nativeLabel = nativeHint ? `${accessibleLabel} (${nativeHint})` : accessibleLabel;
  actions.set(row, { label: accessibleLabel, nativeLabel, checked: opts.checked, run: fn });
  return row;
};
export const menuLabel = (t: string) => {
  const row = h('div', { class: 'rr-menu__label-row' }, t);
  headings.add(row);
  return row;
};

