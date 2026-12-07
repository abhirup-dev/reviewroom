// Thread view: used as the centred popup AND as a dockable panel ("thread:<id>").
// Markdown with live preview, rr: link chips/embeds, rounds, resolve, dock/undock.
import { h, icon, copyText, relTime } from '../kernel/dom';
import { AGENT } from '../kernel/agent';
import { threadsHost } from './host';
import { loadRaw } from '../kernel/store';
import { reloadOnChunkError } from '../kernel/pwa';
import { plainExcerpt, renderMarkdown } from '../kernel/markdown';
import { anchorRef, formatRef, parseRef, type Ref } from '../kernel/refs/refs.shared';
import { refIcon } from '../kernel/refs/browser';
import type { Editor } from './editor';
import type { Thread } from '../kernel/state/model.shared';
import { dockThread } from './docking';
import { yoursIn } from './feedback.shared';
import { closePanel, definePanel } from '../kernel/dock';
import type { ReviewApp } from '../app';
import { renderPreview } from '../review/previews';
import { messageList } from './messages';
import { popMenu } from '../kernel/menus';
import { trackKeyboard } from '../kernel/keyboard';
import { openSheet, sheetDialog } from '../kernel/sheet';
import { createActor, fromPromise } from 'xstate';
import { threadMachine, type ThreadTarget } from './thread.machine';
import type { Anchor } from '../kernel/state/schema.shared';

// shipped next to the bundle by scripts/build.ts; a page without it (the static demo) shows the picker's own error.
// Resolved against the entry's URL (this module may sit in a shared chunk): main.ts sets it at boot.
let EMOJI_DATA = './emoji.json';
export const setEmojiBase = (entry: string) => void (EMOJI_DATA = new URL('./emoji.json', entry).href);

export interface ThreadViewOpts {
  id?: string;
  anchor?: Anchor;
  quote?: string;
  /** New comment that can go either way: the send button ⌘↵ uses. */
  to?: 'agent' | 'github';
  docked?: boolean;
  onClose?: () => void;
  onDock?(id: string): void;
  onUndock?(id: string): void;
  /** Send the new comment; false: not sent, keep the text. */
  onCreate?(body: string, toGitHub: boolean): Promise<boolean | void>;
  /** Resolve from here: the host runs it, then lets the popup go. */
  onResolve?(): void;
  /** The Threads window's form (window.desktop.ts). */
  window?: ThreadWindowChrome;
  /** Put the caret in the reply box on open (default); the window leaves it out, so J and K page. */
  autofocus?: boolean;
}

/** The Threads window's form of a thread: where it is as a jump link, a pager, the question as the title over the
 *  conversation, Resolve beside Reply. */
export interface ThreadWindowChrome {
  /** Its place in the list the window shows. */
  pager?: () => { at: number; of: number; prev(): void; next(): void } | null;
  /** Back to the list with this thread selected (the one-thread form). */
  onAll?(): void;
  /** A jump to where the thread is: the window gets out of the way. */
  onJump?(): void;
}

// ------------------------------------------------------------------ composer
/** Where a comment goes (the agent or the PR), the same button everywhere: Agent filled in the comment colour, PR plain.
 *  aria-disabled, not disabled: a disabled button gets no hover, so its tooltip saying why would never show. */
const sendButton = (b: { to: 'agent' | 'github'; label: string; title?: string; off?: string }, onclick: () => unknown) =>
  h('button', { class: `rr-btn rr-btn--send${b.to === 'agent' ? ' rr-btn--agent' : ''}`, type: 'button', title: b.off ?? b.title, 'aria-disabled': b.off ? 'true' : null, onclick: () => b.off || onclick() }, icon('send', 12), b.label);

export type SendButton = { label: string; title?: string; off?: string; main?: boolean; to?: 'agent' | 'github'; onSubmit(body: string): unknown };

// a link in the composer's text: `[label](rr:...)`, `![label](rr:...)` for an embed
const RR_LINK = /(!?)\[([^\]]*)\]\((rr:[^)\s]+)\)/g;

