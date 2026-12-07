// A window opening toward what opened it (a pill, a card, a button) and closing back toward it: a small, uniform zoom
// that drifts a little in that direction, with a fade. Never a stretch from the opener's box: scaling a window's width
// and height apart squashes everything in it. Reduced motion: the fade alone.
const EASE_OUT = 'cubic-bezier(0.2, 0.8, 0.2, 1)';
const EASE_IN = 'cubic-bezier(0.4, 0, 0.6, 1)';
/** How far it starts from its size, and how much of the way to its opener it drifts (at most DRIFT_MAX px). */
const SCALE = 0.94;
const DRIFT = 0.12;
const DRIFT_MAX = 64;
const still = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
/** Whether windows animate here at all: not in a DOM without the Web Animations API (the unit tests'), nor in a
 *  headless render that turned motion off (`data-rr-still` on the root, cli/lib/render.ts). */
export const canAnimate = () =>
  typeof Element !== 'undefined' && typeof Element.prototype.animate === 'function' && !document.documentElement.hasAttribute('data-rr-still');

/** What opened a window: the focused control (a click focuses it), if it is on screen. */
export function opener(): HTMLElement | null {
  const el = document.activeElement as HTMLElement | null;
  return el && el !== document.body && el.isConnected && el.getBoundingClientRect().width ? el : null;
}

/** Where it comes from: an element, or a box (one remembered when it opened). */
type Origin = Element | DOMRect | null | undefined;

/** Its far end: a bit smaller, a little toward the origin, transparent. */
function away(el: HTMLElement, origin: Origin): Keyframe {
  if (still()) return { opacity: 0 };
  const r = origin instanceof DOMRect ? origin : origin?.isConnected ? origin.getBoundingClientRect() : null;
  const to = el.getBoundingClientRect();
  const clamp = (v: number) => Math.max(-DRIFT_MAX, Math.min(DRIFT_MAX, v * DRIFT));
  const dx = r?.width ? clamp(r.left + r.width / 2 - (to.left + to.width / 2)) : 0;
  const dy = r?.width ? clamp(r.top + r.height / 2 - (to.top + to.height / 2)) : 0;
  return { transform: `translate(${dx}px, ${dy}px) scale(${SCALE})`, opacity: 0 };
}

/** Run once `el` is laid out where it ends: it zooms in there from toward `origin`. */
export function grow(el: HTMLElement, origin?: Origin) {
  if (!canAnimate()) return;
  el.getAnimations().forEach((a) => a.cancel());
  el.animate([away(el, origin), { transform: 'none', opacity: 1 }], { duration: still() ? 120 : 220, easing: EASE_OUT });
}

/** `el` zooms out toward `origin`; resolves when it is done, for the caller to hide it. */
export async function shrink(el: HTMLElement, origin?: Origin) {
  if (!canAnimate()) return;
  el.getAnimations().forEach((a) => a.cancel());
  const a = el.animate([{ transform: 'none', opacity: 1 }, away(el, origin)], { duration: still() ? 100 : 160, easing: EASE_IN, fill: 'forwards' });
  await a.finished.catch(() => {});
  // the caller hides it next: drop the end state so it opens clean
  queueMicrotask(() => a.cancel());
}

/** A window that changed size in place (one thread widening into the list): a short settle, nothing stretched. */
export function settle(el: HTMLElement) {
  if (!canAnimate() || still()) return;
  el.getAnimations().forEach((a) => a.cancel());
  el.animate([{ transform: `scale(${(1 + SCALE) / 2})`, opacity: 0.6 }, { transform: 'none', opacity: 1 }], { duration: 180, easing: EASE_OUT });
}
