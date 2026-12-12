import { JSDOM } from 'jsdom';

// Custom-element constructors belong to one Window. Reuse the realm between mounts,
// but restore host globals so these fixtures can run beside other DOM test suites.
// Another test may already have imported the element classes (e.g. the composer).
// Their HTMLElement base must stay paired with that realm's customElements registry.
const w = typeof window === 'undefined'
  ? new JSDOM('', { url: 'http://localhost/', pretendToBeVisual: true }).window
  : window as unknown as JSDOM['window'];

// Minimal Popover API shim for JSDOM so popMenu(), tooltips, and hover cards work identically in unit tests.
const openPopovers = new WeakSet<Element>();
if (!('scrollIntoView' in w.HTMLElement.prototype)) Object.defineProperty(w.HTMLElement.prototype, 'scrollIntoView', { value: () => {} });
const proto = w.HTMLElement.prototype as HTMLElement & { showPopover?: () => void; hidePopover?: () => void };
if (typeof proto.showPopover !== 'function') {
  const fireToggle = (el: HTMLElement, oldState: 'open' | 'closed', newState: 'open' | 'closed') => {
    const ev = new w.Event('toggle');
    Object.assign(ev, { oldState, newState });
    el.dispatchEvent(ev);
  };
  proto.showPopover = function showPopover(this: HTMLElement) {
    if (openPopovers.has(this)) return;
    openPopovers.add(this);
    fireToggle(this, 'closed', 'open');
  };
  proto.hidePopover = function hidePopover(this: HTMLElement) {
    if (!openPopovers.has(this)) return;
    openPopovers.delete(this);
    fireToggle(this, 'open', 'closed');
  };
  const origMatches = Reflect.get(w.Element.prototype, 'matches') as (this: Element, selector: string) => boolean;
  w.Element.prototype.matches = (function matches(this: Element, selector: string) {
    if (selector === ':popover-open') return openPopovers.has(this);
    return origMatches.call(this, selector);
  }) as typeof w.Element.prototype.matches;
}

export function installDOM() {
  const values = {
    window: w, Window: w.Window, document: w.document, navigator: w.navigator,
    localStorage: w.localStorage, sessionStorage: w.sessionStorage,
    customElements: w.customElements, HTMLElement: w.HTMLElement, Element: w.Element,
    HTMLDetailsElement: w.HTMLDetailsElement, Node: w.Node, NodeFilter: w.NodeFilter,
    AbortController: w.AbortController, CustomEvent: w.CustomEvent, MutationObserver: w.MutationObserver, DOMParser: w.DOMParser,
    getComputedStyle: w.getComputedStyle,
    // Layout is exercised by the browser suite; JSDOM only mounts DOM behavior.
    requestAnimationFrame: () => 0, cancelAnimationFrame: () => {},
    ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
    CSS: { escape: (value: string) => value.replace(/[^\w-]/g, '\\$&') },
  };
  const previous = Object.keys(values).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  Object.assign(globalThis, values);
  w.document.body.replaceChildren();
  w.localStorage.clear();
  w.sessionStorage.clear();
  return {
    window: w,
    restore() {
      w.document.body.replaceChildren();
      for (const [key, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
      }
    },
  };
}