/** The markdown saved for a message: link labels lose their brackets, embeds get a line of their own. */
const composerMarkdown = (text: string, label: (ref: string) => string) =>
  text
    .replace(RR_LINK, (_, bang: string, lab: string, ref: string) => {
      const link = `[${(lab || label(ref)).replace(/[[\]]/g, '')}](${ref})`;
      return bang ? `\n!${link}\n` : link;
    })
    .replace(/\u00a0/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

// the editor's module once loaded: a composer opened after that gets its editor at once, as before it was lazy
// (a phone opens the keyboard only for focus that follows the tap, not focus moved later by a handover)
let editorModule: typeof import('./editor') | undefined;
let editorLoad: Promise<typeof import('./editor')> | undefined;
/** Fetch the composer's editor (its own chunk) ahead of need: boot does at idle, a thread view when it opens. */
export const loadEditor = () =>
  (editorLoad ??= import('./editor').then(
    (m) => (editorModule = m),
    (e: unknown) => {
      editorLoad = undefined; // offline, say: the next composer tries again
      throw e;
    },
  ));

// each composer's editor, by its input element: the thread view destroys them, the sheet keeps their caret in view
const editors = new WeakMap<Element, Pick<Editor, 'destroy' | 'revealCaret'>>();

/** The editor needs reference tools and a selection, not the review's mutable state. */
interface ComposerContext {
  label(ref: string): string;
  pickRef?: () => Promise<string | null>;
  resolvedTheme(): 'light' | 'dark';
  open(ref: string | Ref): unknown;
  selection: { kind: 'code'; path: string; side: 'base' | 'head'; start: number; end: number } | { kind: 'doc'; anchor: Extract<Anchor, { kind: 'doc' }> } | null;
}

export function composer(app: ComposerContext, opts: { placeholder: string; buttons: SendButton[]; initial?: string; autofocus?: boolean; draftKey?: string; onCancel?(): void }) {
  const buttons = opts.buttons;
  const main = buttons.find((b) => b.main && !b.off) ?? buttons.find((b) => !b.off) ?? buttons[0];
  const ed = h('div', { class: 'rr-composer__input' });
  const preview = h('div', { class: 'rr-composer__preview rr-prose', hidden: true });
  // unsent text survives a reload (localStorage, per thread or anchor)
  const keepDraft = (md: string) => {
    if (!opts.draftKey) return;
    try {
      if (md) localStorage.setItem(opts.draftKey, md);
      else localStorage.removeItem(opts.draftKey);
    } catch {
      /* private mode: drafts just don't persist */
    }
  };
  const initial = opts.initial ?? (opts.draftKey ? loadRaw(opts.draftKey) : null) ?? '';
  let editor: Editor | null = null;
  let gone = false;
  /** True when the composer took it (an edit to cancel). Otherwise Esc goes on, unprevented, to the dialog around it
   *  (the Threads window closes, the draft kept). */
  const onEscape = (e: KeyboardEvent) => {
    e.stopPropagation();
    if (!opts.onCancel) return false;
    e.preventDefault(); // cancel the edit, not the dialog around it
    opts.onCancel();
    return true;
  };
  // CodeMirror is its own chunk (editor.ts): until it arrives a plain textarea takes the typing, then hands over
  // its text and caret, so nothing typed straight after opening is lost
  const stand = h('textarea', { class: 'rr-composer__stand', placeholder: opts.placeholder, 'aria-label': opts.placeholder, spellcheck: 'true' });
  stand.value = initial;
  ed.append(stand);
  stand.addEventListener('input', () => keepDraft(serialize()));
  stand.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') onEscape(e);
    else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      void submit();
    }
  });
  if (opts.autofocus) requestAnimationFrame(() => editor || stand.focus());
  const attach = ({ createEditor }: typeof import('./editor')) => {
    if (gone) return;
    const typing = document.activeElement === stand;
    const caret = stand.selectionStart;
    stand.remove();
    editor = createEditor(ed, {
      initial: stand.value,
      caret,
      placeholder: opts.placeholder,
      linkPattern: RR_LINK,
      label: (r) => app.label(r),
      onChange: () => keepDraft(serialize()),
      onSubmit: () => void submit(),
      onLinkPicker: () => void linkPicker(),
      onPasteRef: (ref) => {
        insertRef(ref);
        return true;
      },
      onEscape,
    });
    if (typing) editor.focus();
    else if (opts.autofocus) requestAnimationFrame(() => editor?.focus());
  };
  // no editor (offline and not cached, or an update removed this build's chunk): the textarea goes on working, and
  // a missing chunk reloads into the current build once the unsent text allows
  const ready = editorModule ? Promise.resolve(attach(editorModule)) : loadEditor().then(attach, (e: unknown) => void reloadOnChunkError(e));
  editors.set(ed, {
    destroy: () => {
      gone = true;
      editor?.destroy();
    },
    revealCaret: () => editor?.revealCaret(),
  });
  const focus = () => (editor ? editor.focus() : stand.focus());
  const serialize = () => composerMarkdown(editor?.text() ?? stand.value, (r) => app.label(r));
  const insert = (t: string) => void ready.then(() => editor?.insert(t));
  const insertRef = (ref: string, embed = false) => {
    const link = `[${app.label(ref).replace(/[[\]]/g, '')}](${ref})`;
    insert(embed ? `\n!${link}\n` : link + ' ');
  };

  let mode: 'write' | 'preview' = 'write';
  const tabW = h('button', { class: 'rr-tab is-on', type: 'button', onclick: () => setMode('write') }, 'Write');
  const tabP = h('button', { class: 'rr-tab', type: 'button', title: 'Preview comment', onclick: () => setMode('preview') }, 'Preview');
  const setMode = (m: typeof mode) => {
    mode = m;
    tabW.classList.toggle('is-on', m === 'write');
    tabP.classList.toggle('is-on', m === 'preview');
    ed.hidden = m === 'preview';
    preview.hidden = m === 'write';
    if (m === 'preview') preview.innerHTML = renderMarkdown(serialize() || '_Nothing to preview_');
    else focus();
  };
  const wrapSel = (before: string, after = before, placeholder = '') => void ready.then(() => editor?.wrap(before, after, placeholder));
  const linkPicker = async (embed = false) => {
    const ref = await app.pickRef?.();
    if (ref) insertRef(ref, embed);
    else focus();
  };
  const emojiPicker = async () => {
    const btn = el.querySelector('[aria-label="Emoji"]') as HTMLElement;
    const { Picker } = await import('emoji-picker-element');
    const picker = new Picker({ dataSource: EMOJI_DATA });
    picker.classList.add(app.resolvedTheme(), 'rr-emoji-picker');
    const close = popMenu(btn, () => [picker]);
    picker.addEventListener('emoji-click', (e) => {
      close();
      if (e.detail.unicode) insert(e.detail.unicode);
    });
  };
  let busy = false;
  const submit = async (b: SendButton = main) => {
    if (b.off) return;
    const body = serialize();
    if (!body) return focus();
    if (busy) return;
    busy = true;
    // false (GitHub refused it, say): keep the text so nothing typed is lost
    const ok = await Promise.resolve(b.onSubmit(body)).finally(() => (busy = false));
    if (ok === false) return;
    keepDraft(''); // sending may have destroyed the view, and with it the listener that would clear the draft
    if (editor) editor.clear();
    else stand.value = '';
    setMode('write');
  };
  ed.addEventListener('click', (e) => {
    const c = (e.target as Element).closest('[data-ref]') as HTMLElement | null;
    if (c && (e.metaKey || e.ctrlKey)) void app.open(c.dataset.ref!);
  });

  const sel = app.selection;
  const tb = (label: string | Node, title: string, fn: () => void) => h('button', { class: 'rr-tool', title, 'aria-label': title, type: 'button', onmousedown: (e: Event) => e.preventDefault(), onclick: fn }, label);
  const el = h(
    'div',
    { class: 'rr-composer' },
    h(
      'div',
      { class: 'rr-composer__bar' },
      tabW,
      tabP,
      h('span', { class: 'rr-toolbar__spacer' }),
      tb(h('strong', null, 'B'), 'Bold', () => wrapSel('**', '**', 'bold')),
      tb(h('em', null, 'I'), 'Italic', () => wrapSel('_', '_', 'italic')),
      tb(icon('code', 14), 'Inline code', () => wrapSel('`', '`', 'code')),
      tb('•', 'Bulleted list', () => insert('\n- ')),
      tb(icon('smile', 14), 'Emoji', () => emojiPicker()),
      tb(icon('link', 14), 'Insert link', () => linkPicker()),
      tb(icon('expand', 14), 'Embed preview', () => linkPicker(true)),
      sel
        ? tb(icon('target', 14), 'Link selection', () => insertRef(sel.kind === 'code' ? formatRef({ type: 'code', path: sel.path, rev: sel.side, start: sel.start, end: sel.end }) : anchorRef({ ...sel.anchor, quote: undefined })!))
        : null,
    ),
    ed,
    preview,
    h(
      'div',
      { class: 'rr-composer__foot' },
      h('span', { class: 'rr-toolbar__spacer' }),
      // Cancel throws the draft away; Esc, the backdrop and the close button keep it
      opts.onCancel ? h('button', { class: 'rr-btn rr-btn--ghost', type: 'button', title: 'Discard this draft', onclick: () => { keepDraft(''); opts.onCancel!(); } }, 'Cancel') : null,
      ...buttons.map((b) => b.to ? sendButton({ ...b, to: b.to }, () => submit(b)) : h('button', { class: 'rr-btn' + (b === main ? ' rr-btn--primary' : ''), type: 'button', title: b.title, onclick: () => submit(b) }, b.label)),
    ),
  );
  return { el, focus, ready };
}

