// A view of the page's conversation (chat.ts): assistant-ui's primitives on its AI SDK runtime, over the page's one
// Chat. The Chat owns the messages, streaming, stop and approvals; this file owns only which primitives show and their
// Review Room classes. Any number of views show the same Chat.
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { AssistantRuntimeProvider, AuiIf, ComposerPrimitive, ErrorPrimitive, MessagePrimitive, ThreadPrimitive, useAuiState, type QuoteInfo, type TextMessagePartProps, type ToolCallMessagePartProps } from '@assistant-ui/react';
import { useAISDKRuntime } from '@assistant-ui/ai-sdk';
import { useChat } from '@ai-sdk/react';
import { renderMarkdown } from '../kernel/markdown';
import { h } from '../kernel/dom';
import { AGENT } from '../kernel/agent';
import { errorText } from '../kernel/errors.shared';
import type { AskContext } from './context.shared';
import { toolTarget, toolVerb } from './tool.shared';
import { ModelPicker } from './model-picker';
import { Effort, inheritedEffort } from './preferences.shared';
import type { AssistantChat, AssistantState } from './chat';

// a read-only view (the loading screen's): no composer, no approvals
const ReadOnly = createContext(false);
// optional fallback summary for structured system prompts injected at composition (keeps assistant -> kernel layer clean)
const PromptSummary = createContext<((text: string) => string | null) | undefined>(undefined);

// Review Room's sanitised Markdown, as in threads
const Text = ({ text }: TextMessagePartProps) => <div className="rr-prose" dangerouslySetInnerHTML={{ __html: renderMarkdown(text) }} />;

/** A native tool call, in a hairline box: verb, target and a faint state word. A failed one looks like any other (the
 *  assistant carries on: nothing red). A call the native policy asks about waits for Allow or Deny. */
function Tool({ toolName, args, status, isError, approval, respondToApproval }: ToolCallMessagePartProps) {
  const summary = toolTarget(args);
  const readOnly = useContext(ReadOnly);
  const asking = approval && approval.approved === undefined;
  // asked to approve: the raw command or path, never the short form (it drops `cd …&&` and leading directories)
  const raw = typeof args?.command === 'string' ? args.command : typeof args?.file_path === 'string' ? args.file_path : typeof args?.path === 'string' ? args.path : summary;
  const state = asking ? 'needs approval' : status.type === 'running' ? 'running' : isError || status.type === 'incomplete' ? 'failed' : approval?.approved === false ? 'denied' : 'done';
  return (
    <div className={`rr-assistant__tool is-${state.replace(' ', '-')}`}>
      <span className="rr-assistant__tool-name" title={toolName}>{toolVerb(toolName)}</span>
      <code title={asking ? raw : undefined}>{asking ? raw : summary}</code>
      <span className="rr-assistant__tool-state">{state}</span>
      {asking && !readOnly && (
        <span className="rr-assistant__approve">
          <button className="rr-btn rr-btn--primary" onClick={() => void respondToApproval({ approved: true }).catch(console.error)}>Allow</button>
          <button className="rr-btn" onClick={() => void respondToApproval({ approved: false, reason: 'The reviewer denied it.' }).catch(console.error)}>Deny</button>
        </span>
      )}
    </div>
  );
}

/** What a question is about: Review Room's own link chip (its label, icon and opening); the runtime keeps the quote as set. */
const About = ({ quote }: { quote: QuoteInfo | undefined }) => {
  const c = quote as AskContext | undefined;
  return c?.ref ? <span className="rr-assistant__about" title={c.text} ref={(el) => { el?.replaceChildren(h('rr-ref', { ref: c.ref })); }} /> : null;
};
const ComposerAbout = () => <About quote={useAuiState((s) => s.composer.quote)} />;

/** A long message shows its first lines; Show more opens the rest (the generate prompt reads as instructions). */
function Capped({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || open) return;
    const check = () => setLong(el.scrollHeight > el.clientHeight + 1);
    check();
    const resized = new ResizeObserver(check); // a narrower panel can push a message past the cap
    resized.observe(el);
    return () => resized.disconnect();
  }, [open]);
  return (
    <>
      <div ref={ref} className={`rr-assistant__cap${open ? ' is-open' : long ? ' is-long' : ''}`}>{children}</div>
      {long && <button type="button" className="rr-link-btn rr-assistant__more" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Show less' : 'Show more'}</button>}
    </>
  );
}

