// The one modal frame every dialog uses (notes, the install sheet, the walkthrough's shortcuts, a full-screen diagram):
// a title bar drawn as the dock's tab bars, a body, a footer of actions when there are any (kernel/styles/dialogs.css).
import { h, icon, backdropCloses } from './dom';

export interface ModalFrame {
  /** Its accessible name; `title` when left out. */
  label?: string;
  title: string;
  body: (Node | null)[];
  foot?: HTMLElement[];
  /** Extra classes: the dialog's (`wide` drops the narrow width) and its body's. */
  class?: string;
  bodyClass?: string;
  wide?: boolean;
  /** Kept in the page once closed, to be shown again (a help sheet); else removed. */
  keep?: boolean;
  /** Clicking the backdrop closes it (default). */
  backdrop?: boolean;
}

/** A modal dialog in the shared frame, in the page and not yet shown: call showModal(). */
export function modalFrame(o: ModalFrame): HTMLDialogElement {
  const box: HTMLDialogElement = h(
    'dialog',
    {
      class: 'rr-modal' + (o.wide ? '' : ' rr-modal--narrow') + (o.class ? ' ' + o.class : ''),
      'aria-label': o.label ?? o.title,
      onmousedown: o.backdrop === false ? null : backdropCloses,
      onclose: () => !o.keep && box.remove(),
    },
    h('header', { class: 'rr-titlebar' }, h('strong', null, o.title), h('span', { class: 'rr-toolbar__spacer' }), h('button', { class: 'rr-icon-btn', 'aria-label': 'Close', title: 'Close', 'data-keys': 'escape', onclick: () => box.close() }, icon('close', 14))),
    h('div', { class: 'rr-modal__body' + (o.bodyClass ? ' ' + o.bodyClass : '') }, ...o.body),
    o.foot?.length ? h('footer', { class: 'rr-modal__foot' }, ...o.foot) : null,
  );
  document.body.append(box);
  return box;
}

/** A narrow modal dialog (title, close button, body, footer), removed once closed; `note` gets the focus.
 *  `act` wraps a footer action: one at a time (a double click must not do it twice), closing when it returns true. */
export type Act = (fn: () => Promise<boolean>) => () => Promise<void>;
export function noteDialog(label: string, title: string, note: HTMLElement, content: (act: Act, close: () => void) => [body: (HTMLElement | null)[], foot: HTMLElement[]]) {
  const close = () => box.close();
  const act: Act = (fn) => async () => {
    const buttons = [...box.querySelectorAll<HTMLButtonElement>('footer button')];
    if (buttons.some((b) => b.disabled)) return;
    buttons.forEach((b) => (b.disabled = true));
    if (await fn()) close();
    else buttons.forEach((b) => (b.disabled = false));
  };
  const [body, foot] = content(act, close);
  const box = modalFrame({ label, title, body, foot });
  box.showModal();
  note.focus();
}