// ------------------------------------------------------------------ anchor context
async function anchorContext(app: ReviewApp, a: Anchor, quote?: string): Promise<HTMLElement | null> {
  if (a.kind === 'general') return null;
  if (a.kind === 'doc' && a.quote) return h('blockquote', { class: 'rr-quote' }, a.quote.exact);
  const ref = anchorRef(a);
  if (!ref) return null;
  const body = await renderPreview(app, ref, { compact: true });
  return h('div', { class: 'rr-anchor-ctx' }, body, quote && a.kind === 'doc' && !body.textContent ? h('blockquote', { class: 'rr-quote' }, quote) : null);
}

// ------------------------------------------------------------------ the view
/** What a thread is about, as a chip that goes there; `title` names a thread on no rr: link. */
export function anchorChip(app: ReviewApp, anchor: Anchor, title?: string) {
  const ref = anchorRef(anchor);
  const r = ref ? parseRef(ref) : null;
  return h(
    'button',
    { class: 'rr-chip rr-chip--anchor', title: ref ? 'Go to ' + app.label(ref) : 'A comment about the whole PR', disabled: !ref, onclick: () => ref && app.open(ref) },
    h('span', { class: 'rr-chip__icon' }, r ? refIcon(r) : '•'),
    ref ? app.label(ref) : (title ?? app.anchorLabel(anchor)),
  );
}