/** Summary line for system-generated instruction prompts (Generate, Clarify actions); null for typed user messages. */
function promptSummaryFor(
  custom: Record<string, unknown> | undefined,
  parts: readonly { type: string; text?: string }[],
  summarize?: (text: string) => string | null,
): string | null {
  if (custom?.generate) return 'Generate review artifacts';
  if (typeof custom?.prompt === 'string' && custom.prompt.trim()) return custom.prompt.trim();
  const firstText = parts.find((p) => p.type === 'text' && p.text)?.text;
  return firstText && summarize ? summarize(firstText) : null;
}

/** What you sent, on the right, as in a chat. System-generated prompts (Generate, Clarify actions) are long and read as
 *  instructions: one full-width folded row across the transcript instead, opened on request. */
const UserMessage = () => {
  const summarize = useContext(PromptSummary);
  const prompt = useAuiState((s) => promptSummaryFor(s.message.metadata.custom, s.message.parts, summarize));
  return prompt ? (
    <MessagePrimitive.Root className="rr-assistant__msg is-prompt">
      <MessagePrimitive.Quote>{(quote) => <About quote={quote} />}</MessagePrimitive.Quote>
      <details className="rr-assistant__prompt">
        <summary title="Show prompt">{prompt}</summary>
        <MessagePrimitive.Parts components={{ Text }} />
      </details>
    </MessagePrimitive.Root>
  ) : (
    <MessagePrimitive.Root className="rr-assistant__msg is-user">
      <MessagePrimitive.Quote>{(quote) => <About quote={quote} />}</MessagePrimitive.Quote>
      <Capped><MessagePrimitive.Parts components={{ Text }} /></Capped>
    </MessagePrimitive.Root>
  );
};

/** The read-only view's title bar, as every sheet has one: Clawd, "Claude" and, while it works, Clawd's bob and the
 *  busy dots; Stop at the bar's end. */
function Who({ service, state }: { service: AssistantChat; state: AssistantState }) {
  // the server's turn counts too: a dropped stream ends the runtime's run while Claude still works (as Status does)
  const busy = useAuiState((s) => s.thread.isRunning) || !!state.activeStreamId;
  return (
    <div className="rr-titlebar rr-assistant__head">
      <span className="rr-assistant__who" role="status" aria-label={busy ? `${AGENT.name} is working` : AGENT.name}>
        {/* the agent's mark as everywhere else (dom.ts agentMark), bobbing while it works */}
        <img className={`rr-agent-mark${busy ? ' is-working' : ''}`} src={AGENT.mark} width={14} height={14} alt="" />
        <span>{AGENT.name}</span>
        {busy && <span className="rr-dots" aria-hidden="true"><i /><i /><i /></span>}
      </span>
      {state.activeStreamId && <button type="button" className="rr-btn rr-btn--small rr-btn--ghost rr-assistant__stop" title="Stop current turn" disabled={!state.connected} onClick={() => void service.stop().catch(() => undefined) /* the turn's own state shows whether it stopped */}>Stop</button>}
    </div>
  );
}

/** Follows the transcript as it grows: always on the loading screen; in the panel only while you are at its foot
 *  (scroll up to read and it stays put; back at the foot, it follows again). */
function useTail(always: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let atFoot = true;
    const onScroll = () => {
      atFoot = el.scrollHeight - el.clientHeight - el.scrollTop < 32; // a line's slack
      el.toggleAttribute('data-scrolled', el.scrollTop > 0); // what scrolled away fades under the top edge (CSS)
    };
    const follow = () => {
      if (always || atFoot) el.scrollTop = el.scrollHeight;
      onScroll();
    };
    const grew = new MutationObserver(follow);
    grew.observe(el, { childList: true, subtree: true, characterData: true });
    el.addEventListener('scroll', onScroll, { passive: true });
    follow();
    return () => { grew.disconnect(); el.removeEventListener('scroll', onScroll); };
  }, [always]);
  return ref;
}

/** Why a turn ended early, as text: the runtime keeps whatever the stream failed with, often an object. */
function TurnError() {
  const error = useAuiState((s) => (s.message.status?.type === 'incomplete' ? s.message.status.error : undefined));
  return error === undefined ? null : <>{errorText(error)}</>;
}

function TurnSelection() {
  const selection = useAuiState((s) => s.message.metadata.custom.selection) as { model: string; effort?: string } | undefined;
  return selection && typeof selection.model === 'string' ? <small title="Model and requested effort for this answer">{selection.model} · {Effort.safeParse(selection.effort).data ?? 'default effort'}</small> : null;
}

const AssistantMessage = () => (
  <MessagePrimitive.Root className="rr-assistant__msg">
    <TurnSelection />
    <MessagePrimitive.Parts components={{ Text, tools: { Fallback: Tool } }} />
    <MessagePrimitive.Error>
      <ErrorPrimitive.Root className="rr-assistant__error">
        <TurnError />
      </ErrorPrimitive.Root>
    </MessagePrimitive.Error>
  </MessagePrimitive.Root>
);

