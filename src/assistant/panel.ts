// Experimental assistant panel (rr-2l7): on the desktop (src/presentation.ts), when the server runs one for this page
// (`assistant` in its meta: on for this review, reached directly). The chat is a lazy React island (./thread.tsx:
// assistant-ui on AI SDK); nothing loads React until it opens. Ask actions elsewhere show only once this registered.
import { h } from '../kernel/dom';
import { AGENT } from '../kernel/agent';
import { errorText } from '../kernel/errors.shared';
import { stageOf } from '../kernel/state/progress.shared';
import { addPanelAt, definePanel, showPanel } from '../kernel/dock';
import type { ReviewApp } from '../app';
import { AskMetadata, askRef, excerptLines, type AskContext } from './context.shared';
import type { AssistantChat } from './chat';

const PANEL = { id: 'assistant', component: 'assistant', get title() { return AGENT.name; }, params: {} };
const open = (app: ReviewApp) => showPanel(app, PANEL.id) || addPanelAt(app, PANEL, 'right');

const snapshotOf = (c: AssistantChat) => {
  const s = c.getState();
  const messages = c.chat.messages.map((m) => ({
    role: m.role,
    text: m.parts.map((p) => (p.type === 'text' ? p.text : '')).join(''),
    ref: AskMetadata.safeParse(m.metadata).data?.custom?.quote?.ref,
  }));
  return { messages, activeStreamId: s.activeStreamId, staged: s.staged ? { ref: s.staged.quote.ref, text: s.staged.text } : undefined };
};

/** Registers the panel and its commands; returns how generation's loading screen shows the same conversation
 *  (read-only), so composition hands it over. */
export function registerAssistant(app: ReviewApp, opts: { promptSummary?: (text: string) => string | null } = {}) {
  // the page's one conversation and store (./chat.ts), made when first needed: nothing loads React before
  let chat: Promise<AssistantChat> | undefined;
  const service = () => (chat ??= import('./chat').then((m) => {
    const c = m.createAssistantChat();
    const emit = () => app.bus.emit('assistant-state', snapshotOf(c));
    app.onDispose(c.subscribe(emit));
    void c.sync().then(emit);
    return c;
  }));
  // it follows what the server does (a turn started, ended or paused, wherever) and the page's connection to it
  app.onDispose(app.bus.on('assistant-turn', () => void chat?.then((c) => c.sync())));
  app.onDispose(app.bus.on('connection', (c) => void chat?.then((chat) => chat.connected(c))));
  app.onDispose(app.bus.on('assistant-clear-draft', () => void chat?.then((c) => c.clearDraft())));
  /** A view of the conversation in `host`; returns the unmount. */
  const view = (host: HTMLElement, readOnly: boolean, extra?: HTMLElement) => {
    let unmount: (() => void) | undefined, gone = false;
    void Promise.all([import('./thread'), service()])
      .then(([m, c]) => { if (!gone) unmount = m.mount(host, c, { readOnly, extra, promptSummary: opts.promptSummary }); })
      .catch((e: unknown) => console.error(`reviewroom: the assistant: ${errorText(e)}`)); // the chunks did not load
    return () => { gone = true; unmount?.(); };
  };
  app.onDispose(definePanel({
    id: PANEL.id,
    title: PANEL.title,
    icon: AGENT.name === 'Codex' ? 'codex' : 'bot',
    create: () => {
      const island = h('div', { class: 'rr-assistant__island' });
      // nothing requested yet: the assistant can write the walkthrough and report (generation.generate, review/generation.ts)
      const suggest = h('div', { class: 'rr-assistant__suggest', hidden: true }, h('span', null, 'No walkthrough or report yet.'), h('button', { class: 'rr-btn rr-btn--primary', onclick: () => app.commands.run('generation.generate') }, 'Generate them'));
      const paintSuggest = () => {
        const c = app.commands.get('generation.generate');
        suggest.hidden = !(app.generation && stageOf(app.generation.context.progress) === 'idle' && c && (!c.when || c.when()));
      };
      paintSuggest();
      const element = h('div', { class: 'rr-side rr-assistant' }, suggest, island);
      const unmount = view(island, false);
      const offGen = app.bus.on('generation', paintSuggest);
      return { element, dispose: () => { offGen(); unmount(); } };
    },
  }));
  app.onDispose(app.bus.on('ask-assistant', ({ anchor, quote, draft, prompt, send, onResult }) => {
    // fixed now: navigating afterwards doesn't change what was attached
    const ref = askRef(anchor, app.range);
    const rev = anchor.kind === 'code' ? app.range[anchor.rev] : '';
    const label = app.label(ref);
    const read = (async (): Promise<AskContext> => {
      const text = anchor.kind === 'code'
        ? excerptLines((await app.services.code.read(anchor.path, rev)) ?? '', anchor.start, anchor.end)
        : excerptLines((anchor.kind === 'doc' ? anchor.quote?.exact : undefined) ?? quote ?? '', 1, 40);
      return { text, messageId: '', ref, label };
    })();
    if (send && draft) {
      void service()
        .then((c) => c.sendPrompt(read, draft, prompt))
        .then((outcome) => {
          if (outcome === 'sent') open(app);
          onResult?.(outcome);
        })
        .catch(() => app.toast('Could not send that request to the assistant. Try again.', 'error'));
      return;
    }
    open(app);
    void service().then((c) => c.ask(read)).catch(() => app.toast('Could not attach that selection. Try again.', 'error'));
  }));
  app.onDispose(app.commands.register(
    { id: 'assistant.open', title: 'Ask the assistant', group: 'Panels', hint: `${AGENT.name} on this machine, about this review`, run: () => open(app) },
    { id: 'assistant.ask', title: 'Ask the assistant about the selection', group: 'Panels', when: () => !!app.selection, run: () => {
      const s = app.selection!;
      app.bus.emit('ask-assistant', s.kind === 'code' ? { anchor: { kind: 'code', path: s.path, rev: s.side, start: s.start, end: s.end } } : { anchor: s.anchor, quote: s.label });
    } },
  ));
  return (host: HTMLElement, extra?: HTMLElement) => view(host, true, extra);
}