export function threadView(app: ReviewApp, o: ThreadViewOpts): { el: HTMLElement; dispose: () => void } {
  loadEditor().catch(() => {}); // a reply is likely: fetch the editor now, so it is there by the tap
  const root = h('div', { class: 'rr-thread' + (o.docked ? ' is-docked' : '') + (o.id ? '' : ' is-new') });
  let off: (() => void) | undefined;
  let lastCount = -1;
  // an editor keeps document listeners (and through them this DOM) until destroyed: drop the ones about to be replaced
  const drop = (n: Element) => n.querySelectorAll('.rr-composer__input').forEach((e) => editors.get(e)?.destroy());

  const jumpTo = (ref: string) => { void app.open(ref); o.window?.onJump?.(); };
  const windowHeader = (t: Thread | undefined, anchor: Anchor) => {
    const w = o.window!;
    const ref = anchorRef(anchor);
    const r = ref ? parseRef(ref) : null;
    const pg = w.pager?.();
    const readonly = !!t?.gh && !t.gh.canReply;
    return h(
      'header',
      { class: 'rr-thread__head is-window' },
      w.onAll ? h('button', { class: 'rr-btn rr-btn--ghost rr-thread__all', title: 'All threads', onclick: () => w.onAll!() }, icon('back', 12), 'All threads') : null,
      ref
        ? h('button', { class: 'rr-jump' + (r && (r.type === 'code' || r.type === 'sym') ? ' is-code' : ''), title: 'Go to ' + app.label(ref), onclick: () => jumpTo(ref) }, app.label(ref), h('span', { class: 'rr-jump__go', 'aria-hidden': 'true' }, '↗'))
        : h('span', { class: 'rr-jump is-static' }, t?.title ?? app.anchorLabel(anchor)),
      t?.gh?.outdated ? h('span', { class: 'rr-pill', title: 'Code has changed' }, 'outdated') : null,
      h('span', { class: 'rr-toolbar__spacer' }),
      readonly && t && (t.status === 'open' ? t.gh!.canResolve : t.gh!.canUnresolve) ? resolveBtn(t) : null,
      t ? h('button', { class: 'rr-icon-btn', title: 'Copy thread link', 'aria-label': 'Copy link to thread', onclick: () => { void copyText(formatRef({ type: 'thread', id: t.id })); app.toast('Link to this thread copied'); } }, icon('link', 14)) : null,
      t?.gh ? h('a', { class: 'rr-icon-btn', href: t.gh.url, target: '_blank', rel: 'noopener', title: 'Open on GitHub', 'aria-label': 'Open on GitHub' }, icon('github', 14)) : null,
      pg && pg.of > 1
        ? h(
            'span',
            { class: 'rr-pager' },
            h('button', { class: 'rr-icon-btn', title: 'Previous thread', 'data-keys': 'k', 'aria-label': 'Previous thread', disabled: pg.at <= 1, onclick: () => pg.prev() }, icon('arrowUp', 14)),
            h('span', { class: 'rr-pager__at' }, `${pg.at} / ${pg.of}`),
            h('button', { class: 'rr-icon-btn', title: 'Next thread', 'data-keys': 'j', 'aria-label': 'Next thread', disabled: pg.at >= pg.of, onclick: () => pg.next() }, icon('arrowDown', 14)),
          )
        : null,
      o.onClose ? h('button', { class: 'rr-icon-btn', title: 'Close', 'data-keys': 'Escape', 'aria-label': 'Close', onclick: () => o.onClose!() }, icon('close', 14)) : null,
    );
  };
  const resolveBtn = (t: Thread) =>
    h(
      'button',
      { class: 'rr-btn rr-btn--ok', type: 'button', title: t.status === 'open' ? 'Resolve thread' : 'Reopen thread', 'data-keys': 'e', onclick: () => resolve(t) },
      icon(t.status === 'open' ? 'check' : 'round', 12),
      t.status === 'open' ? 'Resolve' : 'Reopen',
    );
  /** The opening message as the title, when it is a short question nobody can still edit; else none. */
  const promoted = (t: Thread) => {
    const m = t.messages[0];
    // not GitHub's (its message keeps its permalink and actions), nor one with a link: a title is plain text
    if (!o.window || !m || m.gh || yoursIn(m, app.state.round) || t.messages.length < 2 || /\]\(|<a\s|https?:\/\/|rr:/.test(m.body)) return null;
    const text = plainExcerpt(m.body, 400);
    return text.length <= 180 && !m.body.trim().includes('\n') ? { m, text } : null;
  };
  const header = (t: Thread | undefined, anchor: Anchor) => {
    if (o.window) return windowHeader(t, anchor);
    const ref = anchorRef(anchor);
    const bare = ref && anchorRef({ ...anchor, quote: undefined } as Anchor);
    return h(
      'header',
      { class: 'rr-thread__head' },
      // the quote itself is shown below; the chip says where it is
      anchorChip(app, anchor, t?.title),
      t?.status === 'resolved' ? h('span', { class: 'rr-pill rr-pill--ok', title: 'In Resolved threads' }, 'resolved') : null,
      t?.gh ? h('span', { class: 'rr-pill rr-pill--gh', title: 'Replies post to the PR' }, 'GitHub') : null,
      t?.gh?.outdated ? h('span', { class: 'rr-pill', title: 'Code has changed' }, 'outdated') : null,
      h('span', { class: 'rr-toolbar__spacer' }),
      t?.gh ? h('a', { class: 'rr-icon-btn', href: t.gh.url, target: '_blank', rel: 'noopener', title: 'Open on GitHub', 'aria-label': 'Open on GitHub' }, icon('popout', 14)) : null,
      t && (!t.gh || (t.status === 'open' ? t.gh.canResolve : t.gh.canUnresolve))
        ? h('button', { class: 'rr-btn rr-btn--small rr-btn--ghost', title: t.status === 'open' ? 'Resolve thread' : 'Reopen thread', onclick: () => resolve(t) }, icon(t.status === 'open' ? 'check' : 'round', 12), t.status === 'open' ? 'Resolve' : 'Reopen')
        : null,
      // a new comment: link or pin what it's about (the code range or section), from here rather than a toolbar over the page
      !t && ref ? h('button', { class: 'rr-icon-btn', title: 'Copy link', 'aria-label': 'Copy link', onclick: () => { void copyText(bare!); app.toast(`Link to ${app.label(bare!)} copied`); } }, icon('link', 14)) : null,
      t ? h('button', { class: 'rr-icon-btn', title: 'Copy thread link', 'aria-label': 'Copy link to thread', onclick: () => { void copyText(formatRef({ type: 'thread', id: t.id })); app.toast('Link to this thread copied'); } }, icon('link', 14)) : null,
      t && !o.docked && o.onDock ? h('button', { class: 'rr-icon-btn', title: 'Dock as a panel', 'aria-label': 'Dock as a panel', onclick: () => o.onDock!(t.id) }, icon('dock', 14)) : null,
      t && o.docked && o.onUndock ? h('button', { class: 'rr-icon-btn', title: 'Open as popup', 'aria-label': 'Open as popup', onclick: () => o.onUndock!(t.id) }, icon('maximize', 14)) : null,
      o.onClose ? h('button', { class: 'rr-icon-btn', title: 'Close', 'data-keys': 'escape', 'aria-label': 'Close', onclick: () => o.onClose!() }, icon('close', 14)) : null,
    );
  };

  const resolve = (t: Thread) => (t.status === 'open' && o.onResolve ? o.onResolve() : app.services.threads.setStatus(t.id, t.status === 'open' ? 'resolved' : 'open'));

  const messages = (t: Thread) =>
    messageList(app, promoted(t) ? t.messages.slice(1) : t.messages, (m, body) =>
      m.gh
      ? githubActions(m, body)
      : yoursIn(m, app.state.round)
        ? h(
            'div',
            { class: 'rr-msg__actions' },
            h('button', {
              class: 'rr-link-btn',
              onclick: () => {
                if (!body.isConnected) return; // already editing
                const c = composer(app, { placeholder: 'Edit comment', buttons: [{ label: 'Save', onSubmit: (b) => app.services.threads.editMessage(t.id, m.id, b) }], initial: m.body, autofocus: true, onCancel: () => render() });
                body.replaceWith(c.el);
              },
            }, 'edit'),
            h('button', {
              class: 'rr-link-btn',
              title: t.messages.length === 1 ? 'Delete comment and its thread' : 'Delete comment',
              onclick: (e: Event) => {
                if (t.messages.length > 1) return app.services.threads.deleteMessage(t.id, m.id);
                // the only message: deleting it deletes the thread, so ask inline first
                const bar = (e.currentTarget as HTMLElement).parentElement!;
                bar.style.opacity = '1'; // actions show on hover only; keep the question up
                bar.replaceChildren(
                  h('span', { class: 'rr-muted' }, 'Delete the whole thread?'),
                  h('button', { class: 'rr-link-btn', title: 'Delete thread', onclick: () => { void app.services.threads.deleteMessage(t.id, m.id); o.onClose?.(); } }, 'delete'),
                  h('button', { class: 'rr-link-btn', title: 'Keep the thread', onclick: () => render() }, 'keep'),
                );
              },
            }, 'delete'),
          )
        : null,
    );

  // Your GitHub comments: edit in place; delete always asks, since a posted comment can't come back
  const githubActions = (m: Thread['messages'][number], body: HTMLElement) => {
    const t = app.services.threads.thread(o.id!)!;
    const gh = m.gh!;
    if (!gh.canEdit && !gh.canDelete) return null;
    const bar = h('div', { class: 'rr-msg__actions' });
    const ask = () => {
      bar.style.opacity = '1';
      bar.replaceChildren(
        h('span', { class: 'rr-muted' }, gh.pending ? 'Delete this draft?' : 'Delete on GitHub for everyone?'),
        h('button', { class: 'rr-link-btn', onclick: () => app.services.threads.deleteMessage(t.id, m.id) }, 'delete'),
        h('button', { class: 'rr-link-btn', onclick: () => render() }, 'keep'),
      );
    };
    bar.append(
      gh.canEdit
        ? h('button', { class: 'rr-link-btn', title: gh.pending ? 'Edit draft' : 'Edit on GitHub', onclick: () => body.isConnected && body.replaceWith(composer(app, { placeholder: 'Edit comment', buttons: [{ label: 'Save', onSubmit: (b) => app.services.threads.editMessage(t.id, m.id, b) }], initial: m.body, autofocus: true, onCancel: () => render() }).el) }, 'edit')
        : '',
      gh.canDelete ? h('button', { class: 'rr-link-btn', title: 'Delete comment', onclick: ask }, 'delete') : '',
    );
    return bar;
  };

  const ctxHost = h('div', { class: 'rr-thread__ctx' });
  // the window's form: what it's about is a link there
  if (o.window) {
    ctxHost.classList.add('is-jump');
    ctxHost.title = 'Jump to context';
    ctxHost.addEventListener('click', (e) => {
      const ref = anchorRef((o.id ? app.services.threads.thread(o.id)?.anchor : o.anchor) ?? { kind: 'general' });
      if (ref && !(e.target as Element).closest('a[href], button')) jumpTo(ref);
    });
  }
  const msgsHost = h('div', { class: 'rr-thread__conv' });
  const intro = (t: Thread | undefined) => {
    const p = t && promoted(t);
    if (!p) return null;
    const who = p.m.gh ? p.m.gh.login : p.m.author === 'agent' ? AGENT.name : 'You';
    return h('div', { class: 'rr-thread__intro' }, h('h2', { class: 'rr-thread__q' }, p.text), h('div', { class: 'rr-thread__when' }, `${who} · ${relTime(p.m.at)}`));
  };
  const render = () => {
    const t = o.id ? app.services.threads.thread(o.id) : undefined;
    const anchor = t?.anchor ?? o.anchor ?? { kind: 'general' };
    if (o.id && !t) {
      drop(root);
      root.replaceChildren(header(undefined, anchor), h('div', { class: 'rr-empty' }, 'This thread was deleted.'));
      return;
    }
    const [placeholder, replyLabel] = t?.gh
      ? t.gh.conversation ? ['Comment on the PR on GitHub…', 'Comment on GitHub']
        // GitHub files any reply into the viewer's pending review while one is open
        : t.messages.some((m) => m.gh?.pending) || app.github?.pending ? ['Reply (a draft too, until you submit the review)…', 'Add to review'] : ['Reply on GitHub…', 'Reply on GitHub']
      : t ? ['Reply…', 'Reply']
      : ['Comment for the agent' + (app.services.threads.commentTargets(anchor).length > 1 ? ', or on the PR…' : '…'), null];
    if (t?.gh && !t.gh.canReply) root.classList.add('is-readonly');
    const buttons = t
      ? [{ label: replyLabel!, onSubmit: (body: string) => app.services.threads.reply(t.id, body) }]
      : app.services.threads.commentTargets(anchor).map((b) => ({ ...b, main: o.to === b.to, onSubmit: (body: string) => o.onCreate?.(body, b.to === 'github') }));
    const c = composer(app, {
      placeholder,
      buttons,
      autofocus: o.autofocus ?? true,
      // drafts keep today's keys: the review mode still picks the GitHub one
      draftKey: `reviewroom:draft:${app.meta.routeId}:${t ? t.id : (app.services.threads.commentsToGitHub(anchor) ? 'gh:' : '') + JSON.stringify(anchor)}`,
      onCancel: o.window ? undefined : o.onClose, // the window: Esc and × close it, the draft kept
    });
    const msgs = t ? messages(t) : null;
    drop(root);
    if (o.window) {
      if (t && (!t.gh || (t.status === 'open' ? t.gh.canResolve : t.gh.canUnresolve))) c.el.querySelector('.rr-composer__foot > .rr-toolbar__spacer')?.after(resolveBtn(t));
      msgsHost.replaceChildren(...(msgs ? [msgs] : []));
      root.replaceChildren(header(t, anchor), h('div', { class: 'rr-thread__scroll' }, intro(t), ctxHost, msgsHost), c.el);
    } else root.replaceChildren(header(t, anchor), ctxHost, h('div', { class: 'rr-thread__scroll' }, msgs), c.el);
    if (t && t.messages.length !== lastCount) {
      const first = lastCount < 0;
      lastCount = t.messages.length;
      requestAnimationFrame(() => {
        const sc = root.querySelector('.rr-thread__scroll');
        // opening: start at the top so the whole conversation reads in order; new message: follow it
        sc?.scrollTo({ top: first ? 0 : sc.scrollHeight });
      });
    }
  };
  const anchor = (o.id ? app.services.threads.thread(o.id)?.anchor : o.anchor) ?? { kind: 'general' as const };
  void anchorContext(app, anchor, o.quote).then((ctx) => ctx && ctxHost.replaceChildren(ctx));
  render();
  off = app.bus.on('state', () => {
    // don't clobber an in-progress draft: only re-render the message list
    if (!o.id) return; // composing a new thread: nothing else on screen depends on state
    const t = app.services.threads.thread(o.id);
    if (!t) return render();
    const scroll = root.querySelector('.rr-thread__scroll');
    const into = o.window ? msgsHost : scroll;
    if (into) {
      drop(into);
      into.replaceChildren(messages(t));
    }
    root.querySelector('.rr-thread__head')?.replaceWith(header(t, t.anchor));
    if (t.messages.length !== lastCount) {
      lastCount = t.messages.length;
      scroll?.scrollTo({ top: scroll.scrollHeight, behavior: 'smooth' });
    }
  });
  return { el: root, dispose: () => { off?.(); drop(root); } };
}