function Pickers({ state, service, busy }: { state: AssistantState; service: AssistantChat; busy: boolean }) {
  const { models, preferences = {} } = state;
  const defaults = { ...state.defaults };
  if (state.harness === 'codex' && defaults.model === 'default') defaults.model = models?.find((m) => m.current)?.value;
  const selected = preferences.model ?? defaults.model ?? state.model;
  const active = models?.find((m) => m.value === selected);
  defaults.effort = inheritedEffort(active, defaults.effort);
  const levels = active?.efforts ?? [];
  const effort = preferences.effort ?? defaults.effort;
  const disabled = busy || !state.connected || state.saving || state.paused || !models?.length;
  return (
    <>
      <ModelPicker state={{ ...state, defaults, model: selected }} disabled={disabled} choose={(model) => {
        const supported = models?.find((m) => m.value === (model ?? defaults.model))?.efforts;
        void service.choose({ model, effort: preferences.effort && supported?.includes(preferences.effort) ? preferences.effort : undefined });
      }} />
      <select className="rr-input" aria-label="Reasoning effort" title={`Effort for the next turn · ${effort ?? 'Auto'}`} disabled={disabled || !levels.length}
        value={preferences.effort ?? ''} onChange={(e) => void service.choose({ ...preferences, effort: Effort.safeParse(e.currentTarget.value).data })}>
        <option value="">{defaults.effort ? `Default · ${defaults.effort}` : 'Auto'}</option>
        {preferences.effort && !levels.includes(preferences.effort) && <option value={preferences.effort}>{preferences.effort}</option>}
        {levels.map((level) => <option key={level}>{level}</option>)}
      </select>
    </>
  );
}

/** The panel's status, at its foot beside Send: the model and what it is doing (the busy dots run at the transcript's
 *  foot, the one busy signal). */
function Status({ state, service }: { state: AssistantState; service: AssistantChat }) {
  useEffect(() => { void service.loadModels(); }, [service]);
  const running = useAuiState((s) => s.thread.isRunning);
  // Stop ends the browser stream before the server has saved/checkpointed it. Hold reload through both.
  const busy = running || !!state.activeStreamId;
  const status = !state.connected ? 'reconnecting' : busy ? 'working' : state.status === 'interrupted' ? 'interrupted, ask it to continue' : state.status === 'failed' ? 'stopped, ask again' : 'ready';
  return (
    <div className="rr-assistant__status" role="status" data-rr-assistant-running={busy ? '' : undefined}>
      <Pickers state={state} service={service} busy={busy} />
      <span>{state.saving ? 'Saving…' : state.paused ? 'Awaiting approval' : !state.models && !state.pickerError ? 'Loading…' : status}</span>
    </div>
  );
}
/** Keeps the mounted composer and `AssistantChat`'s staged prompt state in sync across mounts, clears, edits and sends. */
function ComposerSync({ service, state, runtime, host }: { service: AssistantChat; state: AssistantState; runtime: ReturnType<typeof useAISDKRuntime>; host: HTMLElement }) {
  const restored = useRef(false);
  const lastCleared = useRef(state.cleared ?? 0);
  const composerText = useAuiState((s) => s.composer.text);
  const composerQuoteRef = useAuiState((s) => (s.composer.quote as AskContext | undefined)?.ref);

  // If the panel was reopened while a staged prompt still lives in the store, restore it into the fresh composer.
  useEffect(() => {
    if (restored.current) return;
    restored.current = true;
    if (state.staged && !state.quote && state.draft === undefined) {
      runtime.thread.composer.setQuote(state.staged.quote);
      runtime.thread.composer.setText(state.staged.text);
    }
  }, [runtime, state.staged, state.quote, state.draft]);

  // Apply explicit clears (undoing a staged prompt) and incoming pending quote/draft handoffs.
  useEffect(() => {
    const cleared = state.cleared ?? 0;
    if (cleared !== lastCleared.current) {
      lastCleared.current = cleared;
      runtime.thread.composer.setQuote(undefined);
      runtime.thread.composer.setText('');
    }
    if (!state.quote && state.draft === undefined) return;
    if (state.quote) {
      runtime.thread.composer.setQuote(state.quote);
      service.take('quote');
    }
    if (state.draft !== undefined) {
      runtime.thread.composer.setText(state.draft);
      service.take('draft');
    }
    host.querySelector('textarea')?.focus();
  }, [runtime, service, host, state.quote, state.draft, state.cleared]);

  // Once the composer holds the staged prompt, editing/clearing/dismissing/sending it clears `staged` in the store.
  useEffect(() => {
    if (!state.staged || state.quote || state.draft !== undefined) return;
    const live = runtime.thread.composer.getState();
    const liveRef = (live.quote as AskContext | undefined)?.ref;
    if (live.text !== state.staged.text || liveRef !== state.staged.quote.ref) service.clearStaged();
  }, [runtime, service, state.staged, state.quote, state.draft, composerText, composerQuoteRef]);

  return null;
}

