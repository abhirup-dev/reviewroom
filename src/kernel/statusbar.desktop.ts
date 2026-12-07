// The desktop's status bar, under the sheets: where the review stands (connection and saving, approval, generation,
// the change's size and branch) on the left, the reader's progress on the right. Quiet text on the paper; nothing in it
// is the only way to do something. The phone shows the same facts in its own bar (header.phone.ts).
import { diffstat, h, plural } from './dom';
import { repaintOn } from './header';
import type { ReviewApp } from '../app';

/** Live feature facts in the status bar. */
export interface StatusContributions {
  /** After the connection: approval, generation. */
  left: () => (HTMLElement | null)[];
  /** On the right, before the reader's progress: what waits on the reader (replies queued for the agent). */
  right?: () => (HTMLElement | null)[];
  subscribe?: (paint: () => void) => void;
}

export function buildStatusBar(app: ReviewApp, features: StatusContributions): HTMLElement {
  const bar = h('footer', { class: 'rr-statusbar', 'aria-label': 'Status' });
  const paint = () => {
    const m = app.meta;
    const viewed = app.files.filter((f) => app.state.viewed[f.path] !== undefined).length;
    // the root's classes show one: live, disconnected or not saved yet (main.ts, feedback-status.css)
    const connection = [
      h('span', { class: 'rr-statusbar__item rr-statusbar__live', title: 'Changes saved' }, h('span', { class: 'rr-statusbar__dot', 'aria-hidden': 'true' }), 'Live · saved'),
      h('span', { class: 'rr-statusbar__item rr-round-status rr-round-status--offline', title: 'The reviewroom server stopped. Changes stay in this tab and are saved when it is back' }, h('span', { class: 'rr-statusbar__dot', 'aria-hidden': 'true' }), 'Disconnected'),
      h('span', { class: 'rr-statusbar__item rr-unsaved', title: 'The reviewroom server has not stored your latest changes. Reviewroom keeps retrying; keep this tab open' }, h('span', { class: 'rr-statusbar__dot', 'aria-hidden': 'true' }), 'Not saved yet'),
    ];
    const branch = m.headLabel ?? (/^[0-9a-f]{12,}$/.test(m.head) ? m.head.slice(0, 7) : m.head);
    const items: (HTMLElement | null)[] = [
      ...(app.backend.kind === 'server' ? connection : []),
      ...features.left(),
      h('span', { class: 'rr-statusbar__item' }, plural(app.files.length, 'file'), diffstat(app.files, { bars: false, small: true, title: plural(app.files.length, 'file') })),
      branch ? h('span', { class: 'rr-statusbar__item rr-statusbar__mono', title: branch }, branch) : null,
      h('span', { class: 'rr-toolbar__spacer' }),
      ...(features.right?.() ?? []),
      app.files.length ? h('span', { class: 'rr-statusbar__item' }, `${viewed} / ${app.files.length} files viewed`) : null,
    ];
    bar.replaceChildren(...items.filter((e): e is HTMLElement => !!e));
  };
  repaintOn(app, paint, features.subscribe);
  return bar;
}