// ------------------------------------------------------------------ popup host
export function mountThreadPopup(app: ReviewApp) {
  /** the latest first-comment request */
  let sending: Promise<string | boolean> | null = null;
  const flow = createActor(
    threadMachine.provide({
      actions: {
        clearSelection: () => {
          app.selection = null;
          app.bus.emit('selection', null);
        },
      },
      actors: {
        create: fromPromise(({ input: { anchor, body, toGitHub } }) =>
          (sending = (async () => {
            const nt = app.services.threads.createThread(anchor, body, 'you', toGitHub);
            if (!(nt instanceof Promise)) return nt?.id ?? false;
            const ok = await nt;
            if (ok) app.toast(anchor.kind === 'code' ? 'Added to your GitHub review — submit it from the header' : 'Posted on GitHub');
            return ok;
          })()),
        ),
        // a GitHub resolve that failed returns false: keep the popup up
        resolve: fromPromise(async ({ input }) => (await app.services.threads.setStatus(input.id, 'resolved')) !== false),
      },
      delays: { leave: () => (matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 500) },
    }),
  );
  // closing (Esc, the backdrop, a button) returns focus to where it was: the dialog does that
  // the presentation's form: a bottom sheet (kernel/sheet.ts, threads.phone.css) that keeps clear of the on-screen keyboard while it's open
  const sheet = app.presentation.threadPopup === 'sheet';
  const box = sheetDialog({ 'aria-label': 'Comment thread', onclose: () => flow.send({ type: 'close' }) }, sheet);
  const close = () => flow.send({ type: 'close' });
  let current: { el: HTMLElement; dispose: () => void } | null = null;
  let shown: ThreadTarget | null = null;
  let stopKb: (() => void) | undefined;
  // the sheet just got shorter or moved: keep the caret in view inside the composer
  const keepCaret = () =>
    requestAnimationFrame(() => {
      const input = document.activeElement?.closest('.rr-composer__input');
      if (input && box.contains(input)) editors.get(input)?.revealCaret();
    });
  let wasSending = false;
  // the composer keeps its text (and its saved draft) unless the comment went out, even if the popup has moved on
  const send = async (body: string, toGitHub: boolean) => {
    const before = sending;
    flow.send({ type: 'submit', body, toGitHub });
    // no new request: the popup wasn't composing, so nothing went out
    return sending && sending !== before ? (await sending) !== false : false;
  };
  flow.subscribe((s) => {
    box.classList.toggle('is-leaving', s.matches('leaving'));
    // a sheet covers what was commented on: once the new comment is saved, go back to it
    const saved = sheet && wasSending && s.matches('viewing');
    wasSending = s.matches({ composing: 'sending' });
    if (saved) return queueMicrotask(close);
    if (s.context.view === shown) return;
    current?.dispose();
    current = null;
    shown = s.context.view;
    if (!shown) {
      stopKb?.();
      stopKb = undefined;
      return box.close();
    }
    current = threadView(app, { ...shown, onClose: close, onDock: dock, onCreate: send, onResolve: () => flow.send({ type: 'resolve' }) });
    openSheet(box, current.el);
    if (sheet) stopKb ??= trackKeyboard(keepCaret);
  });
  // drag by the header to park it somewhere; it opens centred, then stays where it was put until reload
  let dx = 0, dy = 0;
  box.addEventListener('pointerdown', (e) => {
    if (sheet || e.button !== 0 || !(e.target as Element).closest('.rr-thread__head') || (e.target as Element).closest('button, a, input')) return;
    e.preventDefault();
    const x0 = e.clientX - dx, y0 = e.clientY - dy;
    const r = box.getBoundingClientRect(), cx = r.left - dx, cy = r.top - dy;
    // the pointer is captured by the dialog: its own listeners see the whole drag, and go with it (no window listeners to leak)
    box.setPointerCapture(e.pointerId);
    const move = (m: PointerEvent) => {
      // keep the header grabbable: at least 80px of it on screen
      dx = Math.min(Math.max(m.clientX - x0, 80 - cx - r.width), innerWidth - 80 - cx);
      dy = Math.min(Math.max(m.clientY - y0, -cy), innerHeight - 40 - cy);
      box.style.translate = `${dx}px ${dy}px`;
    };
    const up = () => {
      box.removeEventListener('pointermove', move);
      box.removeEventListener('pointerup', up);
      box.removeEventListener('pointercancel', up);
    };
    box.addEventListener('pointermove', move);
    box.addEventListener('pointerup', up);
    box.addEventListener('pointercancel', up);
  });
  const dock = (id: string) => {
    close();
    const t = app.services.threads.thread(id)!;
    dockThread(app, id, t.title ?? app.anchorLabel(t.anchor));
  };
  app.onDispose(() => { flow.stop(); current?.dispose(); stopKb?.(); box.remove(); });
  flow.start();
  app.bus.on('open-thread', ({ id, focusComposer }) => {
    const host = threadsHost(app);
    if (host) return host.open(id, { focusComposer });
    if (!app.showPanel('thread:' + id)) flow.send({ type: 'open', id });
  });
  app.bus.on('compose-thread', ({ anchor, quote, to }) => flow.send({ type: 'compose', anchor, quote, to }));
}

definePanel({
  id: 'thread',
  title: 'Thread',
  icon: 'thread',
  onDemand: true,
  create: (app, params, panelId) => {
    const v = threadView(app, {
      id: params.id as string,
      docked: true,
      onUndock: (id) => {
        closePanel(app, panelId);
        app.bus.emit('open-thread', { id });
      },
    });
    return { element: h('div', { class: 'rr-thread-panel' }, v.el), dispose: v.dispose };
  },
});