function View({ service, host, readOnly, extra, promptSummary }: { service: AssistantChat; host: HTMLElement; readOnly: boolean; extra?: HTMLElement; promptSummary?: (text: string) => string | null }) {
  const state = useSyncExternalStore(service.subscribe, service.getState);
  const runtime = useAISDKRuntime(useChat({ chat: service.chat }));
  const tail = useTail(readOnly);
  const stop = state.activeStreamId && <button type="button" className="rr-btn" title="Stop current turn" disabled={!state.connected} onClick={() => void service.stop().catch(console.error)}>Stop</button>;
  return (
    <ReadOnly.Provider value={readOnly}>
    <PromptSummary.Provider value={promptSummary}>
    <AssistantRuntimeProvider runtime={runtime}>
      {!readOnly && <ComposerSync service={service} state={state} runtime={runtime} host={host} />}
      <ThreadPrimitive.Root className={`rr-assistant__thread${readOnly ? ' is-readonly' : ''}`}>
        {/* read-only, the box is Claude's sheet: its title bar, then the transcript */}
        <div className="rr-assistant__box">
        {readOnly && <Who service={service} state={state} />}
        {state.error && <div className="rr-assistant__error" role="status">{state.error}</div>}
        <ThreadPrimitive.Viewport ref={tail} autoScroll={false} className="rr-scroll rr-assistant__viewport">
          <AuiIf condition={(s) => s.thread.isEmpty}>
            <div className="rr-empty">Ask {AGENT.name === 'Claude' ? 'Claude Code' : AGENT.name} about this review. It runs on this machine with your login, and can read the diff and run git, gh and reviewroom.</div>
          </AuiIf>
          <ThreadPrimitive.Messages components={{ UserMessage, AssistantMessage }} />
          <AuiIf condition={(s) => !readOnly && s.thread.isRunning}>
            <span className="rr-assistant__working rr-dots" role="status" aria-label="Working"><i /><i /><i /></span>
          </AuiIf>
        </ThreadPrimitive.Viewport>
        </div>
        {/* read-only: the host's own controls (the loading screen's), under Claude's sheet */}
        {readOnly && <div className="rr-assistant__actions"><span className="rr-assistant__extra" ref={(el) => { if (el && extra && el.firstChild !== extra) el.replaceChildren(extra); }} /></div>}
        {!readOnly && <ComposerPrimitive.Root className="rr-composer rr-assistant__composer">
          <ComposerPrimitive.Quote className="rr-assistant__quote">
            <ComposerAbout />
            <ComposerPrimitive.QuoteDismiss className="rr-icon-btn" title="Don't attach this" aria-label="Remove the attached context">×</ComposerPrimitive.QuoteDismiss>
          </ComposerPrimitive.Quote>
          {state.pickerError && <div role="alert" className="rr-assistant__error">{state.pickerError} {!state.models && <button type="button" className="rr-btn" onClick={() => void service.loadModels()}>Retry</button>}</div>}
          <ComposerPrimitive.Input className="rr-composer__input" placeholder="Ask about this change" rows={2} />
          <div className="rr-assistant__actions">
            <Status state={state} service={service} />
            <AuiIf condition={(s) => !s.thread.isRunning}>
              <ComposerPrimitive.Send className="rr-btn rr-btn--agent" disabled={state.saving || !state.connected || !!state.activeStreamId}>Send</ComposerPrimitive.Send>
            </AuiIf>
            {stop}
          </div>
        </ComposerPrimitive.Root>}
      </ThreadPrimitive.Root>
    </AssistantRuntimeProvider>
    </PromptSummary.Provider>
    </ReadOnly.Provider>
  );
}

/** Shows the page's conversation in `host`. `readOnly`: no composer, approvals or sends (generation's loading screen).
 *  Returns the unmount. */
export function mount(
  host: HTMLElement,
  service: AssistantChat,
  { readOnly = false, extra, promptSummary }: { readOnly?: boolean; extra?: HTMLElement; promptSummary?: (text: string) => string | null } = {},
) {
  const root = createRoot(host);
  root.render(<View service={service} host={host} readOnly={readOnly} extra={extra} promptSummary={promptSummary} />);
  return () => root.unmount();
}
