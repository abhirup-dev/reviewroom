// One tooltip system for the whole app (and the agent's own HTML).
//
// Any element with `title` or `data-tip` gets a styled tooltip; `data-keys="mod+k"` adds a
// shortcut hint. Native `title` is cached and removed on hover so the browser's own tooltip
// never doubles up. Works inside shadow DOM and for keyboard focus.
import { h, placeNear, onLongPress } from './dom';
import { REF_ELEMENTS } from './refs/browser';
import { keyLabel } from './commands';
import type { ReviewApp } from '../app';

export function tip(el: HTMLElement, text: string, keys?: string) {
  el.dataset.tip = text;
  if (keys) el.dataset.keys = keys;
  if (!el.getAttribute('aria-label') && !el.textContent?.trim()) el.setAttribute('aria-label', text);
  return el;
}

/** `app` is optional: the hub page (src/hub/) has tooltips but no ReviewApp. */
export function mountTooltips(app?: Pick<ReviewApp, 'registerEscape' | 'onDispose'>) {
  const cleanups: (() => void)[] = [];
  const listen = <K extends keyof DocumentEventMap>(target: Document, type: K, handler: (event: DocumentEventMap[K]) => void, options?: boolean | AddEventListenerOptions) => {
    target.addEventListener(type, handler, options);
    cleanups.push(() => target.removeEventListener(type, handler, options));
  };
  const box = h('div', { class: 'rr-tooltip', role: 'tooltip', popover: 'manual' }); // a popover: over modal dialogs too
  const shown = () => box.matches(':popover-open');
  document.body.append(box);
  let target: HTMLElement | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let warmUntil = 0;
  const titles = new WeakMap<HTMLElement, string>();
  const textOf = (el: HTMLElement) => el.dataset.tip || titles.get(el);

  const find = (e: Event): HTMLElement | null => {
    for (const n of e.composedPath()) {
      if (!(n instanceof HTMLElement) && !(n instanceof SVGElement)) continue;
      const el = n as HTMLElement;
      if (el === document.body || el.classList?.contains('rr-tooltip')) return null;
      if (el.hasAttribute('title') || textOf(el)) {
        if (el.hasAttribute('title')) {
          const t = el.getAttribute('title')!;
          el.removeAttribute('title');
          titles.set(el, t);
          if (t && !el.getAttribute('aria-label') && !el.textContent?.trim()) el.setAttribute('aria-label', t);
        }
        return textOf(el) ? el : null;
      }
    }
    return null;
  };

  const show = (el: HTMLElement) => {
    const text = textOf(el);
    if (!text) return;
    const keys = el.dataset.keys;
    box.replaceChildren(h('span', null, text), ...(keys ? keys.split(',').map((k) => h('kbd', null, keyLabel(k.trim()))) : []));
    box.showPopover();
    void placeNear(el, box, 'top', 8, 6);
  };
  const hide = () => {
    clearTimeout(timer);
    if (shown()) warmUntil = Date.now() + 400;
    box.hidePopover();
    target = null;
  };

  const enter = (e: Event) => {
    const el = find(e);
    if (el === target) return;
    clearTimeout(timer);
    if (!el) return hide();
    target = el;
    // the first tooltip waits; moving between controls right after shows instantly
    timer = setTimeout(() => target === el && el.isConnected && show(el), Date.now() < warmUntil || shown() ? 60 : 480);
  };
  listen(document, 'pointerover', (e) => e.pointerType !== 'touch' && enter(e), true);
  // touch: a long press shows the tip, until the next touch; preview links have their own long press (review/overlays.ts)
  cleanups.push(
    onLongPress((path) => {
      if (path.some((n) => n instanceof Element && n.matches(REF_ELEMENTS))) return false;
      const el = find({ composedPath: () => path } as Event);
      if (!el) return false;
      target = el;
      show(el);
      return true;
    }),
  );
  listen(document, 'focusin', (e) => (e.target as HTMLElement).matches?.(':focus-visible') && enter(e), true);
  listen(document, 'pointerout', (e) => {
    const to = e.relatedTarget as Node | null;
    if (target && to && target.contains(to)) return;
    if (!to && e.pointerType !== 'touch') hide();
  }, true);
  listen(document, 'focusout', hide, true);
  listen(document, 'pointerdown', hide, true);
  listen(document, 'scroll', hide, true);
  listen(document, 'keydown', (e) => e.key === 'Escape' && hide(), true);
  app?.registerEscape(() => (shown() ? (hide(), true) : false));
  const dispose = () => { clearTimeout(timer); cleanups.forEach((fn) => fn()); box.remove(); };
  app?.onDispose(dispose);
  return dispose;
}
