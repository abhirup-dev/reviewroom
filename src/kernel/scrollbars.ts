// Scrollbars stay faint until they are used (DESIGN.md, the Quiet Chrome Rule; controls.css draws them): the element
// being scrolled carries .is-scrolling, which firms its bar, until it has rested a moment.
const REST_MS = 900;

/** Marks whatever scrolls in `doc` while it scrolls; returns the disposer. */
export function markScrolling(doc: Document = document): () => void {
  const timers = new Map<Element, ReturnType<typeof setTimeout>>();
  const onScroll = (e: Event) => {
    const el = e.target instanceof Element ? e.target : doc.scrollingElement;
    if (!el) return;
    el.classList.add('is-scrolling');
    clearTimeout(timers.get(el));
    timers.set(el, setTimeout(() => { el.classList.remove('is-scrolling'); timers.delete(el); }, REST_MS));
  };
  doc.addEventListener('scroll', onScroll, { capture: true, passive: true });
  // a scroll inside a shadow root (the diffs' own code rows) never reaches the document: watch each root the first time
  // a wheel or a press (both cross into the page) comes out of it
  const roots = new WeakSet<ShadowRoot>();
  const watch = (e: Event) => {
    for (const n of e.composedPath()) if (n instanceof ShadowRoot && !roots.has(n)) { roots.add(n); n.addEventListener('scroll', onScroll, { capture: true, passive: true }); }
  };
  for (const type of ['wheel', 'pointerdown'] as const) doc.addEventListener(type, watch, { capture: true, passive: true });
  return () => {
    doc.removeEventListener('scroll', onScroll, { capture: true });
    for (const type of ['wheel', 'pointerdown'] as const) doc.removeEventListener(type, watch, { capture: true });
    timers.forEach((t) => clearTimeout(t));
  };
}
