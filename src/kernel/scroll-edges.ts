// Where a scroller's content goes on past its edges: `is-more-above` and `is-more-below` on it, for the fade that says
// so (scroll-edges in panels.css) and for what reacts to it (the walkthrough card narrows once Contents scrolls).
export function trackScrollEdges(el: HTMLElement): () => void {
  let frame = 0;
  const paint = () => {
    frame = 0;
    el.classList.toggle('is-more-above', el.scrollTop > 2);
    el.classList.toggle('is-more-below', el.scrollTop + el.clientHeight < el.scrollHeight - 2);
  };
  const soon = () => (frame ||= requestAnimationFrame(paint));
  el.addEventListener('scroll', soon, { passive: true });
  // its size, or what's in it, changed (a folder opened, the list re-rendered)
  const resized = typeof ResizeObserver === 'function' ? new ResizeObserver(soon) : null;
  resized?.observe(el);
  const changed = typeof MutationObserver === 'function' ? new MutationObserver(soon) : null;
  changed?.observe(el, { childList: true, subtree: true });
  soon();
  return () => {
    el.removeEventListener('scroll', soon);
    resized?.disconnect();
    changed?.disconnect();
    if (frame) cancelAnimationFrame(frame);
  };
}
