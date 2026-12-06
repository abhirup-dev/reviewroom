// Wires slide Clarify ("Ask") actions to the built-in assistant bus/commands.
import type { ReviewApp } from '../app';
import type { PrereqControls } from './player';
import { findAssistantPrereq, formatPrereqPrompt, prereqSummary, type AssistantPromptState } from './prerequisites.shared';

export function assistantPrereqControls(app: ReviewApp): PrereqControls {
  let assistantState: AssistantPromptState | null = null;
  app.onDispose(app.bus.on('assistant-state', (s) => { assistantState = s; }));

  return {
    available: () => !!app.commands.get('assistant.ask'),
    state: (chapter, step, question) => findAssistantPrereq(assistantState, chapter, step, question),
    trigger: (chapter, step, question, action, { pause }) => {
      const match = findAssistantPrereq(assistantState, chapter, step, question);
      if (match?.action === action) {
        if (match.status === 'staged') {
          app.bus.emit('assistant-clear-draft', undefined);
          return;
        }
        pause();
        app.commands.run('assistant.open');
        return;
      }
      app.bus.emit('ask-assistant', {
        anchor: { kind: 'tour', chapter, step },
        quote: question,
        draft: formatPrereqPrompt(question, action),
        prompt: prereqSummary(action, question),
        send: true,
        onResult: (outcome) => {
          if (outcome === 'sent') pause();
          else app.toast('Assistant is busy - prompt staged in Claude panel', 'info', { label: 'Open Claude', run: () => { pause(); app.commands.run('assistant.open'); } });
        },
      });
    },
    subscribe: (repaint) => app.bus.on('assistant-state', repaint),
  };
}
